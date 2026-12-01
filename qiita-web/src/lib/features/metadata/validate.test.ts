import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Biosample, MetaField } from '$lib/api';
import { parseTsv } from '$lib/table/model';
import type { Issue, Review } from './review';
import { biosampleSheet, metadataColumns } from './samples';
import {
  columnsOf,
  extensionFixes,
  metameqInput as inputOf,
  placeReview,
  SAMPLE_NAME,
  withEdits,
  withFixes,
  type Changes
} from './validate';

const field = (value: unknown): MetaField =>
  ({ display_name: '', description: null, data_type: 'text', value }) as MetaField;

// Only the fields the grid reads; the rest of a biosample response is irrelevant here.
function sample(n: number, global: Record<string, unknown>, local: Record<string, unknown> = {}): Biosample {
  return {
    biosample_idx: n,
    biosample_accession: null,
    ena_sample_accession: null,
    export_entity_id: `QB${n}`,
    metadata_checklist: null,
    global_metadata: Object.fromEntries(Object.entries(global).map(([k, v]) => [k, field(v)])),
    local_metadata: Object.fromEntries(Object.entries(local).map(([k, v]) => [k, field(v)])),
    retired: false
  } as Biosample;
}

const issue = (sample: string, f: string, kind: Issue['kind'] = 'error', message = 'bad'): Issue => ({
  sample,
  field: f,
  value: null,
  kind,
  message,
  suggestions: []
});
const review = (issues: Issue[]): Review => ({ processed: true, errors: [], issues });
const sheetOf = (samples: Biosample[]) => biosampleSheet(samples, metadataColumns(samples));
const metameqInput = (samples: Biosample[], changes?: Changes) => inputOf(sheetOf(samples), changes);

describe('metameqInput', () => {
  it('is one row per sample, in order, keyed by its public label', () => {
    const samples = [sample(1, { host: 'human' }), { ...sample(2, { host: 'mouse' }), biosample_accession: 'SAMN9' }];
    const input = metameqInput(samples);
    expect(input.headers).toEqual([SAMPLE_NAME, 'host']);
    expect(input.rows).toEqual([['QB1', 'human'], ['SAMN9', 'mouse']]);
  });

  it('writes missing values as empty and terms by their label', () => {
    const samples = [
      sample(1, { host: { kind: 'missing_reason', name: 'not collected' }, env: { kind: 'terminology_term', label: 'soil' }, ph: null })
    ];
    expect(metameqInput(samples).rows[0]).toEqual(['QB1', 'not collected', 'soil', '']);
  });

  it('keeps every value in its own cell, whatever characters it holds', () => {
    // a value with a tab or a line break would otherwise move every later cell
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.string(), fc.string()), { minLength: 1, maxLength: 5 }), (pairs) => {
        const samples = pairs.map(([a, b], i) => sample(i + 1, { a, b }));
        const input = metameqInput(samples);
        const parsed = parseTsv(input.tsv);
        expect(parsed.rows).toHaveLength(samples.length);
        parsed.rows.forEach((row, i) => expect(row[SAMPLE_NAME]).toBe(`QB${i + 1}`));
      })
    );
  });
});

describe('placeReview', () => {
  const samples = [sample(1, { host: 'x', ph: '7' }), sample(2, { host: 'y', ph: 'z' })];
  const input = metameqInput(samples);

  it('puts each finding on its sample\'s row and its field\'s column', () => {
    const { issues, problems } = placeReview(review([issue('QB2', 'ph', 'error', 'not a number')]), input, 'accession');
    expect(issues.get('1:ph')).toBe('not a number');
    expect(problems).toEqual([{ level: 'error', message: 'not a number', at: { row: 1, column: 'ph', label: 'QB2', value: undefined } }]);
  });

  it('puts a sample_name finding on the grid\'s id column', () => {
    const { issues } = placeReview(review([issue('QB1', SAMPLE_NAME)]), input, 'accession');
    expect([...issues.keys()]).toEqual(['0:accession']);
  });

  it('keeps every finding on one cell', () => {
    const { issues, problems } = placeReview(review([issue('QB1', 'host', 'error', 'one'), issue('QB1', 'host', 'error', 'two')]), input, 'accession');
    expect(issues.get('0:host')).toBe('one; two');
    expect(problems.map((p) => p.message)).toEqual(['one', 'two']);
  });

  it('lists a finding on a field or sample not on the grid without a cell', () => {
    const { issues, problems } = placeReview(review([issue('QB1', 'country'), issue('QB9', 'host')]), input, 'accession');
    expect(issues.size).toBe(0);
    expect(problems.every((p) => !p.at)).toBe(true);
    expect(problems.map((p) => p.message)).toEqual(['host: bad', 'country: required, missing from 1 sample']);
  });
});

