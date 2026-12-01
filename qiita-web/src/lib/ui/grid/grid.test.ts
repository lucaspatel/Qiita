import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { parseClipboard, toClipboard } from './clipboard';
import {
  History,
  applyWrites,
  deleteColumns,
  deleteRows,
  fillTarget,
  freshName,
  insertColumn,
  insertRows,
  pasteBlock,
  renameColumn,
  renameProblem,
  tile
} from './ops';
import type { Row } from '$lib/table/model';

describe('clipboard', () => {
  it('reads what Excel writes, trailing newline and CRLF included', () => {
    expect(parseClipboard('a\tb\r\nc\td\r\n')).toEqual([
      ['a', 'b'],
      ['c', 'd']
    ]);
  });

  it('keeps a quoted cell with a tab, newline or quote in one cell', () => {
    expect(parseClipboard('"x\ty"\t"line1\nline2"\t"say ""hi"""')).toEqual([['x\ty', 'line1\nline2', 'say "hi"']]);
  });

  it('treats a quote that does not open a cell as literal', () => {
    expect(parseClipboard('5" pipe\tb')).toEqual([['5" pipe', 'b']]);
    expect(parseClipboard('"unclosed\tb')).toEqual([['"unclosed', 'b']]);
  });

  it('keeps empty cells and an empty final cell', () => {
    expect(parseClipboard('\t\nx\t')).toEqual([
      ['', ''],
      ['x', '']
    ]);
  });

  it('round-trips any block', () => {
    const cell = fc.string({ unit: fc.constantFrom('a', 'b', ' ', '\t', '\n', '"', 'é') });
    const block = fc
      .tuple(fc.integer({ min: 1, max: 4 }), fc.integer({ min: 1, max: 4 }))
      .chain(([h, w]) => fc.array(fc.array(cell, { minLength: w, maxLength: w }), { minLength: h, maxLength: h }));
    fc.assert(
      fc.property(block, (b) => {
        expect(parseClipboard(toClipboard(b))).toEqual(b);
      })
    );
  });
});

describe('fill and paste', () => {
  it('tiles a block, offset so an upward fill lines up with its source', () => {
    expect(tile([['a'], ['b']], 3, 1)).toEqual([['a'], ['b'], ['a']]);
    expect(tile([['a'], ['b']], 3, 1, -3)).toEqual([['b'], ['a'], ['b']]);
  });

  it('fills a selection with one pasted value', () => {
    expect(pasteBlock([['x']], { r0: 0, c0: 0, r1: 1, c1: 2 })).toEqual([
      ['x', 'x', 'x'],
      ['x', 'x', 'x']
    ]);
  });

  it('repeats a block that divides the selection, else writes it once', () => {
    expect(pasteBlock([['a', 'b']], { r0: 0, c0: 0, r1: 1, c1: 3 })).toEqual([
      ['a', 'b', 'a', 'b'],
      ['a', 'b', 'a', 'b']
    ]);
    expect(pasteBlock([['a', 'b', 'c']], { r0: 0, c0: 0, r1: 0, c1: 3 })).toEqual([['a', 'b', 'c']]);
  });

  it('pads ragged clipboard rows', () => {
    expect(pasteBlock([['a', 'b'], ['c']], { r0: 0, c0: 0, r1: 0, c1: 0 })).toEqual([
      ['a', 'b'],
      ['c', '']
    ]);
  });

  it('stretches a fill to the pointer, on both axes', () => {
    const src = { r0: 2, c0: 2, r1: 3, c1: 3 };
    expect(fillTarget(src, { r: 3, c: 3 })).toBeNull();
    expect(fillTarget(src, { r: 7, c: 3 })).toEqual({ r0: 2, c0: 2, r1: 7, c1: 3 });
    expect(fillTarget(src, { r: 0, c: 3 })).toEqual({ r0: 0, c0: 2, r1: 3, c1: 3 });
    expect(fillTarget(src, { r: 3, c: 9 })).toEqual({ r0: 2, c0: 2, r1: 3, c1: 9 });
    expect(fillTarget(src, { r: 7, c: 9 })).toEqual({ r0: 2, c0: 2, r1: 7, c1: 9 });
    expect(fillTarget(src, { r: 0, c: 0 })).toEqual({ r0: 0, c0: 0, r1: 3, c1: 3 });
  });

  it('tiles a diagonal fill so the source repeats both ways', () => {
    // A 1x2 source ['a','b'] filled to 2x4, starting at the source's top-left.
    expect(tile([['a', 'b']], 2, 4)).toEqual([
      ['a', 'b', 'a', 'b'],
      ['a', 'b', 'a', 'b']
    ]);
  });
});

