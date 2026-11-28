<script lang="ts">
  // The metadata validation loop: the sheet as an editable grid coloured by
  // metameq's findings, a fix popover on each problem cell, the issues grouped
  // underneath for bulk fixes, and a preview of what metameq's extension would add.
  // Edits and "keep as delivered" marks hold until the next validation, which
  // always re-checks the whole sheet (a fixed host type changes a row's rules).
  import {
    AUTO_FIX_RULES,
    KIND_STYLE,
    cellKey,
    groupIssues,
    perCellRule,
    placeIssues,
    type CellIssue,
    type Issue,
    type IssueGroup,
    type Review
  } from '$lib/features/metadata/review';
  import Grid, { type Col } from '$lib/ui/grid/Grid.svelte';
  import SegmentedControl from '$lib/ui/SegmentedControl.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Checkbox from '$lib/ui/Checkbox.svelte';
  import TextInput from '$lib/ui/TextInput.svelte';
  import { POPOVER } from '$lib/ui/styles';
  import type { CellEdit } from '$lib/table/model';

  let {
    headers = $bindable(),
    rows = $bindable(),
    review,
    extended,
    idCol,
    tubeCol,
    validating,
    validatingLabel = 'Checking…',
    onRevalidate
  }: {
    headers: string[];
    rows: string[][];
    review: Review | null;
    /** metameq's extended rows (keyed by sample_name), for applying its additions. */
    extended: Record<string, unknown>[] | null;
    idCol: number;
    tubeCol: number;
    validating: boolean;
    /** What the toolbar says while a check runs. */
    validatingLabel?: string;
    onRevalidate: () => void;
  } = $props();

  // Cells changed since the review (cleared by each new review), and curation
  // findings kept as delivered — kept by (sample, field, value), so a keep survives
  // re-validation until the value changes, and is dropped when a new sheet loads.
  let edited = $state(new Set<string>());
  let keptFindings = $state(new Set<string>());
  const findingKey = (i: { sample: string; field: string; value: string | null }) =>
    `${i.sample}\u0000${i.field}\u0000${i.value ?? ''}`;
  let lastReview: Review | null = null;
  $effect(() => {
    if (review !== lastReview) {
      if (!review) keptFindings = new Set();
      lastReview = review;
      edited = new Set();
      focus = null;
      view = review && review.issues.length ? 'problems' : 'all';
    }
  });

  const placed = $derived<{ cells: Map<string, CellIssue>; unplaced: Issue[] }>(
    review ? placeIssues(review, headers, rows) : { cells: new Map(), unplaced: [] }
  );
  const kept = $derived(
    new Set([...placed.cells.values()].filter((ci) => keptFindings.has(findingKey(ci))).map((ci) => cellKey(ci.r, ci.c)))
  );
  const open = $derived(
    [...placed.cells.values()].filter((ci) => !edited.has(cellKey(ci.r, ci.c)) && !kept.has(cellKey(ci.r, ci.c)))
  );
  const openByCell = $derived(new Map(open.map((ci) => [cellKey(ci.r, ci.c), ci])));
  const groups = $derived(groupIssues(open));
  const counts = $derived({
    error: open.filter((i) => i.kind === 'error').length,
    type: open.filter((i) => i.kind === 'type').length,
    curation: open.filter((i) => i.kind === 'curation').length
  });
  const safeFixes = $derived(open.filter((i) => i.suggestions[0] && AUTO_FIX_RULES.has(i.suggestions[0].rule)));

  // --- which rows show -------------------------------------------------------
  let view = $state<'all' | 'problems' | string>('all'); // 'all', 'problems', or a group key
  const visibleRows = $derived.by(() => {
    if (view === 'all') return rows.map((_, r) => r);
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to the derived, rebuilt on each run and never mutated after
    const set = new Set<number>();
    if (view === 'problems') {
      for (const ci of open) set.add(ci.r);
      for (const k of edited) set.add(Number(k.split(':')[0]));
    } else {
      for (const ci of open) if (ci.group === view) set.add(ci.r);
    }
    return [...set].sort((a, b) => a - b);
  });
  const viewGroup = $derived(groups.find((g) => g.key === view) ?? null);
  // The id column fits its longest id, so ids are never cut off.
  const idWidth = $derived(Math.min(48, Math.max(12, ...rows.map((cells) => (cells[idCol] ?? '').length))) + 2);

  // Which columns show: in a problem view, only the id column and those with an
  // open issue or an edit in the rows shown (so the red is on screen, not off to the
  // right); "All rows" shows every column.
  const visibleCols = $derived.by(() => {
    const all = headers.map((_, c) => c);
    if (view === 'all') return all;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to the derived, rebuilt on each run and never mutated after
    const keep = new Set<number>([idCol]);
    const shown = new Set(visibleRows);
    for (const ci of open) if (shown.has(ci.r) && (view === 'problems' || ci.group === view)) keep.add(ci.c);
    for (const k of edited) {
      const [r, c] = k.split(':').map(Number);
      if (shown.has(r)) keep.add(c);
    }
    return all.filter((c) => keep.has(c));
  });

  // --- the grid --------------------------------------------------------------
  // Rows keyed by their index in `rows`; a column by its index in `headers`.
  type GridRow = Record<string, string> & { __r: string };
  const gridCols = $derived<Col<GridRow>[]>(
    visibleCols.map((c) => ({
      name: String(c),
      label: c === tubeCol ? `${headers[c]} · tube` : headers[c],
      locked: c === idCol ? 'The sample id: fix it in the sheet' : undefined,
      mono: c === idCol,
      width: c === idCol ? idWidth * 7 + 16 : 140,
      title: (row) => {
        const key = cellKey(Number(row.__r), c);
        return openByCell.get(key)?.message ?? (edited.has(key) ? 'Edited — re-check to confirm' : kept.has(key) ? 'Kept as delivered' : undefined);
      }
    }))
  );
  const gridRows = $derived<GridRow[]>(
    visibleRows.map((r) => {
      const row: GridRow = { __r: String(r) } as GridRow;
      for (const c of visibleCols) row[String(c)] = rows[r][c] ?? '';
      return row;
    })
  );
  function cellClassOf(row: GridRow, column: string) {
    const key = cellKey(Number(row.__r), Number(column));
    const issue = openByCell.get(key);
    if (issue) return `${KIND_STYLE[issue.kind].cell} cursor-pointer`;
    if (edited.has(key)) return 'bg-teal-50 text-teal-900';
    if (kept.has(key)) return 'bg-amber-50/40';
    return undefined;
  }
  function onGridEdit(edits: CellEdit[]) {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a copy that is assigned whole, never mutated once state
    const next = new Set(edited);
    for (const e of edits) {
      const r = Number(gridRows[e.row]?.__r);
      const c = Number(e.column);
      if (!Number.isInteger(r) || !rows[r]) continue;
      rows[r][c] = e.value;
      next.add(cellKey(r, c));
    }
    edited = next;
  }

  // --- edits -----------------------------------------------------------------
  function setCell(r: number, c: number, value: string) {
    rows[r][c] = value;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a copy that is assigned whole, never mutated once state
    edited = new Set(edited).add(cellKey(r, c));
  }
  function applyEach(cells: CellIssue[], valueOf: (ci: CellIssue) => string | undefined) {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a copy that is assigned whole, never mutated once state
    const next = new Set(edited);
    for (const ci of cells) {
      const v = valueOf(ci);
      if (v === undefined) continue;
      rows[ci.r][ci.c] = v;
      next.add(cellKey(ci.r, ci.c));
    }
    edited = next;
  }
  const applyValue = (cells: CellIssue[], value: string) => applyEach(cells, () => value);
  const applyRule = (cells: CellIssue[], rule: string) =>
    applyEach(cells, (ci) => ci.suggestions.find((s) => s.rule === rule)?.value);
  function keep(cells: CellIssue[]) {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a copy that is assigned whole, never mutated once state
    const next = new Set(keptFindings);
    for (const ci of cells) next.add(findingKey(ci));
    keptFindings = next;
  }
  function applySafeFixes() {
    applyEach(safeFixes, (ci) => ci.suggestions[0].value);
  }

  // --- the cell popover ------------------------------------------------------
  let focus = $state<{ r: number; c: number; x: number; y: number } | null>(null);
  // The cell the popover belongs to: it follows the cell when anything scrolls
  // (focusing an input scrolls it into view, so closing on scroll would close
  // the popover as it opens).
  let anchor: HTMLElement | null = null;
  function place() {
    if (!focus || !anchor) return;
    const rect = anchor.getBoundingClientRect();
    focus = { ...focus, x: rect.left, y: rect.bottom + 4 };
  }
  const focused = $derived(focus ? (openByCell.get(cellKey(focus.r, focus.c)) ?? null) : null);
  const focusedGroup = $derived(focused ? (groups.find((g) => g.key === focused.group) ?? null) : null);
  let customValue = $state('');
  function openPopover(e: Event, r: number, c: number) {
    if (!openByCell.has(cellKey(r, c))) {
      focus = null;
      return;
    }
    anchor = e.currentTarget as HTMLElement;
    const rect = anchor.getBoundingClientRect();
    focus = { r, c, x: rect.left, y: rect.bottom + 4 };
    customValue = rows[r][c] ?? '';
  }
  function closePopover() {
    focus = null;
    anchor = null;
  }

  // --- group list ------------------------------------------------------------
  let replaceWith = $state<Record<string, string>>({});
  const groupTitle = (g: IssueGroup) =>
    perCellRule(g) === 'iso-date'
      ? `${g.cells.length} dates in month/day/year form`
      : g.value === null || g.value === ''
        ? '(empty)'
        : `'${g.value}'`;

  // --- metameq's extension ---------------------------------------------------
  let useSource = $state<Record<string, boolean>>({});
  const extensionSize = $derived(
    review?.extension
      ? review.extension.added.length +
          review.extension.filled.reduce((n, f) => n + f.count, 0)
      : 0
  );
  function applyExtension() {
    if (!review?.extension || !extended) return;
    const nameCol = headers.indexOf('sample_name');
    const extByName = new Map(extended.map((e) => [String(e.sample_name ?? ''), e]));
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a copy that is assigned whole, never mutated once state
    const next = new Set(edited);
    for (const a of review.extension.added) {
      if (headers.includes(a.column)) continue;
      const flag = review.extension.flags.find((f) => f.column === a.column);
      const sourceCol = flag && useSource[a.column] ? headers.indexOf(flag.source) : -1;
      headers.push(a.column);
      const c = headers.length - 1;
      rows.forEach((cells, r) => {
        const fromExt = String(extByName.get(cells[nameCol] ?? '')?.[a.column] ?? '');
        cells[c] = sourceCol >= 0 && cells[sourceCol] ? cells[sourceCol] : fromExt;
        next.add(cellKey(r, c));
      });
    }
    for (const f of review.extension.filled) {
      const c = headers.indexOf(f.column);
      if (c < 0) continue;
      rows.forEach((cells, r) => {
        if ((cells[c] ?? '').trim()) return;
        const v = String(extByName.get(cells[nameCol] ?? '')?.[f.column] ?? '');
        if (v) {
          cells[c] = v;
          next.add(cellKey(r, c));
        }
      });
    }
    edited = next;
  }
  function addColumn(name: string) {
    if (headers.includes(name)) return;
    headers.push(name);
    rows.forEach((cells) => cells.push(''));
  }
