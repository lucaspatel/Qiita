<script lang="ts">
  // The study's processing lineage: one DAG per prep protocol, derived in the
  // browser from the routes `lineage/sources.ts` reads (see `lineage/model.ts`).
  // This lays the graph out (columns by depth from the roots) and lists a clicked
  // node's samples; a feature table's node also plots it.
  import { api } from '$lib/api';
  import {
    ASSEMBLY_STATS,
    assemblyStats,
    buildLineage,
    canRerun,
    liveOnly,
    MASK_STATS,
    type AssemblyStat,
    type LineageSample,
    tableKey,
    tableRef,
    type LineageGroup,
    type LineageNode,
    type LineageState,
    type TableColumns,
    type TableRef
  } from '$lib/lineage/model';
  import {
    biosampleName,
    loadLineageInputs,
    studyTable,
    tableColumns,
    type LineageStep,
    type LoadedLineage
  } from '$lib/lineage/sources';
  import Alert from './Alert.svelte';
  import Badge, { type BadgeTone } from './Badge.svelte';
  import Button from './Button.svelte';
  import Card from './Card.svelte';
  import Icon from './Icon.svelte';
  import PanelMessage from './PanelMessage.svelte';
  import { CHECK } from './styles';
  import Grid from './grid/Grid.svelte';
  import { untrack } from 'svelte';
  import { labelHeader, sampleIdentity } from '$lib/features/metadata/samples';
  import ValueScatter from './ValueScatter.svelte';
  import PcoaPlot from './PcoaPlot.svelte';
  import SpikeIn from './SpikeIn.svelte';
  import { FLAG_LABEL } from '$lib/spikein';
  import { loadSpikeIn, type SpikeData, type SpikeRow } from '$lib/spikeinLoad';
  import Spinner from './Spinner.svelte';
  import TextLink from './TextLink.svelte';
  import { cn } from '$lib/utils';
  import { pyworker, type Pcoa, type Permanova } from '$lib/pyodide/pyodide.svelte';
  import FeatureTableGrid from './FeatureTableGrid.svelte';
  import Select from './Select.svelte';
  import { isRunnable, takesFor, workflowsFor } from '$lib/nodeWorkflows';
  import WorkflowForm from './WorkflowForm.svelte';
  import ClassifyForm from './ClassifyForm.svelte';
  import { dropEmptySamples, keepFeatures, type FeatureTable, type ReferenceHandle } from '$lib/featureTable';
  import ColorPanel from './ColorPanel.svelte';
  import { colorBy, defaultColorVar, fieldValue, natural, shapeBy } from '$lib/colorBy';
  import { metadataFields } from '$lib/features/metadata/samples';
  import type { ApiResult, MetaField } from '$lib/api';
  import { studyMetadata } from '$lib/studyMetadata.svelte';
  import { loadPlotPrefs, savePlotPrefs } from '$lib/plotPrefs';
  import {
    isViewId,
    loadViews,
    saveViews,
    viewId,
    withViews,
    type TableView
  } from '$lib/tableViews';

  // `studyIdx` is 0 while the page resolves it, and `studyHandle` (the study's QS,
  // which feature tables are asked for by) null until its record is in: the card
  // shows the one loading indicator from the page's first paint.
  let {
    studyIdx,
    studyHandle,
    sampleCount = null,
    onadd
  }: {
    studyIdx: number;
    studyHandle: string | null;
    /** The study's biosamples, once known: with none yet, the next step is adding them. */
    sampleCount?: number | null;
    onadd?: () => void;
  } = $props();
  const handle = () => {
    if (studyHandle == null) throw new Error('feature table read before the study record');
    return studyHandle;
  };

  let inputs = $state.raw<LoadedLineage | null>(null);
  // Each table's columns, as they load (see `loadTables`), and the ones that failed.
  let tables = $state.raw<Map<string, TableColumns>>(new Map());
  let tableErrors = $state.raw<string[]>([]);
  // -1 until the reads start (they wait for the study's handle).
  let tablesPending = $state(-1);
  let tablesTotal = $state(0);
  let tablesFor: LoadedLineage | null = null;
  $effect(() => {
    if (inputs && studyHandle && tablesFor !== inputs) {
      tablesFor = inputs;
      const idx = studyIdx;
      untrack(() => loadTables(idx));
    }
  });
  // Sample labels are their biosamples' public names, which arrive with the study's
  // metadata; the graph draws before them. A table's columns are keyed by those
  // names, so the tables join only once they are in.
  // A failed metadata load leaves the samples unnamed rather than the graph waiting.
  const namesError = $derived(studyMetadata.studyIdx === studyIdx ? studyMetadata.error : '');
  const names = $derived(
    studyMetadata.ready(studyIdx)
      ? new Map(studyMetadata.samples.map((b) => [b.biosample_idx, biosampleName(b)]))
      : namesError
        ? new Map<number, ReturnType<typeof biosampleName>>()
        : null
  );
  // The graph draws once, whole: after its inputs, the sample names and every
  // table have answered, so no node pops in later.
  const fresh = $derived(
    inputs && names && tablesPending === 0 ? { groups: buildLineage({ ...inputs, names, tables }) } : null
  );
  // A reload (after a submit) keeps the last whole graph on screen until the new one is.
  let shown = $state.raw<{ idx: number; groups: LineageGroup[] } | null>(null);
  $effect(() => {
    if (fresh) shown = { idx: studyIdx, groups: fresh.groups };
  });
  const data = $derived(fresh ?? (shown?.idx === studyIdx ? shown : null));
  // The one loading indicator: a step label (the first step not done) and a ring.
  // Each step holds a fixed share of the ring, filled by its own count as that
  // arrives (a step not yet counted is empty), so the ring reaches the end only
  // when every step has; `shownProgress` keeps it from ever moving back.
  const STEP_SHARE = { study: 0.05, samples: 0.45, pools: 0.15, names: 0.2, tables: 0.15 };
  let steps = $state<Partial<Record<LineageStep, [number, number]>>>({});
  const loadState = $derived.by(() => {
    const meta = studyMetadata.studyIdx === studyIdx && studyIdx ? studyMetadata : null;
    const count = (what: string, got: [number, number] | null | undefined) =>
      got && { label: `Loading ${what} (${got[0].toLocaleString()} of ${got[1].toLocaleString()})…`, frac: got[1] ? got[0] / got[1] : 1 };
    const list: [keyof typeof STEP_SHARE, { label: string; frac: number }][] = [
      ['study', { label: 'Loading study…', frac: studyIdx && studyHandle != null ? 1 : 0 }],
      ['samples', count('sequenced samples', steps.samples) ?? { label: 'Loading sequenced samples…', frac: 0 }],
      ['pools', count('pools', steps.pools) ?? { label: 'Loading pools…', frac: 0 }],
      [
        'names',
        meta?.error
          ? { label: '', frac: 1 }
          : (count('sample names', meta?.total ? [meta.samples.length, meta.total] : null) ?? { label: 'Loading sample names…', frac: 0 })
      ],
      [
        'tables',
        count('feature tables', tablesPending >= 0 ? [tablesTotal - tablesPending, tablesTotal] : null) ?? {
          label: 'Loading feature tables…',
          frac: 0
        }
      ]
    ];
    return {
      label: list.find(([, x]) => x.frac < 1)?.[1].label ?? 'Loading…',
      progress: list.reduce((a, [k, x]) => a + STEP_SHARE[k] * x.frac, 0)
    };
  });
  let shownProgress = $state(0);
  $effect(() => {
    const p = loadState.progress;
    untrack(() => p > shownProgress && (shownProgress = p));
  });
  let error = $state('');
  // Selected node per group (keyed by prep protocol).
  let selected = $state<Record<string, string | null>>({});
  // The open "Run workflow" launcher per group: the node it runs from, and the
  // workflow picked for it.
  let launch = $state<Record<string, { from: string; workflow: string } | null>>({});
  // The prep_samples ticked in the launched-from node's table, per group.
  let chosen = $state<Record<string, number[]>>({});

  /** The open launcher's node and workflow in `g`, when one is open and something
   *  still applies there (a reload after a submit can leave nothing). */
  function launched(g: LineageGroup) {
    const ln = launch[g.prep_protocol];
    const node = ln ? g.nodes.find((n) => n.id === ln.from) : undefined;
    if (!ln || !node) return null;
    const choices = workflowsFor(node, g);
    if (!choices.length) return null;
    return { node, choices, workflow: choices.find((w) => w.id === ln.workflow) ?? null };
  }

  function openLauncher(g: LineageGroup, node: LineageNode) {
    rerunOf = { ...rerunOf, [g.prep_protocol]: null };
    const ws = workflowsFor(node, g);
    const wf = ws.find((w) => !('note' in w)) ?? ws[0];
    launch = { ...launch, [g.prep_protocol]: { from: node.id, workflow: wf.id } };
    // A per-sample launch works on the node's table, ticked for every sample it can
    // take.
    const takes = takesFor(wf);
    if (!takes) return;
    selected = { ...selected, [g.prep_protocol]: node.id };
    chosen = {
      ...chosen,
      [g.prep_protocol]: g.samples.filter((s) => takes(s, node)).map((s) => s.prep_sample_idx)
    };
  }

  // Each group's feature-table views (see tableViews.ts), and the groups with them
  // drawn in: everything that reads the graph reads `groups`, not `data.groups`.
  let viewsFor = $state<Record<string, TableView[]>>({});
  // Superseded runs are drawn only on request, per group.
  let showSuperseded = $state<Record<string, boolean>>({});
  const supersededCount = (protocol: string) =>
    data?.groups.find((g) => g.prep_protocol === protocol)?.nodes.filter((n) => n.superseded).length ?? 0;
  const groups = $derived(
    (data?.groups ?? []).map((g) =>
      withViews(showSuperseded[g.prep_protocol] ? g : liveOnly(g), viewsFor[g.prep_protocol] ?? [])
    )
  );

  function setViews(protocol: string, views: TableView[]) {
    viewsFor = { ...viewsFor, [protocol]: views };
    saveViews(studyIdx, protocol, views);
  }

  /** Add a view of `from`'s table, select it, and start reading it. */
  function addView(g: LineageGroup, from: LineageNode, v: Omit<TableView, 'from'>) {
    const key = g.prep_protocol;
    const view: TableView = { ...v, from: from.id };
    const id = viewId(view);
    setViews(key, [...(viewsFor[key] ?? []).filter((x) => viewId(x) !== id), view]);
    launch = { ...launch, [key]: null };
    selected = { ...selected, [key]: id };
    if (from.table && !pcoaFor[id]) loadPcoa(id, from.table, key, view.taxonomy);
  }

  function removeView(g: LineageGroup, id: string) {
    const key = g.prep_protocol;
    setViews(key, (viewsFor[key] ?? []).filter((x) => viewId(x) !== id));
    if (selected[key] === id) selected = { ...selected, [key]: null };
  }

  /** The feature table a product node reads: its plot's key, what it is, and, for
   *  a view, the reference that classifies it; null for any other node. */
  function tableOf(
    g: LineageGroup,
    n: LineageNode
  ): { key: string; ref: TableRef; taxonomy?: ReferenceHandle } | null {
    if (n.kind !== 'product' || !n.table) return null;
    if (!isViewId(n.id)) return { key: n.id, ref: n.table };
    const v = (viewsFor[g.prep_protocol] ?? []).find((x) => viewId(x) === n.id);
    return v ? { key: n.id, ref: n.table, taxonomy: v.taxonomy } : null;
  }

  /** Select `n` (or clear it, when it is the selection), reading its table's plot the
   *  first time. */
  function toggleNode(g: LineageGroup, n: LineageNode) {
    const sel = selected[g.prep_protocol] ?? null;
    selected = { ...selected, [g.prep_protocol]: sel === n.id ? null : n.id };
    const t = tableOf(g, n);
    if (t && !pcoaFor[t.key]) loadPcoa(t.key, t.ref, g.prep_protocol, t.taxonomy);
  }

  function toggleChosen(g: LineageGroup, idxs: number[], on: boolean) {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to the function, never state
    const cur = new Set(chosen[g.prep_protocol] ?? []);
    for (const i of idxs) on ? cur.add(i) : cur.delete(i);
    chosen = { ...chosen, [g.prep_protocol]: [...cur] };
  }

  // Re-run (see `canRerun`): picks the failed samples of a node and re-drives their
  // tickets.
  let rerunOf = $state<Record<string, string | null>>({});
  let rerunResult = $state<Record<string, { busy: boolean; text: string; ok: boolean } | null>>({});
  const visibleTickets = $derived(new Set([...(inputs?.poolTickets.values() ?? [])].flat().map((t) => t.work_ticket_idx)));

  const rerunnable = (s: LineageSample, node: LineageNode) => canRerun(s, node, visibleTickets);

  function startRerun(g: LineageGroup, node: LineageNode) {
    const key = g.prep_protocol;
    launch = { ...launch, [key]: null };
    rerunOf = { ...rerunOf, [key]: node.id };
    rerunResult = { ...rerunResult, [key]: null };
    chosen = { ...chosen, [key]: g.samples.filter((x) => rerunnable(x, node)?.ok).map((x) => x.prep_sample_idx) };
  }

  async function rerun(g: LineageGroup, node: LineageNode) {
    const key = g.prep_protocol;
    const pick = new Set(chosen[key] ?? []);
    const tickets = [
      ...new Set(
        g.samples.flatMap((x) => {
          const r = pick.has(x.prep_sample_idx) ? rerunnable(x, node) : null;
          return r?.ok ? [r.ticket] : [];
        })
      )
    ];
    rerunResult = { ...rerunResult, [key]: { busy: true, text: '', ok: true } };
    const done: string[] = [];
    const failed: string[] = [];
    for (const t of tickets) {
      const r = await api.runWorkTicket(t);
      if (r.ok) done.push(`#${t}`);
      else failed.push(`#${t}: ${r.detail}`);
    }
    rerunResult = {
      ...rerunResult,
      [key]: {
        busy: false,
        ok: failed.length === 0,
        text: [done.length ? `Restarted ${done.join(', ')}` : '', ...failed].filter(Boolean).join('; ')
      }
    };
    rerunOf = { ...rerunOf, [key]: null };
    if (done.length) load(studyIdx);
  }
  let loadedFor = -1;

  $effect(() => {
    if (studyIdx && loadedFor !== studyIdx) {
      loadedFor = studyIdx;
      load(studyIdx);
    }
  });

  async function load(idx: number) {
    error = '';
    steps = {};
    tablesPending = -1;
    if (!shown) shownProgress = 0;
    studyMetadata.load(idx);
    const r = await loadLineageInputs(idx, (step, done, total) => {
      if (idx === studyIdx) steps = { ...steps, [step]: [done, total] };
    });
    if (idx !== studyIdx) return;
    if (!r.ok) {
      error = `HTTP ${r.status} — ${r.detail}`;
      inputs = null;
      return;
    }
    inputs = r.data;
    const built = buildLineage({ ...r.data, names: new Map(), tables });
    // Pick up the last settings chosen here; each is checked against the data
    // before it is used (see the validation effect and the depth restores).
    const color: Record<string, string> = {};
    const shape: Record<string, string> = {};
    const cont: Record<string, boolean> = {};
    const views: Record<string, TableView[]> = {};
    for (const g of built) {
      views[g.prep_protocol] = loadViews(idx, g.prep_protocol);
      const pr = loadPlotPrefs(idx, g.prep_protocol);
      if (pr.colorVar) color[g.prep_protocol] = pr.colorVar;
      if (pr.shapeVar) shape[g.prep_protocol] = pr.shapeVar;
      if (pr.continuous) cont[g.prep_protocol] = pr.continuous;
    }
    colorVar = color;
    viewsFor = views;
    shapeVar = shape;
    continuousFor = cont;
  }

  /** Read every table the graph has a node for. A table that fails is left out of
   *  the graph, and named above it. */
  function loadTables(idx: number) {
    const refs = new Map(inputs!.tableRuns.map((run) => [tableKey(tableRef(run)), tableRef(run)]));
    tables = new Map();
    tableErrors = [];
    tablesTotal = refs.size;
    tablesPending = refs.size;
    for (const [key, ref] of refs)
      studyTable(handle(), ref).then((r) => {
        if (idx !== studyIdx) return;
        // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a copy that is assigned whole, never mutated once state
        if (r.ok) tables = new Map(tables).set(key, tableColumns(r.data));
        // 404: no run of that setting covered this study, so it has no such table.
        else if (r.status !== 404) tableErrors = [...tableErrors, `${key}: ${r.detail}`];
        tablesPending--;
      });
  }

  const NODE_W = 170;
  const NODE_H = 76;
  const COL_GAP = 56;
  const ROW_GAP = 20;

  type Placed = { node: LineageNode; c: number; r: number };
  /** A "Run workflow" launcher, one column right of the node it runs from. */
  type Launcher = { from: Placed; c: number; r: number };

  /** Column = longest path from a root; rows stack within a column. A node some
   *  workflow can run from gets a launcher in the next column, below that column's
   *  nodes. */
  function layout(g: LineageGroup) {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to the function, never state
    const incoming = new Map<string, string[]>();
    for (const e of g.edges) incoming.set(e.target, [...(incoming.get(e.target) ?? []), e.source]);
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to the function, never state
    const depth = new Map<string, number>();
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to the function, never state
    const depthOf = (id: string, seen = new Set<string>()): number => {
      if (depth.has(id)) return depth.get(id)!;
      if (seen.has(id)) return 0; // a cycle would be a server bug; don't hang on it
      seen.add(id);
      const parents = incoming.get(id) ?? [];
      const d = parents.length ? Math.max(...parents.map((p) => depthOf(p, seen))) + 1 : 0;
      depth.set(id, d);
      return d;
    };
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to the function, never state
    const rows = new Map<number, number>();
    const placed: Placed[] = g.nodes.map((node) => {
      const c = depthOf(node.id);
      const r = rows.get(c) ?? 0;
      rows.set(c, r + 1);
      return { node, c, r };
    });
    const at = new Map(placed.map((p) => [p.node.id, p]));
    const launchers: Launcher[] = placed
      .filter((p) => workflowsFor(p.node, g).length)
      .map((from) => ({ from, c: from.c + 1, r: 0 }));
    for (const l of launchers) {
      l.r = rows.get(l.c) ?? 0;
      rows.set(l.c, l.r + 1);
    }
    const cols = Math.max(0, ...placed.map((p) => p.c), ...launchers.map((l) => l.c)) + 1;
    const maxRows = Math.max(1, ...rows.values());
    return {
      placed,
      at,
      launchers,
      width: cols * NODE_W + (cols - 1) * COL_GAP,
      height: maxRows * NODE_H + (maxRows - 1) * ROW_GAP
    };
  }
  const x = (c: number) => c * (NODE_W + COL_GAP);
  const y = (r: number) => r * (NODE_H + ROW_GAP);

  const STATE_ORDER: LineageState[] = [
    'completed',
    'processing',
    'pending',
    'failed',
    'invalidated',
    'not_started'
  ];
  const STATE_BAR: Record<LineageState, string> = {
    completed: 'bg-teal-500',
    processing: 'bg-blue-500',
    pending: 'bg-amber-400',
    failed: 'bg-red-500',
    invalidated: 'bg-red-300',
    not_started: 'bg-gray-300'
  };
  const STATE_TONE: Record<LineageState, BadgeTone> = {
    completed: 'green',
    processing: 'blue',
    pending: 'amber',
    failed: 'red',
    invalidated: 'red',
    not_started: 'gray'
  };
  // `not_started` -> "Not started" (CSS `capitalize` would make it "Not Started").
  const stateLabel = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace('_', ' ');
  // A banner between the plots and the samples table: its edge is on top.
  const EDGE = 'border-t border-b-0';
  // `short_read_metagenomics` → "Short read metagenomics".
  const protocolLabel = (p: string) => {
    const t = p.replaceAll('_', ' ');
    return t.charAt(0).toUpperCase() + t.slice(1);
  };

  function segments(n: LineageNode) {
    const total = Object.values(n.counts).reduce((a, b) => a + (b ?? 0), 0) || 1;
    return STATE_ORDER.filter((s) => n.counts[s]).map((s) => ({
      state: s,
      cls: STATE_BAR[s],
      pct: (100 * (n.counts[s] ?? 0)) / total
    }));
  }

  /** The split a node's bar draws, for its hover: the three states a tech acts on
   *  always, any other only when some sample is in it. */
  const ALWAYS: LineageState[] = ['completed', 'failed', 'not_started'];
  const split = (n: LineageNode) =>
    STATE_ORDER.filter((s) => n.counts[s] || (n.kind !== 'product' && ALWAYS.includes(s)))
      .map((s) => `${stateLabel(s)} ${(n.counts[s] ?? 0).toLocaleString()}`)
      .join(' · ');

  /** The node's second line: a view's reference, a table's sample count; none for a
   *  stage, whose bar carries its counts. */
  function subline(n: LineageNode): string {
    if (isViewId(n.id)) return n.detail ?? '';
    if (n.kind !== 'product') return '';
    const k = n.counts.completed ?? 0;
    return `${k.toLocaleString()} sample${k === 1 ? '' : 's'}`;
  }

  /** The nodes from a root down to `n` (inclusive) that measure a per-sample
   *  value, upstream first, so a node's table carries every count leading to it
   *  (Reads, then ASVs, ...). */
  function valueChain(g: LineageGroup, n: LineageNode): LineageNode[] {
    const byId = new Map(g.nodes.map((x) => [x.id, x]));
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to the function, never state
    const seen = new Set<string>();
    const walk = (id: string) => {
      if (seen.has(id)) return;
      seen.add(id);
      for (const e of g.edges) if (e.target === id) walk(e.source);
    };
    walk(n.id);
    // Upstream first: an ancestor sits at a lower depth than what it feeds.
    const depth = (id: string): number => {
      const parents = g.edges.filter((e) => e.target === id).map((e) => e.source);
      return parents.length ? Math.max(...parents.map(depth)) + 1 : 0;
    };
    return [...seen]
      .map((id) => byId.get(id)!)
      .filter((x) => x?.value_label)
      .sort((a, b) => depth(a.id) - depth(b.id));
  }

  // The lab's own name for a sample, beside its public one, so a tech finds it.
  const sampleName = (biosampleIdx: number) => {
    const b = studyMetadata.studyIdx === studyIdx ? studyMetadata.byIdx.get(biosampleIdx) : undefined;
    return b ? sampleIdentity(b, 'sample_name') : '';
  };
  const hasNames = (g: LineageGroup) => g.samples.some((s) => sampleName(s.biosample_idx));
  // A group spread over pools names each sample's: one biosample can be in two.
  const multiPool = (g: LineageGroup) => new Set(g.samples.map((s) => s.sequenced_pool_idx)).size > 1;

  function detailColumns(g: LineageGroup, n: LineageNode) {
    return [
      { key: 'sample', label: labelHeader(g.samples.map((s) => s.label_source)) },
      ...(hasNames(g) ? [{ key: 'name', label: 'Sample name' }] : []),
      ...(multiPool(g) ? [{ key: 'pool', label: 'Pool' }] : []),
      ...valueChain(g, n).map((v) => ({ key: `v:${v.id}`, label: v.value_label! })),
      ...statColumns(n),
      // Why a completed step yielded nothing ("0 reads after demux"), and the like.
      ...(g.samples.some((s) => s.cells[n.id]?.note) ? [{ key: 'note', label: 'Detail' }] : [])
    ];
  }

  /** The scatter of the first two counts on the way to `n`, over the rows the
   *  table currently shows; rows lacking a positive value for either are counted. */
  function scatter(g: LineageGroup, n: LineageNode, rows: Record<string, unknown>[]) {
    const chain = valueChain(g, n);
    if (chain.length < 2) return null;
    const [a, b] = chain;
    const points = rows.flatMap((r) => {
      const x = Number(r[`v:${a.id}`]);
      const y = Number(r[`v:${b.id}`]);
      return x > 0 && y > 0 ? [{ label: String(r.sample), x, y }] : [];
    });
    // Nothing to plot until some sample has both values (a run still pending).
    if (points.length === 0) return null;
    return {
      points,
      xLabel: a.value_label!,
      yLabel: b.value_label!,
      omitted: rows.length - points.length
    };
  }

  // A feature table's PCoA, by its `tableOf` key: fetched and computed (in the
  // Pyodide worker) the first time its node is selected, then kept; a new depth
  // recomputes from the kept table.
  type PcoaState =
    | { state: 'loading' }
    // `dropped`: a filtered view's samples left with no ASV, left out of the plot.
    | { state: 'ok'; table: FeatureTable; pcoa: Pcoa; busy: boolean; dropped: string[] }
    | { state: 'error'; message: string };
  // Raw: entries are only ever replaced, and the feature table inside is posted to
  // the worker, which cannot clone a reactive proxy.
  let pcoaFor = $state.raw<Record<string, PcoaState>>({});

  async function loadPcoa(processingIdx: string, ref: TableRef, protocol: string, taxonomy?: ReferenceHandle) {
    pcoaFor = { ...pcoaFor, [processingIdx]: { state: 'loading' } };
    // Anything thrown on the way ends in the panel's error, never an endless spinner.
    const loaded = await studyTable(handle(), ref, taxonomy).catch(
      (e): ApiResult<FeatureTable> => ({ ok: false, status: 0, detail: String(e) })
    );
    if (!loaded.ok) {
      pcoaFor = { ...pcoaFor, [processingIdx]: { state: 'error', message: `feature table: ${loaded.detail}` } };
      return;
    }
    // A view keeps the features its reference classifies, and drops the samples
    // left with none; a whole table with an empty sample is a fault the worker reports.
    const { table: data, dropped } = taxonomy
      ? dropEmptySamples(keepFeatures(loaded.data, (f) => loaded.data.taxonomyOf.has(f)))
      : { table: loaded.data, dropped: [] };
    // The ordination needs three samples (`ordination.py`); say why a view has none.
    if (taxonomy && data.samples.length < 3) {
      const ref = `${taxonomy.name} ${taxonomy.version}`;
      const message = data.features.length
        ? `Only ${data.samples.length} sample${data.samples.length === 1 ? '' : 's'} hold a feature ${ref} classifies; a PCoA needs three.`
        : `${ref} classifies none of these features.`;
      pcoaFor = { ...pcoaFor, [processingIdx]: { state: 'error', message } };
      return;
    }
    const table = { ok: true as const, data };
    try {
      let pcoa = await pyworker.pcoa(table.data, null, processingIdx);
      // Restore the last depth, if a sample still has exactly that depth, before
      // anything is shown, so the plot draws once at the depth it will stay at.
      const saved = loadPlotPrefs(studyIdx, protocol).pcoaDepth;
      if (saved != null && table.data.valueKind === 'count') {
        try {
          if (!pcoa.depths.includes(saved)) throw new Error('no sample has that depth any more');
          pcoa = await pyworker.pcoa(table.data, saved, processingIdx);
        } catch (e) {
          savePlotPrefs(studyIdx, protocol, { pcoaDepth: null });
          console.warn(`Saved PCoA depth ${saved} not restored:`, e);
        }
      }
      pcoaFor = { ...pcoaFor, [processingIdx]: { state: 'ok', table: table.data, pcoa, busy: false, dropped } };
    } catch (e) {
      pcoaFor = { ...pcoaFor, [processingIdx]: { state: 'error', message: `PCoA: ${String(e)}` } };
    }
  }

  async function rarefy(processingIdx: string, depth: number | null, protocol: string) {
    const cur = pcoaFor[processingIdx];
    if (cur?.state !== 'ok') return;
    pcoaFor = { ...pcoaFor, [processingIdx]: { ...cur, busy: true } };
    try {
      const pcoa = await pyworker.pcoa(cur.table, depth, processingIdx);
      pcoaFor = { ...pcoaFor, [processingIdx]: { ...cur, pcoa, busy: false } };
      savePlotPrefs(studyIdx, protocol, { pcoaDepth: depth });
    } catch (e) {
      // A depth that fails (e.g. too few samples reach it) is not remembered; the
      // unrarefied ordination still stands.
      savePlotPrefs(studyIdx, protocol, { pcoaDepth: null });
      pcoaFor = { ...pcoaFor, [processingIdx]: { ...cur, busy: false } };
      console.warn(`PCoA at depth ${depth} failed; kept the previous ordination:`, e);
    }
  }

  // Sample metadata for coloring, by sample label, from the study's shared
  // metadata (loaded once when the study opens).
  type MetaState = { state: 'loading' } | { state: 'ok'; byLabel: Record<string, Record<string, MetaField>> };
  const metaFor = $derived.by(() => {
    const out: Record<string, MetaState> = {};
    if (!data) return out;
    const ready = studyMetadata.ready(studyIdx);
    for (const g of groups) {
      if (!ready) {
        out[g.prep_protocol] = { state: 'loading' };
        continue;
      }
      const byLabel: Record<string, Record<string, MetaField>> = {};
      for (const s of g.samples) {
        const b = studyMetadata.byIdx.get(s.biosample_idx);
        if (b) byLabel[s.label] = metadataFields(b);
      }
      out[g.prep_protocol] = { state: 'ok', byLabel };
    }
    return out;
  });
  // The lineage can sit on a page that didn't start the load; this is a no-op
  // when the study is already loaded or loading.
  $effect(() => {
    if (studyIdx) studyMetadata.load(studyIdx);
  });

  // Each scatter's axis scales, once switched this visit (else the saved ones).
  let logFor = $state<Record<string, { xLog?: boolean; yLog?: boolean }>>({});
  // The variable each group's ordination is colored by, and whether its palette
  // is continuous.
  let colorVar = $state<Record<string, string>>({});
  let continuousFor = $state<Record<string, boolean>>({});

  function variablesOf(byLabel: Record<string, Record<string, MetaField>>): string[] {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to the function, never state
    const seen = new Set<string>();
    for (const f of Object.values(byLabel)) for (const k of Object.keys(f)) seen.add(k);
    return [...seen].sort(natural);
  }

  // `keys` are what the plot keys its markers by; `biosampleOf` maps a key to its
  // biosample's public name, the metadata key (identity for lineage labels; the
  // feature table's sidecar for its columns).
  const same = (k: string) => k;

  function coloringFor(g: LineageGroup, keys: string[], biosampleOf: (k: string) => string = same) {
    const m = metaFor[g.prep_protocol];
    const v = colorVar[g.prep_protocol];
    if (m?.state !== 'ok' || !v) return null;
    return colorBy(Object.fromEntries(keys.map((k) => [k, fieldValue(m.byLabel[biosampleOf(k)]?.[v])])), {
      continuous: continuousFor[g.prep_protocol] ?? false
    });
  }

  // The variable each group's markers are shaped by ('' for none).
  let shapeVar = $state<Record<string, string>>({});

  function shapingFor(g: LineageGroup, keys: string[], biosampleOf: (k: string) => string = same) {
    const m = metaFor[g.prep_protocol];
    const v = shapeVar[g.prep_protocol];
    if (m?.state !== 'ok' || !v) return null;
    return shapeBy(Object.fromEntries(keys.map((k) => [k, fieldValue(m.byLabel[biosampleOf(k)]?.[v])])));
  }

  // Settings restored from storage are checked once the metadata is in: an unset
  // color, or a saved variable the study no longer has, takes the default.
  $effect(() => {
    for (const g of groups) {
      const m = metaFor[g.prep_protocol];
      if (m?.state !== 'ok') continue;
      const vars = variablesOf(m.byLabel);
      const key = g.prep_protocol;
      const c = colorVar[key];
      // A study with no variables defaults to '' every time: set it once, not in a loop.
      const d = defaultColorVar(m.byLabel, vars);
      if ((!c || !vars.includes(c)) && c !== d) untrack(() => (colorVar = { ...colorVar, [key]: d }));
      const sh = shapeVar[key];
      if (sh && !vars.includes(sh)) untrack(() => (shapeVar = { ...shapeVar, [key]: '' }));
    }
  });

  // And saved whenever they change.
  $effect(() => {
    for (const g of groups) {
      const key = g.prep_protocol;
      savePlotPrefs(studyIdx, key, {
        colorVar: colorVar[key],
        shapeVar: shapeVar[key] ?? '',
        continuous: continuousFor[key] ?? false
      });
    }
  });

  // The PERMANOVA for each group's current (variable, depth), recomputed whenever
  // either changes; a stale answer (an older request's) is dropped.
  let permFor = $state<Record<string, Permanova | string | null>>({});
  // Per group, so one group's request doesn't drop another's answer.
  const permSeq: Record<string, number> = {};
  $effect(() => {
    for (const g of groups) {
      const sel = selected[g.prep_protocol];
      const node = sel ? g.nodes.find((n) => n.id === sel) : null;
      const t = node ? tableOf(g, node) : null;
      const pc = t ? pcoaFor[t.key] : undefined;
      if (pc?.state !== 'ok' || pc.busy) continue;
      const coloring = coloringFor(g, pc.pcoa.samples, (k) => pc.table.biosampleOf[k]);
      if (!coloring) continue;
      const key = g.prep_protocol;
      if (!coloring.groups) {
        untrack(() => (permFor = { ...permFor, [key]: 'A continuous variable has no groups to test.' }));
        continue;
      }
      const seq = (permSeq[key] = (permSeq[key] ?? 0) + 1);
      const groups = coloring.groups;
      untrack(() => (permFor = { ...permFor, [key]: null }));
      pyworker.permanova(groups, t!.key).then(
        (r) => seq === permSeq[key] && (permFor = { ...permFor, [key]: r }),
        (e) => seq === permSeq[key] && (permFor = { ...permFor, [key]: `PERMANOVA failed: ${String(e)}` })
      );
    }
  });

  // Each group's table rows after its filter, which the scatter draws.
  let visible = $state<Record<string, Record<string, unknown>[]>>({});

  function detailRows(g: LineageGroup, n: LineageNode) {
    const chain = valueChain(g, n);
    const run = assemblyRun(n);
    return g.samples
      .filter((s) => n.kind !== 'product' || s.cells[n.id])
      .map((s) => ({
        __idx: s.prep_sample_idx,
        sample: s.label,
        name: sampleName(s.biosample_idx),
        pool: s.sequenced_pool_idx,
        __run: s.sequencing_run_idx,
        ...Object.fromEntries(chain.map((v) => [`v:${v.id}`, s.cells[v.id]?.value ?? '—'])),
        ...nodeStats(n, s, run),
        __state: s.cells[n.id]?.state ?? 'not_started',
        note: s.cells[n.id]?.note ?? '',
        __ticket: s.cells[n.id]?.ticket ?? null
      }));
  }

  // A mask that counted SynDNA: its samples' ladders, read once the node is picked.
  // The mask's own spike-in count is gated on whole-read alignment to the inserts,
  // which a read running into the plasmid backbone fails, so the ladder's count
  // stands in for it there.
  const syndnaMask = (n: LineageNode) =>
    n.kind === 'mask' && n.params?.resolved_syndna != null ? Number(n.id.slice('mask:'.length)) : null;
  let spikeFor = $state.raw<Record<number, { rows: Map<number, SpikeRow>; data: SpikeData } | 'loading' | { error: string }>>({});
  $effect(() => {
    for (const g of groups) {
      const sel = selected[g.prep_protocol];
      const n = sel ? g.nodes.find((x) => x.id === sel) : null;
      const m = n ? syndnaMask(n) : null;
      if (m == null || untrack(() => spikeFor[m])) continue;
      const biological = new Map(
        g.samples.map((s) => [s.prep_sample_idx, s.cells[n!.id]?.stats?.biological_read_count_r1r2 ?? null])
      );
      spikeFor = { ...untrack(() => spikeFor), [m]: 'loading' };
      loadSpikeIn(m, { studyIdx, pools: [], biological }).then(
        (data) => (spikeFor = { ...spikeFor, [m]: { data, rows: new Map(data.rows.map((r) => [r.prep_sample_idx, r])) } }),
        (e) => (spikeFor = { ...spikeFor, [m]: { error: e instanceof Error ? e.message : String(e) } })
      );
    }
  });
  // The sample traced on its group's ladder, by prep_protocol.
  let traced = $state<Record<string, number | null>>({});
  const spikeOf = (n: LineageNode) => {
    const m = syndnaMask(n);
    const got = m == null ? undefined : spikeFor[m];
    return got && typeof got === 'object' && 'data' in got ? got : null;
  };

  // What a node measured per sample, beyond the counts on the way to it: a mask's read
  // split, an assembly's contigs and genomes.
  function statColumns(n: LineageNode) {
    if (n.kind === 'mask') {
      const spike = spikeOf(n);
      return [
        // Raw is the reads the node's Reads column already shows.
        ...Object.entries(MASK_STATS)
          .filter(([k]) => k !== 'raw_read_count_r1r2' && !(spike && k === 'spikein_read_count_r1r2'))
          .map(([k, label]) => ({ key: `s:${k}`, label })),
        { key: 's:passing', label: '% passing QC' },
        ...(spike
          ? [
              { key: 's:syndna', label: 'SynDNA' },
              { key: 's:r2', label: 'Ladder R²' },
              { key: 's:trace', label: 'Ladder' }
            ]
          : [])
      ];
    }
    if (assemblyRun(n)) return Object.entries(ASSEMBLY_STATS).map(([k, label]) => ({ key: `s:${k}`, label }));
    return [];
  }

  function nodeStats(n: LineageNode, s: LineageSample, run: number | null): Record<string, unknown> {
    if (n.kind === 'mask') {
      const st = s.cells[n.id]?.stats;
      if (!st) return {};
      const raw = st.raw_read_count_r1r2;
      const qf = st.quality_filtered_read_count_r1r2;
      const sp = spikeOf(n)?.rows.get(s.prep_sample_idx);
      return {
        ...Object.fromEntries(Object.entries(st).map(([k, v]) => [`s:${k}`, v])),
        's:passing': raw && qf != null ? Number(((100 * qf) / raw).toFixed(1)) : null,
        ...(sp && {
          's:syndna': sp.syndna,
          's:r2': sp.fit ? Number(sp.fit.r2.toFixed(3)) : null,
          // The flags, so a sort brings the flagged samples together.
          's:trace': sp.flags.map((f) => FLAG_LABEL[f]).join(', ')
        })
      };
    }
    if (run == null || s.cells[n.id]?.state !== 'completed') return {};
    const got = asmStats[`${run}:${s.prep_sample_idx}`];
    if (!got || got === 'loading') return { 's:contigs': '…' };
    if ('error' in got) return {};
    return Object.fromEntries(Object.entries(got).map(([k, v]) => [`s:${k}`, v]));
  }

  // An assembly run's per-sample stats, read for the rows on the page as it shows
  // (one membership read per sample), and kept.
  const assemblyRun = (n: LineageNode) =>
    n.kind === 'processing' && n.id.startsWith('processing:') ? Number(n.id.slice('processing:'.length)) : null;
  let asmStats = $state.raw<Record<string, Record<AssemblyStat, number> | 'loading' | { error: string }>>({});
  let asmError = $state('');
  let pageRows = $state<Record<string, Record<string, unknown>[]>>({});
  $effect(() => {
    for (const g of groups) {
      const sel = selected[g.prep_protocol];
      const n = sel ? g.nodes.find((x) => x.id === sel) : null;
      const run = n ? assemblyRun(n) : null;
      if (run == null || !n) continue;
      const want = (pageRows[g.prep_protocol] ?? [])
        .map((r) => r.__idx as number)
        .filter((i) => g.samples.find((s) => s.prep_sample_idx === i)?.cells[n.id]?.state === 'completed');
      untrack(() => loadAssemblyStats(run, want));
    }
  });

  async function loadAssemblyStats(run: number, prepSamples: number[]) {
    const todo = prepSamples.filter((p) => !asmStats[`${run}:${p}`]);
    if (!todo.length) return;
    asmStats = { ...asmStats, ...Object.fromEntries(todo.map((p) => [`${run}:${p}`, 'loading' as const])) };
    for (let k = 0; k < todo.length; k += 6) {
      const got = await Promise.all(
        todo.slice(k, k + 6).map(async (p) => {
          const r = await api.assemblyMembership(p, run);
          if (!r.ok) asmError = r.detail;
          return [`${run}:${p}`, r.ok ? assemblyStats(r.data.entries) : { error: r.detail }] as const;
        })
      );
      asmStats = { ...asmStats, ...Object.fromEntries(got) };
    }
  }

  // A definition's settings for a field list: a group of settings stays a group (one
  // level; anything deeper is folded into its key), and internal idxs, hashes and
  // long lists are left out.
  function settingsOf(params: Record<string, unknown> | undefined): [string, unknown][] {
    const keep = ([k, v]: [string, unknown]) =>
      v != null && !k.endsWith('_idx') && !k.endsWith('_hash') && !k.endsWith('_md5') && !Array.isArray(v);
    const name = (k: string) => k.replace(/^resolved_/, '');
    const flat = (o: Record<string, unknown>, prefix = ''): [string, unknown][] =>
      Object.entries(o)
        .filter(keep)
        .flatMap(([k, v]) =>
          typeof v === 'object' ? flat(v as Record<string, unknown>, `${prefix}${name(k)}_`) : [[`${prefix}${name(k)}`, v]]
        );
    return Object.entries(params ?? {})
      .filter(keep)
      .map(([k, v]): [string, unknown] =>
        typeof v === 'object' ? [name(k), Object.fromEntries(flat(v as Record<string, unknown>))] : [name(k), v]
      )
      .filter(([, v]) => typeof v !== 'object' || Object.keys(v as object).length > 0);
  }
  let showSettings = $state(false);

  // The action that produced a node, shown on hover over the arrow into it rather
  // than on the node: the node says what the data is, the arrow how it got there.
  const producedBy = (n: LineageNode) =>
    isViewId(n.id) || n.kind !== 'product' ? (n.detail ?? '') : '';
  let edgeHover = $state<{ key: string; x: number; y: number; text: string } | null>(null);
  // The node whose status stripe is hovered, or which has focus, by `protocol:node id`;
  // its split is also the node's accessible description.
  const splitId = (g: LineageGroup, n: LineageNode) =>
    `split-${`${g.prep_protocol}-${n.id}`.replace(/[^A-Za-z0-9_-]/g, '_')}`;
  let barHover = $state<string | null>(null);
