<script lang="ts" module>
  export type { Col, GridChange, HeaderMenu } from './types';
</script>

<script lang="ts" generics="R extends object">
  // The one table. Rows and columns in, TanStack Table for sort / filter / paging /
  // selection, and markup in the app's table style (the /sequencing look). It scales by
  // switching on what it needs: past `virtualAfter` rows (with a `height`) only the rows
  // in view render, and past 40 columns only the columns in view do. `selectable` adds
  // spreadsheet cell selection and copy; `editable` adds typing, paste, fill, undo, and
  // row and column inserts and deletes — every edit is new `rows`/`columns`, never a
  // write into the caller's objects. It draws no frame: it sits in something that does
  // (a Card, a Modal, a bordered wrapper), and the only edge it draws is the line under
  // its own toolbar, since a host's header or tab bar above it already draws its own.
  import { tick, untrack, type Snippet } from 'svelte';
  import {
    createTable,
    tableFeatures,
    rowSortingFeature,
    createSortedRowModel,
    columnFilteringFeature,
    createFilteredRowModel,
    columnFacetingFeature,
    createFacetedRowModel,
    createFacetedUniqueValues,
    rowPaginationFeature,
    createPaginatedRowModel,
    columnVisibilityFeature,
    columnSizingFeature,
    columnResizingFeature,
    cellSelectionFeature,
    type Cell,
    type CellSelectionState
  } from '@tanstack/svelte-table';
  import type { Row as DataRow } from '$lib/table/model';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Pager from '$lib/ui/Pager.svelte';
  import Select from '$lib/ui/Select.svelte';
  import TextInput from '$lib/ui/TextInput.svelte';
  import { CHECK } from '$lib/ui/styles';
  import { parseClipboard, toClipboard } from './clipboard';
  import {
    History,
    applyWrites,
    deleteColumns,
    deleteRows,
    fillTarget,
    insertColumn,
    insertRows,
    pasteBlock,
    rectH,
    rectW,
    renameColumn,
    renameProblem,
    tile,
    type Rect,
    type Write
  } from './ops';
  import type { Col, GridChange } from './types';
  import { createVirtual } from './virtual.svelte';

  let {
    columns = $bindable(),
    rows = $bindable(),
    getRowId,
    search = true,
    searchColumns,
    searchPlaceholder = 'Filter…',
    pageSize,
    height,
    virtualAfter = 150,
    pinFirst = false,
    compact = false,
    resizable = false,
    columnMenu,
    editButtons = true,
    keepHistory = true,
    selectable = false,
    editable = false,
    canEditRows: canEditRowsProp = true,
    canEditColumns: canEditColumnsProp = false,
    issues,
    changes,
    empty = 'No rows.',
    toolbar,
    toolbarPanel,
    summary,
    count = true,
    actions,
    actionsLabel = '',
    actionsHeader,
    rowClass,
    cellClass,
    oncellclick,
    fill = false,
    onedit,
    confirmAbove,
    onchange,
    visibleRows = $bindable([]),
    pageRows = $bindable([])
  }: {
    columns: Col<R>[];
    rows: R[];
    /** A stable id per row; without it, ids follow the row objects. */
    getRowId?: (row: R) => string;
    /** The text filter over every column. */
    search?: boolean;
    /** The columns the text filter reads; all of them when unset. */
    searchColumns?: string[];
    searchPlaceholder?: string;
    /** Page the rows, this many to a page. */
    pageSize?: number;
    /** A CSS height to scroll within, with the header stuck to the top. */
    height?: string;
    /** With a height, render only the rows in view once there are more than this. */
    virtualAfter?: number;
    /** Keep the first column stuck to the left. */
    pinFirst?: boolean;
    /** Tighter rows, as a spreadsheet's. Editable grids are always compact. */
    compact?: boolean;
    /** Drag a header's edge to resize its column. */
    resizable?: boolean;
    /** Show/hide columns from a toolbar menu; on by default past 6 columns. */
    columnMenu?: boolean;
    /** Editable: Undo/Redo (and add row/column) buttons in the toolbar. Off for a host
     *  that puts them in its own toolbar, through `undo`, `redo` and `undoState`. */
    editButtons?: boolean;
    /** Editable: keep an undo history of edits, on ⌘Z and ⇧⌘Z. Off for a host that keeps
     *  its own: the grid records nothing and leaves those keys to it. */
    keepHistory?: boolean;
    /** Click or drag to select cells, and copy them. */
    selectable?: boolean;
    editable?: boolean;
    /** Editable: rows can be inserted and deleted. */
    canEditRows?: boolean;
    /** Editable: columns can be inserted, renamed and deleted. */
    canEditColumns?: boolean;
    /** `row:column` → message, by index in `rows`; the cell is marked. */
    issues?: Map<string, string>;
    /** `row:column` → a changed cell's tooltip, worded by the caller (what it was), by
     *  index in `rows`; the cell is tinted. */
    changes?: Map<string, string>;
    empty?: string;
    /** Controls at the toolbar's right. */
    toolbar?: Snippet;
    /** What opens under the toolbar, above the rows (a toolbar control's panel). */
    toolbarPanel?: Snippet;
    /** The rows and columns count in the toolbar; off when the page shows it. */
    count?: boolean;
    /** In place of the count, at the toolbar's right: the host's own summary of the rows
     *  and its actions on them. */
    summary?: Snippet;
    /** A trailing cell per row, stuck to the right edge. */
    actions?: Snippet<[R]>;
    actionsLabel?: string;
    /** The trailing column's heading, instead of `actionsLabel`. */
    actionsHeader?: Snippet;
    /** Classes for a cell, from the caller's own state (a finding's color, a kept
     *  value); an issue's red still wins. */
    cellClass?: (row: R, column: string) => string | undefined;
    /** A click on a cell, with the event, e.g. to open a popover beside it. */
    oncellclick?: (row: R, column: string, e: MouseEvent) => void;
    /** Fill a flex parent's height, scrolling within it, instead of growing. */
    fill?: boolean;
    /** Editable, with the caller owning the rows: every typed, pasted, filled,
     *  cleared, undone or redone value arrives here as edits by index in `rows`, and
     *  nothing changes until `rows` does. Rows and columns can't be added or removed. */
    onedit?: (edits: Write[]) => void;
    /** Editable: a write changing more cells than this waits for Apply. */
    confirmAbove?: number;
    /** Extra classes for a row (e.g. a tint for one needing attention). */
    rowClass?: (row: R) => string;
    /** Every edit, after `rows`/`columns` take it. */
    onchange?: (next: GridChange<R>) => void;
    /** Out: the rows passing the filters, in display order. */
    visibleRows?: R[];
    /** Out: the rows on the page shown, for a caller that fetches per row on demand. */
    pageRows?: R[];
  } = $props();

  const isEditable = $derived(editable);
  const controlled = $derived(!!onedit);
  const canEditRows = $derived(canEditRowsProp && !controlled);
  const canEditColumns = $derived(canEditColumnsProp && !controlled);
  const canSelect = $derived(selectable || editable);
  const dense = $derived(compact || editable);

  // ---- row identity ---------------------------------------------------------------
  // A row's id is kept by position beside `rows`, and every edit that moves rows
  // (insert, delete, reorder, undo) moves the ids with them, so a selection, a filter's
  // exception or a key stays on its row. Ids can't ride on the row objects: a parent that
  // binds `rows` to $state hands each row back as a proxy, not the object written.
  let seq = 0;
  const newId = () => `r${seq++}`;
  let idList: string[] = [];
  let idFor: R[] | null = null;
  /** The id of each row of `rows`, by index. New `rows` from outside of the same
   *  length keep their ids by position (a caller that owns its rows rebuilds them on
   *  every edit); of another length, they get new ones. */
  function rowIds(): string[] {
    if (getRowId) return rows.map((r) => getRowId(r));
    if (idFor !== rows) {
      if (idList.length !== rows.length) idList = rows.map(newId);
      idFor = rows;
    }
    return idList;
  }

  // ---- the table --------------------------------------------------------------------
  const features = tableFeatures({
    rowSortingFeature,
    sortedRowModel: createSortedRowModel(),
    columnFilteringFeature,
    filteredRowModel: createFilteredRowModel(),
    columnFacetingFeature,
    facetedRowModel: createFacetedRowModel(),
    facetedUniqueValues: createFacetedUniqueValues(),
    rowPaginationFeature,
    paginatedRowModel: createPaginatedRowModel(),
    columnVisibilityFeature,
    columnSizingFeature,
    columnResizingFeature,
    cellSelectionFeature
  });

  /** A row's field by column name; a row may be a record or an array. */
  const field = (r: R | undefined, k: string): unknown => (r as Record<string, unknown> | undefined)?.[k];
  /** Empty reads as missing, so it sorts last either way. */
  const norm = (v: unknown) => (v == null || v === '' ? undefined : v);

  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  /** Numbers by value, everything else as text with digits compared as numbers. */
  const compare = (a: { getValue: (id: string) => unknown }, b: { getValue: (id: string) => unknown }, id: string) =>
    compareValues(a.getValue(id), b.getValue(id));
  function compareValues(x: unknown, y: unknown) {
    const nx = typeof x === 'number' ? x : Number(x);
    const ny = typeof y === 'number' ? y : Number(y);
    if (Number.isFinite(nx) && Number.isFinite(ny) && x !== '' && y !== '') return nx - ny;
    return collator.compare(String(x), String(y));
  }

  const text = (v: unknown) => (v == null ? '' : String(v));

  const defs = $derived(
    columns.map((c) => ({
      id: c.name,
      accessorFn: (r: R) => norm(c.value ? c.value(r) : field(r, c.name)),
      header: c.label ?? c.name,
      enableSorting: c.sortable !== false,
      sortFn: compare,
      sortUndefined: 'last' as const,
      // First click sorts ascending, numbers included, unless the column asks otherwise.
      sortDescFirst: !!c.sortDescFirst,
      filterFn: (row: { id: string; getValue: (id: string) => unknown }, id: string, want: string) =>
        fresh.has(row.id) || text(row.getValue(id)) === want,
      size: c.width ?? (dense ? 140 : 160),
      minSize: 48
    }))
  );

  // The text filter runs ahead of the table, over one lowercased string per row built on
  // first use: TanStack's global filter asks every column of every row on each keystroke,
  // which on a large sheet is most of a second.
  let query = $state('');
  /** Rows inserted since the filters last changed: shown whatever the filters say, so a
   *  blank row appears where it was inserted rather than vanishing. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- deliberately not reactive: filled just before the rows change that re-runs its readers
  let fresh = new Set<string>();
  const hayOf = $derived.by(() => {
    const cols = searchColumns ? columns.filter((c) => searchColumns.includes(c.name)) : columns;
    const cache = new WeakMap<object, string>();
    return (r: R) => {
      let h = cache.get(r);
      if (h === undefined) {
        h = cols.map((c) => text(c.value ? c.value(r) : field(r, c.name))).join('\u0001').toLowerCase();
        cache.set(r, h);
      }
      return h;
    };
  });
  const searched = $derived.by(() => {
    const ids = rowIds();
    const q = query.trim().toLowerCase();
    if (!q) return { data: rows, ids };
    const keep = rows.flatMap((r, i) => (fresh.has(ids[i]) || hayOf(r).includes(q) ? [i] : []));
    return { data: keep.map((i) => rows[i]), ids: keep.map((i) => ids[i]) };
  });

  const table = createTable<typeof features, R>({
    features,
    get columns() {
      return defs as never;
    },
    get data() {
      return searched.data;
    },
    getRowId: (_r: R, index: number) => searched.ids[index],
    get manualPagination() {
      return !pageSize;
    },
    initialState: untrack(() => ({
      pagination: { pageIndex: 0, pageSize: pageSize ?? 25 },
      columnVisibility: Object.fromEntries(columns.filter((c) => c.hidden).map((c) => [c.name, false]))
    })),
    columnResizeMode: 'onChange',
    get enableCellSelection() {
      return canSelect;
    },
    // Ids follow rows across edits, so a selection stays where it was.
    autoResetCellSelection: false,
    // Ctrl/Cmd-click adds a range; Shift-click extends the active one.
    isCellRangeSelectionEvent: (e: unknown) => !!(e as MouseEvent).shiftKey,
    isMultiCellRangeSelectionEvent: (e: unknown) => !!((e as MouseEvent).metaKey || (e as MouseEvent).ctrlKey)
  } as never);

  const model = $derived(table.getRowModel().rows);
  const leaf = $derived(table.getVisibleLeafColumns());
  const colOf = $derived(new Map(columns.map((c) => [c.name, c])));
  const dataIndex = $derived(new Map(rowIds().map((id, i) => [id, i])));
  const filteredCount = $derived(table.getPrePaginatedRowModel().rows.length as number);

  // The outputs change only when their rows do: a caller that feeds them back into
  // its own state (a plot, another grid) would otherwise re-render on every pass.
  const sameRows = (a: R[], b: R[]) => a.length === b.length && a.every((r, i) => r === b[i]);
  $effect(() => {
    const next = table.getPrePaginatedRowModel().rows.map((r) => r.original);
    if (!sameRows(next, untrack(() => visibleRows))) visibleRows = next;
  });
  $effect(() => {
    const next = model.map((r) => r.original as R);
    if (!sameRows(next, untrack(() => pageRows))) pageRows = next;
  });

  // ---- toolbar state ----------------------------------------------------------------
  let facets = $state<Record<string, string>>({});
  $effect(() => {
    void query;
    void JSON.stringify(facets);
    fresh = new Set();
  });
  $effect(() => {
    for (const c of columns) {
      if (c.filter !== 'select') continue;
      const v = facets[c.name] ?? '';
      untrack(() => table.getColumn(c.name)?.setFilterValue(v || undefined));
    }
  });
  const facetOptions = (name: string) => {
    const m = table.getColumn(name)?.getFacetedUniqueValues() as Map<unknown, number> | undefined;
    if (!m) return [];
    return [...m.entries()]
      .filter(([v]) => v !== undefined)
      .map(([v, n]) => ({ v: String(v), n }))
      .sort((a, b) => a.v.localeCompare(b.v, undefined, { numeric: true }));
  };
  let menuOpen = $state(false);
  const showColumnMenu = $derived(columnMenu ?? columns.length > 6);
  // The toolbar row above the table, when anything puts something in it; the table's
  // top border is drawn only under it (see the frame note at the top).
  const hasToolbar = $derived(
    !!(search || toolbar || summary || count || showColumnMenu || (isEditable && editButtons) || columns.some((c) => c.filter === 'select'))
  );

  /** Filter to rows matching `q`, as typing in the toolbar's box would. */
  export function filter(q: string) {
    query = q;
  }

  // ---- layout and virtualization ---------------------------------------------------
  let scrollEl = $state<HTMLDivElement | null>(null);
  const virtualRows = $derived((!!height || fill) && !pageSize && model.length > virtualAfter);
  const virtualCols = $derived(leaf.length > 40);
  // Fixed widths whenever a column's width matters: resizing, sticky offsets past the
  // first column, virtual columns, or a spreadsheet's even grid. Otherwise columns size
  // to their content, as the plain tables do.
  const fixed = $derived(isEditable || canSelect || resizable || virtualRows || virtualCols);
  const GUTTER = 48;
  const gutter = $derived(isEditable);
  const rowH = $derived(dense ? 29 : 37);
  const sizes = $derived(leaf.map((c) => c.getSize() as number));

  const rv = createVirtual(() => ({
    count: model.length,
    enabled: virtualRows,
    estimateSize: () => rowH,
    scrollElement: scrollEl,
    overscan: 10
  }));
  const cv = createVirtual(() => ({
    count: leaf.length,
    enabled: virtualCols,
    horizontal: true,
    estimateSize: (i) => sizes[i] ?? 140,
    scrollElement: scrollEl,
    overscan: 4,
    keep: pinFirst ? [0] : []
  }));

  type Slot = { kind: 'col'; index: number } | { kind: 'gap'; width: number };
  /** The columns to render, left to right, with spacers standing in for the columns
   *  out of view. */
  const plan = $derived.by((): Slot[] => {
    if (!virtualCols) return leaf.map((_, index) => ({ kind: 'col', index }));
    const out: Slot[] = [];
    let at = 0;
    for (const it of cv.items) {
      if (it.start > at) out.push({ kind: 'gap', width: it.start - at });
      out.push({ kind: 'col', index: it.index });
      at = it.end;
    }
    if (cv.total > at) out.push({ kind: 'gap', width: cv.total - at });
    return out;
  });
  type Line = { row: (typeof model)[number]; i: number };
  const lines = $derived.by((): Line[] =>
    virtualRows ? rv.items.map((it) => ({ row: model[it.index], i: it.index })).filter((l) => l.row) : model.map((row, i) => ({ row, i }))
  );
  const padTop = $derived(virtualRows && rv.items.length ? rv.items[0].start : 0);
  const padBottom = $derived(virtualRows && rv.items.length ? rv.total - rv.items[rv.items.length - 1].end : 0);
  const tableWidth = $derived(
    (gutter ? GUTTER : 0) + sizes.reduce((a, b) => a + b, 0) + (actions ? 120 : 0)
  );

  // ---- selection ------------------------------------------------------------------
  const bounds = $derived(
    canSelect && table.atoms.cellSelection.get().length
      ? (table.getCellSelectionBounds() as { minRowIndex: number; maxRowIndex: number; minColumnIndex: number; maxColumnIndex: number }[])
      : []
  );
  const toRect = (b: (typeof bounds)[number]): Rect => ({ r0: b.minRowIndex, c0: b.minColumnIndex, r1: b.maxRowIndex, c1: b.maxColumnIndex });
  const active = $derived(bounds.length ? toRect(bounds[bounds.length - 1]) : null);
  const inRect = (r: Rect | null | undefined, i: number, j: number) => !!r && i >= r.r0 && i <= r.r1 && j >= r.c0 && j <= r.c1;

  function selectRect(r: Rect) {
    const a = model[r.r0];
    const b = model[r.r1];
    const ca = leaf[r.c0];
    const cb = leaf[r.c1];
    if (!a || !b || !ca || !cb) return;
    table.selectCellRange({ anchorRowId: a.id, anchorColumnId: ca.id, focusRowId: b.id, focusColumnId: cb.id });
  }
  /** Where the active range's focus corner is, by display position. */
  function focusPos(): { i: number; j: number } | null {
    const st = table.atoms.cellSelection.get();
    const last = st[st.length - 1];
    if (!last) return null;
    const i = model.findIndex((r) => r.id === last.focusRowId);
    const j = leaf.findIndex((c) => c.id === last.focusColumnId);
    return i < 0 || j < 0 ? null : { i, j };
  }
  function anchorPos(): { i: number; j: number } | null {
    const st = table.atoms.cellSelection.get();
    const last = st[st.length - 1];
    if (!last) return null;
    const i = model.findIndex((r) => r.id === last.anchorRowId);
    const j = leaf.findIndex((c) => c.id === last.anchorColumnId);
    return i < 0 || j < 0 ? null : { i, j };
  }
  async function reveal(i: number, j: number) {
    if (virtualRows) rv.scrollToIndex(i);
    if (virtualCols) cv.scrollToIndex(j);
    // A virtual jump renders its rows on the scroll event that follows, a frame later.
    if (virtualRows || virtualCols) await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    await tick();
    const id = model[i]?.id;
    const col = leaf[j]?.id;
    scrollEl
      ?.querySelector<HTMLElement>(`td[data-row="${CSS.escape(String(id))}"][data-col="${CSS.escape(String(col))}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  // Browser tests reach a cell the virtual window hasn't rendered through this.
  $effect(() => {
    if (!import.meta.env.DEV || !scrollEl) return;
    (scrollEl as unknown as { qiitaGrid: unknown }).qiitaGrid = {
      reveal: (i: number, column: string) => reveal(i, leaf.findIndex((c) => c.id === column)),
      columns: () => leaf.map((c) => c.id as string),
      values: (column: string) => model.map((m) => text(m.getValue(column)))
    };
  });
  /** Select one cell by its index in `rows` and its column, scroll to it, and take the
   *  keyboard focus, so what is typed next goes into it. False when a filter hides its row. */
  export function focusCell(row: number, column: string): boolean {
    const r = rows[row];
    if (!r) return false;
    const i = model.findIndex((m) => m.id === rowIds()[row]);
    const j = leaf.findIndex((c) => c.id === column);
    if (i < 0 || j < 0) return false;
    if (canSelect) {
      table.setFocusedCell(model[i].id, leaf[j].id);
      scrollEl?.focus({ preventScroll: true });
    }
    reveal(i, j);
    return true;
  }

  // ---- edits ------------------------------------------------------------------------
  type Snap = { rows: R[]; columns: Col<R>[]; ids: string[] };
  const history = new History<Snap>();
  let histV = $state(0);
  // With `onedit`, the caller owns the rows, so undo replays edits instead of
  // restoring snapshots: each batch keeps the values it replaced.
  type Batch = { row: number; column: string; from: string; to: string }[];
  let past: Batch[] = [];
  let future: Batch[] = [];
  const canUndo = $derived.by(() => {
    void histV;
    return controlled ? past.length > 0 : history.canUndo;
  });
  const canRedo = $derived.by(() => {
    void histV;
    return controlled ? future.length > 0 : history.canRedo;
  });
  function emit(batch: Batch, which: 'from' | 'to') {
    onedit?.(batch.map((b) => ({ row: b.row, column: b.column, value: b[which] })));
  }
  // ---- write guards -----------------------------------------------------------------
  // A write across many cells skips one-at-a-time columns (`bulk: false`) and says so;
  // one changing more than `confirmAbove` cells waits for Apply.
  type Pending = { writes: Write[]; base?: R[]; ids?: string[]; cells: number; columns: number };
  let pending = $state<Pending | null>(null);
  let notice = $state<string | null>(null);
  function commitWrites(writes: Write[], base?: R[], ids?: string[], multi = false) {
    let skipped = 0;
    if (multi) {
      const keep = writes.filter((w) => colOf.get(w.column)?.bulk !== false);
      skipped = writes.length - keep.length;
      writes = keep;
    }
    notice = skipped ? `${plural(skipped, 'cell')} left as they were: those columns change one cell at a time.` : null;
    const changed = writes.filter((w) => w.row >= rows.length || text(field(rows[w.row], w.column)) !== w.value);
    if (confirmAbove !== undefined && changed.length > confirmAbove) {
      pending = { writes, base, ids, cells: changed.length, columns: new Set(changed.map((w) => w.column)).size };
      return;
    }
    writeNow(writes, base, ids);
  }
  function settlePending(apply: boolean) {
    const p = pending;
    pending = null;
    if (apply && p) writeNow(p.writes, p.base, p.ids);
    scrollEl?.focus({ preventScroll: true });
  }

  /** Write cells: into new `rows`, or, with `onedit`, as edits for the caller. */
  function writeNow(writes: Write[], base?: R[], ids?: string[]) {
    if (!controlled) {
      if (!writes.length && !base) return;
      apply({ rows: applyWrites((base ?? rows) as unknown as DataRow[], writes) as unknown as R[], ids });
      return;
    }
    const batch: Batch = writes
      .filter((w) => w.row >= 0 && w.row < rows.length)
      .map((w) => ({ row: w.row, column: w.column, from: text(field(rows[w.row], w.column)), to: w.value }))
      .filter((b) => b.from !== b.to);
    if (!batch.length) return;
    if (keepHistory) {
      past.push(batch);
      if (past.length > 200) past.shift();
      future = [];
      histV++;
    }
    emit(batch, 'to');
  }

  const now = (): Snap => ({ rows, columns, ids: rowIds() });
  /** Take `next`. New rows without `ids` keep the current ones: the same rows, edited. */
  function take(next: Partial<Snap>) {
    if (next.rows) {
      const ids = next.ids ?? rowIds();
      rows = next.rows;
      idFor = rows; // read back: a bound $state parent returns its proxy of `next.rows`
      idList = ids;
    }
    if (next.columns) columns = next.columns;
    histV++;
    onchange?.({ rows, columns });
  }
  function apply(next: Partial<Snap>) {
    if (keepHistory) history.push(now());
    take(next);
  }
  /** Whether there is an edit to undo, and one to redo. */
  export function undoState(): { canUndo: boolean; canRedo: boolean } {
    return { canUndo, canRedo };
  }
  export function undo() {
    if (controlled) {
      const b = past.pop();
      if (!b) return;
      future.push(b);
      histV++;
      emit(b, 'from');
      return;
    }
    const s = history.undo(now());
    if (s) take(s);
  }
  export function redo() {
    if (controlled) {
      const b = future.pop();
      if (!b) return;
      past.push(b);
      histV++;
      emit(b, 'to');
      return;
    }
    const s = history.redo(now());
    if (s) take(s);
  }

  const writable = (j: number) => isEditable && !colOf.get(leaf[j]?.id)?.locked;
  /** Writes for a block placed with its top-left at display (i, j). Cells in locked
   *  columns and past the last column are skipped; rows past the end are in `extra`. */
  function writesFor(block: string[][], i: number, j: number) {
    const writes: Write[] = [];
    let extra = 0;
    block.forEach((vals, di) => {
      const m = model[i + di];
      vals.forEach((v, dj) => {
        const jj = j + dj;
        if (jj >= leaf.length || !writable(jj)) return;
        if (m) writes.push({ row: dataIndex.get(m.id)!, column: leaf[jj].id, value: v });
        else {
          extra = Math.max(extra, di - (model.length - 1 - i));
          writes.push({ row: rows.length + (i + di - model.length), column: leaf[jj].id, value: v });
        }
      });
    });
    return { writes, extra };
  }
  function write(block: string[][], i: number, j: number) {
    const { writes, extra } = writesFor(block, i, j);
    let base = rows as unknown as DataRow[];
    let ids = rowIds();
    if (extra > 0 && canEditRows) {
      base = insertRows(base, columns, base.length, extra);
      ids = [...ids, ...Array.from({ length: extra }, newId)];
    }
    if (!writes.length && base === (rows as unknown)) return;
    commitWrites(writes, base === (rows as unknown) ? undefined : (base as unknown as R[]), ids, block.length * (block[0]?.length ?? 0) > 1);
  }
  const cellValue = (i: number, j: number) => text(field(model[i]?.original, leaf[j]?.id));
  const shownValue = (i: number, j: number) => text(model[i]?.getValue(leaf[j]?.id));
  const block = (r: Rect, read = cellValue) =>
    Array.from({ length: rectH(r) }, (_, di) => Array.from({ length: rectW(r) }, (_, dj) => read(r.r0 + di, r.c0 + dj)));

  function clearSelection() {
    const writes: Write[] = [];
    for (const b of bounds) {
      const r = toRect(b);
      for (let i = r.r0; i <= r.r1; i++)
        for (let j = r.c0; j <= r.c1; j++) if (writable(j) && model[i]) writes.push({ row: dataIndex.get(model[i].id)!, column: leaf[j].id, value: '' });
    }
    commitWrites(writes, undefined, undefined, writes.length > 1);
  }

  // ---- in-cell editor ---------------------------------------------------------------
  type Editing = { rowId: string; colId: string; value: string; typed: boolean };
  let editing = $state<Editing | null>(null);
  function startEdit(i: number, j: number, typed?: string) {
    if (!writable(j) || !model[i]) return;
    editing = { rowId: model[i].id, colId: leaf[j].id, value: typed ?? cellValue(i, j), typed: typed !== undefined };
  }
  function commitEdit() {
    const e = editing;
    if (!e) return;
    editing = null;
    const row = dataIndex.get(e.rowId);
    if (row === undefined || text(field(rows[row], e.colId)) === e.value) return;
    commitWrites([{ row, column: e.colId, value: e.value }]);
  }
  function cancelEdit() {
    editing = null;
    scrollEl?.focus({ preventScroll: true });
  }
  function onEditorKey(e: KeyboardEvent) {
    if (e.isComposing) return;
    e.stopPropagation();
    const step = (di: number, dj: number) => {
      const p = focusPos();
      commitEdit();
      scrollEl?.focus({ preventScroll: true });
      if (p) moveTo(p.i + di, p.j + dj);
    };
    if (e.key === 'Enter') {
      e.preventDefault();
      step(e.shiftKey ? -1 : 1, 0);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      step(0, e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelEdit();
    } else if (editing?.typed && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key]!;
      step(d[0], d[1]);
    }
  }
  const focusInput = (node: HTMLInputElement) => {
    node.focus();
    if (!editing?.typed) node.select();
  };

  // ---- keyboard ---------------------------------------------------------------------
  function moveTo(i: number, j: number, extend = false) {
    const ii = Math.max(0, Math.min(model.length - 1, i));
    const jj = Math.max(0, Math.min(leaf.length - 1, j));
    if (!model[ii] || !leaf[jj]) return;
    if (extend) {
      const a = anchorPos() ?? { i: ii, j: jj };
      selectRect({ r0: a.i, c0: a.j, r1: ii, c1: jj });
      table.setCellSelection((old: CellSelectionState) => {
        const last = old[old.length - 1];
        return [...old.slice(0, -1), { ...last, anchorRowId: model[a.i].id, anchorColumnId: leaf[a.j].id, focusRowId: model[ii].id, focusColumnId: leaf[jj].id }];
      });
    } else table.setFocusedCell(model[ii].id, leaf[jj].id);
    reveal(ii, jj);
  }

  function onKey(e: KeyboardEvent) {
    if (pending) {
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        settlePending(e.key === 'Enter');
      }
      return;
    }
    if (!canSelect || editing || renaming) return;
    const mod = e.metaKey || e.ctrlKey;
    const p = focusPos();
    const k = e.key;
    if (mod && k.toLowerCase() === 'a') {
      e.preventDefault();
      table.selectAllCells();
      return;
    }
    if (isEditable && keepHistory && mod && k.toLowerCase() === 'z') {
      e.preventDefault();
      e.shiftKey ? redo() : undo();
      return;
    }
    if (isEditable && keepHistory && mod && k.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
      return;
    }
    if (k === 'Escape') {
      menu = null;
      return;
    }
    if (!p) {
      if (k.startsWith('Arrow') || k === 'Tab') {
        e.preventDefault();
        moveTo(0, 0);
      }
      return;
    }
    const page = Math.max(1, Math.floor((scrollEl?.clientHeight ?? 400) / rowH) - 2);
    const arrows: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (k in arrows) {
      e.preventDefault();
      const [di, dj] = arrows[k];
      const ti = mod ? (di < 0 ? 0 : di > 0 ? model.length - 1 : p.i) : p.i + di;
      const tj = mod ? (dj < 0 ? 0 : dj > 0 ? leaf.length - 1 : p.j) : p.j + dj;
      moveTo(ti, tj, e.shiftKey);
    } else if (k === 'Tab') {
      e.preventDefault();
      moveTo(p.i, p.j + (e.shiftKey ? -1 : 1));
    } else if (k === 'Home' || k === 'End') {
      e.preventDefault();
      const end = k === 'End';
      moveTo(mod ? (end ? model.length - 1 : 0) : p.i, end ? leaf.length - 1 : 0, e.shiftKey);
    } else if (k === 'PageDown' || k === 'PageUp') {
      e.preventDefault();
      moveTo(p.i + (k === 'PageDown' ? page : -page), p.j, e.shiftKey);
    } else if (!isEditable) {
      return;
    } else if (k === 'Enter' || k === 'F2') {
      e.preventDefault();
      startEdit(p.i, p.j);
    } else if (k === 'Delete' || k === 'Backspace') {
      e.preventDefault();
      clearSelection();
    } else if (k.length === 1 && !mod && !e.altKey) {
      e.preventDefault();
      startEdit(p.i, p.j, k);
    }
  }

  // ---- clipboard --------------------------------------------------------------------
  function onCopy(e: ClipboardEvent) {
    if (!canSelect || editing || renaming || !active) return;
    e.preventDefault();
    e.clipboardData?.setData('text/plain', toClipboard(block(active, isEditable ? cellValue : shownValue)));
  }
  function onCut(e: ClipboardEvent) {
    if (!isEditable || editing || renaming || !active) return;
    onCopy(e);
    clearSelection();
  }
  function onPaste(e: ClipboardEvent) {
    if (!isEditable || editing || renaming) return;
    const txt = e.clipboardData?.getData('text/plain');
    const at = active ?? (focusPos() ? { r0: focusPos()!.i, c0: focusPos()!.j, r1: focusPos()!.i, c1: focusPos()!.j } : null);
    if (!txt || !at) return;
    e.preventDefault();
    const b = pasteBlock(parseClipboard(txt), at);
    write(b, at.r0, at.c0);
    tick().then(() => selectRect({ r0: at.r0, c0: at.c0, r1: Math.min(at.r0 + b.length, model.length) - 1, c1: Math.min(at.c0 + b[0].length, leaf.length) - 1 }));
  }

  // ---- fill handle ------------------------------------------------------------------
  let fillDrag = $state<{ src: Rect; to: Rect | null } | null>(null);
  function startFill(e: MouseEvent) {
    if (!active || bounds.length !== 1) return;
    e.preventDefault();
    e.stopPropagation();
    fillDrag = { src: active, to: null };
    const up = () => {
      window.removeEventListener('mouseup', up);
      endFill();
    };
    window.addEventListener('mouseup', up);
  }
  function endFill() {
    const f = fillDrag;
    fillDrag = null;
    if (!f?.to) return;
    const src = block(f.src);
    const t = f.to;
    write(tile(src, rectH(t), rectW(t), t.r0 - f.src.r0, t.c0 - f.src.c0), t.r0, t.c0);
    tick().then(() => selectRect(t));
  }

  // ---- mouse ------------------------------------------------------------------------
  function onCellDown(e: MouseEvent, cell: Cell<typeof features, R, unknown>, i: number, j: number) {
    if (!canSelect) return;
    if (editing && !(editing.rowId === model[i]?.id && editing.colId === leaf[j]?.id)) commitEdit();
    if (e.button === 2 && inRect(active, i, j)) return; // right-click inside: keep the range
    scrollEl?.focus({ preventScroll: true });
    cell.getSelectionStartHandler()(e);
  }
  function onCellEnter(e: MouseEvent, cell: Cell<typeof features, R, unknown>, i: number, j: number) {
    if (fillDrag) {
      fillDrag.to = fillTarget(fillDrag.src, { r: i, c: j });
      return;
    }
    cell.getSelectionExtendHandler()(e);
  }
  function selectRows(i: number, extend: boolean) {
    const a = extend ? (anchorPos()?.i ?? i) : i;
    selectRect({ r0: a, c0: 0, r1: i, c1: leaf.length - 1 });
  }
  function selectCols(j: number, extend: boolean) {
    const a = extend ? (anchorPos()?.j ?? j) : j;
    selectRect({ r0: 0, c0: a, r1: model.length - 1, c1: j });
  }

  // ---- context menu -----------------------------------------------------------------
  // An editable grid's edit actions, after the column's own `headerMenu` when opened
  // on a header that has one.
  let menu = $state<{ x: number; y: number; col?: string } | null>(null);
  const headerItems = $derived(menu?.col ? (colOf.get(menu.col)?.headerMenu ?? null) : null);
  function openMenu(e: MouseEvent, col?: string) {
    if (!isEditable && !col) return;
    e.preventDefault();
    const host = scrollEl!.parentElement!.getBoundingClientRect();
    menu = { x: e.clientX - host.left, y: e.clientY - host.top, col };
  }
  /** Indexes in `rows` of every row the selection touches. */
  const selRows = $derived.by(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to the derived, rebuilt on each run and never mutated after
    const out = new Set<number>();
    for (const b of bounds) for (let i = b.minRowIndex; i <= b.maxRowIndex; i++) if (model[i]) out.add(dataIndex.get(model[i].id)!);
    return [...out].sort((a, b) => a - b);
  });
  const selCols = $derived.by(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to the derived, rebuilt on each run and never mutated after
    const out = new Set<string>();
    for (const b of bounds) for (let j = b.minColumnIndex; j <= b.maxColumnIndex; j++) if (leaf[j]) out.add(leaf[j].id);
    return [...out];
  });
  const deletableCols = $derived(selCols.filter((n) => !colOf.get(n)?.locked));
  const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;

  function act(fn: () => void) {
    menu = null;
    fn();
    scrollEl?.focus({ preventScroll: true });
  }
  /** Indexes of `rows` in the order the sort shows them, filtered-out rows included. */
  function sortedOrder(): number[] {
    const sorting = table.atoms.sorting.get() as { id: string; desc: boolean }[];
    const val = (r: R, id: string) => {
      const c = colOf.get(id);
      return norm(c?.value ? c.value(r) : field(r, id));
    };
    return rows
      .map((r, i) => ({ r, i }))
      .sort((a, b) => {
        for (const s of sorting) {
          const x = val(a.r, s.id);
          const y = val(b.r, s.id);
          if (x === undefined || y === undefined) {
            if (x === y) continue;
            return x === undefined ? 1 : -1;
          }
          const d = compareValues(x, y);
          if (d) return s.desc ? -d : d;
        }
        return a.i - b.i;
      })
      .map((o) => o.i);
  }
  /** Blank rows above or below the selected ones (at the end with none). Under a sort,
   *  the sorted order becomes the rows' order first, and the sort is cleared, so the new
   *  rows land where they were asked for; one undo takes back both. */
  function insertAt(below: boolean) {
    const ids = rowIds();
    const picked = new Set(selRows.map((i) => ids[i]));
    const sorted = table.atoms.sorting.get().length > 0;
    const order = sorted ? sortedOrder() : rows.map((_, i) => i);
    const base = order.map((i) => rows[i]) as unknown as DataRow[];
    const baseIds = order.map((i) => ids[i]);
    const idx = baseIds.flatMap((id, i) => (picked.has(id) ? [i] : []));
    const n = Math.max(1, idx.length);
    const at = !idx.length ? base.length : below ? idx[idx.length - 1] + 1 : idx[0];
    const added = Array.from({ length: n }, newId);
    if (sorted) table.setSorting([]);
    for (const id of added) fresh.add(id);
    apply({ rows: insertRows(base, columns, at, n) as unknown as R[], ids: [...baseIds.slice(0, at), ...added, ...baseIds.slice(at)] });
    tick().then(() => {
      const i = model.findIndex((m) => m.id === added[0]);
      if (i < 0) return;
      selectRect({ r0: i, c0: 0, r1: i + n - 1, c1: leaf.length - 1 });
      reveal(i, 0);
    });
  }
  const rowsAbove = () => insertAt(false);
  const rowsBelow = () => insertAt(true);
  const dropRows = () => {
    const drop = new Set(selRows);
    apply({ rows: deleteRows(rows as unknown as DataRow[], selRows) as unknown as R[], ids: rowIds().filter((_, i) => !drop.has(i)) });
    table.resetCellSelection();
  };
  const colAt = (side: 'left' | 'right') => {
    const idx = selCols.map((n) => columns.findIndex((c) => c.name === n)).filter((x) => x >= 0);
    const at = side === 'left' ? Math.min(...idx, columns.length) : Math.max(...idx, -1) + 1;
    const out = insertColumn(columns, rows as unknown as DataRow[], at);
    apply({ columns: out.columns, rows: out.rows as unknown as R[] });
    tick().then(() => startRename(out.columns[at].name));
  };
  const dropCols = () => {
    const out = deleteColumns(columns, rows as unknown as DataRow[], deletableCols);
    apply({ columns: out.columns, rows: out.rows as unknown as R[] });
    table.resetCellSelection();
  };

  // ---- column rename ----------------------------------------------------------------
  let renaming = $state<{ from: string; value: string; error: string | null } | null>(null);
  function startRename(name: string) {
    if (!isEditable || !canEditColumns || colOf.get(name)?.locked) return;
    renaming = { from: name, value: name, error: null };
  }
  function commitRename() {
    const r = renaming;
    if (!r) return;
    if (r.value.trim() === r.from) {
      renaming = null;
      return;
    }
    const problem = renameProblem(columns, r.from, r.value);
    if (problem) {
      r.error = problem;
      return;
    }
    renaming = null;
    const out = renameColumn(columns, rows as unknown as DataRow[], r.from, r.value);
    apply({ columns: out.columns, rows: out.rows as unknown as R[] });
    scrollEl?.focus({ preventScroll: true });
  }
  function onRenameKey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Enter') commitRename();
    else if (e.key === 'Escape') {
      renaming = null;
      scrollEl?.focus({ preventScroll: true });
    }
  }

  // ---- cell paint -------------------------------------------------------------------
  const SEL = 'var(--color-teal-600)';
  const display = (v: unknown) => (v == null ? (isEditable ? '' : '—') : typeof v === 'number' && !isEditable ? v.toLocaleString() : String(v));
  const pad = $derived(dense ? 'px-2 py-1' : 'px-3 py-2');
  // One header style everywhere: the /sequencing header's type, at one height, with
  // each name in its own case (a column name is often something typed back exactly).
  const thBase = $derived(
    `h-9 ${dense ? 'px-2' : 'px-3'} py-2 text-left text-xs font-semibold tracking-wide whitespace-nowrap text-gray-500`
  );
  const multiSorted = $derived(table.atoms.sorting.get().length > 1);
  const stick = (j: number) => pinFirst && j === 0;
  const pinLeft = $derived(gutter ? GUTTER : 0);
  const mi = 'block w-full px-3 py-1.5 text-left hover:bg-gray-50 disabled:text-gray-300 disabled:hover:bg-white';
</script>

{#snippet chevron(up: boolean)}
  <Icon name="chevron-down" class="size-4 {up ? 'rotate-180' : ''}" />
{/snippet}

{#snippet lock()}
  <Icon name="lock" label="locked" class="size-3 text-gray-400" />
{/snippet}

<div class="relative {fill ? 'flex h-full min-h-0 flex-col' : ''}">
  {#if hasToolbar}
    <div class="flex flex-wrap items-center gap-2 px-4 py-3 sm:px-6">
      {#each columns.filter((c) => c.filter === 'select') as c (c.name)}
        <Select size="xs" aria-label="Filter {c.label ?? c.name}" bind:value={facets[c.name]}>
          <option value="">Any {(c.label ?? c.name).toLowerCase()}</option>
          {#each facetOptions(c.name) as o (o.v)}<option value={o.v}>{c.filterLabel?.(o.v) ?? o.v} ({o.n})</option>{/each}
        </Select>
      {/each}
      {#if search}
        <TextInput size="xs" placeholder={searchPlaceholder} bind:value={query} class="w-56" />
      {/if}
      {#if isEditable && editButtons}
        <div class="flex items-center gap-1">
          <Button size="xs" onclick={undo} disabled={!canUndo} title="Undo (⌘Z)">Undo</Button>
          <Button size="xs" onclick={redo} disabled={!canRedo} title="Redo (⇧⌘Z)">Redo</Button>
          {#if canEditRows}<Button size="xs" onclick={() => act(rowsBelow)}>+ Row</Button>{/if}
          {#if canEditColumns}<Button size="xs" onclick={() => act(() => colAt('right'))}>+ Column</Button>{/if}
        </div>
      {/if}
      {#if toolbar}{@render toolbar()}{/if}
      {#if summary}
        <div class="ml-auto flex items-center gap-3">{@render summary()}</div>
      {:else}
        <span class="ml-auto text-xs text-gray-500" class:invisible={!count}>
          {#if canSelect && bounds.length && table.getSelectedCellCount() > 1}{table.getSelectedCellCount().toLocaleString()} selected · {/if}
          {filteredCount === rows.length ? plural(rows.length, 'row') : `${filteredCount.toLocaleString()} of ${plural(rows.length, 'row')}`}
          · {plural(leaf.length, 'column')}
        </span>
      {/if}
      {#if showColumnMenu}
        <div class="relative">
          <Button size="xs" onclick={() => (menuOpen = !menuOpen)} aria-expanded={menuOpen}>Columns</Button>
          {#if menuOpen}
            <button class="fixed inset-0 z-30 cursor-default" aria-label="Close" onclick={() => (menuOpen = false)}></button>
            <div class="absolute right-0 z-40 mt-1 max-h-80 w-56 overflow-auto rounded-md bg-white py-1 shadow-lg ring-1 ring-gray-200">
              <div class="flex gap-3 border-b border-gray-100 px-3 py-1.5 text-xs">
                <button class="text-teal-700 hover:underline" onclick={() => table.toggleAllColumnsVisible(true)}>All</button>
                <button class="text-teal-700 hover:underline" onclick={() => table.toggleAllColumnsVisible(false)}>None</button>
              </div>
              {#each table.getAllLeafColumns() as c (c.id)}
                <label class="flex items-center gap-2 px-3 py-1 text-sm text-gray-700 hover:bg-gray-50">
                  <input type="checkbox" class={CHECK} checked={c.getIsVisible()} onchange={() => c.toggleVisibility()} />
                  <span class="truncate">{colOf.get(c.id)?.label ?? c.id}</span>
                </label>
              {/each}
            </div>
          {/if}
        </div>
      {/if}
    </div>
  {/if}

  {#if toolbarPanel}{@render toolbarPanel()}{/if}
  {#if pending}
    <div class="flex flex-wrap items-center gap-2 border-t border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900 sm:px-6" role="alert">
      <span>Change {plural(pending.cells, 'cell')} in {plural(pending.columns, 'column')}?</span>
      <Button size="xs" onclick={() => settlePending(true)}>Apply</Button>
      <Button size="xs" onclick={() => settlePending(false)}>Cancel</Button>
    </div>
  {:else if notice}
    <div class="flex items-center gap-2 border-t border-gray-200 bg-gray-50 px-4 py-2 text-sm text-gray-600 sm:px-6" role="status">
      <span>{notice}</span>
      <button class="ml-auto text-gray-400 hover:text-gray-700" aria-label="Dismiss" onclick={() => (notice = null)}>✕</button>
    </div>
  {/if}

  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    bind:this={scrollEl}
    class="relative overflow-auto outline-none {hasToolbar || toolbarPanel ? 'border-t border-gray-200' : ''} {canSelect ? 'select-none' : ''} {fill ? 'min-h-0 flex-1' : ''}"
    style:max-height={height}
    style:scroll-padding-top="{dense ? 29 : 33}px"
    style:scroll-padding-left="{(pinFirst ? (sizes[0] ?? 0) : 0) + pinLeft}px"
    tabindex={canSelect ? 0 : undefined}
    role={canSelect ? 'grid' : undefined}
    aria-multiselectable={canSelect ? 'true' : undefined}
    onkeydown={onKey}
    oncopy={onCopy}
    oncut={onCut}
    onpaste={onPaste}
  >
    <table role={canSelect ? 'presentation' : undefined}
      class="text-sm {fixed ? '' : 'min-w-full'} border-separate border-spacing-0"
      style={fixed ? `table-layout:fixed;width:${tableWidth}px` : ''}
    >
      {#if fixed}
        <colgroup>
          {#if gutter}<col style="width:{GUTTER}px" />{/if}
          {#each plan as s, k (s.kind === 'col' ? leaf[s.index].id : `gap${k}`)}
            <col style="width:{s.kind === 'col' ? sizes[s.index] : s.width}px" />
          {/each}
          {#if actions}<col style="width:120px" />{/if}
        </colgroup>
      {/if}
      <thead role={canSelect ? 'rowgroup' : undefined}>
        <tr role={canSelect ? 'row' : undefined}>
          {#if gutter}
            <th role={canSelect ? 'columnheader' : undefined} class="sticky top-0 left-0 z-30 h-9 border-r border-b border-gray-200 bg-gray-50">
              <button class="block h-full w-full" aria-label="Select all" onclick={() => table.selectAllCells()}></button>
            </th>
          {/if}
          {#each plan as s, k (s.kind === 'col' ? leaf[s.index].id : `gap${k}`)}
            {#if s.kind === 'gap'}
              <th role={canSelect ? 'columnheader' : undefined} class="sticky top-0 z-10 border-b border-gray-200 bg-gray-50"></th>
            {:else}
              {@const col = leaf[s.index]}
              {@const spec = colOf.get(col.id)}
              {@const header = table.getFlatHeaders().find((h) => h.id === col.id)}
              {@const sorted = col.getIsSorted()}
              {@const hdrSel = isEditable && selCols.includes(col.id) && bounds.some((b) => b.minRowIndex === 0 && b.maxRowIndex === model.length - 1)}
              <th role={canSelect ? 'columnheader' : undefined}
                data-col={col.id}
                class="{thBase} group/th sticky top-0 border-b border-gray-200 {hdrSel ? 'bg-teal-50' : spec?.scope === 'local' ? 'bg-gray-100' : 'bg-gray-50'} {canSelect ? 'border-r' : ''} {stick(s.index) ? 'z-20' : 'z-10'}"
                style:left={stick(s.index) ? `${pinLeft}px` : undefined}
                oncontextmenu={(e) => {
                  const own = spec?.headerMenu?.items.length ? col.id : undefined;
                  if (!isEditable && !own) return;
                  if (isEditable && !selCols.includes(col.id)) selectCols(s.index, false);
                  openMenu(e, own);
                }}
              >
                {#if renaming && renaming.from === col.id}
                  <input
                    class="w-full rounded border px-1 py-0 text-xs normal-case text-gray-900 outline-none {renaming.error ? 'border-red-500' : 'border-teal-500'}"
                    bind:value={renaming.value}
                    title={renaming.error}
                    {@attach (n: HTMLInputElement) => {
                      n.focus();
                      n.select();
                    }}
                    onkeydown={onRenameKey}
                    onblur={commitRename}
                  />
                {:else}
                  {@const sortIdx = sorted && multiSorted ? col.getSortIndex() + 1 : 0}
                  {@const label = spec?.label ?? col.id}
                  {#if col.getCanSort()}
                    <button
                      class="flex min-h-6 w-full min-w-0 items-center gap-1 rounded-sm [letter-spacing:inherit] [text-transform:inherit] outline-none hover:text-gray-700 focus-visible:ring-2 focus-visible:ring-teal-500"
                      title={spec?.locked ?? spec?.hint ?? 'Sort · Shift-click to sort by this too'}
                      onclick={col.getToggleSortingHandler()}
                    >
                      <span class="truncate">{label}</span>
                      {#if spec?.locked && isEditable}{@render lock()}{/if}
                      <!-- The kit's sortable heading: a boxed chevron when sorted, a faint one on hover. -->
                      <span
                        class="flex shrink-0 items-center rounded-sm {sorted
                          ? 'bg-gray-200 text-gray-700'
                          : 'invisible text-gray-400 group-hover/th:visible group-focus-visible/th:visible'}"
                        >{@render chevron(sorted === 'asc')}</span
                      >
                      {#if sortIdx}<span class="-ml-0.5 text-[10px] font-medium text-gray-500 tabular-nums">{sortIdx}</span>{/if}
                    </button>
                  {:else}
                    <div class="flex min-w-0 items-center gap-1" title={spec?.locked ?? spec?.hint}>
                      <span class="truncate">{label}</span>
                      {#if spec?.locked && isEditable}{@render lock()}{/if}
                    </div>
                  {/if}
                {/if}
                {#if spec?.headerExtra}{@render spec.headerExtra(spec.name)}{/if}
                {#if (resizable || isEditable) && header}
                  <!-- svelte-ignore a11y_no_static_element_interactions -->
                  <div
                    class="absolute top-0 right-0 h-full w-1.5 cursor-col-resize {col.getIsResizing() ? 'bg-teal-500' : 'hover:bg-gray-300'}"
                    onmousedown={header.getResizeHandler()}
                    ontouchstart={header.getResizeHandler()}
                    ondblclick={() => col.resetSize()}
                  ></div>
                {/if}
              </th>
            {/if}
          {/each}
          {#if actions}
            <th role={canSelect ? 'columnheader' : undefined} class="{thBase} sticky top-0 right-0 z-20 border-b border-l border-gray-200 bg-gray-50">{#if actionsHeader}{@render actionsHeader()}{:else}{actionsLabel}{/if}</th>
          {/if}
        </tr>
      </thead>
      <tbody role={canSelect ? 'rowgroup' : undefined}>
        {#if padTop > 0}<tr role={canSelect ? 'row' : undefined} style="height:{padTop}px"><td role={canSelect ? 'gridcell' : undefined}></td></tr>{/if}
        {#each lines as { row, i } (row.id)}
          {@const cells = row.getVisibleCells()}
          {@const di = dataIndex.get(row.id) ?? -1}
          <tr role={canSelect ? 'row' : undefined} class="group {rowClass?.(row.original) ?? ''}" data-index={i} {@attach virtualRows ? (n) => rv.measure(n) : undefined}>
            {#if gutter}
              <td role={canSelect ? 'gridcell' : undefined}
                class="sticky left-0 z-10 border-r border-b border-gray-100 bg-gray-50 px-1 text-right font-mono text-[11px] text-gray-500 tabular-nums {inRect(active, i, 0) && active && active.c0 === 0 && active.c1 === leaf.length - 1 ? 'bg-teal-50 text-teal-700' : ''}"
                onmousedown={(e) => {
                  if (e.button === 2 && selRows.includes(di)) return;
                  scrollEl?.focus({ preventScroll: true });
                  selectRows(i, e.shiftKey);
                }}
                oncontextmenu={openMenu}>{di + 1}</td
              >
            {/if}
            {#each plan as s, k (s.kind === 'col' ? leaf[s.index].id : `gap${k}`)}
              {#if s.kind === 'gap'}
                <td role={canSelect ? 'gridcell' : undefined} class="border-b border-gray-100"></td>
              {:else}
                {@const cell = cells[s.index]}
                {@const j = s.index}
                {@const spec = colOf.get(cell.column.id)}
                {@const key = `${di}:${cell.column.id}`}
                {@const issue = issues?.get(key)}
                {@const was = changes?.get(key)}
                {@const isEditing = editing?.rowId === row.id && editing?.colId === cell.column.id}
                {@const value = cell.getValue()}
                {@const focused = canSelect && cell.getIsFocused()}
                {@const filling = fillDrag?.to && inRect(fillDrag.to, i, j) && !inRect(fillDrag.src, i, j)}
                {@const custom = cellClass?.(row.original, cell.column.id)}
                <!-- A cell drawing a selection edge, fill handle or editor stacks its own
                     layers, under the pinned column (z-[5]) it scrolls beneath. -->
                {@const overlaid = isEditing || filling || (canSelect && cell.getIsSelected()) || (fillDrag?.to && inRect(fillDrag.to, i, j))}
                <td role={canSelect ? 'gridcell' : undefined}
                  data-row={row.id}
                  data-col={cell.column.id}
                  class="{pad} relative border-b border-gray-100 {spec?.wrap ? 'min-w-48' : 'whitespace-nowrap'}
                    {canSelect ? 'border-r' : ''}
                    {spec?.align === 'right' ? 'text-right tabular-nums' : ''}
                    {spec?.mono || (stick(j) && !spec?.cell) ? 'font-mono text-xs' : ''}
                    {stick(j) ? 'sticky z-[5]' : overlaid ? 'z-[3]' : ''}
                    {issue ? 'bg-red-50 text-red-800' : custom ? custom : was !== undefined ? 'bg-teal-50 text-teal-800' : filling ? 'bg-teal-50' : canSelect && cell.getIsSelected() && !focused ? 'bg-teal-600/5' : stick(j) ? 'bg-white group-hover:bg-gray-50' : spec?.scope === 'local' ? 'bg-gray-50 group-hover:bg-gray-100' : 'group-hover:bg-gray-50'}
                    {spec?.locked && isEditable ? 'text-gray-500' : 'text-gray-700'}"
                  style:left={stick(j) ? `${pinLeft}px` : undefined}
                  title={issue ?? (was !== undefined ? was : (spec?.title?.(row.original) ?? (fixed && !spec?.cell ? text(value) : undefined)))}
                  onmousedown={(e) => onCellDown(e, cell, i, j)}
                  onclick={(e) => oncellclick?.(row.original, cell.column.id, e)}
                  onmouseenter={(e) => canSelect && onCellEnter(e, cell, i, j)}
                  ondblclick={() => isEditable && startEdit(i, j)}
                  oncontextmenu={openMenu}
                >
                  {#if isEditing && editing}
                    <input
                      class="absolute inset-0 z-10 h-full w-full bg-white px-2 text-sm text-gray-900 outline-none"
                      style="box-shadow: inset 0 0 0 1px {SEL}"
                      list={spec?.enum ? `enum-${cell.column.id}` : undefined}
                      bind:value={editing.value}
                      onkeydown={onEditorKey}
                      onmousedown={(e) => e.stopPropagation()}
                      onblur={commitEdit}
                      {@attach focusInput}
                    />
                    {#if spec?.enum}<datalist id="enum-{cell.column.id}">{#each spec.enum as o (o)}<option value={o}></option>{/each}</datalist>{/if}
                  {:else if spec?.cell}
                    {#if fixed}<div class="truncate">{@render spec.cell(row.original)}</div>{:else}{@render spec.cell(row.original)}{/if}
                  {:else if fixed}
                    <div class="truncate">{display(value)}</div>
                  {:else}
                    {display(value)}
                  {/if}
                  {#if fillDrag?.to && inRect(fillDrag.to, i, j)}
                    {@const t = fillDrag.to}
                    <div
                      class="pointer-events-none absolute -inset-px z-[2] border-dashed border-teal-600"
                      style:border-width="{i === t.r0 ? 2 : 0}px {j === t.c1 ? 2 : 0}px {i === t.r1 ? 2 : 0}px {j === t.c0 ? 2 : 0}px"
                    ></div>
                  {/if}
                  {#if canSelect && cell.getIsSelected()}
                    {@const e = cell.getSelectionEdges()}
                    <div
                      class="pointer-events-none absolute -inset-px z-[1] border-teal-600"
                      style:border-width="{e.top ? 2 : 0}px {e.right ? 2 : 0}px {e.bottom ? 2 : 0}px {e.left ? 2 : 0}px"
                    ></div>
                  {/if}
                  {#if isEditable && active && bounds.length === 1 && i === active.r1 && j === active.c1 && !editing}
                    <!-- svelte-ignore a11y_no_static_element_interactions -->
                    <div
                      class="absolute -right-[7px] -bottom-[7px] z-20 size-[13px] cursor-crosshair rounded-[3px] border border-white bg-teal-600 shadow-sm before:absolute before:-inset-1.5 before:content-['']"
                      title="Drag to copy into more cells"
                      onmousedown={startFill}
                    ></div>
                  {/if}
                </td>
              {/if}
            {/each}
            {#if actions}
              <td role={canSelect ? 'gridcell' : undefined} class="{pad} sticky right-0 z-[5] border-b border-l border-gray-200 bg-white whitespace-nowrap group-hover:bg-gray-50">
                {@render actions(row.original)}
              </td>
            {/if}
          </tr>
        {/each}
        {#if padBottom > 0}<tr role={canSelect ? 'row' : undefined} style="height:{padBottom}px"><td role={canSelect ? 'gridcell' : undefined}></td></tr>{/if}
      </tbody>
    </table>
    {#if !model.length}
      <p class="px-4 py-8 text-center text-sm text-gray-500">{rows.length ? 'No rows match.' : empty}</p>
    {/if}
  </div>

  {#if pageSize && table.getPageCount() > 1}
    {@const pageIndex = table.atoms.pagination.get().pageIndex}
    <Pager
      page={pageIndex}
      pages={table.getPageCount()}
      summary="Page {pageIndex + 1} / {table.getPageCount()}"
      onpage={(p) => table.setPageIndex(p)}
    />
  {/if}

  {#if menu}
    <button class="fixed inset-0 z-40 cursor-default" aria-label="Close menu" onclick={() => (menu = null)} oncontextmenu={(e) => { e.preventDefault(); menu = null; }}></button>
    <div class="absolute z-50 w-52 rounded-md bg-white py-1 text-sm shadow-lg ring-1 ring-gray-200" style="left:{menu.x}px;top:{menu.y}px" role="menu">
      {#if headerItems}
        {#if headerItems.title}<div class="px-3 pt-1 pb-0.5 text-xs text-gray-500">{headerItems.title}</div>{/if}
        {#each headerItems.items as item (item.label)}
          <button
            class="{mi} flex items-center gap-2"
            role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
            aria-checked={item.checked}
            disabled={item.disabled}
            onclick={() => act(item.onselect)}
          >
            {#if item.checked !== undefined}<Icon name="check" class="size-4 shrink-0 text-teal-600 {item.checked ? '' : 'invisible'}" />{/if}
            {item.label}
          </button>
        {/each}
        {#if isEditable}<div class="my-1 border-t border-gray-100"></div>{/if}
      {/if}
      {#if isEditable}
      {#if canEditRows}
        <button class={mi} onclick={() => act(rowsAbove)}>Insert {plural(Math.max(1, selRows.length), 'row')} above</button>
        <button class={mi} onclick={() => act(rowsBelow)}>Insert {plural(Math.max(1, selRows.length), 'row')} below</button>
        <button class="{mi} text-red-700" disabled={!selRows.length} onclick={() => act(dropRows)}>Delete {plural(selRows.length, 'row')}</button>
        <div class="my-1 border-t border-gray-100"></div>
      {/if}
      {#if canEditColumns}
        <button class={mi} onclick={() => act(() => colAt('left'))}>Insert column left</button>
        <button class={mi} onclick={() => act(() => colAt('right'))}>Insert column right</button>
        <button class={mi} disabled={selCols.length !== 1 || !!colOf.get(selCols[0])?.locked} onclick={() => act(() => startRename(selCols[0]))}>Rename column</button>
        <button class="{mi} text-red-700" disabled={!deletableCols.length} onclick={() => act(dropCols)}>Delete {plural(deletableCols.length, 'column')}</button>
        <div class="my-1 border-t border-gray-100"></div>
      {/if}
      <button class={mi} onclick={() => act(clearSelection)}>Clear cells</button>
      {/if}
    </div>
  {/if}
</div>
