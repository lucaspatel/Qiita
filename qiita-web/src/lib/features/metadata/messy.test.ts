// The metadata helpers over sheets as labs really send them: repeated names, blanks named
// alike, Excel's damage, missing-value spellings, and edits that change nothing. Each case
// states what the user should end up with; `it.fails` marks one the code gets wrong today.

import { describe, expect, it } from 'vitest';
import type { Biosample, MetaField } from '$lib/api';
import { isMissingTerm, sniffType } from './fields';
import type { Issue, Review } from './review';
import { collectRepairTargets } from './repair';
import { patchesOf } from './save';
import { extensionFixes, metameqInput, placeReview, withEdits, withFixes, type Changes, type Sheet } from './validate';

const issue = (sample: string, field: string, value: string | null, message = 'bad', kind: Issue['kind'] = 'error'): Issue => ({
  sample,
  field,
  value,
  kind,
  message,
  suggestions: []
});
const review = (issues: Issue[]): Review => ({ processed: true, errors: [], issues });
const sheet = (names: string[], rows: Record<string, string>[]): Sheet => ({ names, columns: Object.keys(rows[0] ?? {}), rows });

describe('a sheet whose sample names repeat', () => {
  const s = sheet(['gut.1', 'gut.2', 'gut.1'], [{ ph: 'x' }, { ph: '7' }, { ph: '6' }]);
  const input = metameqInput(s);

  it('sends every row to metameq, repeats included, so its key check can see them', () => {
    expect(input.rows.map((r) => r[0])).toEqual(['gut.1', 'gut.2', 'gut.1']);
  });

  it.fails("puts a finding on the repeated name's own row, not the last row of that name", () => {
    // metameq names a row by its sample name alone; with two of a name, the finding on
    // the first row's bad pH lands on the third row, whose pH is fine.
    const { issues } = placeReview(review([issue('gut.1', 'ph', 'x')]), input, 'id');
    expect([...issues.keys()]).toEqual(['0:ph']);
  });

  it.fails("offers metameq's default to each row of a repeated name", () => {
    const fixes = extensionFixes(input, [
      { sample_name: 'gut.1', ph: 'x', host_taxid: '9606' },
      { sample_name: 'gut.2', ph: '7', host_taxid: '9606' },
      { sample_name: 'gut.1', ph: '6', host_taxid: '9606' }
    ]);
    expect(fixes.map((p) => p.at!.row).sort()).toEqual([0, 1, 2]);
  });
});

describe('a finding on a value Excel damaged', () => {
  const s = sheet(['a', 'b'], [{ host_age: '3-Jan' }, { host_age: '34' }]);
  it('marks the damaged cell, carrying the value it saw', () => {
    const { problems } = placeReview(review([issue('a', 'host_age', '3-Jan', "'3-Jan' is not a number.")]), metameqInput(s), 'id');
    expect(problems).toEqual([{ level: 'error', message: "'3-Jan' is not a number.", at: { row: 0, column: 'host_age', label: 'a', value: '3-Jan' } }]);
  });

  it('is offered to the metadata assistant as a value to turn into a number', () => {
    const r = review([issue('a', 'host_age', '3-Jan', 'must be of number type')]);
    expect(collectRepairTargets(r, null)).toEqual([
      expect.objectContaining({ field: 'host_age', values: ['3-Jan'], instruction: expect.stringContaining('number') })
    ]);
  });

  it('is not offered to the assistant when it is empty: there is nothing to repair', () => {
    expect(collectRepairTargets(review([issue('a', 'host_age', '', 'must be of number type')]), null)).toEqual([]);
  });
});

describe('a value with a line break or tab pasted from a spreadsheet cell', () => {
  it('stays one cell of the row metameq reads', () => {
    const s = sheet(['a'], [{ notes: 'low\r\nvolume', ph: '7' }]);
    const input = metameqInput(s);
    expect(input.tsv.split('\n')).toHaveLength(2);
    expect(input.rows[0]).toEqual(['a', 'low volume', '7']);
  });
});

