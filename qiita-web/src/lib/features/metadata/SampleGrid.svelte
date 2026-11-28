<script lang="ts">
  // The study's sample metadata, shown through Grid, read-only: sort, filter, select
  // and copy come from Grid; search is in this component's toolbar, above the grid
  // (Grid's own box is hidden). This component owns the Card shell, the
  // global/local column toggle, the geo Map, and metameq validation — which runs
  // automatically when the samples load. Fixes apply in the browser only: a changed cell
  // is tinted, its old value in its tooltip, and every fix re-checks the sheet. Nothing
  // is written back yet.
  import type { Biosample } from '$lib/api';
  import { settings } from '$lib/settings.svelte';
  import {
    cellText,
    geoPoint,
    sampleIdentity,
    availableIdentities,
    IDENTITY_LABEL,
    type Column,
    type GeoPoint,
    type IdentitySource
  } from '$lib/features/metadata/samples';
  import type { Problem, Row } from '$lib/table/model';
  import Card from '$lib/ui/Card.svelte';
  import GeoMap from '$lib/ui/GeoMap.svelte';
  import Modal from '$lib/ui/Modal.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Button from '$lib/ui/Button.svelte';
  import TextInput from '$lib/ui/TextInput.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';
  import Toggle from '$lib/ui/Toggle.svelte';
  import ProblemList from '$lib/ui/ProblemList.svelte';
  import Grid, { type Col } from '$lib/ui/grid/Grid.svelte';
  import { metameq } from '$lib/pyodide/pyodide.svelte';
  import type {
    AxisResolution,
    MetameqValidationResult,
    ResolvedAxisContext,
    TypeColumn,
    TypeResolution,
    TypeTaxonomy
  } from '$lib/pyodide/types';
  import { tick } from 'svelte';
  import type { Review } from './review';
  import { metameqInput, placeReview, withFixes, type Changes, type Placed } from './validate';
  import { collectRepairTargets, proposeRepairs, mergeRepairs } from './repair';
  import TypePicker from './TypePicker.svelte';

  // `total` and `loading` let the grid render while samples stream in. `bare`
  // drops the Card wrapper when the grid is already inside one (e.g. a tab).
  let {
    samples,
    columns,
    total = samples.length,
    loading = false,
    bare = false
  }: {
    samples: Biosample[];
    columns: Column[];
    total?: number;
    loading?: boolean;
    bare?: boolean;
  } = $props();

  // The pinned first column: which identity handle names each row. Only handles the
  // data carries are offered; reset if the current choice stops resolving.
  const identities = $derived(availableIdentities(samples));
  let identity = $state<IdentitySource>('biosample_accession');
  $effect(() => {
    if (identities.length && !identities.includes(identity)) identity = identities[0];
  });

  // Global fields only, or also the study's own (local) fields. The identity column is
  // first (left); global fields come before local — `columns` is already global-first.
  let showLocal = $state(true);
  const visibleColumns = $derived(showLocal ? columns : columns.filter((c) => c.scope === 'global'));
  const allCols = $derived<Column[]>([{ key: 'accession', label: 'Accession', scope: 'global' }, ...visibleColumns]);

  // The Sheet's view of the same data: the chosen identity first, then each field as a
  // plain text column; one row per biosample keyed by column name. Fields keep their
  // stored names, never humanized: the name is what metameq checks and what a sheet
  // must spell, so `Sample Name` and `sample_name` must not look alike here.
  const gridColumns = $derived<Col<Row>[]>(
    allCols.map((c) => ({
      name: c.key,
      label: c.key === 'accession' ? IDENTITY_LABEL[identity] : c.label,
      scope: c.scope
    }))
  );
  // Values changed in the browser (not saved), and the cells changed since the last
  // check, whose findings are stale until it reruns.
  let changes = $state<Changes>(new Map());
  let pending = $state(new Set<string>());
  const gridRows = $derived<Row[]>(
    samples.map((s, r) => {
      const cells: Row = { accession: sampleIdentity(s, identity) };
      for (const c of columns) cells[c.key] = changes.get(`${r}:${c.key}`)?.to ?? cellText(s, c.key);
      return cells;
    })
  );
  const reason = (label: string) => label.match(/\(([^)]*)\)\s*$/)?.[1];
  const changeNotes = $derived(
    new Map(
      [...changes].map(([k, c]) => {
        const why = reason(c.why);
        return [k, `Was '${c.from || '(empty)'}'${why ? ` · ${why}` : ''}`];
      })
    )
  );

  let mapOpen = $state(false);
  // Every located sample's point — the Map shows the study's geography.
  const points = $derived<GeoPoint[]>(samples.flatMap((s) => geoPoint(s) ?? []));

  // metameq validation of the loaded metadata (advisory, read-only): runs the same
  // engine the upload flow uses, paints findings on the grid, and lists them below.
  // Every field is validated, shown or not; picking a finding on a hidden local field
  // shows the local fields first.
  type Outcome = Placed & {
    errors: string[];
    reviewed: boolean;
    /** No host or sample type to check against yet: the type picker asks. */
    needsType?: boolean;
  };
  let validating = $state(false);
  let outcome = $state<Outcome | null>(null);

  // Kept from the last metameq run so the "Suggest fixes" button can run the LLM pass
  // over it without re-validating. `review` is mutated in place by mergeRepairs.
  let lastReview = $state<Review | null>(null);
  let lastInput = $state<ReturnType<typeof metameqInput> | null>(null);
  let lastTaxonomy = $state<TypeTaxonomy | null>(null);
  let suggesting = $state(false);

  // What each row is validated as: the caller's picks (empty until they pick), and the
  // last check's account of it, which the pickers show.
  let resolution = $state<TypeResolution>({});
  let types = $state<{
    taxonomy: TypeTaxonomy;
    columns: { host: TypeColumn[]; sample: TypeColumn[] };
    context: { host: ResolvedAxisContext | null; sample: ResolvedAxisContext | null };
  } | null>(null);
  // The validator's settings (what each row is checked as) sit in the toolbar's second
  // row, shown only when asked for; the toggle says what needs attention.
  const axisLabel = (c: ResolvedAxisContext | null) => (c?.mode === 'value' ? c.value : c?.column);
  const untypedCount = $derived(
    (types?.context.host?.unrecognized?.length ?? 0) + (types?.context.sample?.unrecognized?.length ?? 0)
  );
  const unpicked = $derived(!!types && (!axisLabel(types.context.host) || !axisLabel(types.context.sample)));
  let typesOpen = $state(false);
  function resolve(axis: 'host' | 'sample', r: AxisResolution) {
    resolution = { ...resolution, [axis]: r };
    runValidate();
  }
  let sheet = $state<{ focusCell: (row: number, column: string) => boolean; filter: (q: string) => void } | undefined>();

  // Search lives in this toolbar, not in the grid: Grid's own box is hidden and this
  // drives its filter.
  let query = $state('');
  // A new/growing sample set makes a prior validation stale (row indices shift), so drop it.
  $effect(() => {
    void samples;
    outcome = null;
    lastReview = null;
    changes = new Map();
    pending = new Set();
    resolution = {};
    types = null;
  });
  // Validate automatically once the study's samples have loaded, and again on every
  // type pick or fix. Keyed on the sample set's identity so it runs once per study.
  let autoValidatedFor: Biosample[] | null = null;
  $effect(() => {
    if (loading || validating || !samples.length || autoValidatedFor === samples) return;
    autoValidatedFor = samples;
    runValidate();
  });
  // A fix made while a check runs waits for it, then checks again.
  let recheck = false;
  async function runValidate() {
    if (!samples.length) return;
    if (validating) {
      recheck = true;
      return;
    }
    validating = true;
    const checking = new Set(changes.keys());
    try {
      const input = metameqInput(samples, columns, changes);
      const file = new File([input.tsv], 'metadata.tsv', { type: 'text/tab-separated-values' });
      const result = (await metameq.validate(file, resolution)) as MetameqValidationResult & { review?: Review };
      if (result.taxonomy && result.typeColumns)
        types = {
          taxonomy: result.taxonomy,
          columns: result.typeColumns,
          context: result.resolvedContext ?? { host: null, sample: null }
        };
      if (result.needsTypeResolution) {
        outcome = { issues: new Map(), problems: [], errors: [], reviewed: false, needsType: true };
        return;
      }
      const review = result?.review;
      const errors = (review?.errors ?? result?.errors ?? []).map((e) => e.message);
      // Keep the review for an on-demand LLM pass (the "Suggest fixes" button); metameq
      // itself never calls out, so validating stays offline and free.
      lastReview = review ?? null;
      lastInput = input;
      lastTaxonomy = result.taxonomy;
      outcome = review
        ? {
            ...placeReview(review, input, 'accession'),
            errors,
            reviewed: true
          }
        : { issues: new Map(), problems: [], errors, reviewed: false };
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

  // The findings as shown: none on a cell changed since the check, and a failed or
  // skipped check as a table-level problem, so everything reads from one list.
  const lastLine = (msg: string) => msg.trim().split('\n').filter(Boolean).at(-1) ?? msg;
  const shownProblems = $derived<Problem[]>([
    ...(outcome?.errors ?? []).map((e): Problem => ({ level: 'error', message: `Couldn't validate: ${lastLine(e)}` })),
    ...(outcome?.needsType
      ? [{ level: 'warning', message: `Not checked: pick a ${[!types?.context.host && 'host', !types?.context.sample && 'sample type'].filter(Boolean).join(' and ')} above` } as Problem]
      : []),
    ...(['host', 'sample'] as const).flatMap((axis): Problem[] => {
      const n = types?.context[axis]?.unrecognized?.length ?? 0;
      return outcome?.reviewed && n
        ? [{ level: 'warning', message: `${n} ${n === 1 ? 'row has' : 'rows have'} no ${axis === 'host' ? 'host' : 'sample'} type, so ${n === 1 ? 'it was' : 'they were'} not checked` }]
        : [];
    }),
    ...(outcome?.problems ?? []).filter((p) => !p.at || !pending.has(`${p.at.row}:${p.at.column}`))
  ]);
  const shownIssues = $derived(
    new Map([...(outcome?.issues ?? new Map<string, string>())].filter(([k]) => !pending.has(k)))
  );
  const autoFixable = $derived(shownProblems.filter((p) => p.fix?.source === 'auto'));

  function applyFixes(fixable: Problem[]) {
    const next = withFixes(changes, fixable);
    const touched = fixable.flatMap((p) => (p.at ? [`${p.at.row}:${p.at.column}`] : []));
    changes = next;
    pending = new Set([...pending, ...touched]);
    runValidate();
  }
  function undoAll() {
    pending = new Set([...pending, ...changes.keys()]);
    changes = new Map();
    runValidate();
  }
  // Ask the user's endpoint to resolve the values metameq's deterministic rules left
  // unknown, fold the guesses into the same findings, and refresh the proposed-fix list.
  // Advisory: a failure leaves metameq's own findings untouched.
  async function runSuggest() {
    const review = lastReview;
    const input = lastInput;
    if (!review || !input || suggesting) return;
    suggesting = true;
    try {
      const targets = collectRepairTargets(review, lastTaxonomy);
      if (targets.length) mergeRepairs(review, await proposeRepairs(targets, settings.llm));
      outcome = {
        ...placeReview(review, input, 'accession'),
        errors: outcome?.errors ?? [],
        reviewed: true
      };
    } catch {
      /* normalizer is advisory; ignore */
    } finally {
      suggesting = false;
    }
  }
  async function pick(p: Problem) {
    if (!p.at) return;
    if (!gridColumns.some((c) => c.name === p.at!.column)) showLocal = true;
    // A grid given new columns rebuilds; retry until it can take the focus.
    for (let attempt = 0; attempt < 40; attempt++) {
      await tick();
      if (sheet?.focusCell(p.at.row, p.at.column)) return;
      await new Promise((r) => setTimeout(r, 50));
    }
  }
</script>

{#snippet toolbar()}
  <!-- What's shown, what it's checked as, and the fixes; the type pickers open in a
       second row. Wraps onto further lines on a narrow screen. -->
  <div class="flex w-full flex-col gap-2">
    <div class="flex w-full flex-wrap items-center gap-x-3 gap-y-2">
      <span class="shrink-0 text-sm text-gray-500 tabular-nums">{gridRows.length} × {gridColumns.length}</span>
      <!-- Which identity names the (first, left) column. -->
      <label class="inline-flex items-center gap-1.5 text-sm text-gray-700">
        <span class="text-gray-500">ID</span>
        <Select bind:value={identity} class="w-40">
          {#each identities as src (src)}<option value={src}>{IDENTITY_LABEL[src]}</option>{/each}
        </Select>
      </label>
      <Toggle bind:checked={showLocal} label="Show local metadata" class="select-none" />
      <Button variant="outline" onclick={() => (mapOpen = true)} disabled={!points.length}>Map</Button>
      <!-- The check runs in the background from the start; this only shows its settings. -->
      <Button
        variant="outline"
        aria-expanded={typesOpen}
        title={validating ? (metameq.has('validation') ? 'Checking…' : `Loading the checker, ${metameq.loadProgress}%`) : undefined}
        onclick={() => (typesOpen = !typesOpen)}
      >
        {#if validating}
          <svg class="size-3.5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3" class="opacity-25" />
            <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
          </svg>
        {/if}
        Validator
        {#if !validating && unpicked}<span class="font-normal text-amber-700">· pick a type</span>
        {:else if !validating && untypedCount}<span class="font-normal text-amber-700">· {untypedCount} untyped</span>{/if}
        <svg class="size-4 transition-transform {typesOpen ? 'rotate-180' : ''}" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"
          ><path
            fill-rule="evenodd"
            d="M5.22 8.22a.75.75 0 0 1 1.06 0L10 11.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 9.28a.75.75 0 0 1 0-1.06Z"
            clip-rule="evenodd"
          /></svg
        >
      </Button>
      <span class="ml-auto flex flex-wrap items-center gap-2">
        {#if changes.size}
          <span class="text-sm text-teal-700" title="Not saved">{changes.size} changed</span>
          <TextLink tone="muted" class="text-sm" onclick={undoAll}>Undo</TextLink>
        {/if}
        <!-- The metadata assistant (Settings → Metadata assistant), once there's a check. -->
        {#if settings.llm.enabled && outcome?.reviewed}
          <Button
            variant="outline"
            onclick={() => runSuggest()}
            disabled={suggesting || validating || !lastReview}
            title="Ask your AI endpoint for the rest"
          >
            {suggesting ? 'Suggesting…' : 'Suggest fixes'}
          </Button>
        {/if}
        {#if autoFixable.length}
          <Button variant="primary" title="Apply the {autoFixable.length} fixes metameq is sure of" onclick={() => applyFixes(autoFixable)}
            >Auto-fix {autoFixable.length}</Button
          >
        {/if}
        <TextInput
          type="search"
          placeholder="Search…"
          aria-label="Search samples"
          bind:value={query}
          oninput={() => sheet?.filter(query)}
          class="w-32 shrink-0"
        />
      </span>
    </div>
    {#if typesOpen}
      {#if types}
        {@render pickers()}
      {:else}
        <p class="text-sm text-gray-500">
          {metameq.has('validation') ? 'Checking…' : `Loading the checker, ${metameq.loadProgress}%…`}
        </p>
      {/if}
    {/if}
  </div>
{/snippet}

{#snippet pickers()}
  <!-- What each row is validated as. -->
  <div class="flex flex-wrap items-center gap-x-5 gap-y-2">
    {#if types}
      {@const hostValue = types.context.host?.mode === 'value' ? types.context.host.value : undefined}
      <TypePicker
        label="Host"
        columns={types.columns.host}
        types={types.taxonomy.hostTypes}
        context={types.context.host}
        rows={resolution.host?.rows ?? {}}
        onchange={(r) => resolve('host', r)}
      />
      <TypePicker
        label="Sample type"
        columns={types.columns.sample}
        types={hostValue ? (types.taxonomy.sampleTypesByHost[hostValue] ?? []) : Object.keys(types.taxonomy.hostOfSampleType).sort()}
        context={types.context.sample}
        rows={resolution.sample?.rows ?? {}}
        onchange={(r) => resolve('sample', r)}
      />
    {/if}
  </div>
{/snippet}

{#snippet grid()}
  <!-- The grid runs to the card's edges (it draws its own top border); only the text
       around it is padded. -->
  {#if loading}
    <p class="px-4 py-2 text-xs text-gray-500 sm:px-6">Loading {samples.length} of {total}…</p>
  {/if}
  <Grid
    bind:this={sheet}
    columns={gridColumns}
    rows={gridRows}
    issues={shownIssues}
    changes={changeNotes}
    height="60vh"
    pinFirst
    selectable
    compact
    search={false}
    count={false}
    columnMenu={false}
  />
  {#if outcome}
    <div class="border-t border-gray-200 px-4 py-3 sm:px-6">
      <ProblemList problems={shownProblems} onpick={pick} onfix={applyFixes} />
    </div>
  {/if}
{/snippet}

{#if bare}
  <div class="border-b border-gray-200 px-4 py-3 sm:px-6">{@render toolbar()}</div>
  {@render grid()}
{:else}
  <Card title="Sample metadata" bodyClass="">
    {#snippet actions()}{@render toolbar()}{/snippet}
    {@render grid()}
  </Card>
{/if}

<Modal
  bind:open={mapOpen}
  title="Geographic distribution — {points.length} samples"
>
  <GeoMap {points} />
</Modal>
