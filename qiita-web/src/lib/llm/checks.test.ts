import { describe, expect, it } from 'vitest';
import { absentFields, CHECKS, metameqTargets, missing, overlap, pii, renamed, synonyms, units, vocab } from './checks';
import { ctx, REVIEW, SECRETS } from './fixture';
import { columnsOf } from './profile';
import type { ColumnCheck, LlmCheck } from './runner';
import { validate } from './schema';

const c = ctx(REVIEW);
const dropped: string[] = [];
const drop = (why: string) => dropped.push(why);
/** Each column check's payloads over the sheet, by column. */
const payloads = (check: ColumnCheck): Record<string, { column: string; values: { value: string }[] }> =>
  Object.fromEntries(columnsOf(c).flatMap((col) => (check.payload(c, col) ? [[col, check.payload(c, col)]] : []))) as Record<
    string,
    { column: string; values: { value: string }[] }
  >;
const sentBy = (check: LlmCheck) => (check.scope === 'table' ? [check.payload(c)] : Object.values(payloads(check)));
const ai = (confidence = 0.9, reason = 'r') => ({ confidence, reason });

describe('every check', () => {
  it.each(CHECKS.map((k) => [k.id, k]))('%s sends no sample name, no PII value and no row', (_, check) => {
    const json = JSON.stringify(sentBy(check));
    for (const secret of SECRETS) expect(json).not.toContain(JSON.stringify(secret));
    expect(json).not.toContain('sample_name');
  });

  it.each(CHECKS.map((k) => [k.id, k]))('%s declares a schema the validator accepts', (_, check) => {
    expect(() => validate(check.answer, {})).not.toThrow();
  });
});

describe('vocab', () => {
  it("sends metameq's refused values with the vocabulary, or asks for a number", () => {
    expect(payloads(vocab as ColumnCheck)).toEqual({
      host: { column: 'host', values: ['Humen'], allowed: ['human', 'mouse', 'sterile water blank'] },
      age: { column: 'age', values: ['forty-one'], want: 'number' }
    });
  });

  it('places a fix on each refused cell, and drops terms outside the vocabulary', () => {
    const p = vocab.payload(c, 'host')!;
    dropped.length = 0;
    const out = vocab.map(c, 'host', { mappings: [{ value: 'Humen', suggestion: 'human', ...ai() }, { value: 'Humen', suggestion: 'Homo', ...ai() }] }, p, drop);
    expect(out).toEqual([
      expect.objectContaining({ at: { row: 1, column: 'host', label: 'gut.2', value: 'Humen' }, fix: { value: 'human', label: 'human (AI 90%)', source: 'llm' } })
    ]);
    expect(dropped).toEqual(["vocab: 'Homo' is not an allowed term"]);
  });

  it('keeps nothing unconfident, null, or not a number when a number was asked', () => {
    const p = vocab.payload(c, 'age')!;
    dropped.length = 0;
    const out = vocab.map(c, 'age', {
      mappings: [
        { value: 'forty-one', suggestion: '41', ...ai(0.3) },
        { value: 'forty-one', suggestion: null, ...ai() },
        { value: 'forty-one', suggestion: 'forty one', ...ai() }
      ]
    }, p, drop);
    expect(out).toEqual([]);
    expect(dropped).toEqual(["vocab: 'forty one' is not a number"]);
  });

  it('finds its targets in the review only', () => {
    expect(metameqTargets(null, null)).toEqual([]);
    expect(metameqTargets(REVIEW, null).map((t) => t.field)).toEqual(['age']);
  });
});

describe('missing', () => {
  it('sends the short non-numeric values of ordinary columns, never a null term already right', () => {
    const p = payloads(missing as ColumnCheck);
    expect(Object.keys(p).sort()).toEqual(['age', 'ctry', 'diet', 'host', 'sex']);
    expect(p.diet.values.map((v) => v.value).sort()).toEqual(['n/a', 'omnivore', 'unknwn', 'vegan']);
    expect(JSON.stringify(p)).not.toContain('"not applicable"');
  });

  it('maps a value meant as missing to its INSDC term on every cell holding it', () => {
    const p = missing.payload(c, 'diet')!;
    const out = missing.map(c, 'diet', { missing: [{ value: 'unknwn', term: 'not provided', ...ai(0.8) }] }, p, drop);
    expect(out).toEqual([expect.objectContaining({ message: 'means missing?', at: expect.objectContaining({ row: 2 }), fix: expect.objectContaining({ value: 'not provided' }) })]);
  });
});

