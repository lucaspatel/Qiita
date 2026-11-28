// Edits to an editable grid's rows and columns, as pure functions: each returns new
// arrays and leaves its input alone, so an undo is just the previous arrays.
import type { Row } from '$lib/table/model';

/** The part of a column these edits read and write. */
type Named = { name: string; label?: string };

/** A rectangle of display positions, both corners inclusive. */
export type Rect = { r0: number; c0: number; r1: number; c1: number };

export const rectH = (r: Rect) => r.r1 - r.r0 + 1;
export const rectW = (r: Rect) => r.c1 - r.c0 + 1;

/** One cell to write, by row index in `rows` and column name. */
export type Write = { row: number; column: string; value: string };

/** `rows` with `writes` applied. Only the rows written are copied; a write to a row past
 *  the end is dropped. */
export function applyWrites(rows: Row[], writes: Write[]): Row[] {
  if (!writes.length) return rows;
  const out = rows.slice();
  const copied = new Set<number>();
  for (const w of writes) {
    if (w.row < 0 || w.row >= out.length) continue;
    if (!copied.has(w.row)) {
      out[w.row] = { ...out[w.row] };
      copied.add(w.row);
    }
    out[w.row][w.column] = w.value;
  }
  return out;
}

/** Repeat `block` to fill `h` × `w`, with the block's top-left at (offR, offC) of the
 *  target. A fill dragged up or left starts mid-block, so the pattern still lines up with
 *  the source it came from. */
export function tile(block: string[][], h: number, w: number, offR = 0, offC = 0): string[][] {
  const bh = block.length;
  const mod = (n: number, m: number) => ((n % m) + m) % m;
  return Array.from({ length: h }, (_, r) => {
    const src = block[mod(r + offR, bh)];
    const bw = src.length;
    return Array.from({ length: w }, (_, c) => src[mod(c + offC, bw)] ?? '');
  });
}

/** What a paste writes, from the selection's top-left. One value fills the whole
 *  selection; a block whose size divides the selection repeats to fill it; any other
 *  block is written once, at its own size. */
export function pasteBlock(clip: string[][], sel: Rect): string[][] {
  const ch = clip.length;
  const cw = Math.max(...clip.map((r) => r.length));
  const padded = clip.map((r) => Array.from({ length: cw }, (_, i) => r[i] ?? ''));
  const h = rectH(sel);
  const w = rectW(sel);
  if (h % ch === 0 && w % cw === 0) return tile(padded, h, w);
  return padded;
}

/** The rectangle a fill drag covers: the source stretched to reach `to`, along both
 *  axes at once, so a diagonal drag fills the whole block. Null while `to` is inside
 *  the source. */
export function fillTarget(src: Rect, to: { r: number; c: number }): Rect | null {
  const t = { r0: Math.min(src.r0, to.r), c0: Math.min(src.c0, to.c), r1: Math.max(src.r1, to.r), c1: Math.max(src.c1, to.c) };
  return t.r0 === src.r0 && t.c0 === src.c0 && t.r1 === src.r1 && t.c1 === src.c1 ? null : t;
}

const blankRow = (columns: Named[]): Row => Object.fromEntries(columns.map((c) => [c.name, '']));

/** `n` blank rows inserted before index `at`. */
export function insertRows(rows: Row[], columns: Named[], at: number, n = 1): Row[] {
  const add = Array.from({ length: n }, () => blankRow(columns));
  return [...rows.slice(0, at), ...add, ...rows.slice(at)];
}

/** `rows` without the rows at `indexes`. */
export function deleteRows(rows: Row[], indexes: Iterable<number>): Row[] {
  const drop = new Set(indexes);
  return rows.filter((_, i) => !drop.has(i));
}

/** A column name not yet used: `base`, else `base_2`, `base_3`, … */
export function freshName(columns: Named[], base = 'new_column'): string {
  const used = new Set(columns.map((c) => c.name));
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}_${i}`)) return `${base}_${i}`;
}

/** A blank column inserted before index `at`. */
export function insertColumn<C extends Named>(
  columns: C[],
  rows: Row[],
  at: number,
  name = freshName(columns)
): { columns: C[]; rows: Row[] } {
  const col = { name } as C;
  return {
    columns: [...columns.slice(0, at), col, ...columns.slice(at)],
    rows: rows.map((r) => ({ ...r, [name]: '' }))
  };
}

/** The columns named in `names` removed, from the header and from every row. */
export function deleteColumns<C extends Named>(columns: C[], rows: Row[], names: Iterable<string>): { columns: C[]; rows: Row[] } {
  const drop = new Set(names);
  return {
    columns: columns.filter((c) => !drop.has(c.name)),
    rows: rows.map((r) => {
      const out = { ...r };
      for (const n of drop) delete out[n];
      return out;
    })
  };
}

/** Why `to` can't be a new name for `from`, or null when it can. */
export function renameProblem(columns: Named[], from: string, to: string): string | null {
  const t = to.trim();
  if (!t) return 'A column needs a name.';
  if (t !== from && columns.some((c) => c.name === t)) return `There is already a column named ${t}.`;
  return null;
}

/** Column `from` renamed to `to`, in the header and in every row. Its label is dropped,
 *  so the header shows the new name. */
export function renameColumn<C extends Named>(columns: C[], rows: Row[], from: string, to: string): { columns: C[]; rows: Row[] } {
  const t = to.trim();
  return {
    columns: columns.map((c) => (c.name === from ? { ...c, name: t, label: undefined } : c)),
    rows: rows.map((r) => {
      const { [from]: v, ...rest } = r;
      return { ...rest, [t]: v ?? '' };
    })
  };
}

/** Undo and redo over whole snapshots. A snapshot shares every row it didn't change
 *  with the one before it, so keeping many is cheap. */
export class History<T> {
  private past: T[] = [];
  private future: T[] = [];
  constructor(private readonly limit = 200) {}

  /** Record `before`, the state an edit is about to replace. */
  push(before: T) {
    this.past.push(before);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }
  /** The state to go back to from `now`, or undefined when there is none. */
  undo(now: T): T | undefined {
    const prev = this.past.pop();
    if (prev !== undefined) this.future.push(now);
    return prev;
  }
  redo(now: T): T | undefined {
    const next = this.future.pop();
    if (next !== undefined) this.past.push(now);
    return next;
  }
  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
  clear() {
    this.past = [];
    this.future = [];
  }
}
