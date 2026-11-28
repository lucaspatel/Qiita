import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { toTsv, type GridColumn, type Row } from '$lib/table/model';
import { describeLoad, diffLoaded } from './load';

const KEY = 'id';
const columns: GridColumn[] = [{ name: KEY, locked: 'from the pool' }, { name: 'a' }, { name: 'b' }];
const cell = fc.string({ unit: fc.constantFrom('x', '0', ' ', '"', '=', '+', '-', '@', 'é'), maxLength: 5 });
// Keys as a person types them: a stray space at either end included.
const key = fc.stringMatching(/^ ?[A-Za-z0-9.]{1,6} ?$/);
const sheet = fc
  .uniqueArray(key, { minLength: 1, maxLength: 6, selector: (k) => k.trim() })
  .chain((keys) => fc.tuple(...keys.map((k) => fc.record({ a: cell, b: cell }).map((r): Row => ({ [KEY]: k, ...r })))));

describe('loading a prep file, for any sheet', () => {
  it('the file just downloaded changes nothing and skips no row', () => {
    fc.assert(
      fc.property(sheet, (rows) => {
        const r = diffLoaded(rows, toTsv({ columns, rows }), columns, KEY);
        expect(r.edits).toEqual([]);
        expect([r.refused, r.unmatched, r.duplicated, r.unkeyed, r.ragged, r.lockedDiffers]).toEqual([undefined, [], [], 0, [], []]);
      })
    );
  });

  it('a file with one cell corrected changes exactly that cell', () => {
    fc.assert(
      fc.property(sheet, fc.nat(), fc.constantFrom('a', 'b'), cell, (rows, n, column, value) => {
        const i = n % rows.length;
        fc.pre(rows[i][column] !== value);
        const edited = rows.map((r, j) => (j === i ? { ...r, [column]: value } : r));
        expect(diffLoaded(rows, toTsv({ columns, rows: edited }), columns, KEY).edits).toEqual([{ row: i, column, value }]);
      })
    );
  });

  it('a cell holding a tab or line break, once written, still loads back into its own row', () => {
    const rows: Row[] = [{ id: 'S1', a: 'two\nlines', b: 'tab\there' }, { id: 'S2', a: 'x', b: 'y' }];
    const r = diffLoaded(rows, toTsv({ columns, rows }), columns, KEY);
    expect(r.ragged).toEqual([]);
    expect(r.edits).toEqual([
      { row: 0, column: 'a', value: 'two lines' },
      { row: 0, column: 'b', value: 'tab here' }
    ]);
  });

  it('never throws on any file content: a file it cannot match is refused', () => {
    const unit = fc.constantFrom('id', 'a', 'x', ' ', '\t', '\n', '\r', '"', '=', '﻿');
    fc.assert(
      fc.property(fc.string({ unit, maxLength: 50 }), (text) => {
        const r = diffLoaded([{ id: 'x', a: '', b: '' }], text, columns, KEY);
        if (r.refused) expect(r.edits).toEqual([]);
        expect(typeof describeLoad('f.tsv', r)).toBe('string');
      })
    );
  });

  it('a value starting with = loads as text, as typed', () => {
    const rows: Row[] = [{ id: 'S1', a: '', b: '' }];
    const r = diffLoaded(rows, 'id\ta\tb\nS1\t=1+1\t@x', columns, KEY);
    expect(r.edits).toEqual([
      { row: 0, column: 'a', value: '=1+1' },
      { row: 0, column: 'b', value: '@x' }
    ]);
  });
});