describe('synonyms', () => {
  it('asks about categorical columns with something to group', () => {
    expect(synonyms.payload(c, 'sex')!.values).toHaveLength(5);
    expect(synonyms.payload(c, 'phone')).toBeNull();
    expect(synonyms.payload(c, 'tube')).toBeNull();
  });

  it('rewrites each variant to the kept spelling, an Apply to N for each run', () => {
    const p = synonyms.payload(c, 'sex')!;
    dropped.length = 0;
    const out = synonyms.map(c, 'sex', { groups: [{ canonical: 'female', variants: ['F', 'female', 'Female', 'Woman'], ...ai() }] }, p, drop);
    expect(out.map((x) => [x.at!.value, x.fix!.value])).toEqual([
      ['F', 'female'],
      ['Female', 'female']
    ]);
    expect(dropped).toEqual(["synonyms: 'Woman' was not asked about"]);
  });
});

describe('units', () => {
  it('asks only about measurement columns with mixed units', () => {
    expect(Object.keys(payloads(units as ColumnCheck))).toEqual(['age']);
    const mixed = ctx(null, [{ weight: '70 kg' }, { weight: '68kg' }, { weight: '150 lb' }, { weight: '72' }], ['a', 'b', 'c', 'd']);
    expect(units.payload(mixed, 'weight')!.values.map((v) => v.value)).toEqual(['150 lb', '68kg', '70 kg', '72']);
    expect(units.payload(ctx(null, [{ weight: '70' }, { weight: '68' }], ['a', 'b']), 'weight')).toBeNull();
  });

  it('converts to bare numbers, and drops a conversion that is not one', () => {
    const mixed = ctx(null, [{ weight: '70 kg' }, { weight: '150 lb' }], ['a', 'b']);
    const p = units.payload(mixed, 'weight')!;
    dropped.length = 0;
    const out = units.map(mixed, 'weight', { unit: 'kg', conversions: [{ value: '150 lb', converted: '68.04', ...ai() }, { value: '70 kg', converted: '70 kg', ...ai() }, { value: '70 kg', converted: 'seventy', ...ai() }] }, p, drop);
    expect(out).toEqual([expect.objectContaining({ message: 'mixed units; as kg?', fix: expect.objectContaining({ value: '68.04' }) })]);
    expect(dropped).toEqual(["units: 'seventy' is not a number"]);
  });
});

describe('pii', () => {
  it('sends each column by its shapes, never its values', () => {
    const p = pii.payload(c)!;
    expect(p.columns.find((x) => x.column === 'notes')).toEqual({
      column: 'notes',
      kind: 'free text',
      filled: 4,
      distinct: 4,
      shapes: ['aaaa', 'aaaa aaa, aaaa aa aaaa', 'aaaa aaaaa', 'aaaaaaaaa?'],
      patterns: []
    });
  });

  it('reports a column the plain check missed, once, and drops unknown columns', () => {
    dropped.length = 0;
    const out = pii.map(c, { columns: [{ column: 'notes', category: 'name', ...ai() }, { column: 'phone', category: 'contact', ...ai() }, { column: 'nope', category: 'other', ...ai() }] }, pii.payload(c)!, drop);
    expect(out).toEqual([{ level: 'warning', message: 'notes: may identify a person (name)', ai: { check: '', confidence: 0.9, reason: 'r' } }]);
    expect(dropped).toEqual(["pii: no column 'nope'"]);
  });
});

describe('overlap', () => {
  it('sends column names, kinds and a few sendable values', () => {
    const p = overlap.payload(c)!;
    expect(p.columns.find((x) => x.column === 'phone')).toEqual({ column: 'phone', kind: 'categorical', distinct: 2 });
    expect(p.columns.find((x) => x.column === 'sex')!.values).toHaveLength(5);
  });

  it('reports a set of columns, and drops a set naming one that is not there', () => {
    dropped.length = 0;
    const out = overlap.map(c, { pairs: [{ columns: ['sex', 'host'], relation: 'conflicting', ...ai() }, { columns: ['sex', 'gender'], relation: 'same', ...ai() }] }, overlap.payload(c)!, drop);
    expect(out.map((p) => p.message)).toEqual(['sex, host: values disagree?']);
    expect(dropped).toEqual(["overlap: no column 'gender'"]);
  });
});

describe('renamed', () => {
  it('asks only when metameq found a required field missing', () => {
    expect(absentFields(c)).toEqual(['collection_timestamp', 'geo_loc_name']);
    expect(renamed.payload(ctx())).toBeNull();
    expect(renamed.payload(c)!.missing).toEqual(['collection_timestamp', 'geo_loc_name']);
  });

  it("fills the required field from the column the model names, cell by cell", () => {
    const out = renamed.map(c, { matches: [{ required: 'geo_loc_name', column: 'ctry', ...ai(0.7) }, { required: 'host', column: 'ctry', ...ai() }] }, renamed.payload(c)!, drop);
    expect(out).toHaveLength(5);
    expect(out[3]).toMatchObject({ message: "required; in 'ctry'?", at: { row: 3, column: 'geo_loc_name', value: '' }, fix: { value: 'Mexico', source: 'llm' } });
  });
});
