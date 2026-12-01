import { describe, expect, it } from 'vitest';
import type { Biosample, MetaField } from '$lib/api';
import { addedColumns, patchesOf } from './save';
import { metadataColumns } from './samples';
import type { Changes } from './validate';

const entry = (display_name: string, value: unknown, data_type = 'text'): MetaField =>
  ({ display_name, description: null, data_type, value }) as MetaField;
const term = (term_id: string, label: string) => entry('Env medium', { kind: 'terminology_term', idx: 1, term_id, label }, 'terminology');

function sample(n: number, global: Record<string, MetaField>, local: Record<string, MetaField> = {}): Biosample {
  return {
    biosample_idx: 100 + n,
    biosample_accession: null,
    ena_sample_accession: null,
    export_entity_id: `QB${n}`,
    global_metadata: global,
    local_metadata: local
  } as Biosample;
}

const samples = [
  sample(1, { host_common_name: entry('Host common name', 'human'), env_medium: term('ENVO:00002003', 'fecal material') }, { diet: entry('diet', 'vegan') }),
  sample(2, { host_common_name: entry('Host common name', 'human'), env_medium: term('ENVO:00001998', 'soil') }, { diet: entry('diet', 'chow') })
];
const change = (to: string, from = ''): { from: string; to: string; why: string } => ({ from, to, why: 'Edited' });

describe('patchesOf', () => {
  it('writes each changed sample once, every field by its display name', () => {
    const changes: Changes = new Map([
      ['0:host_common_name', change('mouse', 'human')],
      ['0:diet', change('omnivore', 'vegan')],
      ['1:diet', change('none', 'chow')]
    ]);
    expect(patchesOf(samples, changes)).toEqual({
      patches: [
        { biosample_idx: 101, label: 'QB1', metadata: { 'Host common name': 'mouse', diet: 'omnivore' }, keys: ['0:host_common_name', '0:diet'] },
        { biosample_idx: 102, label: 'QB2', metadata: { diet: 'none' }, keys: ['1:diet'] }
      ],
      refused: []
    });
  });

  it('writes a term by the id the study holds its label under, a missing-value term as itself', () => {
    const changes: Changes = new Map([
      ['0:env_medium', change('soil', 'fecal material')],
      ['1:env_medium', change('not provided', 'soil')]
    ]);
    expect(patchesOf(samples, changes).patches.map((p) => p.metadata)).toEqual([{ 'Env medium': 'ENVO:00001998' }, { 'Env medium': 'not provided' }]);
  });

  it('refuses to clear a value, and writes the rest', () => {
    const { patches, refused } = patchesOf(samples, new Map([['0:diet', change(' ', 'vegan')], ['1:diet', change('none', 'chow')]]));
    expect(refused).toEqual([{ key: '0:diet', label: 'QB1', reason: expect.stringContaining("can't be cleared") }]);
    expect(patches.map((p) => p.label)).toEqual(['QB2']);
  });

  it('writes a column a fix added under its own name', () => {
    const changes: Changes = new Map([['0:host_taxid', change('9606')]]);
    expect(patchesOf(samples, changes).patches[0].metadata).toEqual({ host_taxid: '9606' });
    expect(addedColumns(metadataColumns(samples), changes)).toEqual([{ name: 'host_taxid', values: ['9606'] }]);
  });
});