describe('fixes', () => {
  const samples = [sample(1, { host: 'Mouse', ph: '7' }), sample(2, { host: 'y', ph: 'z' })];
  const input = metameqInput(samples);
  const fixable = (rule: string) =>
    review([{ ...issue('QB1', 'host'), value: 'Mouse', suggestions: [{ value: 'mouse', label: 'mouse (spelling)', rule }] }]);

  it("carries the top suggestion as the fix, the assistant's as its own", () => {
    expect(placeReview(fixable('llm'), input, 'accession').problems[0].fix).toEqual({ value: 'mouse', label: 'mouse (spelling)', source: 'llm' });
    expect(placeReview(fixable('other'), input, 'accession').problems[0].fix?.source).toBe('suggested');
  });

  it('never fixes the id column', () => {
    const r = review([{ ...issue('QB1', SAMPLE_NAME), suggestions: [{ value: 'x', label: 'x', rule: 'spelling' }] }]);
    expect(placeReview(r, input, 'accession').problems[0].fix).toBeUndefined();
  });

  it('records a fix as a change, keeping the first old value, and drops one fixed back', () => {
    const { problems } = placeReview(fixable('llm'), input, 'accession');
    const once = withFixes(new Map(), problems);
    expect(once.get('0:host')).toEqual({ from: 'Mouse', to: 'mouse', why: 'mouse (spelling)' });
    const again = withFixes(once, [{ ...problems[0], at: { ...problems[0].at!, value: 'mouse' }, fix: { value: 'MUS', label: 'MUS', source: 'llm' } }]);
    expect(again.get('0:host')?.from).toBe('Mouse');
    const back = withFixes(once, [{ ...problems[0], fix: { value: 'Mouse', label: 'Mouse', source: 'suggested' } }]);
    expect(back.size).toBe(0);
  });

  it('validates the changed value', () => {
    const changes: Changes = new Map([['1:ph', { from: 'z', to: '8', why: '' }]]);
    expect(metameqInput(samples, changes).rows[1]).toEqual(['QB2', 'y', '8']);
  });
});

describe('metameq input terms', () => {
  it('sends an NCBI Taxonomy term as its id, any other term as its label', () => {
    const samples = [
      sample(1, {
        host_taxon_id: { kind: 'terminology_term', term_id: '10090', label: 'Mus musculus' },
        env_medium: { kind: 'terminology_term', term_id: 'ENVO:00002003', label: 'fecal material' }
      })
    ];
    expect(metameqInput(samples).rows[0]).toEqual(['QB1', '10090', 'fecal material']);
  });

  it('leaves unknown host/sample types to the type picker', () => {
    const samples = [sample(1, { host: 'x' })];
    const input = metameqInput(samples);
    expect(placeReview(review([issue('QB1', 'host', 'type')]), input, 'accession').problems).toEqual([]);
  });
});

describe('extensionFixes', () => {
  const samples = [sample(1, { host: 'human', ph: '' }), sample(2, { host: 'human', ph: '7' })];
  const input = metameqInput(samples);
  const extended = [
    { sample_name: 'QB1', host: 'human', ph: 'not provided', host_taxid: 9606 },
    { sample_name: 'QB2', host: 'human', ph: '7', host_taxid: 9606 }
  ];

  it("offers metameq's value for each empty or absent cell it fills, and nothing else", () => {
    const fixes = extensionFixes(input, extended);
    expect(fixes.map((p) => [p.at?.row, p.at?.column, p.fix?.value, p.fix?.source, p.message])).toEqual([
      [0, 'ph', 'not provided', 'auto', "empty; metameq fills 'not provided'"],
      [0, 'host_taxid', '9606', 'auto', "missing; metameq adds '9606'"],
      [1, 'host_taxid', '9606', 'auto', "missing; metameq adds '9606'"]
    ]);
  });

  it('writes an added column as a change the next check reads', () => {
    const changes = withFixes(new Map(), extensionFixes(input, extended));
    const sheet = sheetOf(samples);
    expect(columnsOf(sheet, changes)).toEqual(['host', 'ph', 'host_taxid']);
    expect(inputOf(sheet, changes).rows).toEqual([
      ['QB1', 'human', 'not provided', '9606'],
      ['QB2', 'human', '7', '9606']
    ]);
  });

  it('offers nothing without an extension', () => {
    expect(extensionFixes(input, null)).toEqual([]);
  });
});

describe('withEdits', () => {
  const sheet = sheetOf([sample(1, { host: 'human' })]);

  it('records an edit against the stored value, and drops one typed back', () => {
    const once = withEdits(sheet, new Map(), [{ row: 0, column: 'host', value: 'mouse' }]);
    expect(once.get('0:host')).toEqual({ from: 'human', to: 'mouse', why: 'Edited' });
    expect(withEdits(sheet, once, [{ row: 0, column: 'host', value: 'human' }]).size).toBe(0);
  });
});
