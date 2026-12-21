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

  describe("a field's only allowed value", () => {
    const units = inputOf({
      names: ['a', 'b', 'c', 'd', 'e'],
      columns: ['host_height_units', 'host_life_stage'],
      rows: [
        { host_height_units: 'not provided', host_life_stage: 'Adult' },
        { host_height_units: 'CM ', host_life_stage: 'adult' },
        { host_height_units: 'not provided', host_life_stage: 'kid' },
        { host_height_units: 'cm', host_life_stage: '' },
        { host_height_units: 'inches', host_life_stage: 'adult' }
      ]
    });
    const notAllowed = (sample: string, f: string, value: string, allowed: string[]): Issue => ({
      ...issue(sample, f, 'error', `'${value}' is not an allowed value. Allowed: ${allowed.join(', ')}.`),
      value,
      allowed
    });
    const placed = placeReview(
      review([
        notAllowed('a', 'host_height_units', 'not provided', ['cm']),
        notAllowed('b', 'host_height_units', 'CM ', ['cm']),
        notAllowed('c', 'host_height_units', 'not provided', ['cm']),
        notAllowed('e', 'host_height_units', 'inches', ['cm']),
        notAllowed('a', 'host_life_stage', 'Adult', ['adult', 'child', 'not applicable']),
        notAllowed('c', 'host_life_stage', 'kid', ['adult', 'child', 'not applicable'])
      ]),
      units,
      'id'
    );

    it('is offered as the fix, on every row whatever the value was', () => {
      const fixes = placed.problems.filter((p) => p.at?.column === 'host_height_units').map((p) => [p.at?.label, p.fix?.value, p.fix?.source]);
      expect(fixes).toEqual([
        ['a', 'cm', 'suggested'],
        ['b', 'cm', 'suggested'],
        ['c', 'cm', 'suggested'],
        ['e', 'cm', 'suggested']
      ]);
      expect(placed.problems[0].fix?.label).toBe('cm (the only allowed value)');
    });

    it('is not offered when the field allows more than one value', () => {
      expect(placed.problems.filter((p) => p.at?.column === 'host_life_stage').map((p) => p.fix)).toEqual([undefined, undefined]);
    });

    it("gives way to the assistant's suggestion, and needs a list to come from", () => {
      const r = review([
        { ...notAllowed('a', 'host_height_units', 'not provided', ['cm']), suggestions: [{ value: 'not applicable', label: 'n/a (llm)', rule: 'llm' }] },
        { ...issue('b', 'host_height_units', 'error', "'CM ' is not a number."), value: 'CM ' },
        notAllowed('c', 'host_height_units', 'not provided', [])
      ]);
      expect(placeReview(r, units, 'id').problems.map((p) => p.fix?.value)).toEqual(['not applicable', undefined, undefined]);
    });

    it('applies as one change per cell, leaving the cell already right alone', () => {
      const changes = withFixes(new Map(), placed.problems);
      expect([...changes].map(([k, c]) => [k, c.from, c.to])).toEqual([
        ['0:host_height_units', 'not provided', 'cm'],
        ['1:host_height_units', 'CM ', 'cm'],
        ['2:host_height_units', 'not provided', 'cm'],
        ['4:host_height_units', 'inches', 'cm']
      ]);
    });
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

  it('offers a rewrite of a filled cell as a must-fix, only for a field metameq rewrites and only where it changes the value', () => {
    const dated = [sample(1, { collection_date: '11/18/24', ph: '7' }), sample(2, { collection_date: '2024-11-19', ph: '7' })];
    const rewritten = [
      { sample_name: 'QB1', collection_date: '2024-11-18 00:00', ph: '7.0' },
      { sample_name: 'QB2', collection_date: '2024-11-19 00:00', ph: '7.0' }
    ];
    expect(extensionFixes(metameqInput(dated), rewritten, ['collection_date']).map((p) => [p.at?.row, p.at?.column, p.level, p.fix?.value])).toEqual([
      [0, 'collection_date', 'error', '2024-11-18 00:00']
    ]);
  });
});