describe('rows and columns', () => {
  const cols = [{ name: 'a' }, { name: 'b' }];
  const rows = [
    { a: '1', b: '2' },
    { a: '3', b: '4' }
  ];

  it('writes cells without touching rows it does not write', () => {
    const out = applyWrites(rows, [{ row: 1, column: 'b', value: 'x' }, { row: 9, column: 'a', value: 'y' }]);
    expect(out[1]).toEqual({ a: '3', b: 'x' });
    expect(out[0]).toBe(rows[0]);
    expect(rows[1].b).toBe('4');
  });

  it('inserts and deletes rows', () => {
    expect(insertRows(rows, cols, 1, 2)).toEqual([rows[0], { a: '', b: '' }, { a: '', b: '' }, rows[1]]);
    expect(deleteRows(rows, [0])).toEqual([rows[1]]);
  });

  it('inserts, renames and deletes columns in the header and every row', () => {
    const ins = insertColumn(cols, rows, 1);
    expect(ins.columns.map((c) => c.name)).toEqual(['a', 'new_column', 'b']);
    expect(ins.rows[0]).toEqual({ a: '1', new_column: '', b: '2' });
    expect(freshName(ins.columns)).toBe('new_column_2');

    const ren = renameColumn(ins.columns, ins.rows, 'new_column', 'c');
    expect(ren.columns.map((c) => c.name)).toEqual(['a', 'c', 'b']);
    expect(ren.rows[1]).toEqual({ a: '3', b: '4', c: '' });

    const del = deleteColumns(ren.columns, ren.rows, ['a', 'c']);
    expect(del.columns).toEqual([{ name: 'b' }]);
    expect(del.rows).toEqual([{ b: '2' }, { b: '4' }]);
  });

  it('refuses an empty or taken column name', () => {
    expect(renameProblem(cols, 'a', ' ')).toMatch(/needs a name/);
    expect(renameProblem(cols, 'a', 'b')).toMatch(/already/);
    expect(renameProblem(cols, 'a', 'a')).toBeNull();
  });
});

describe('History', () => {
  it('undoes and redoes, and a new edit drops the redo trail', () => {
    const h = new History<number>();
    h.push(1); // 1 -> 2
    h.push(2); // 2 -> 3
    expect(h.undo(3)).toBe(2);
    expect(h.undo(2)).toBe(1);
    expect(h.undo(1)).toBeUndefined();
    expect(h.redo(1)).toBe(2);
    h.push(2); // 2 -> 5
    expect(h.canRedo).toBe(false);
  });
});

describe('clipboard, for any block', () => {
  const unit = fc.constantFrom('a', ' ', '\t', '\n', '\r', '"', '=', '+', '-', '@', 'é', '😀');
  const cell = fc.string({ unit, maxLength: 6 });
  const ragged = fc.array(fc.array(cell, { minLength: 1, maxLength: 4 }), { minLength: 1, maxLength: 4 });
  // A lone CR is a line break to a spreadsheet; reading normalizes it, so it comes back as LF.
  const lf = (v: string) => v.replace(/\r\n?/g, '\n');

  it('any block, ragged rows included, survives copy and paste', () => {
    fc.assert(
      fc.property(ragged, (b) => {
        expect(parseClipboard(toClipboard(b))).toEqual(b.map((r) => r.map(lf)));
      })
    );
  });

  it('reading any clipboard text never throws and always gives at least one row', () => {
    fc.assert(
      fc.property(fc.string({ unit, maxLength: 40 }), (text) => {
        const rows = parseClipboard(text);
        expect(rows.length).toBeGreaterThan(0);
        for (const r of rows) expect(r.length).toBeGreaterThan(0);
      })
    );
  });

  it('a pasted value starting with = is text, never a formula', () => {
    expect(parseClipboard('=SUM(A1:A3)\t+1\n-2\t@cmd\n')).toEqual([
      ['=SUM(A1:A3)', '+1'],
      ['-2', '@cmd']
    ]);
    expect(toClipboard([['=1+1']])).toBe('=1+1\n');
  });
});

