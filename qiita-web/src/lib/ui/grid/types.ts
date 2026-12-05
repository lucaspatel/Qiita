import type { Snippet } from 'svelte';

/** One column of a Grid. `name` is the column's id and, without `value`, the row key
 *  its cells read. Everything else is optional. */
/** A column's own right-click menu on its header: one choice per item, `checked`
 *  marking the current one where the items are alternatives. */
export type HeaderMenu = {
  title?: string;
  items: { label: string; checked?: boolean; disabled?: boolean; onselect: () => void }[];
};

export type Col<R = Record<string, unknown>> = {
  name: string;
  /** Header text; defaults to `name`. */
  label?: string;
  /** Shown on hovering the header. */
  hint?: string;
  /** Width in px, where the grid lays out at fixed widths (see `Grid`). */
  width?: number;
  /** The value sort, filter and copy read; defaults to `row[name]`. */
  value?: (row: R) => unknown;
  /** Renders the cell instead of its value as text. */
  cell?: Snippet<[R]>;
  /** A cell's hover text. */
  title?: (row: R) => string | undefined;
  align?: 'left' | 'right';
  /** Let long cells wrap onto more lines instead of widening the column. */
  wrap?: boolean;
  mono?: boolean;
  /** A dropdown of the column's values, with counts, in the toolbar. */
  filter?: 'select';
  /** How a value reads in the dropdown, when its stored form is a code. */
  filterLabel?: (value: string) => string;
  sortable?: boolean;
  /** The first click sorts largest first (counts, where the top is what matters). */
  sortDescFirst?: boolean;
  /** More in the header, after the name (a control, or details shown on demand); it
   *  gets the column's name, so one snippet can serve many columns. */
  headerExtra?: Snippet<[string]>;
  /** Right-clicking the header opens this menu (before an editable grid's own). */
  headerMenu?: HeaderMenu;
  /** Not shown at first (the column menu can show it); still filters and searches. */
  hidden?: boolean;
  /** A study's own field ('local') reads a shade darker than a shared one. */
  scope?: 'global' | 'local';
  /** Editable grids: why the column can't be typed into. */
  locked?: string;
  /** Editable grids: false to change this column one cell at a time; a paste, fill
   *  or clear across many cells leaves it alone (and says so). */
  bulk?: boolean;
  /** Editable grids: values offered while typing. */
  enum?: string[];
};

export type GridChange<R> = { rows: R[]; columns: Col<R>[] };