</script>

{#snippet pairs(entries: [string, unknown][])}
  <dl class="grid grid-cols-1 gap-x-8 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
    {#each entries as [k, v] (k)}
      <div class="flex min-w-0 gap-2">
        <dt class="shrink-0 text-gray-500">{k}</dt>
        <dd class="min-w-0 break-words text-gray-900">{String(v)}</dd>
      </div>
    {/each}
  </dl>
{/snippet}

{#if error}
  <Card title="Processing lineage"><PanelMessage tone="error">{error}</PanelMessage></Card>
{:else if !data}
  <Card title="Processing lineage">
    <Spinner label={loadState.label} progress={shownProgress} />
  </Card>
{:else if data.groups.length === 0}
  <Card title="Processing lineage">
    <PanelMessage>
      {#if sampleCount === 0}
        No samples yet. {#if onadd}<TextLink onclick={onadd}>Add samples</TextLink>{/if}
      {:else}
        No sequenced samples yet. <TextLink href="/workflows?load=run">Load a run</TextLink>
      {/if}
    </PanelMessage>
  </Card>
{:else}
  <!-- One card, a row per prep protocol. The graphs are left-aligned so the same
       stage sits in the same column on every row. -->
  <Card bodyClass="divide-y divide-gray-200" title="Processing lineage">
    {#if namesError}
      <Alert tone="warn" variant="banner" class="border-b-0">Sample names unavailable ({namesError}); feature tables can't be matched to samples.</Alert>
    {/if}
    {#if tableErrors.length}
      <Alert tone="error" variant="banner" class="border-b-0">
        Feature table{tableErrors.length === 1 ? '' : 's'} could not be read, so {tableErrors.length === 1 ? 'it is' : 'they are'} left out: {tableErrors.join('; ')}
      </Alert>
    {/if}
    {#if inputs?.unreadable}
      <Alert tone="warn" variant="banner" class="border-b-0">
        {inputs.unreadable.toLocaleString()} sequenced sample{inputs.unreadable === 1 ? '' : 's'} could not be read
        and {inputs.unreadable === 1 ? 'is' : 'are'} left out. Reload to try again.
      </Alert>
    {/if}
    {#each groups as g (g.prep_protocol)}
      {@const L = layout(g)}
      {@const sel = selected[g.prep_protocol] ?? null}
      {@const selNode = sel ? (g.nodes.find((n) => n.id === sel) ?? null) : null}
      <section aria-label={g.prep_protocol.replaceAll('_', ' ')}>
        <div class="overflow-x-auto px-4 py-4 sm:px-6">
          <div class="mb-3 flex items-baseline justify-between gap-4 text-xs font-medium text-gray-500">
            <p>
              <span class="text-gray-900">{protocolLabel(g.prep_protocol)}</span>
              · {g.samples.length} sample{g.samples.length === 1 ? '' : 's'}
            </p>
            {#if supersededCount(g.prep_protocol)}
              {@const n = supersededCount(g.prep_protocol)}
              {@const shown = !!showSuperseded[g.prep_protocol]}
              <button
                type="button"
                class="font-medium text-teal-700 hover:text-teal-900"
                aria-pressed={shown}
                onclick={() => {
                  showSuperseded = { ...showSuperseded, [g.prep_protocol]: !shown };
                  if (shown && g.nodes.find((x) => x.id === sel)?.superseded)
                    selected = { ...selected, [g.prep_protocol]: null };
                }}>{shown ? 'Hide' : 'Show'} {n} superseded</button
              >
            {/if}
          </div>
          <div class="relative" style="width:{L.width}px;height:{L.height}px">
            <svg class="pointer-events-none absolute inset-0" width={L.width} height={L.height}>
              <defs>
                <marker id="lin-arrow-{g.prep_protocol}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M0 0L10 5L0 10z" fill="#9ca3af" />
                </marker>
              </defs>
              {#each g.edges as e (e.source + '>' + e.target)}
                {@const a = L.at.get(e.source)}
                {@const b = L.at.get(e.target)}
                {#if a && b}
                  {@const key = `${g.prep_protocol}:${e.source}>${e.target}`}
                  {@const x1 = x(a.c) + NODE_W}
                  {@const y1 = y(a.r) + NODE_H / 2}
                  {@const x2 = x(b.c)}
                  {@const y2 = y(b.r) + NODE_H / 2}
                  {@const action = producedBy(b.node)}
                  <line
                    {x1}
                    {y1}
                    {x2}
                    {y2}
                    stroke={edgeHover?.key === key ? '#0f766e' : '#9ca3af'}
                    stroke-width={edgeHover?.key === key ? 2.5 : 1.5}
                    marker-end="url(#lin-arrow-{g.prep_protocol})"
                  />
                  {#if action}
                    <!-- A wide, invisible hit area: a 1.5px arrow is too thin to hover. -->
                    <line
                      {x1}
                      {y1}
                      {x2}
                      {y2}
                      stroke="transparent"
                      stroke-width="16"
                      pointer-events="stroke"
                      class="cursor-help"
                      role="img"
                      aria-label={action}
                      onpointerenter={() =>
                        (edgeHover = { key, x: (x1 + x2) / 2, y: (y1 + y2) / 2, text: action })}
                      onpointerleave={() => (edgeHover = null)}
                    />
                  {/if}
                {/if}
              {/each}
              {#each L.launchers as l (l.from.node.id)}
                <line
                  x1={x(l.from.c) + NODE_W}
                  y1={y(l.from.r) + NODE_H / 2}
                  x2={x(l.c)}
                  y2={y(l.r) + NODE_H / 2}
                  stroke="#cbd5e1"
                  stroke-width="1.5"
                  stroke-dasharray="4 3"
                  marker-end="url(#lin-arrow-{g.prep_protocol})"
                />
              {/each}
            </svg>

            {#each L.placed as p (p.node.id)}
              {@const isView = isViewId(p.node.id)}
              <!-- One style for every node: a ring marks the selection, a superseded
                   one is faded, and one computed in this browser has a dashed edge. -->
              <button
                class="absolute flex flex-col overflow-hidden rounded-lg border bg-white text-center transition {isView
                  ? 'border-dashed border-gray-300 hover:border-gray-400'
                  : 'border-gray-200 hover:border-gray-300'} {sel === p.node.id ? 'ring-2 ring-teal-500' : ''} {p.node
                  .superseded
                  ? 'opacity-50 hover:opacity-100'
                  : ''}"
                style="left:{x(p.c)}px;top:{y(p.r)}px;width:{NODE_W}px;height:{NODE_H}px"
                title={p.node.superseded
                  ? `Superseded: ${p.node.superseded}`
                  : isView
                    ? 'Computed in this browser; not stored'
                    : undefined}
                aria-describedby={splitId(g, p.node)}
                onclick={() => toggleNode(g, p.node)}
                onfocus={() => (barHover = `${g.prep_protocol}:${p.node.id}`)}
                onblur={() => (barHover = null)}
              >
                <span class="flex flex-1 flex-col items-center justify-center gap-0.5 px-2">
                  <span class="text-sm leading-tight font-medium text-gray-900">{p.node.label}</span>
                  {#if subline(p.node)}
                    <span class="text-[11px] leading-tight text-gray-500">{subline(p.node)}</span>
                  {/if}
                </span>
                <!-- The status stripe along the node's bottom edge (clipped to its
                     corners); hovering it, or the strip of node above it, shows the
                     split, as focusing the node does. -->
                <span
                  class="flex h-3 w-full items-end"
                  role="presentation"
                  onpointerenter={() => (barHover = `${g.prep_protocol}:${p.node.id}`)}
                  onpointerleave={() => (barHover = null)}
                >
                  <span class="flex h-1.5 w-full bg-gray-100">
                    {#each segments(p.node) as seg (seg.state)}<span class={seg.cls} style="width:{seg.pct}%"></span>{/each}
                  </span>
                </span>
              </button>
              <span id={splitId(g, p.node)} class="sr-only">{split(p.node)}</span>
              {#if barHover === `${g.prep_protocol}:${p.node.id}`}
                <div
                  class="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full rounded bg-gray-900 px-2 py-1 text-[11px] whitespace-nowrap text-white shadow"
                  style="left:{x(p.c) + NODE_W / 2}px;top:{y(p.r) - 4}px"
                  role="tooltip"
                >
                  {split(p.node)}
                </div>
              {/if}
            {/each}
            {#each L.launchers as l (l.from.node.id)}
              {@const open = launch[g.prep_protocol]?.from === l.from.node.id}
              <button
                class="absolute flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-gray-300 bg-white text-sm font-medium transition {open
                  ? 'text-gray-800 ring-2 ring-teal-500'
                  : 'text-gray-500 hover:border-gray-400 hover:text-gray-800'}"
                style="left:{x(l.c)}px;top:{y(l.r)}px;width:{NODE_W}px;height:{NODE_H}px"
                aria-expanded={open}
                onclick={() =>
                  open
                    ? (launch = { ...launch, [g.prep_protocol]: null })
                    : openLauncher(g, l.from.node)}
              >
                <svg viewBox="0 0 20 20" fill="currentColor" class="size-4" aria-hidden="true">
                  <path d="M6.3 2.84A1.5 1.5 0 0 0 4 4.11v11.78a1.5 1.5 0 0 0 2.3 1.27l9.34-5.89a1.5 1.5 0 0 0 0-2.54L6.3 2.84Z" />
                </svg>
                Run workflow
              </button>
            {/each}
            <!-- A view's remove control sits on its corner, beside (not inside) the
                 node's button. -->
            {#each L.placed.filter((p) => isViewId(p.node.id)) as p (p.node.id)}
              <button
                type="button"
                class="absolute z-10 flex size-5 items-center justify-center rounded-full text-xs text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                style="left:{x(p.c) + NODE_W - 22}px;top:{y(p.r) + 2}px"
                aria-label="Remove filtered feature table"
                title="Remove filtered feature table"
                onclick={() => removeView(g, p.node.id)}>✕</button
              >
            {/each}
            {#if edgeHover?.key.startsWith(`${g.prep_protocol}:`)}
              <div
                class="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded bg-gray-900 px-2 py-1 font-mono text-[11px] whitespace-nowrap text-white shadow"
                style="left:{edgeHover.x}px;top:{edgeHover.y - 6}px"
              >
                {edgeHover.text}
              </div>
            {/if}
          </div>
        </div>

        {#if launched(g)}
          {@const ln = launch[g.prep_protocol]!}
          {@const { node: fromNode, choices, workflow: wf } = launched(g)!}
          <div class="flex flex-wrap items-end gap-3 border-t border-gray-200 bg-gray-50 px-4 py-3 sm:px-6">
            <p class="flex w-full items-center justify-between text-xs font-medium text-gray-500">
              Run a workflow on {fromNode?.label ?? 'this node'}
              <button
                type="button"
                class="text-gray-400 hover:text-gray-600"
                aria-label="Close"
                onclick={() => (launch = { ...launch, [g.prep_protocol]: null })}>✕</button
              >
            </p>
            <label class="flex flex-col gap-1 text-xs text-gray-600">
              Workflow
              <Select
                class="w-64"
                bind:value={
                  () => ln.workflow,
                  (v) => (launch = { ...launch, [g.prep_protocol]: { from: ln.from, workflow: v } })
                }
              >
                {#each choices as w (w.id)}
                  <option value={w.id} disabled={'note' in w}>{w.label}{'note' in w ? ` — ${w.note}` : ''}</option>
                {/each}
              </Select>
            </label>
            {#if wf && isRunnable(wf)}
              {#key `${wf.id}:${fromNode.id}`}
                <WorkflowForm
                  workflow={wf}
                  node={fromNode}
                  group={g}
                  chosen={chosen[g.prep_protocol] ?? []}
                  onSubmitted={() => load(studyIdx)}
                />
              {/key}
            {:else if wf && 'view' in wf}
              <ClassifyForm
                onView={(v) => addView(g, fromNode, v)}
                views={(viewsFor[g.prep_protocol] ?? []).filter((v) => v.from === fromNode.id)}
              />
            {/if}
          </div>
        {/if}

        {#if selNode}
          {@const sc = scatter(g, selNode, visible[g.prep_protocol] ?? [])}
          {@const tbl = tableOf(g, selNode)}
          {@const pc = tbl ? pcoaFor[tbl.key] : undefined}
          {@const shown = new Set((visible[g.prep_protocol] ?? []).map((r) => String(r.sample)))}
          <div class="border-t border-gray-200">
            {#if tbl}
              {@const meta = metaFor[g.prep_protocol]}
              {@const bio = pc?.state === 'ok' ? (k: string) => pc.table.biosampleOf[k] : same}
              {@const coloring = pc?.state === 'ok' ? coloringFor(g, pc.pcoa.samples, bio) : null}
              {@const shaping = pc?.state === 'ok' ? shapingFor(g, pc.pcoa.samples, bio) : null}
              <div class="grid grid-cols-1 gap-x-2 pt-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                <div>
                  <!-- Held until the metadata is in too, so the restored colors and
                       shapes are on the first draw rather than repainted over it. -->
                  {#if pc?.state === 'ok' && meta?.state === 'ok'}
                    {#if pc.dropped.length}
                      <p class="px-4 pt-1 text-xs text-gray-500 sm:px-6">
                        {pc.dropped.length} sample{pc.dropped.length === 1 ? ' has' : 's have'} none of
                        the reference's features and {pc.dropped.length === 1 ? 'is' : 'are'} left out of the plot.
                      </p>
                    {/if}
                    <PcoaPlot
                      pcoa={pc.pcoa}
                      busy={pc.busy}
                      visible={shown}
                      displayOf={(k) => {
                        const b = pc.table.biosampleOf[k];
                        return b === k ? k : `${b} · ${k}`;
                      }}
                      colorOf={coloring?.colorOf ?? null}
                      symbolOf={shaping?.symbolOf ?? null}
                      onDepth={(d) => rarefy(tbl.key, d, g.prep_protocol)}
                    />
                  {:else if pc?.state === 'error'}
                    <PanelMessage tone="error" class="py-12">{pc.message}</PanelMessage>
                  {:else}
                    <Spinner label={pc?.state === 'ok' ? 'Loading sample metadata…' : 'Computing PCoA…'} />
                  {/if}
                </div>
                {#if pc?.state === 'ok' && meta?.state === 'ok'}
                  <div class="lg:pt-6">
                    <ColorPanel
                      variables={meta?.state === 'ok' ? variablesOf(meta.byLabel) : []}
                      bind:value={
                        () => colorVar[g.prep_protocol] ?? '',
                        (v) => (colorVar = { ...colorVar, [g.prep_protocol]: v })
                      }
                      legend={coloring?.legend ?? []}
                      gradient={coloring?.gradient ?? null}
                      bind:continuous={
                        () => continuousFor[g.prep_protocol] ?? false,
                        (v) => (continuousFor = { ...continuousFor, [g.prep_protocol]: v })
                      }
                      bind:shape={
                        () => shapeVar[g.prep_protocol] ?? '',
                        (v) => (shapeVar = { ...shapeVar, [g.prep_protocol]: v })
                      }
                      shapeLegend={shaping?.legend ?? []}
                      shapeRepeats={shaping?.repeats ?? false}
                      permanova={permFor[g.prep_protocol] ?? null}
                      loading={meta?.state !== 'ok'}
                    />
                  </div>
                {/if}
              </div>
            {:else if syndnaMask(selNode) != null}
              {@const spike = spikeFor[syndnaMask(selNode)!]}
              <div class="px-4 pt-4 sm:px-6">
                {#if spike && typeof spike === 'object' && 'data' in spike}
                  <SpikeIn
                    data={spike.data}
                    focus={new Set(
                      traced[g.prep_protocol] != null
                        ? [traced[g.prep_protocol]!]
                        : (visible[g.prep_protocol] ?? []).map((r) => Number(r.__idx))
                    )}
                  />
                {:else if spike && typeof spike === 'object'}
                  <p class="text-sm text-amber-800">{spike.error}</p>
                {:else}
                  <Spinner label="Loading SynDNA counts…" />
                {/if}
              </div>
            {:else if sc}
              {@const meta = metaFor[g.prep_protocol]}
              {@const labels = sc.points.map((p) => p.label)}
              {@const coloring = coloringFor(g, labels)}
              {@const shaping = shapingFor(g, labels)}
              <div class="grid grid-cols-1 gap-x-2 pt-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                {#if meta?.state === 'ok'}
                  <ValueScatter
                    {...sc}
                    colorOf={coloring?.colorOf ?? null}
                    symbolOf={shaping?.symbolOf ?? null}
                    initialDepth={loadPlotPrefs(studyIdx, g.prep_protocol).asvDepth ?? null}
                    onDepthChange={(d) => savePlotPrefs(studyIdx, g.prep_protocol, { asvDepth: d })}
                    bind:xLog={
                      () => logFor[g.prep_protocol]?.xLog ?? loadPlotPrefs(studyIdx, g.prep_protocol).xLog ?? true,
                      (v) => {
                        logFor = { ...logFor, [g.prep_protocol]: { ...logFor[g.prep_protocol], xLog: v } };
                        savePlotPrefs(studyIdx, g.prep_protocol, { xLog: v });
                      }
                    }
                    bind:yLog={
                      () => logFor[g.prep_protocol]?.yLog ?? loadPlotPrefs(studyIdx, g.prep_protocol).yLog ?? true,
                      (v) => {
                        logFor = { ...logFor, [g.prep_protocol]: { ...logFor[g.prep_protocol], yLog: v } };
                        savePlotPrefs(studyIdx, g.prep_protocol, { yLog: v });
                      }
                    }
                  />
                {:else}
                  <Spinner label="Loading sample metadata…" />
                {/if}
                <div class="lg:pt-6">
                  <ColorPanel
                    variables={meta?.state === 'ok' ? variablesOf(meta.byLabel) : []}
                    bind:value={
                      () => colorVar[g.prep_protocol] ?? '',
                      (v) => (colorVar = { ...colorVar, [g.prep_protocol]: v })
                    }
                    legend={coloring?.legend ?? []}
                    gradient={coloring?.gradient ?? null}
                    bind:continuous={
                      () => continuousFor[g.prep_protocol] ?? false,
                      (v) => (continuousFor = { ...continuousFor, [g.prep_protocol]: v })
                    }
                    bind:shape={
                      () => shapeVar[g.prep_protocol] ?? '',
                      (v) => (shapeVar = { ...shapeVar, [g.prep_protocol]: v })
                    }
                    shapeLegend={shaping?.legend ?? []}
                    shapeRepeats={shaping?.repeats ?? false}
                    loading={meta?.state !== 'ok'}
                  />
                </div>
              </div>
            {/if}
            {#if tbl || sc}
              <!-- The plot above, the table and its toolbar below. -->
              <div class="mt-4 border-t border-gray-200"></div>
            {/if}
            {#if tbl && pc?.state === 'ok'}
              <FeatureTableGrid
                table={pc.table}
                idHeader={labelHeader(g.samples.map((s) => s.label_source))}
                name={`${studyHandle}.${g.prep_protocol}`}
                nameOf={(b) => {
                  const s = g.samples.find((x) => x.label === b);
                  return s ? sampleName(s.biosample_idx) : '';
                }}
                bind:visibleLabels={
                  () => (visible[g.prep_protocol] ?? []).map((r) => String(r.sample)),
                  (v) => untrack(() => (visible = { ...visible, [g.prep_protocol]: v.map((l) => ({ sample: l })) }))
                }
              />
            {:else}
            {@const rerunning = rerunOf[g.prep_protocol] === selNode.id}
            {@const picking = rerunning
              ? {
                  takes: (s: LineageSample, n: LineageNode) => !!rerunnable(s, n)?.ok,
                  why: (s: LineageSample, n: LineageNode) => {
                    const r = rerunnable(s, n);
                    return r && !r.ok ? r.why : '';
                  }
                }
              : launched(g)?.node.id === selNode.id && launched(g)!.workflow && takesFor(launched(g)!.workflow!)
                ? { takes: takesFor(launched(g)!.workflow!)!, why: () => '' }
                : null}
            <!-- What a re-run could take here, and, when none, the commonest reason. -->
            {@const candidates = g.samples.map((s) => rerunnable(s, selNode)).filter((r) => r != null)}
            {@const rerunOk = candidates.filter((r) => r.ok).length}
            {@const rerunWhy = rerunOk ? '' : (candidates.find((r) => !r.ok) as { why: string } | undefined)?.why ?? ''}
            {@const result = rerunResult[g.prep_protocol]}
            {@const conf = settingsOf(selNode.params)}
            {#if selNode.superseded}
              <Alert tone="warn" variant="banner" class={EDGE}>Superseded: {selNode.superseded}</Alert>
            {/if}
            {#if assemblyRun(selNode) != null && asmError}
              <Alert tone="warn" variant="banner" class={EDGE}>
                Assembly stats unavailable: {asmError}{asmError.includes('profile incomplete')
                  ? ' (complete your profile to read assemblies)'
                  : ''}
              </Alert>
            {/if}
            {#if rerunning}
              {@const n = (chosen[g.prep_protocol] ?? []).length}
              <Alert tone="info" variant="banner" class={sc ? 'border-y-0' : EDGE}>
                {#snippet actions()}
                  <Button size="xs" onclick={() => (rerunOf = { ...rerunOf, [g.prep_protocol]: null })}>Cancel</Button>
                  <Button size="xs" variant="primary" disabled={!n || result?.busy} onclick={() => rerun(g, selNode)}
                    >{result?.busy ? 'Re-running…' : `Re-run ${n}`}</Button
                  >
                {/snippet}
                Pick the failed samples to re-run; each re-runs its ticket.
              </Alert>
            {:else if result?.text}
              <Alert tone={result.ok ? 'success' : 'error'} variant="banner" class={sc ? 'border-y-0' : EDGE}>{result.text}</Alert>
            {/if}
            {#snippet traceCell(r: Record<string, unknown>)}
              {@const on = traced[g.prep_protocol] === r.__idx}
              {@const flags = String(r['s:trace'] ?? '')}
              {#if r['s:trace'] != null}
                <button
                  type="button"
                  title={flags || undefined}
                  class="text-xs font-medium hover:underline {on ? 'text-red-700' : flags ? 'text-amber-700' : 'text-teal-700'}"
                  onclick={() => (traced = { ...traced, [g.prep_protocol]: on ? null : Number(r.__idx) })}
                  >{on ? 'Tracing' : 'Trace'}{flags ? ' ⚠' : ''}</button
                >
              {/if}
            {/snippet}
            {#snippet poolCell(r: Record<string, unknown>)}
              {#if r.pool != null && r.__run != null}
                <TextLink href="/sequencing/pool/{r.__run}/{r.pool}" class="font-normal">#{r.pool}</TextLink>
              {:else}—{/if}
            {/snippet}
            <Grid
              columns={detailColumns(g, selNode).map((c) => ({
                name: c.key,
                label: c.label,
                cell: c.key === 's:trace' ? traceCell : c.key === 'pool' ? poolCell : undefined
              }))}
              rows={detailRows(g, selNode)}
              pageSize={25}
              pinFirst
              bind:visibleRows={
                () => visible[g.prep_protocol] ?? [],
                // Untracked: the table's effect calls this, and reading `visible`
                // there would make the effect depend on what it writes.
                (v) => untrack(() => (visible = { ...visible, [g.prep_protocol]: v }))
              }
              bind:pageRows={
                () => pageRows[g.prep_protocol] ?? [],
                (v) => untrack(() => (pageRows = { ...pageRows, [g.prep_protocol]: v }))
              }
            >
              {#snippet toolbar()}
                {#if candidates.length && !picking}
                  <Button size="xs" disabled={!rerunOk} title={rerunWhy || undefined} onclick={() => startRerun(g, selNode)}
                    >Re-run…</Button
                  >
                  {#if rerunWhy}<span class="text-xs text-gray-400">{rerunWhy}</span>{/if}
                {/if}
                {#if conf.length}
                  <button
                    type="button"
                    class="rounded-md p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                    aria-expanded={showSettings}
                    aria-label={showSettings ? 'Hide settings' : 'Show settings'}
                    title={showSettings ? 'Hide settings' : 'Show settings'}
                    onclick={() => (showSettings = !showSettings)}
                  >
                    <Icon name="chevron-down" class="size-5 transition-transform {showSettings ? 'rotate-180' : ''}" />
                  </button>
                {/if}
              {/snippet}
              {#snippet toolbarPanel()}
                {#if showSettings && conf.length}
                  <!-- Ungrouped settings first, then each group under its own header. -->
                  {@const loose = conf.filter(([, v]) => typeof v !== 'object')}
                  {@const groupsOf = conf.filter(([, v]) => typeof v === 'object') as [string, Record<string, unknown>][]}
                  <div class="space-y-4 border-t border-gray-200 bg-gray-50/60 px-4 py-4 sm:px-6">
                    {#if loose.length}
                      {@render pairs(loose)}
                    {/if}
                    {#each groupsOf as [name, entries] (name)}
                      <div>
                        <h4 class="mb-1.5 text-sm font-semibold text-gray-900">{name}</h4>
                        {@render pairs(Object.entries(entries))}
                      </div>
                    {/each}
                  </div>
                {/if}
              {/snippet}
              {#snippet actionsHeader()}
                {#if picking}
                  {@const pick = new Set(chosen[g.prep_protocol] ?? [])}
                  {@const takeable = (visible[g.prep_protocol] ?? [])
                    .map((r) => g.samples.find((s) => s.prep_sample_idx === r.__idx))
                    .filter((s) => s && picking.takes(s, selNode))
                    .map((s) => s!.prep_sample_idx)}
                  <label class="flex items-center gap-2">
                    <input
                      type="checkbox"
                      class={CHECK}
                      checked={takeable.length > 0 && takeable.every((i) => pick.has(i))}
                      indeterminate={takeable.some((i) => pick.has(i)) && !takeable.every((i) => pick.has(i))}
                      disabled={takeable.length === 0}
                      onchange={(e) => toggleChosen(g, takeable, e.currentTarget.checked)}
                    />
                    {rerunning ? 'Re-run' : 'Run'}
                  </label>
                {:else}
                  Status
                {/if}
              {/snippet}
              {#snippet actions(r)}
                {@const st = String(r.__state) as LineageState}
                {#if picking}
                  {@const sample = g.samples.find((s) => s.prep_sample_idx === r.__idx)}
                  {@const can = !!sample && picking.takes(sample, selNode)}
                  {@const why = !can && sample ? picking.why(sample, selNode) || stateLabel(st) : ''}
                  <label class="flex items-center gap-2" title={why || undefined}>
                    <input
                      type="checkbox"
                      class={cn(CHECK, 'disabled:opacity-40')}
                      disabled={!can}
                      checked={can && (chosen[g.prep_protocol] ?? []).includes(Number(r.__idx))}
                      onchange={(e) => toggleChosen(g, [Number(r.__idx)], e.currentTarget.checked)}
                    />
                    {#if !can}<span class="text-xs text-gray-400">{why}</span>{/if}
                  </label>
                {:else}
                  <span class="flex items-center gap-2 whitespace-nowrap">
                    <Badge tone={STATE_TONE[st] ?? 'gray'}>{stateLabel(st)}</Badge>
                    {#if r.__ticket != null}
                      <TextLink href="/tickets/{r.__ticket}" class="text-xs font-normal">#{r.__ticket}</TextLink>
                    {/if}
                  </span>
                {/if}
              {/snippet}
            </Grid>
            {/if}
          </div>
        {/if}
      </section>
    {/each}
  </Card>
{/if}