</script>

<!-- Escape closes an open popover and stops there: in capture, so the dialog this
     sits in (which also closes on Escape) never sees it. -->
<svelte:window
  onkeydowncapture={(e) => {
    if (e.key === 'Escape' && focus) {
      e.stopImmediatePropagation();
      e.preventDefault();
      closePopover();
    }
  }}
  onscrollcapture={place}
/>

<div class="flex min-h-0 flex-1 flex-col">
  <!-- One toolbar: which rows, what's open, the fixes that need no judgement, re-check. -->
  <div class="flex flex-wrap items-center gap-2 border-b border-gray-200 bg-gray-50 px-4 py-2 text-xs text-gray-600">
    <!-- A problem group narrows the Problems view, so Problems stays selected while one is open. -->
    <SegmentedControl
      label="Rows"
      size="xs"
      bind:value={() => (viewGroup ? 'problems' : view), (v) => (view = v)}
      options={[{ value: 'problems', label: 'Problems', disabled: !review }, { value: 'all', label: 'All rows' }]}
    />
    {#if viewGroup}
      <span class="rounded-md bg-white px-2 py-1 ring-1 ring-gray-200">
        {viewGroup.field} {groupTitle(viewGroup)}
        <button class="ml-1 text-gray-400 hover:text-gray-700" onclick={() => (view = 'problems')} aria-label="Show all problems">✕</button>
      </span>
    {/if}
    <span class="text-gray-400">{visibleRows.length} of {rows.length} rows</span>
    {#if review}
      {#each Object.entries(counts) as [kind, n] (kind)}
        {#if n}
          <Badge shape="full" tone={KIND_STYLE[kind as keyof typeof KIND_STYLE].tone}>
            {n} {KIND_STYLE[kind as keyof typeof KIND_STYLE].label}
          </Badge>
        {/if}
      {/each}
      {#if !open.length}
        <span class="font-medium text-green-700">No open issues{edited.size ? ' — re-check to confirm' : ''}</span>
      {/if}
      {#if kept.size}<span class="text-amber-700">{kept.size} kept as delivered</span>{/if}
    {/if}
    {#if validating}<span class="text-gray-500">{validatingLabel}</span>{/if}
    <span class="ml-auto flex items-center gap-2">
      {#if review && safeFixes.length}
        <Button
          variant="primary"
          size="xs"
          title="ISO dates, spellings of the allowed value, and host types inferred from the sample type"
          onclick={applySafeFixes}>Apply {safeFixes.length} safe fixes</Button
        >
      {/if}
      {#if review && edited.size}
        <Button variant="outline" size="xs" onclick={onRevalidate} disabled={validating}
          >Re-check {edited.size} edit{edited.size === 1 ? '' : 's'}</Button
        >
      {/if}
    </span>
  </div>

  <div class="flex min-h-0 flex-1 flex-col lg:flex-row">
  <!-- The grid, edge to edge, with column lines -->
  <div class="flex min-h-64 min-w-0 flex-1 flex-col" onscrollcapture={place}>
    <Grid
      columns={gridCols}
      rows={gridRows}
      getRowId={(row) => row.__r}
      editable
      onedit={onGridEdit}
      cellClass={cellClassOf}
      oncellclick={(row, column, e) => openPopover(e, Number(row.__r), Number(column))}
      pinFirst={visibleCols[0] === idCol}
      fill
      search={false}
      count={false}
      columnMenu={false}
    />
  </div>
<!-- The fix popover, beside the clicked cell -->
{#if focus && focused}
  <div
    class="{POPOVER} fixed z-50 w-80 p-3 text-xs"
    style="left:{Math.min(focus.x, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 340)}px;top:{focus.y}px"
    role="dialog"
    aria-label="Fix this cell"
  >
    <div class="mb-1.5 flex items-center gap-2">
      <Badge shape="full" tone={KIND_STYLE[focused.kind].tone}>{KIND_STYLE[focused.kind].label}</Badge>
      <span class="font-mono text-gray-500">{focused.field}</span>
      <button class="ml-auto text-gray-400 hover:text-gray-700" onclick={closePopover} aria-label="Close">✕</button>
    </div>
    <p class="mb-2 text-gray-700">{focused.message}</p>
    {#if focused.suggestions.length}
      <div class="mb-2 flex flex-wrap gap-1.5">
        {#each focused.suggestions.slice(0, 6) as s (`${s.rule}|${s.value}`)}
          <span class="inline-flex overflow-hidden rounded-md ring-1 ring-teal-600/30">
            <button class="bg-teal-50 px-2 py-0.5 text-teal-800 hover:bg-teal-100" onclick={() => { setCell(focused.r, focused.c, s.value); closePopover(); }}>{s.label}</button>
            {#if focusedGroup && focusedGroup.cells.length > 1}
              <button
                class="border-l border-teal-600/20 bg-white px-1.5 text-teal-700 hover:bg-teal-50"
                title="Apply to all {focusedGroup.cells.length} like this"
                onclick={() => { if (perCellRule(focusedGroup) === s.rule) applyRule(focusedGroup.cells, s.rule); else applyValue(focusedGroup.cells, s.value); closePopover(); }}
                >×{focusedGroup.cells.length}</button
              >
            {/if}
          </span>
        {/each}
      </div>
    {/if}
    <form
      class="flex gap-1.5"
      onsubmit={(e) => { e.preventDefault(); setCell(focused.r, focused.c, customValue); closePopover(); }}
    >
      <TextInput size="xs" bind:value={customValue} class="min-w-0 flex-1" aria-label="New value" />
      <Button variant="primary" size="xs" type="submit">Set</Button>
      {#if focusedGroup && focusedGroup.cells.length > 1}
        <Button size="xs" onclick={() => { applyValue(focusedGroup.cells, customValue); closePopover(); }}>All {focusedGroup.cells.length}</Button>
      {/if}
    </form>
    {#if focused.kind === 'curation'}
      <div class="mt-2 flex gap-1.5 border-t border-gray-100 pt-2">
        <Button size="xs" onclick={() => { keep([focused]); closePopover(); }}>Keep as delivered</Button>
        {#if focusedGroup && focusedGroup.cells.length > 1}
          <Button size="xs" onclick={() => { keep(focusedGroup.cells); closePopover(); }}>Keep all {focusedGroup.cells.length}</Button>
        {/if}
      </div>
    {/if}
  </div>
{/if}

{#if review && (groups.length || placed.unplaced.length || (review.extension && extensionSize))}
  <!-- Fixes, beside the grid: issues grouped by shared fix, then the standard's defaults. -->
  <aside class="max-h-[45%] shrink-0 overflow-auto border-t border-gray-200 lg:max-h-none lg:w-[26rem] lg:border-t-0 lg:border-l">
  {#if groups.length || placed.unplaced.length}
    <div>
      <div class="sticky top-0 z-10 border-b border-gray-200 bg-gray-50 px-3 py-1.5 text-xs font-semibold text-gray-600">
        Fixes ({groups.length} group{groups.length === 1 ? '' : 's'})
      </div>
      <ul class="divide-y divide-gray-100">
        {#each placed.unplaced.filter((i, k, a) => a.findIndex((j) => j.field === i.field) === k) as u (u.field)}
          <li class="flex flex-wrap items-center gap-2 px-3 py-2 text-xs">
            <Badge shape="full" tone={KIND_STYLE[u.kind].tone}>{KIND_STYLE[u.kind].label}</Badge>
            <span class="font-mono text-gray-700">{u.field}</span>
            <span class="text-gray-600">not a column of this sheet: {u.message}</span>
            <Button size="xs" class="ml-auto" onclick={() => addColumn(u.field)}>Add column</Button>
          </li>
        {/each}
        {#each groups as g (g.key)}
          {@const rule = perCellRule(g)}
          <li class="space-y-1.5 px-3 py-2 text-xs {view === g.key ? 'bg-teal-50/50' : ''}">
            <button
              class="flex w-full flex-wrap items-center gap-x-2 gap-y-1 text-left hover:underline"
              title="Show these rows"
              onclick={() => { view = view === g.key ? 'problems' : g.key; }}
            >
              <Badge shape="full" tone={KIND_STYLE[g.kind].tone}>{KIND_STYLE[g.kind].label}</Badge>
              <span class="font-mono text-gray-700">{g.field}</span>
              <span class="text-gray-800">{groupTitle(g)}</span>
              <span class="text-gray-400">{g.cells.length}</span>
            </button>
            <p class="text-gray-600">{rule === 'iso-date' ? 'Dates must be YYYY-MM-DD[ HH:MM].' : g.message}</p>
            <div class="flex flex-wrap items-center gap-1.5">
              {#if rule === 'iso-date'}
                <Button variant="outline" size="xs" onclick={() => applyRule(g.cells, 'iso-date')}>Convert all {g.cells.length} to ISO</Button>
              {:else}
                {#each g.suggestions.slice(0, 5) as s (`${s.rule}|${s.value}`)}
                  <Button variant="outline" size="xs" onclick={() => applyValue(g.cells, s.value)}>{s.label}{g.cells.length > 1 ? ` ×${g.cells.length}` : ''}</Button>
                {/each}
              {/if}
              {#if g.kind === 'curation'}
                <Button size="xs" onclick={() => keep(g.cells)}>Keep all as delivered</Button>
              {/if}
              <form
                class="inline-flex gap-1"
                onsubmit={(e) => { e.preventDefault(); applyValue(g.cells, replaceWith[g.key] ?? ''); }}
              >
                <TextInput
                  size="xs"
                  placeholder="replace with…"
                  value={replaceWith[g.key] ?? ''}
                  oninput={(e) => (replaceWith = { ...replaceWith, [g.key]: (e.currentTarget as HTMLInputElement).value })}
                  class="w-36"
                />
                <Button variant="primary" size="xs" type="submit" disabled={!replaceWith[g.key]}>Apply</Button>
              </form>
            </div>
          </li>
        {/each}
      </ul>
    </div>
  {/if}

  <!-- What metameq's extension would add -->
  {#if review.extension && extensionSize}
    <div class="border-t border-gray-200">
      <div class="sticky top-0 z-10 flex items-center gap-2 border-b border-gray-200 bg-gray-50 px-3 py-1.5 text-xs">
        <span class="font-semibold text-gray-600" title="Nothing changes until you apply them">Standard's defaults</span>
        <Button variant="outline" size="xs" class="ml-auto" disabled={!extended} onclick={applyExtension}>Apply these additions</Button>
      </div>
      <div class="space-y-2 px-3 py-2 text-xs">
        {#each review.extension.flags as f (f.column)}
          <Alert tone="warn" class="text-xs">
            ⚠ {f.message}
            <Checkbox
              size="xs"
              class="mt-1"
              label="Fill '{f.column}' from '{f.source}' instead"
              checked={useSource[f.column] ?? false}
              onchange={(e) => (useSource = { ...useSource, [f.column]: (e.currentTarget as HTMLInputElement).checked })}
            />
          </Alert>
        {/each}
        {#if review.extension.added.length}
          <p class="text-gray-700">
            <span class="font-medium">Adds column{review.extension.added.length === 1 ? '' : 's'}:</span>
            {#each review.extension.added as a, k (a.column)}{k ? ', ' : ''}<span class="font-mono">{a.column}</span> ({Object.entries(a.values).map(([v, n]) => `${v} ${n}`).join(', ')}){/each}
          </p>
        {/if}
        {#if review.extension.filled.length}
          <p class="text-gray-700"><span class="font-medium">Fills blanks in {review.extension.filled.length} columns:</span></p>
          <ul class="space-y-0.5 text-gray-600">
            {#each review.extension.filled.slice(0, 12) as f (f.column)}
              <li><span class="font-mono">{f.column}</span> · {f.count} → {Object.keys(f.values).join(' / ')}</li>
            {/each}
          </ul>
          {#if review.extension.filled.length > 12}<p class="text-gray-400">and {review.extension.filled.length - 12} more columns</p>{/if}
        {/if}
      </div>
    </div>
  {/if}
  </aside>
{/if}
  </div>
</div>
