<script lang="ts">
  // A sheet of sample metadata checked by metameq: the Samples tab's stored samples and
  // Add samples' sheet are both this. The check runs when the rows arrive and again on
  // every type pick, fix and edit; its findings mark the grid's cells and list below it.
  // A fix or an edit is a change, held here (bound out) until the caller writes it:
  // tinted, its old value in its tooltip. metameq is the judge; the fixes offered are
  // the values its extension fills in, and, with the LLM on in Settings, its checks'
  // suggestions (src/lib/llm), applied the same way.
  import type { Snippet } from 'svelte';
  import { tick, untrack } from 'svelte';
  import { settings } from '$lib/settings.svelte';
  import type { Problem } from '$lib/table/model';
  import Button from '$lib/ui/Button.svelte';
  import TextInput from '$lib/ui/TextInput.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';
  import ProblemList from '$lib/ui/ProblemList.svelte';
  import Grid, { type Col, type HeaderMenu } from '$lib/ui/grid/Grid.svelte';
  import { metameq } from '$lib/pyodide/pyodide.svelte';
  import type {
    AxisResolution,
    MetameqValidationResult,
    ResolvedAxisContext,
    TypeColumn,
    TypeResolution,
    TypeTaxonomy
  } from '$lib/pyodide/types';
  import type { Review } from './review';
  import type { Column } from './samples';
  import {
    cellOf,
    columnsOf,
    extensionFixes,
    metameqInput,
    placeReview,
    withEdits,
    withFixes,
    type Changes,
    type MetameqInput,
    type Placed,
    type Sheet
  } from './validate';
  import { CHECKS } from '$lib/llm/checks';
  import { runChecks, type CheckReport } from '$lib/llm/runner';
  import LlmChecks from './LlmChecks.svelte';
  import { repeatedNames, sheetChecks } from './sheetChecks';
  import TypePicker from './TypePicker.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import { SheetHistory } from './history';

  let {
    columns,
    names,
    rows,
    idColumn,
    changes = $bindable(new Map()),
    editable = false,
    shown = () => true,
    onreveal,
    loading = false,
    height = '60vh',
    focusRow = -1,
    lead,
    actions,
    notice,
    server = [],
    fill = false,
    mustFix = $bindable([])
  }: {
    /** The fields, each checked whether shown or not. */
    columns: Column[];
    /** Each row's sample name: metameq's key for it. A name on two rows is flagged. */
    names: string[];
    /** Each row's stored values, by column key. */
    rows: Record<string, string>[];
    /** The pinned first column, naming each row to a person; never checked or edited.
     *  `menu` opens on right-clicking its header (which handle names the rows). */
    idColumn: { label: string; values: string[]; menu?: HeaderMenu };
    /** Out: the values changed and not yet written. */
    changes?: Changes;
    /** Cells can be typed into, pasted and filled. */
    editable?: boolean;
    /** Which columns the grid shows; the rest are still checked. */
    shown?: (c: Column) => boolean;
    /** A finding on a hidden column was picked: show it. */
    onreveal?: (column: string) => void;
    /** Rows are still arriving: hold the check. */
    loading?: boolean;
    height?: string;
    /** A row to scroll to and highlight, by index; -1 for none. */
    focusRow?: number;
    /** Controls at the toolbar's left. */
    lead?: Snippet;
    /** Actions at the toolbar's right (Save, Upload). */
    actions?: Snippet;
    /** Under the toolbar, above the grid: what the last action left to say. */
    notice?: Snippet;
    /** What Qiita said about the sheet (its refusals, its report), listed with the check's
     *  findings and marked on their cells. */
    server?: Problem[];
    /** Fill a flex parent's remaining height (the grid scrolls within it) instead of `height`. */
    fill?: boolean;
    /** Out: the findings shown that must be fixed, errors on the sheet. A check that
     *  couldn't run is not one. */
    mustFix?: Problem[];
  } = $props();

  const ID = '__sample';
  const sheet = $derived<Sheet>({ names, columns: columns.map((c) => c.key), rows });
  // A column only a change writes (one metameq adds) shows after the sheet's own.
  const allColumns = $derived<Column[]>([
    ...columns,
    ...columnsOf(sheet, changes)
      .slice(columns.length)
      .map((key): Column => ({ key, label: key, scope: 'local' }))
  ]);
  const gridColumns = $derived<Col<Record<string, string>>[]>([
    {
      name: ID,
      label: idColumn.label,
      locked: idColumn.menu ? 'Names the sample · Right-click to change' : 'Names the sample',
      headerMenu: idColumn.menu
    },
    ...allColumns.filter(shown).map((c) => ({ name: c.key, label: c.label, scope: c.scope }))
  ]);
  const gridRows = $derived(
    names.map((_, r) => {
      const cells: Record<string, string> = { [ID]: idColumn.values[r] ?? '' };
      for (const c of allColumns) cells[c.key] = cellOf(sheet, changes, r, c.key);
      return cells;
    })
  );
  const reason = (label: string) => label.match(/\(([^)]*)\)\s*$/)?.[1];
  const changeNotes = $derived(
    new Map(
      [...changes].map(([k, c]) => {
        const why = c.why === 'Edited' ? undefined : reason(c.why);
        return [k, `Was '${c.from || '(empty)'}'${why ? ` · ${why}` : ''}`];
      })
    )
  );

  // --- the check --------------------------------------------------------------
  type Outcome = Placed & {
    errors: string[];
    reviewed: boolean;
    /** No host or sample type to check against yet: the type picker asks. */
    needsType?: boolean;
  };
  let validating = $state(false);
  let outcome = $state<Outcome | null>(null);
  // Cells changed since the last check, whose findings are stale until it reruns.
  let pending = $state(new Set<string>());
  let lastExtension: Problem[] = [];
  // The plain sheet checks', and the LLM's, findings on the last checked sheet.
  let plain = $state<Problem[]>([]);
  let ai = $state<{ problems: Problem[]; reports: CheckReport[]; running: boolean }>({ problems: [], reports: [], running: false });
  let dismissed = $state(new Set<string>());
  let aiRun: AbortController | null = null;
  // What each row is checked as: the caller's picks, and the last check's account of it.
  // An axis the check can't infer waits for a pick.
  let resolution = $state<TypeResolution>({});
  let types = $state<{
    taxonomy: TypeTaxonomy;
    columns: { host: TypeColumn[]; sample: TypeColumn[] };
    context: { host: ResolvedAxisContext | null; sample: ResolvedAxisContext | null };
  } | null>(null);
  function resolve(axis: 'host' | 'sample', r: AxisResolution) {
    resolution = { ...resolution, [axis]: r };
    if (outcome) runValidate();
  }

  // Other samples start over: their changes, picks and findings mean nothing here.
  const namesKey = $derived(names.join('\n'));
  let checkedNames: string | null = null;
  $effect(() => {
    if (namesKey === checkedNames) return;
    checkedNames = namesKey;
    outcome = null;
    aiRun?.abort();
    aiRun = null;
    plain = [];
    ai = { problems: [], reports: [], running: false };
    dismissed = new Set();
    changes = new Map();
    pending = new Set();
    resolution = {};
    types = null;
  });
  // Nothing is checked until Validate; after that, edits, picks and replaced rows (after a
  // save) keep the findings current. Before it, the rows' host and sample types are read
  // so the pickers start filled.
  let checkedRows: Record<string, string>[] | null = null;
  $effect(() => {
    if (loading || !rows.length || checkedRows === rows) return;
    checkedRows = rows;
    if (outcome) runValidate();
    else detectTypes();
  });

  function metameqFile(input: MetameqInput): File {
    return new File([input.tsv], 'metadata.tsv', { type: 'text/tab-separated-values' });
  }
  /** The host and sample type pickers, from a check's (or a type read's) result. */
  function readTypes(result: MetameqValidationResult, input: MetameqInput) {
    // Only the sheet's own columns hold a type, not the copies metameq reads too.
    const own = new Set(input.headers);
    if (result.typeColumns)
      for (const a of ['host', 'sample'] as const) result.typeColumns[a] = result.typeColumns[a].filter((c) => own.has(c.column));
    if (result.taxonomy && result.typeColumns)
      types = {
        taxonomy: result.taxonomy,
        columns: result.typeColumns,
        context: result.resolvedContext ?? { host: null, sample: null }
      };
  }
  async function detectTypes() {
    const key = namesKey;
    try {
      const input = metameqInput(sheet, changes);
      const result = await metameq.validate(metameqFile(input), resolution, true);
      if (key === namesKey && !outcome) readTypes(result, input);
    } catch {
      // Validate reports whatever went wrong.
    }
  }

  // A change made while a check runs waits for it, then checks again.
  let recheck = false;
  async function runValidate() {
    if (!names.length) return;
    if (validating) {
      recheck = true;
      return;
    }
    validating = true;
    const checking = new Set(changes.keys());
    try {
      const input = metameqInput(sheet, changes);
      const result = (await metameq.validate(metameqFile(input), resolution)) as MetameqValidationResult & { review?: Review };
      readTypes(result, input);
      if (result.needsTypeResolution) {
        outcome = { issues: new Map(), problems: [], errors: [], reviewed: false, needsType: true };
        return;
      }
      const review = result.review;
      const errors = (review?.errors ?? result.errors ?? []).map((e) => e.message);
      lastExtension = extensionFixes(input, result.extendedMetadata, result.transformedFields);
      plain = sheetChecks(input);
      runAi(input, review ?? null, result.taxonomy);
      outcome = review ? { ...placed(review, input), errors, reviewed: true } : { issues: new Map(), problems: [], errors, reviewed: false };
      pending = new Set([...pending].filter((k) => !checking.has(k) && changes.has(k)));
    } catch (e) {
      outcome = { issues: new Map(), problems: [], errors: [e instanceof Error ? e.message : String(e)], reviewed: false };
    } finally {
      validating = false;
      if (recheck) {
        recheck = false;
        runValidate();
      }
    }
  }
  // metameq's findings, then what its extension fills in (offered, never marked).
  function placed(review: Review, input: MetameqInput): Placed {
    const p = placeReview(review, input, ID);
    return { issues: p.issues, problems: [...p.problems, ...lastExtension] };
  }

  // A sample name used twice: found from the names alone, so shown whether or not the
  // check can run.
  const repeats = $derived(repeatedNames(names, ID));

  // The findings as shown: none on a cell changed since the check, and a failed or
  // skipped check as a table-level problem, so everything reads from one list.
  // A refusal of a whole row is marked on its name.
  const refusedHere = $derived(server.map((p) => (p.at?.column === idColumn.label ? { ...p, at: { ...p.at, column: ID } } : p)));
  const lastLine = (msg: string) => msg.trim().split('\n').filter(Boolean).at(-1) ?? msg;
  const checkFailed = $derived((outcome?.errors ?? []).map((e): Problem => ({ level: 'error', message: `Couldn't validate: ${lastLine(e)}` })));
  const shownProblems = $derived<Problem[]>([
    ...repeats,
    ...checkFailed,
    ...(outcome?.needsType
      ? [{ level: 'warning', message: `Not checked: pick a ${[!types?.context.host && 'host', !types?.context.sample && 'sample type'].filter(Boolean).join(' and ')}` } as Problem]
      : []),
    ...(['host', 'sample'] as const).flatMap((axis): Problem[] => {
      const n = types?.context[axis]?.unrecognized?.length ?? 0;
      return outcome?.reviewed && n
        ? [{ level: 'warning', message: `${n} ${n === 1 ? 'row has' : 'rows have'} no ${axis === 'host' ? 'host' : 'sample'} type, so ${n === 1 ? 'it was' : 'they were'} not checked` }]
        : [];
    }),
    ...[...refusedHere, ...(outcome?.problems ?? []), ...plain, ...(settings.llm.enabled ? ai.problems : [])].filter(
      (p) => (!p.at || !pending.has(`${p.at.row}:${p.at.column}`)) && !(p.ai && dismissed.has(dismissKey(p)))
    )
  ]);
  $effect(() => {
    mustFix = shownProblems.filter((p) => p.level === 'error' && !checkFailed.includes(p));
  });
  // A clean check needs no band below the toolbar; it says so beside Revalidate.
  const band = $derived(shownProblems.length > 0 || (settings.llm.enabled && ai.running));
  const shownIssues = $derived(
    new Map([
      ...[...(outcome?.issues ?? new Map<string, string>())].filter(([k]) => !pending.has(k)),
      ...repeats.map((p): [string, string] => [`${p.at!.row}:${ID}`, p.message]),
      ...refusedHere.flatMap((p): [string, string][] => (p.at && !pending.has(`${p.at.row}:${p.at.column}`) ? [[`${p.at.row}:${p.at.column}`, p.message]] : []))
    ])
  );
  const autoFixable = $derived(shownProblems.filter((p) => p.fix?.source === 'auto'));

  // --- the history: each action one step, undone and redone here (the grid keeps none)
  const history = new SheetHistory();
  let historyV = $state(0);
  const canUndo = $derived.by(() => {
    void historyV;
    return history.canUndo;
  });
  const canRedo = $derived.by(() => {
    void historyV;
    return history.canRedo;
  });
  /** Show the history's changes, and check again the cells that moved. */
  function show(cells: string[] | undefined) {
    if (!cells?.length) return;
    historyV++;
    changes = history.now;
    pending = new Set([...pending, ...cells]);
    if (outcome) runValidate();
  }
  const change = (next: Changes) => show(history.record(next));
  const undo = () => show(history.undo());
  const redo = () => show(history.redo());
  // Changes replaced from outside: a save wrote some (or all), or the sheet started over.
  $effect(() => {
    if (changes === history.now) return;
    history.commit(changes);
    untrack(() => historyV++);
  });

  const applyFixes = (fixable: Problem[]) => change(withFixes(changes, fixable));
  function onedit(edits: { row: number; column: string; value: string }[]) {
    const cells = edits.filter((e) => e.column !== ID);
    if (cells.length) change(withEdits(sheet, changes, cells));
  }
  const CONFIRM_REVERT_ABOVE = 5;
  let confirmRevert = $state(false);
  function revertAll() {
    confirmRevert = false;
    change(new Map());
  }
  const askRevert = () => (changes.size > CONFIRM_REVERT_ABOVE ? (confirmRevert = true) : revertAll());

  // ⌘Z / ⇧⌘Z (and Ctrl-Y off a Mac), from anywhere in the sheet but a text box, or from
  // nowhere in particular when the sheet is on top (a fix's Apply leaves no focus).
  const MAC = typeof navigator !== 'undefined' && /Mac|iP(hone|ad)/.test(navigator.platform);
  const MOD = MAC ? '⌘' : 'Ctrl-';
  let toolbarEl = $state<HTMLElement>();
  function mine(t: EventTarget | null): boolean {
    const scope = toolbarEl?.parentElement;
    if (!scope || confirmRevert) return false;
    if (t instanceof Element && t !== document.body) return scope.contains(t);
    const top = [...document.querySelectorAll('[role=dialog]')].at(-1);
    return top ? top.contains(scope) : !scope.closest('[role=dialog]');
  }
  function onkey(e: KeyboardEvent) {
    if (!editable || e.defaultPrevented || e.altKey || !(e.metaKey || e.ctrlKey)) return;
    const k = e.key.toLowerCase();
    const redoKey = (k === 'z' && e.shiftKey) || (k === 'y' && !MAC && !e.shiftKey);
    if (!(redoKey || (k === 'z' && !e.shiftKey))) return;
    const t = e.target;
    if (t instanceof Element && t.closest('input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable]')) return;
    if (!mine(t)) return;
    e.preventDefault();
    if (redoKey) redo();
    else undo();
  }

  // The LLM checks, after each metameq check, when Settings turns them on. A newer check
  // aborts an older run; answers are cached, so a recheck re-asks only what changed.
  function runAi(input: MetameqInput, review: Review | null, taxonomy: TypeTaxonomy | null) {
    aiRun?.abort();
    aiRun = null;
    const llm = settings.llm;
    if (!llm.enabled || !llm.baseUrl || !llm.model) {
      ai = { problems: [], reports: [], running: false };
      return;
    }
    const run = (aiRun = new AbortController());
    ai = { problems: ai.problems, reports: ai.reports, running: true };
    const ctx = { headers: input.headers, rows: input.rows, identifiers: new Set([...names, ...idColumn.values].filter(Boolean)), review, taxonomy };
    runChecks(CHECKS, ctx, { ...llm }, { signal: run.signal })
      .then((r) => aiRun === run && (ai = { ...r, running: false }))
      .catch(() => aiRun === run && (ai = { problems: [], reports: [], running: false }));
  }
  /** An AI finding, dismissed, stays so for the same value on a later check. */
  const dismissKey = (p: Problem) => [p.ai?.check, p.message, p.at?.column, p.at?.value, p.fix?.value].join('\u0000');
  const dismiss = (ps: Problem[]) => (dismissed = new Set([...dismissed, ...ps.map(dismissKey)]));
  let llmChecks = $state<{ show: (check?: string | null) => void }>();

  let grid = $state<{ focusCell: (row: number, column: string) => boolean; filter: (q: string) => void } | undefined>();
  let query = $state('');
  async function pick(p: Problem) {
    if (!p.at) return;
    if (!gridColumns.some((c) => c.name === p.at!.column)) onreveal?.(p.at.column);
    await focusAt(p.at.row, p.at.column);
  }
  /** Focus a cell; a grid given new rows or columns rebuilds, so retry until it can. */
  async function focusAt(row: number, column: string) {
    for (let attempt = 0; attempt < 40; attempt++) {
      await tick();
      if (grid?.focusCell(row, column)) return;
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  // Matched by the name in its pinned column: the grid's rows are not the objects
  // given to it.
  const focusName = $derived(idColumn.values[focusRow] || null);
  // Scrolled to once per row asked for.
  let focusedRow = -1;
  $effect(() => {
    if (focusRow < 0 || focusRow === focusedRow) return;
    focusedRow = focusRow;
    focusAt(focusRow, ID);
  });
</script>

<!-- The changes not yet written: in the findings band while it shows, which keeps
     the toolbar to one row. -->
{#snippet changed()}
  {#if changes.size || canUndo || canRedo}
    {#if changes.size}<span class="text-sm text-teal-700" title="Not saved">{changes.size} changed</span>{/if}
    <span class="isolate inline-flex">
      <Button size="xs" variant="outline" class="rounded-r-none" onclick={undo} disabled={!canUndo} title="Undo ({MOD}Z)">Undo</Button>
      <Button size="xs" variant="outline" class="-ml-px rounded-l-none" onclick={redo} disabled={!canRedo} title="Redo (⇧{MOD}Z)"
        >Redo</Button
      >
    </span>
    {#if changes.size}<TextLink tone="muted" class="text-sm" onclick={askRevert}>Revert all</TextLink>{/if}
  {/if}
{/snippet}

<svelte:window onkeydown={onkey} />

<div bind:this={toolbarEl} class="border-b border-gray-200 px-4 py-3 sm:px-6">
  <div class="flex w-full flex-col gap-2">
    <div class="flex w-full flex-wrap items-center gap-x-3 gap-y-2">
      <span class="shrink-0 text-sm text-gray-500 tabular-nums">{gridRows.length} × {gridColumns.length}</span>
      {@render lead?.()}
      <!-- The host and sample type the rows read as join the button once read; after a
           Validate, changing either checks again. -->
      <span class="isolate inline-flex items-stretch rounded-md shadow-xs" role="group" aria-label="Validator">
        <Button
          variant="secondary"
          class="shadow-none {types ? 'rounded-r-none' : ''}"
          title={validating ? (metameq.has('validation') ? 'Checking…' : `Loading the checker, ${metameq.loadProgress}%`) : 'Check again'}
          onclick={() => runValidate()}
        >
          {#if validating}
            <svg class="size-3.5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3" class="opacity-25" />
              <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
            </svg>
          {/if}
          {outcome ? 'Revalidate' : 'Validate'}
        </Button>
        {#if types}
          {@const hostValue = types.context.host?.mode === 'value' ? types.context.host.value : undefined}
          <TypePicker
            label="Host"
            columns={types.columns.host}
            types={types.taxonomy.hostTypes}
            context={types.context.host}
            rows={resolution.host?.rows ?? types.context.host?.rows ?? {}}
            guess={!resolution.host}
            class="-ml-px focus-within:z-10 [&_select]:rounded-none"
            onchange={(r) => resolve('host', r)}
          />
          <TypePicker
            label="Sample type"
            columns={types.columns.sample}
            types={hostValue ? (types.taxonomy.sampleTypesByHost[hostValue] ?? []) : Object.keys(types.taxonomy.hostOfSampleType).sort()}
            context={types.context.sample}
            rows={resolution.sample?.rows ?? types.context.sample?.rows ?? {}}
            guess={!resolution.sample}
            class="-ml-px focus-within:z-10 [&_select]:rounded-l-none"
            onchange={(r) => resolve('sample', r)}
          />
        {/if}
      </span>
      {#if outcome && !band && !validating}<span role="status" class="text-sm text-teal-700">✓ Nothing to fix</span>{/if}
      <span class="ml-auto flex flex-wrap items-center gap-2">
        {#if !band}{@render changed()}{/if}
        <TextInput
          type="search"
          placeholder="Search…"
          aria-label="Search samples"
          bind:value={query}
          oninput={() => grid?.filter(query)}
          class="w-32 shrink-0"
        />
        {@render actions?.()}
      </span>
    </div>
  </div>
</div>
{@render notice?.()}
<!-- What the check found, and its fixes: between the toolbar and the grid, set apart. -->
{#if band}
  <div class="max-h-[35vh] overflow-y-auto border-b border-gray-200 bg-gray-50 px-4 py-3 sm:px-6">
    <!-- A reader is shown the findings but offered no fix: there is no Save for it. -->
    <ProblemList
      problems={shownProblems}
      columnLabel={(c) => (c === ID ? idColumn.label : c)}
      onpick={pick}
      onfix={editable ? applyFixes : undefined}
      ondismiss={dismiss}
      onai={(c) => llmChecks?.show(c)}
    >
      {#snippet actions()}
        {@render changed()}
        {#if settings.llm.enabled}
          <LlmChecks
            bind:this={llmChecks}
            reports={ai.reports}
            running={ai.running}
            found={shownProblems.filter((p) => p.ai).length}
            endpoint={settings.llm.baseUrl}
          />
        {/if}
        {#if editable && autoFixable.length}
          <Button variant="outline" title="Fill in the {autoFixable.length} values metameq's standard gives" onclick={() => applyFixes(autoFixable)}
            >Fill {autoFixable.length} defaults</Button
          >
        {/if}
      {/snippet}
    </ProblemList>
  </div>
{/if}
<div class={fill ? "flex min-h-0 flex-1 flex-col" : "contents"}>
<Grid
  bind:this={grid}
  columns={gridColumns}
  rows={gridRows}
  issues={shownIssues}
  changes={changeNotes}
  height={fill ? undefined : height}
  {fill}
  cellClass={focusName ? (r) => (r[ID] === focusName ? 'bg-amber-50' : undefined) : undefined}
  {editable}
  onedit={editable ? onedit : undefined}
  editButtons={false}
  keepHistory={false}
  pinFirst
  selectable
  compact
  search={false}
  count={false}
  columnMenu={false}
/>
</div>

<ConfirmDialog bind:open={confirmRevert} title="Revert all {changes.size} changes?" confirmLabel="Revert all" onconfirm={revertAll}>
  Every changed cell goes back to its stored value. Undo ({MOD}Z) brings them back.
</ConfirmDialog>