describe("metameq's names for Qiita's columns", () => {
  // Qiita's spellings, with the mess a real study carries.
  const sheet = {
    names: ['QB1', 'QB2', 'QB3'],
    columns: ['geographic_location_latitude', 'host_sex', 'collection_timestamp', 'ph'],
    rows: [
      { geographic_location_latitude: '32.7', host_sex: 'female', collection_timestamp: '2020-01-01', ph: '7' },
      { geographic_location_latitude: 'abc', host_sex: 'Male ', collection_timestamp: 'yesterday', ph: '' },
      { geographic_location_latitude: '', host_sex: 'not provided', collection_timestamp: '', ph: 'x' }
    ]
  };
  const input = inputOf(sheet);
  const at = (p: { at?: { row: number; column: string } }) => (p.at ? `${p.at.row}:${p.at.column}` : '');

  it("hands metameq a copy of each column under metameq's name, and checks the sheet as it is", () => {
    expect(input.headers).toEqual([SAMPLE_NAME, 'geographic_location_latitude', 'host_sex', 'collection_timestamp', 'ph']);
    const [head, second] = input.tsv.split('\n').map((l) => l.split('\t'));
    expect(head.slice(5)).toEqual(['collection_date', 'latitude', 'sex']);
    expect(second.slice(5)).toEqual(['2020-01-01', '32.7', 'female']);
    expect(input.columnOf.get('latitude')).toBe('geographic_location_latitude');
    // Not on the sheet under any name: metameq's name stands.
    expect(input.columnOf.has('env_biome')).toBe(false);
  });

  it("places metameq's findings on the sheet's own column, once per cell and message", () => {
    const date = "'yesterday' is not a date.";
    const { problems } = placeReview(
      review([
        { ...issue('QB2', 'latitude', 'error', "'abc' is not a number."), value: 'abc' },
        { ...issue('QB2', 'sex', 'error', "'Male ' is not an allowed value."), value: 'Male ' },
        { ...issue('QB2', 'collection_date', 'error', date), value: 'yesterday' },
        { ...issue('QB2', 'collection_timestamp', 'error', date), value: 'yesterday' },
        issue('QB3', 'env_biome', 'error', 'Required.'),
        issue('QB1', 'ph', 'error', 'not a number')
      ]),
      input,
      'id'
    );
    expect(problems.map((p) => [at(p), p.message])).toEqual([
      ['1:geographic_location_latitude', "'abc' is not a number."],
      ['1:host_sex', "'Male ' is not an allowed value."],
      ['1:collection_timestamp', date],
      ['0:ph', 'not a number'],
      ['', 'env_biome: required, missing from 1 sample']
    ]);
  });

  it("fills an empty cell once, on the sheet's column, whichever name metameq filled it under", () => {
    const extended = [
      { sample_name: 'QB1', geographic_location_latitude: '32.7', latitude: 32.7, sex: 'female', env_biome: 'not applicable' },
      { sample_name: 'QB2', geographic_location_latitude: 'abc', latitude: 'abc', sex: 'Male ', env_biome: 'not applicable' },
      { sample_name: 'QB3', geographic_location_latitude: null, latitude: 'not applicable', collection_date: 'not applicable', collection_timestamp: 'not applicable', env_biome: 'not applicable' }
    ];
    expect(extensionFixes(input, extended).map((p) => [at(p), p.fix?.value])).toEqual([
      ['0:env_biome', 'not applicable'],
      ['1:env_biome', 'not applicable'],
      ['2:geographic_location_latitude', 'not applicable'],
      ['2:collection_timestamp', 'not applicable'],
      ['2:env_biome', 'not applicable']
    ]);
  });

  it("reads a column already under metameq's name as itself", () => {
    const legacy = inputOf({ names: ['a'], columns: ['sex', 'host_sex', 'latitude'], rows: [{ sex: 'female', host_sex: 'F', latitude: '1' }] });
    expect(legacy.tsv.split('\n')[0].split('\t')).toEqual([SAMPLE_NAME, 'sex', 'host_sex', 'latitude']);
    expect(legacy.columnOf.has('sex')).toBe(false);
    const { problems } = placeReview(review([{ ...issue('a', 'sex', 'error', 'bad'), value: 'female' }]), legacy, 'id');
    expect(problems.map(at)).toEqual(['0:sex']);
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
