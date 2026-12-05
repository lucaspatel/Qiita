import { describe, expect, it } from 'vitest';
import type { MetaField } from './api';
import { colorBy, defaultColorVar, fieldValue, MISSING_COLOR, natural, shapeBy, SHAPES } from './colorBy';

const field = (value: unknown): MetaField => ({ display_name: 'f', description: null, data_type: 'text', value }) as MetaField;

describe('fieldValue', () => {
  it('reads a scalar as trimmed text, and a blank or absent one as missing', () => {
    expect(fieldValue(field(' gut '))).toBe('gut');
    expect(fieldValue(field(true))).toBe('true');
    expect(fieldValue(field('  '))).toBeNull();
    expect(fieldValue(field(null))).toBeNull();
    expect(fieldValue(undefined)).toBeNull();
  });

  it('reads a missing-value marker as missing and a term by its label, else its id', () => {
    expect(fieldValue(field({ kind: 'missing_reason', reason: 'not collected' }))).toBeNull();
    expect(fieldValue(field({ kind: 'terminology_term', term_id: 'UBERON:1', label: 'feces' }))).toBe('feces');
    expect(fieldValue(field({ kind: 'terminology_term', term_id: 'UBERON:1' }))).toBe('UBERON:1');
  });
});

describe('natural', () => {
  it('orders numbers inside text by value, ignoring case', () => {
    expect(['s10', 'S2', 's1'].sort(natural)).toEqual(['s1', 'S2', 's10']);
  });
});

describe('colorBy', () => {
  it('gives each category its own color, in alphanumeric order, and groups samples by it', () => {
    const c = colorBy({ a: 'gut', b: 'skin', c: 'gut' });
    expect(c.kind).toBe('categorical');
    expect(c.legend.map((e) => [e.label, e.n])).toEqual([
      ['gut', 2],
      ['skin', 1]
    ]);
    expect(c.colorOf.a).toBe(c.colorOf.c);
    expect(c.colorOf.a).not.toBe(c.colorOf.b);
    expect(c.groups).toEqual({ a: 'gut', b: 'skin', c: 'gut' });
  });

  it('greys out missing values and counts them last in the legend', () => {
    const c = colorBy({ a: 'gut', b: null, c: null });
    expect(c.colorOf.b).toBe(MISSING_COLOR);
    expect(c.legend.at(-1)).toEqual({ label: 'missing', color: MISSING_COLOR, n: 2 });
  });

  it('orders a few numeric values by value, not as text', () => {
    expect(colorBy({ a: '10', b: '9', c: '100' }).legend.map((e) => e.label)).toEqual(['9', '10', '100']);
  });

  it('bins a many-valued number into ranges, with no PERMANOVA grouping', () => {
    const values = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`s${i}`, String(i)]));
    const c = colorBy(values);
    expect(c.kind).toBe('continuous');
    expect(c.groups).toBeNull();
    expect(c.legend).toHaveLength(6);
    expect(c.legend.reduce((n, e) => n + e.n, 0)).toBe(30);
  });

  it('puts a number on the gradient by value, ends labeled, and keeps few-valued groups testable', () => {
    const c = colorBy({ a: '0', b: '5', c: '10' }, { continuous: true });
    expect(c.kind).toBe('continuous');
    expect(c.gradient).toEqual({ min: '0', max: '10' });
    expect(c.colorOf.a).toBe('rgb(68,1,84)');
    expect(c.colorOf.c).toBe('rgb(253,231,37)');
    expect(c.groups).toEqual({ a: '0', b: '5', c: '10' });
  });

  it('puts text on the gradient by rank, with a legend entry per value', () => {
    const c = colorBy({ a: 'low', b: 'high', c: null }, { continuous: true });
    expect(c.legend.map((e) => e.label)).toEqual(['high', 'low', 'missing']);
    expect(c.colorOf.c).toBe(MISSING_COLOR);
  });

  it('colors a single value without dividing by zero', () => {
    const c = colorBy({ a: '7', b: '7' }, { continuous: true });
    expect(c.colorOf.a).toMatch(/^rgb\(\d+,\d+,\d+\)$/);
  });

  it('colors nothing but missing when every value is missing', () => {
    const c = colorBy({ a: null }, { continuous: true });
    expect(c.kind).toBe('categorical');
    expect(c.legend).toEqual([{ label: 'missing', color: MISSING_COLOR, n: 1 }]);
  });
});

describe('shapeBy', () => {
  it('gives each category a shape in alphanumeric order, and missing its own', () => {
    const s = shapeBy({ a: 'b', b: 'a', c: null });
    expect(s.symbolOf).toEqual({ a: SHAPES[1].symbol, b: SHAPES[0].symbol, c: 'wye' });
    expect(s.legend.map((e) => e.label)).toEqual(['a', 'b', 'missing']);
    expect(s.repeats).toBe(false);
  });

  it('says when there are more categories than shapes', () => {
    const values = Object.fromEntries(Array.from({ length: SHAPES.length + 1 }, (_, i) => [`s${i}`, `v${i}`]));
    expect(shapeBy(values).repeats).toBe(true);
  });
});

describe('defaultColorVar', () => {
  const meta = (rows: Record<string, unknown>[]) =>
    Object.fromEntries(rows.map((r, i) => [`s${i}`, Object.fromEntries(Object.entries(r).map(([k, v]) => [k, field(v)]))]));
  it('prefers qiita_sample_type, but skips a variable with one value or one per sample', () => {
    const m = meta([
      { id: 'a', qiita_sample_type: 'feces', site: 'x' },
      { id: 'b', qiita_sample_type: 'feces', site: 'y' },
      { id: 'c', qiita_sample_type: null, site: 'x' }
    ]);
    expect(defaultColorVar(m, ['id', 'qiita_sample_type', 'site'])).toBe('site');
    const typed = meta([{ id: 'a', qiita_sample_type: 'feces' }, { id: 'b', qiita_sample_type: 'saliva' }, { id: 'c', qiita_sample_type: 'feces' }]);
    expect(defaultColorVar(typed, ['id', 'qiita_sample_type'])).toBe('qiita_sample_type');
    expect(defaultColorVar(meta([{ id: 'a' }, { id: 'b' }]), ['id'])).toBe('id');
    expect(defaultColorVar({}, [])).toBe('');
  });
});
