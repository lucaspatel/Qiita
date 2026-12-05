import { describe, expect, it } from 'vitest';
import { ctx } from './fixture';
import { assertNoIdentifiers, MAX_VALUES, profile, sendable, sendableValues, shape, shapes } from './profile';

describe('profile', () => {
  const c = ctx();

  it('guesses each column\'s kind, and flags PII by name and by value pattern', () => {
    expect(profile(c, 'sex')).toMatchObject({ kind: 'categorical', filled: 5, distinct: 5, pii: [] });
    expect(profile(c, 'phone').pii).toEqual(['name', 'phone-like']);
    expect(profile(c, 'when').kind).toBe('date');
    expect(profile(c, 'tube').kind).toBe('categorical');
  });

  it('sends no value of a PII-looking, identifier or free-text column', () => {
    expect(sendable(profile(c, 'phone'))).toBe(false);
    const free = ctx(null, Array.from({ length: 30 }, (_, i) => ({ notes: `note number ${i} here` })), Array.from({ length: 30 }, (_, i) => `s${i}`));
    expect(profile(free, 'notes').kind).toBe('free text');
    expect(sendableValues(free, profile(free, 'notes'))).toEqual([]);
    const ids = ctx(null, [{ subject_id: 'a' }, { subject_id: 'b' }], ['x', 'y']);
    expect(profile(ids, 'subject_id').kind).toBe('identifier');
    expect(sendableValues(ids, profile(ids, 'subject_id'))).toEqual([]);
  });

  it('withholds a person-ish column, and any column the context names', () => {
    const who = ctx(null, [{ participant: 'JD', diet: 'vegan' }, { participant: 'AB', diet: 'keto' }], ['x', 'y']);
    expect(profile(who, 'participant')).toMatchObject({ pii: [], withheld: true });
    expect(sendableValues(who, profile(who, 'participant'))).toEqual([]);
    const gated = { ...who, withheld: new Set(['diet']) };
    expect(sendableValues(gated, profile(gated, 'diet'))).toEqual([]);
  });

  it('never sends a value that is a sample name, even in an ordinary column', () => {
    const values = sendableValues(c, profile(c, 'diet')).map((v) => v.value);
    expect(values).not.toContain('gut.1');
    expect(values).toEqual(expect.arrayContaining(['vegan', 'n/a', 'unknwn', 'omnivore']));
  });

  it('caps a column at MAX_VALUES, the most frequent and a stable spread of the rest', () => {
    const rows = Array.from({ length: 200 }, (_, i) => ({ site: `site${i % 100}` }));
    const big = ctx(null, rows, rows.map((_, i) => `s${i}`));
    const a = sendableValues(big, profile(big, 'site'));
    expect(a).toHaveLength(MAX_VALUES);
    expect(sendableValues(big, profile(big, 'site'))).toEqual(a);
  });

  it('describes values by their shapes', () => {
    expect(shape('(858) 534-2230')).toBe('(999) 999-9999');
    expect(shape('Jäne Doe')).toBe('aaaa aaa');
    expect(shapes(profile(c, 'phone'))).toEqual(['(999) 999-9999', '999-999-9999']);
  });
});

describe('assertNoIdentifiers', () => {
  const ids = new Set(['gut.1']);
  it('throws on a sample name anywhere, key or value, however deep', () => {
    expect(() => assertNoIdentifiers({ a: [{ b: 'gut.1' }] }, ids)).toThrow(/sample identifier/);
    expect(() => assertNoIdentifiers({ 'gut.1': 1 }, ids)).toThrow();
    expect(() => assertNoIdentifiers({ a: [' gut.1 '] }, ids)).toThrow();
  });
  it('passes a payload without one', () => {
    expect(() => assertNoIdentifiers({ a: ['gut.10', 'gut', 1, null] }, ids)).not.toThrow();
  });
});
