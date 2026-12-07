import { describe, expect, it } from 'vitest';
import type { Biosample, MetaField } from '$lib/api';
import { alreadyStored, readSheet } from './upload';

describe('readSheet', () => {
  it('drops the empty column a trailing tab on each line makes', () => {
    expect(readSheet('sample_name\tph\t\na\t7\t\n')).toEqual({ headers: ['sample_name', 'ph'], cells: [['a', '7']] });
  });
  it('reads a quoted CSV value holding a comma as one cell', () => {
    expect(readSheet('sample_name,collector,ph\na,"Smith, J",7\n')).toEqual({ headers: ['sample_name', 'collector', 'ph'], cells: [['a', 'Smith, J', '7']] });
  });
  it('pads a short row and drops blank lines', () => {
    expect(readSheet('sample_name\tph\n\na\n\t\n')).toEqual({ headers: ['sample_name', 'ph'], cells: [['a', '']] });
  });
  it('refuses a column with values but no name, naming it', () => {
    expect(readSheet('sample_name\t\tph\na\tx\t7\n')).toEqual({ error: expect.stringMatching(/^Column 2 has values \(from line 2\) but no name/) });
  });
  it('refuses values past the last named column', () => {
    expect(readSheet('sample_name\tph\na\t7\textra\n')).toEqual({ error: expect.stringMatching(/^Line 2 has more values than the header names columns/) });
  });
  it('refuses a repeated column name', () => {
    expect(readSheet('sample_name,ph,ph\na,1,2')).toEqual({ error: expect.stringContaining('names ph more than once') });
  });
  it('refuses a quote never closed', () => {
    expect(readSheet('sample_name,notes\na,"open\n')).toEqual({ error: expect.stringContaining('line 2 is never closed') });
  });
  it('says an empty file is empty', () => {
    expect(readSheet('\n\t\n')).toEqual({ error: 'The file is empty.' });
  });
});

describe('alreadyStored', () => {
  const field = (display_name: string, value: string): MetaField => ({ display_name, description: null, data_type: 'text', value }) as MetaField;
  const bio = (n: number, local: Record<string, string>): Biosample =>
    ({
      biosample_idx: n,
      export_entity_id: `QB${n}`,
      global_metadata: {},
      local_metadata: Object.fromEntries(Object.entries(local).map(([k, v]) => [k, field(k, v)]))
    }) as unknown as Biosample;
  const stored = [bio(1, { sample_name: 'gut.1', ph: '7' }), bio(2, { sample_name: 'gut.2', ph: '6' })];

  it('tells rows identical to a stored sample from ones that differ, and leaves new ones out', () => {
    const rows = [
      { sample_name: 'gut.1', ph: '7' },
      { sample_name: 'gut.2', ph: '8' },
      { sample_name: 'gut.3', ph: '7' }
    ];
    expect(alreadyStored(['gut.1', 'gut.2', 'gut.3'], rows, stored, 'sample_name')).toEqual({ same: [0], differ: [1] });
  });
  it('reads a column the stored sample lacks as a difference, an empty one as none', () => {
    expect(alreadyStored(['gut.1', 'gut.2'], [{ ph: '7', diet: 'vegan' }, { ph: '6', diet: '' }], stored, 'sample_name')).toEqual({ same: [1], differ: [0] });
  });
});
