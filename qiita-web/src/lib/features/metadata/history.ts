// The metadata sheet's undo history: one step per user action (an edit, a paste or fill,
// an Apply, an Apply to N, Fill defaults, Revert all), each a whole `Changes` map. A map
// shares every change it didn't touch with the one before it, so keeping many is cheap.
// The grid keeps no history of its own on this sheet: ⌘Z lands here.

import type { Change, Changes } from './validate';

const same = (a: Change | undefined, b: Change | undefined) =>
  a === b || (!!a && !!b && a.from === b.from && a.to === b.to && a.why === b.why);

/** The cells whose change differs between `a` and `b`: what a step touched. */
export function touched(a: Changes, b: Changes): string[] {
  const out = [...a.keys()].filter((k) => !same(a.get(k), b.get(k)));
  for (const k of b.keys()) if (!a.has(k)) out.push(k);
  return out;
}

export class SheetHistory {
  private past: Changes[] = [];
  private future: Changes[] = [];
  /** The changes as of the last step: what the sheet shows. */
  now: Changes;

  constructor(now: Changes = new Map(), private readonly limit = 200) {
    this.now = now;
  }

  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }

  /** Take `next` as one step, clearing redo. A step that changes nothing is not one. */
  record(next: Changes): string[] {
    const cells = touched(this.now, next);
    if (!cells.length) return cells;
    this.past.push(this.now);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
    this.now = next;
    return cells;
  }

  /** Step back, returning the cells that changed, or undefined with nothing to undo. */
  undo(): string[] | undefined {
    const prev = this.past.pop();
    if (!prev) return undefined;
    this.future.push(this.now);
    return this.move(prev);
  }
  redo(): string[] | undefined {
    const next = this.future.pop();
    if (!next) return undefined;
    this.past.push(this.now);
    return this.move(next);
  }
  private move(to: Changes): string[] {
    const cells = touched(this.now, to);
    this.now = to;
    return cells;
  }

  /** The changes were replaced from outside: a save wrote some, or the sheet started
   *  over. With none left, history starts over. Otherwise the cells that left the changes
   *  were written: every step forgets them, and steps left the same as their neighbour
   *  fold into it, so what is still unsaved stays undoable. */
  commit(next: Changes) {
    if (!next.size) return this.reset(next);
    const written = new Set([...this.now.keys()].filter((k) => !next.has(k)));
    const drop = (m: Changes): Changes => (written.size ? new Map([...m].filter(([k]) => !written.has(k))) : m);
    const fold = (steps: Changes[], edge: Changes): Changes[] => {
      const out: Changes[] = [];
      for (const s of steps.map(drop)) if (!out.length || touched(out.at(-1)!, s).length) out.push(s);
      while (out.length && !touched(out.at(-1)!, edge).length) out.pop();
      return out;
    };
    this.past = fold(this.past, next);
    this.future = fold(this.future, next);
    this.now = next;
  }

  reset(now: Changes = new Map()) {
    this.past = [];
    this.future = [];
    this.now = now;
  }
}