describe('sniffType, which types a new study field from its values', () => {
  it('reads numbers with stray spaces, signs and exponents as numeric', () => {
    expect(sniffType([' 7.1 ', '-3', '1e3', ''])).toBe('numeric');
  });
  it('reads a column holding an Excel date where a number was as text', () => {
    expect(sniffType(['7.1', '3-Jan'])).toBe('text');
  });
  it('reads a column of missing-value terms and blanks only as text: there is no number to go on', () => {
    expect(sniffType(['not collected', '', 'not provided'])).toBe('text');
  });
  it.fails('reads the "NA" and "n/a" labs write for a missing number as missing, not as text', () => {
    expect(sniffType(['22.5', 'NA', '23.1', 'n/a'])).toBe('numeric');
  });
  // JavaScript's Number() reads 0x1A as 26; the server's numeric field would refuse it.
  it.fails('reads a hexadecimal-looking id as text, not as a number', () => {
    expect(sniffType(['0x1A', '0x2B'])).toBe('text');
  });
});

describe('missing-value terms', () => {
  it('knows the standard four and the INSDC "missing: …" family', () => {
    for (const t of ['not applicable', 'not collected', 'not provided', 'restricted access', 'missing: control sample']) expect(isMissingTerm(t)).toBe(true);
  });
  it('does not take a lab\'s own spellings for one', () => {
    for (const t of ['NA', 'n/a', 'none', 'unknown', '-']) expect(isMissingTerm(t)).toBe(false);
  });
});

describe('edits that change nothing', () => {
  const s = sheet(['a'], [{ host_age: '34' }]);
  it('typing the stored value back drops the change', () => {
    const once = withEdits(s, new Map(), [{ row: 0, column: 'host_age', value: '40' }]);
    expect(withEdits(s, once, [{ row: 0, column: 'host_age', value: '34' }]).size).toBe(0);
  });
  it.fails('a value differing only by surrounding spaces is no change', () => {
    expect(withEdits(s, new Map(), [{ row: 0, column: 'host_age', value: '34 ' }]).size).toBe(0);
  });
  it('a fix and then an edit keep the stored value as where the cell came from', () => {
    const fixed = withFixes(new Map(), [
      { level: 'warning', message: 'm', at: { row: 0, column: 'host_age', label: 'a', value: '34' }, fix: { value: '35', label: 'x', source: 'auto' } }
    ]);
    const edited = withEdits(s, fixed, [{ row: 0, column: 'host_age', value: '36' }]);
    expect(edited.get('0:host_age')).toEqual({ from: '34', to: '36', why: 'Edited' });
  });
});

describe('saving changes made to a messy sheet', () => {
  const field = (value: unknown, data_type = 'text'): MetaField => ({ display_name: '', description: null, data_type, value }) as MetaField;
  const bio = (n: number, global: Record<string, MetaField>): Biosample =>
    ({ biosample_idx: n, biosample_accession: null, ena_sample_accession: null, export_entity_id: `QB${n}`, global_metadata: global, local_metadata: {} }) as unknown as Biosample;
  const samples = [
    bio(1, { host_age: field('adult', 'numeric'), sex: field({ kind: 'terminology_term', term_id: 'PATO:0000383', label: 'female' }, 'terminology') }),
    bio(2, { host_age: field('34', 'numeric'), sex: field({ kind: 'terminology_term', term_id: 'PATO:0000384', label: 'male' }, 'terminology') })
  ];
  const changes: Changes = new Map([
    ['0:host_age', { from: 'adult', to: ' 41 ', why: 'Edited' }],
    ['0:sex', { from: 'female', to: 'male', why: 'Edited' }],
    ['1:sex', { from: 'male', to: 'not provided', why: 'Edited' }],
    ['1:host_age', { from: '34', to: '', why: 'Edited' }]
  ]);
  const { patches, refused } = patchesOf(samples, changes);

  it('writes a padded number trimmed, and a term label as the id the study holds it under', () => {
    expect(patches[0].metadata).toEqual({ host_age: '41', sex: 'PATO:0000384' });
  });
  it('writes a missing-value term as itself, not as a term id', () => {
    expect(patches[1].metadata).toEqual({ sex: 'not provided' });
  });
  it('refuses a cleared value, naming the sample, the field and the term to use instead', () => {
    expect(refused).toEqual([{ key: '1:host_age', label: 'QB2', reason: expect.stringMatching(/^host_age: a value can't be cleared; enter a missing-value term/) }]);
  });
});
