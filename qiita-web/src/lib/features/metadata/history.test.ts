import { describe, expect, it } from 'vitest';
import type { Problem } from '$lib/table/model';
import { SheetHistory, touched } from './history';
import { withEdits, withFixes, type Changes, type Sheet } from './validate';

const sheet: Sheet = { names: ['a', 'b', 'c'], columns: ['ph', 'age'], rows: [{ ph: 'x', age: 'old' }, { ph: 'x', age: '3' }, { ph: '7', age: '4' }] };
const edit = (c: Changes, row: number, column: string, value: string) => withEdits(sheet, c, [{ row, column, value }]);
const fix = (row: number): Problem => ({ level: 'error', message: 'bad', at: { row, column: 'ph', value: 'x' }, fix: { value: '7', label: '7', source: 'suggested' } });
const shown = (c: Changes) => Object.fromEntries([...c].map(([k, v]) => [k, v.to]));

describe('SheetHistory', () => {
  it('undoes and redoes one action at a time, an Apply to N as one', () => {
    const h = new SheetHistory();
    h.record(edit(h.now, 0, 'age', '71'));
    expect(h.record(withFixes(h.now, [fix(0), fix(1)])).sort()).toEqual(['0:ph', '1:ph']);
    expect(shown(h.now)).toEqual({ '0:age': '71', '0:ph': '7', '1:ph': '7' });

    expect(h.undo()!.sort()).toEqual(['0:ph', '1:ph']);
    expect(shown(h.now)).toEqual({ '0:age': '71' });
    expect(h.undo()).toEqual(['0:age']);
    expect(h.now.size).toBe(0);
    expect(h.canUndo).toBe(false);
    expect(h.undo()).toBeUndefined();

    h.redo();
    expect(shown(h.now)).toEqual({ '0:age': '71' });
    expect(h.canRedo).toBe(true);
  });

  it('a new action clears redo', () => {
    const h = new SheetHistory();
    h.record(edit(h.now, 0, 'age', '71'));
    h.undo();
    h.record(edit(h.now, 1, 'age', '5'));
    expect(h.canRedo).toBe(false);
    expect(h.redo()).toBeUndefined();
    expect(shown(h.now)).toEqual({ '1:age': '5' });
  });

  it('typing back the stored value removes the change, as its own step', () => {
    const h = new SheetHistory();
    h.record(edit(h.now, 0, 'age', '71'));
    expect(h.record(edit(h.now, 0, 'age', 'old'))).toEqual(['0:age']);
    expect(h.now.size).toBe(0);
    h.undo();
    expect(shown(h.now)).toEqual({ '0:age': '71' });
  });

  it('an action that changes nothing is not a step', () => {
    const h = new SheetHistory();
    h.record(edit(h.now, 0, 'age', '71'));
    expect(h.record(edit(h.now, 0, 'age', '71'))).toEqual([]);
    h.undo();
    expect(h.canUndo).toBe(false);
  });

  it('revert all is one step back to nothing, and undoable', () => {
    const h = new SheetHistory();
    h.record(edit(h.now, 0, 'age', '71'));
    h.record(withFixes(h.now, [fix(0), fix(1)]));
    h.record(new Map());
    expect(h.now.size).toBe(0);
    h.undo();
    expect(h.now.size).toBe(3);
  });

  it('a save that wrote everything starts history over, on the changes it was handed', () => {
    const h = new SheetHistory();
    h.record(edit(h.now, 0, 'age', '71'));
    const none: Changes = new Map();
    h.commit(none);
    expect([h.canUndo, h.canRedo]).toEqual([false, false]);
    expect(h.now).toBe(none);
  });

  it('a partial save keeps what is unsaved undoable, and forgets what was written', () => {
    const h = new SheetHistory();
    h.record(edit(h.now, 0, 'age', '71'));
    h.record(edit(h.now, 1, 'age', '5'));
    h.record(edit(h.now, 0, 'ph', '7'));
    // Row 0 was written; row 1 was refused.
    const left: Changes = new Map([['1:age', h.now.get('1:age')!]]);
    h.commit(left);
    expect(h.now).toBe(left);
    expect(h.undo()).toEqual(['1:age']);
    expect(h.now.size).toBe(0);
    expect(h.canUndo).toBe(false);
    h.redo();
    expect(shown(h.now)).toEqual({ '1:age': '5' });
  });

  it('keeps at most its limit of steps', () => {
    const h = new SheetHistory(new Map(), 2);
    for (const v of ['1', '2', '3']) h.record(edit(h.now, 0, 'age', v));
    h.undo();
    h.undo();
    expect(h.canUndo).toBe(false);
    expect(shown(h.now)).toEqual({ '0:age': '1' });
  });
});

describe('touched', () => {
  it('names cells added, removed, and changed', () => {
    const a: Changes = new Map([
      ['0:ph', { from: 'x', to: '7', why: 'Edited' }],
      ['1:ph', { from: 'x', to: '7', why: 'Edited' }]
    ]);
    const b: Changes = new Map([
      ['0:ph', { from: 'x', to: '6', why: 'Edited' }],
      ['1:ph', a.get('1:ph')!],
      ['2:ph', { from: '7', to: '8', why: 'Edited' }]
    ]);
    expect(touched(a, b).sort()).toEqual(['0:ph', '2:ph']);
  });
});