describe('grid edits, for any sheet', () => {
  const value = fc.string({ unit: fc.constantFrom('a', '1', ' ', '\t', '\n', '"', '=', 'é'), maxLength: 5 });
  const sheet = fc.uniqueArray(fc.stringMatching(/^[a-z]{1,4}$/), { minLength: 1, maxLength: 5 }).chain((names) =>
    fc.record({
      columns: fc.constant(names.map((name) => ({ name }))),
      rows: fc.array(fc.record(Object.fromEntries(names.map((n) => [n, value])) as Record<string, fc.Arbitrary<string>>), { maxLength: 6 })
    })
  );

  it('inserting rows and then deleting them gives back the original rows', () => {
    fc.assert(
      fc.property(sheet, fc.nat(), fc.integer({ min: 1, max: 3 }), ({ columns, rows }, a, n) => {
        const at = a % (rows.length + 1);
        const ins = insertRows(rows, columns, at, n);
        expect(ins).toHaveLength(rows.length + n);
        expect(deleteRows(ins, Array.from({ length: n }, (_, i) => at + i))).toEqual(rows);
      })
    );
  });

  it('inserting a column and then deleting it gives back the original sheet', () => {
    fc.assert(
      fc.property(sheet, fc.nat(), ({ columns, rows }, a) => {
        const at = a % (columns.length + 1);
        const ins = insertColumn(columns, rows, at);
        expect(deleteColumns(ins.columns, ins.rows, [ins.columns[at].name])).toEqual({ columns, rows });
      })
    );
  });

  it('renaming a column and renaming it back gives back the original sheet', () => {
    fc.assert(
      fc.property(sheet, fc.nat(), ({ columns, rows }, a) => {
        const from = columns[a % columns.length].name;
        const to = freshName(columns, 'renamed');
        const there = renameColumn(columns, rows, from, to);
        expect(renameColumn(there.columns, there.rows, to, from)).toEqual({ columns, rows });
      })
    );
  });

  it('undoing every edit, one at a time, returns the sheet it started from', () => {
    const edit = fc.oneof(
      fc.record({ kind: fc.constant('insertRow' as const), at: fc.nat() }),
      fc.record({ kind: fc.constant('deleteRow' as const), at: fc.nat() }),
      fc.record({ kind: fc.constant('write' as const), at: fc.nat(), value })
    );
    fc.assert(
      fc.property(sheet, fc.array(edit, { maxLength: 8 }), ({ columns, rows }, edits) => {
        const h = new History<Row[]>();
        let now = rows;
        for (const e of edits) {
          const before = now;
          if (e.kind === 'insertRow') now = insertRows(now, columns, e.at % (now.length + 1));
          else if (e.kind === 'deleteRow') now = deleteRows(now, [e.at % Math.max(1, now.length)]);
          else now = applyWrites(now, [{ row: e.at % Math.max(1, now.length), column: columns[0].name, value: e.value }]);
          h.push(before);
        }
        for (let prev = h.undo(now); prev !== undefined; prev = h.undo(now)) now = prev;
        expect(now).toEqual(rows);
        expect(now).toBe(rows);
      })
    );
  });

  it('writing cells never changes the rows it was given', () => {
    fc.assert(
      fc.property(sheet, fc.array(fc.tuple(fc.nat(), value), { maxLength: 6 }), ({ columns, rows }, ws) => {
        const copy = structuredClone(rows);
        applyWrites(
          rows,
          ws.map(([r, v]) => ({ row: r % (rows.length + 1), column: columns[0].name, value: v }))
        );
        expect(rows).toEqual(copy);
      })
    );
  });

  it('a fill copies only values from its source, lined up with it', () => {
    const block = fc
      .tuple(fc.integer({ min: 1, max: 3 }), fc.integer({ min: 1, max: 3 }))
      .chain(([h, w]) => fc.array(fc.array(value, { minLength: w, maxLength: w }), { minLength: h, maxLength: h }));
    fc.assert(
      fc.property(block, fc.integer({ min: 1, max: 7 }), fc.integer({ min: 1, max: 7 }), fc.integer({ min: -9, max: 9 }), fc.integer({ min: -9, max: 9 }), (b, h, w, oR, oC) => {
        const out = tile(b, h, w, oR, oC);
        const mod = (n: number, m: number) => ((n % m) + m) % m;
        expect(out).toHaveLength(h);
        out.forEach((row, r) => {
          expect(row).toHaveLength(w);
          row.forEach((v, c) => expect(v).toBe(b[mod(r + oR, b.length)][mod(c + oC, b[0].length)]));
        });
      })
    );
  });

  it('a paste writes every clipboard value and nothing else', () => {
    const clip = fc.array(fc.array(value, { minLength: 1, maxLength: 3 }), { minLength: 1, maxLength: 3 });
    fc.assert(
      fc.property(clip, fc.integer({ min: 0, max: 6 }), fc.integer({ min: 0, max: 6 }), (c, r1, c1) => {
        const out = pasteBlock(c, { r0: 0, c0: 0, r1, c1 });
        const allowed = new Set([...c.flat(), '']);
        for (const v of out.flat()) expect(allowed.has(v)).toBe(true);
        c.forEach((row, r) => row.forEach((v, k) => expect(out[r][k]).toBe(v)));
      })
    );
  });
});
