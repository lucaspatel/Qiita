// A study's processing lineage: one DAG per prep protocol, with every sample's state
// at every node. Nothing stores it; `buildLineage` derives it from what the API
// already serves (see `load.ts` for which routes), so this file is pure.
//
// Edges are the provenance each record carries: reads feed a read mask; an assembly
// run or an alignment feeds from the mask its params name, else from reads. A method
// that serves a feature table (`TABLE_PARAMETERS`) is drawn per table, not per run:
// `POST /feature-table` merges every run that agrees on the method's parameters, so
// the ASVs and the table they make hang off reads once per distinct setting. A
// group's nodes are only the ones some sample of the group reached.
import type {
  WorkTicketState,
  MaskDefinitionSummary,
  PoolAlignmentSummary,
  PoolDemuxState,
  Processing,
  ProcessingPrepSample,
  MaskPrepSample
} from './sources';

/** Where a sample stands at a node. A step that ran to the end is `completed` even
 *  when it yielded nothing; the cell's `note` says so ("0 reads after demux"). */
export type LineageState =
  | 'completed'
  | 'pending'
  | 'processing'
  | 'failed'
  | 'invalidated'
  | 'not_started';

/** What a product node's table is, as `POST /feature-table` names it. */
export type TableRef = { method: string; parameters: Record<string, string | number | boolean> };

export type LineageNode = {
  id: string;
  kind: 'reads' | 'mask' | 'processing' | 'alignment' | 'product';
  /** What the node holds ("Reads", "ASVs"); `detail` is what produced it. */
  label: string;
  detail: string | null;
  counts: Partial<Record<LineageState, number>>;
  /** What a sample's `value` at this node measures (e.g. "ASVs"). */
  value_label: string | null;
  /** A product node's table. */
  table?: TableRef;
  /** Why the node is superseded: its definition was deprecated, or it is built on
   *  one that was. Null for a live node. */
  superseded: string | null;
  /** The settings of the definition behind the node, as the API gives them. */
  params?: Record<string, unknown>;
  /** The work-ticket action that makes the node, where it is one. */
  action?: string;
};
export type LineageEdge = { source: string; target: string };
/** `stats`: what a sample measured at the node, beyond its state (see `MASK_STATS`);
 *  `note`: why it is in that state, where the state alone doesn't say; `ticket`: the
 *  work ticket that put it there, when known. */
export type LineageCell = {
  state: LineageState;
  value: number | null;
  stats?: Record<string, number | null>;
  note?: string;
  ticket?: number;
};
export type LabelSource = 'biosample_accession' | 'ena_sample_accession' | 'export_entity_id';
export type LineageSample = {
  prep_sample_idx: number;
  /** For the sample's metadata; never displayed. */
  biosample_idx: number;
  /** The biosample's public name: its accession where it has one, else its QB. */
  label: string;
  label_source: LabelSource;
  sequencing_run_idx: number | null;
  sequenced_pool_idx: number | null;
  /** node id -> state there; a node absent here is 'not_started'. */
  cells: Record<string, LineageCell>;
};
export type LineageGroup = {
  prep_protocol: string;
  nodes: LineageNode[];
  edges: LineageEdge[];
  samples: LineageSample[];
};

/** The methods `POST /feature-table` serves, each with the parameters it takes
 *  (`stored_feature_table.SOURCES`, each source's `merge_keys`). A run's
 *  `<name>_reference_idx` is kept under that key here and sent as the reference's
 *  `{name, version}` under `<name>_reference` (`studyTable`): runs over two references
 *  never share a table. */
export const TABLE_PARAMETERS: Record<string, string[]> = {
  amplicon: ['trim', 'orient_primer', 'sortmerna_reference_idx']
};

/** One of the study's sequenced samples, as its study-scoped read gives it. */
export type SampleRow = {
  prep_sample_idx: number;
  biosample_idx: number;
  prep_protocol_idx: number;
  sequenced_pool_idx: number | null;
  /** The sample's minted read range, once its ingest minted one: how many reads it
   *  holds, and the state of the ticket that minted it. */
  range: { reads: number; ticket: number | null; ticket_state: WorkTicketState | null } | null;
  /** The read counts the sample's last read mask wrote onto it, keyed as `MASK_STATS`;
   *  null until a mask has run. */
  masked: Record<MaskStat, number | null> | null;
};

/** The per-sample counts a read mask leaves on the sample (both mates), and what
 *  the lineage calls them. */
export const MASK_STATS = {
  raw_read_count_r1r2: 'Raw reads',
  spikein_read_count_r1r2: 'Spike-in',
  biological_read_count_r1r2: 'Biological',
  quality_filtered_read_count_r1r2: 'Quality filtered'
} as const;
export type MaskStat = keyof typeof MASK_STATS;

/** The public name a biosample is listed under (`sample_names.BIOSAMPLE_NAME_SQL`). */
export type BiosampleName = { label: string; label_source: LabelSource };

/** A loaded feature table, reduced to what the lineage shows: features per column,
 *  keyed by the column's biosample public name. */
export type TableColumns = Map<string, number>;

export type LineageInputs = {
  protocols: Map<number, string>;
  /** pool idx -> its run idx. */
  poolRuns: Map<number, number>;
  samples: SampleRow[];
  names: Map<number, BiosampleName>;
  /** pool idx -> its demux state; absent where the caller cannot read it. */
  demux: Map<number, PoolDemuxState>;
  /** pool idx -> the tickets touching it that the caller can list. */
  poolTickets: Map<number, PoolTicket[]>;
  masks: { pool: number; mask: MaskDefinitionSummary; samples: MaskPrepSample[] }[];
  /** Gate-tracked runs (assembly) over each pool, with their per-sample rosters. */
  processing: { pool: number; run: Processing; samples: ProcessingPrepSample[] }[];
  /** Active runs of a table method; their samples are read off the tables. */
  tableRuns: Processing[];
  alignments: { pool: number; alignment: PoolAlignmentSummary; cohort: number[] | null }[];
  /** A table's key (`tableKey`) -> its columns, once loaded. */
  tables: Map<string, TableColumns>;
};

/** A ticket touching a pool, reduced to what the lineage reads off it. */
export type PoolTicket = { work_ticket_idx: number; action_id: string; state: WorkTicketState };

/** The actions that land a pool's reads. */
export const INGEST_ACTIONS = ['bcl-convert', 'golay-demux', 'download-ena-study'];

const IN_FLIGHT: WorkTicketState[] = ['pending', 'queued', 'processing'];

/** Where a pool's `actions` stand, from its tickets: in flight if any one is, else
 *  done if any one completed, else failed if one failed; null when none is listed.
 *  A later refused ticket doesn't undo an earlier completed one. */
function poolStage(tickets: PoolTicket[] | undefined, actions: string[]) {
  const mine = (tickets ?? []).filter((t) => actions.includes(t.action_id)).sort((a, b) => b.work_ticket_idx - a.work_ticket_idx);
  const find = (states: WorkTicketState[]) => mine.find((t) => states.includes(t.state));
  const t = find(IN_FLIGHT);
  if (t) return { stage: 'running' as const, ticket: t.work_ticket_idx };
  const done = find(['completed', 'no_data']);
  if (done) return { stage: 'done' as const, ticket: done.work_ticket_idx };
  const failed = find(['failed', 'cancelled']);
  if (failed) return { stage: 'failed' as const, ticket: failed.work_ticket_idx };
  return null;
}

export const READS_NODE = 'reads';
const maskNode = (m: number) => `mask:${m}`;
const procNode = (p: number) => `processing:${p}`;
const alignNode = (a: number) => `alignment:${a}`;
/** The ASVs of a table method's run whose table isn't in yet (`asvs:<table key>` once it is). */
export const asvsRunNode = (method: string) => `asvs:${method}`;

/** The table a run's values sit in: its method and the settings of the parameters
 *  that method takes. */
export function tableRef(run: Processing): TableRef {
  const parameters: TableRef['parameters'] = {};
  for (const k of TABLE_PARAMETERS[run.workflow] ?? []) {
    const v = run.params[k];
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') parameters[k] = v;
  }
  return { method: run.workflow, parameters };
}

export const tableKey = (t: TableRef) =>
  `${t.method}:${Object.entries(t.parameters)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join(',')}`;

// A sample's reads, by the ticket that minted its range: they are in once it
// completes, and its failure is theirs.
const RANGE_STATE: Record<WorkTicketState, LineageState> = {
  completed: 'completed',
  no_data: 'completed',
  failed: 'failed',
  cancelled: 'failed',
  processing: 'processing',
  queued: 'processing',
  pending: 'processing'
};

// A sample without a range, by its pool's demux state: a demux that finished left
// it none (completed, with 0 reads); one still running or failed says so; anything
// else is unknown (an ENA download is not a demux, so its pool reads `not_submitted`).
const NO_READS: Record<PoolDemuxState, LineageState> = {
  completed: 'completed',
  no_data: 'completed',
  in_flight: 'processing',
  failed: 'failed',
  not_submitted: 'not_started',
  not_applicable: 'not_started'
};

const MASK_STATE: Record<MaskPrepSample['mask_state'], LineageState> = {
  completed: 'completed',
  pending: 'pending',
  invalidated: 'invalidated'
};
const ASSEMBLY_STATE: Record<ProcessingPrepSample['assembly_state'], LineageState> = {
  completed: 'completed',
  pending: 'pending',
  no_data: 'completed',
  invalidated: 'invalidated'
};
const NO_READS_NOTE = '0 reads after demux';

// A run's settings as a node's detail: its scalar params, less the ones that say
// what it is (already in the detail) and the internal idxs.
const settings = (params: Record<string, unknown>) =>
  Object.entries(params)
    .filter(([k, v]) => !['workflow', 'version'].includes(k) && !k.endsWith('_idx') && v != null && typeof v !== 'object')
    .map(([k, v]) => `${k} ${v}`)
    .join(' · ');

export function buildLineage(inp: LineageInputs): LineageGroup[] {
  type Group = { nodes: Map<string, LineageNode>; edges: Map<string, LineageEdge>; samples: Map<number, LineageSample> };
  const groups = new Map<string, Group>();
  const groupOfSample = new Map<number, Group>();

  // A pool some sample's reads landed in: its ingest finished, so a sample of it with
  // none has none to land.
  const landed = new Set(
    inp.samples.filter((r) => r.range?.ticket_state === 'completed').map((r) => r.sequenced_pool_idx)
  );

  for (const row of inp.samples) {
    const protocol = inp.protocols.get(row.prep_protocol_idx) ?? `protocol ${row.prep_protocol_idx}`;
    let g = groups.get(protocol);
    if (!g) groups.set(protocol, (g = { nodes: new Map(), edges: new Map(), samples: new Map() }));
    const name = inp.names.get(row.biosample_idx);
    const pool = row.sequenced_pool_idx;
    const demux = pool == null ? undefined : inp.demux.get(pool);
    const ingest = pool == null ? null : poolStage(inp.poolTickets.get(pool), INGEST_ACTIONS);
    let reads: LineageCell;
    if (row.range)
      reads = {
        state: RANGE_STATE[row.range.ticket_state ?? 'completed'],
        value: row.range.reads,
        ...(row.range.ticket != null && { ticket: row.range.ticket })
      };
    else if (ingest?.stage === 'running') reads = { state: 'processing', value: null, ticket: ingest.ticket };
    else if (ingest?.stage === 'done' || landed.has(pool))
      reads = { state: 'completed', value: 0, note: NO_READS_NOTE, ...(ingest && { ticket: ingest.ticket }) };
    else if (ingest) reads = { state: 'failed', value: null, ticket: ingest.ticket };
    else {
      const state = demux ? NO_READS[demux] : 'not_started';
      reads = state === 'completed' ? { state, value: 0, note: NO_READS_NOTE } : { state, value: null };
    }
    g.samples.set(row.prep_sample_idx, {
      prep_sample_idx: row.prep_sample_idx,
      biosample_idx: row.biosample_idx,
      // Every biosample has a QB from its insert; a sample whose biosample hasn't
      // loaded yet is named by it as soon as it does.
      label: name?.label ?? '…',
      label_source: name?.label_source ?? 'export_entity_id',
      sequencing_run_idx: pool == null ? null : (inp.poolRuns.get(pool) ?? null),
      sequenced_pool_idx: pool,
      cells: { [READS_NODE]: reads }
    });
    groupOfSample.set(row.prep_sample_idx, g);
    g.nodes.set(READS_NODE, { id: READS_NODE, kind: 'reads', label: 'Reads', detail: null, counts: {}, value_label: 'Reads', superseded: null });
  }

  const edge = (g: Group, source: string, target: string) => g.edges.set(`${source}>${target}`, { source, target });
  const node = (g: Group, n: Omit<LineageNode, 'counts' | 'superseded'>, superseded: string | null = null) => {
    if (!g.nodes.has(n.id)) g.nodes.set(n.id, { ...n, counts: {}, superseded });
  };
  const deprecated = (d: { status: string; deprecation_reason?: string | null }) =>
    d.status === 'deprecated' ? d.deprecation_reason || 'Deprecated.' : null;
  // The groups some sample of `pool` is in.
  const groupsOfPool = (pool: number) => {
    const out = new Set<Group>();
    for (const g of groups.values()) for (const s of g.samples.values()) if (s.sequenced_pool_idx === pool) out.add(g);
    return out;
  };
  // What a run was computed from: the processing its params name (an alignment
  // against assemblies), else the mask they name, else the reads.
  const upstream = (g: Group, params: Record<string, unknown>) => {
    const p = params.processing_idx;
    if (typeof p === 'number' && g.nodes.has(procNode(p))) return procNode(p);
    const m = params.mask_idx;
    return typeof m === 'number' && g.nodes.has(maskNode(m)) ? maskNode(m) : READS_NODE;
  };

  for (const { mask, samples } of inp.masks)
    for (const row of samples) {
      const g = groupOfSample.get(row.prep_sample_idx);
      const s = g?.samples.get(row.prep_sample_idx);
      if (!g || !s) continue;
      const id = maskNode(mask.mask_idx);
      node(g, { id, kind: 'mask', label: 'Masked reads', detail: `${mask.filter_workflow} ${mask.filter_version}`, value_label: null, params: mask.params }, deprecated(mask));
      edge(g, READS_NODE, id);
      s.cells[id] = { state: MASK_STATE[row.mask_state], value: null };
    }

  // One table per distinct setting; drawn in a group once it has loaded and holds
  // some sample of that group.
  const refs = new Map(inp.tableRuns.map((run) => [tableKey(tableRef(run)), tableRef(run)]));
  for (const [key, ref] of refs) {
    const columns = inp.tables.get(key);
    if (!columns) continue;
    const asvsId = `asvs:${key}`;
    const tableId = `table:${key}`;
    const detail = [ref.method, settings(ref.parameters)].filter(Boolean).join(' · ');
    for (const g of groups.values()) {
      const pools = new Set([...g.samples.values()].filter((s) => columns.has(s.label)).map((s) => s.sequenced_pool_idx));
      if (!pools.size) continue;
      node(g, { id: asvsId, kind: 'processing', label: 'ASVs', detail, value_label: 'ASVs', action: ref.method });
      node(g, { id: tableId, kind: 'product', label: 'Feature table', detail, value_label: null, table: ref });
      edge(g, READS_NODE, asvsId);
      edge(g, asvsId, tableId);
      // A sample of a pool the table reached and not in it: one with no reads is done
      // with none; one whose reads aren't in hasn't started. One with reads is waiting
      // while the pool's run is in flight; once it is done (or, with no ticket to
      // read, since the pool reached the table) the run made no ASVs of them.
      for (const s of g.samples.values()) {
        const pool = s.sequenced_pool_idx;
        if (!pools.has(pool)) continue;
        const asvs = columns.get(s.label);
        if (asvs != null) {
          s.cells[asvsId] = { state: 'completed', value: asvs };
          s.cells[tableId] = { state: 'completed', value: null };
          continue;
        }
        const reads = s.cells[READS_NODE];
        if (reads.state !== 'completed' || !reads.value) {
          s.cells[asvsId] =
            reads.state === 'completed'
              ? { state: 'completed', value: 0, note: 'No reads' }
              : { state: 'not_started', value: null, note: 'Reads not in' };
          continue;
        }
        const run = pool == null ? null : poolStage(inp.poolTickets.get(pool), [ref.method]);
        const ticket = run ? { ticket: run.ticket } : {};
        s.cells[asvsId] =
          run?.stage === 'running'
            ? { state: 'pending', value: null, ...ticket }
            : run?.stage === 'failed'
              ? { state: 'failed', value: null, ...ticket }
              : { state: 'completed', value: 0, note: `No ASVs from ${reads.value.toLocaleString()} reads`, ...ticket };
      }
    }
  }

  // A table method's run over a pool no table of it holds yet: in flight, or failed.
  // Its node stands in for the ASVs until the run's table is in.
  for (const method of Object.keys(TABLE_PARAMETERS))
    for (const g of groups.values()) {
      const covered = new Set(
        [...g.samples.values()]
          .filter((s) => Object.keys(s.cells).some((id) => id.startsWith(`asvs:${method}:`)))
          .map((s) => s.sequenced_pool_idx)
      );
      const id = asvsRunNode(method);
      for (const s of g.samples.values()) {
        const pool = s.sequenced_pool_idx;
        if (pool == null || covered.has(pool)) continue;
        const run = poolStage(inp.poolTickets.get(pool), [method]);
        if (run?.stage !== 'running' && run?.stage !== 'failed') continue;
        node(g, { id, kind: 'processing', label: 'ASVs', detail: method, value_label: 'ASVs', action: method });
        edge(g, READS_NODE, id);
        const reads = s.cells[READS_NODE];
        s.cells[id] =
          reads.state === 'completed' && !reads.value
            ? { state: 'completed', value: 0, note: 'No reads' }
            : { state: run.stage === 'running' ? 'pending' : 'failed', value: null, ticket: run.ticket };
      }
    }

  for (const { run, samples } of inp.processing) {
    const id = procNode(run.processing_idx);
    const detail = [`${run.workflow} ${run.version}`, settings(run.params)].filter(Boolean).join(' · ');
    for (const row of samples) {
      const g = groupOfSample.get(row.prep_sample_idx);
      const s = g?.samples.get(row.prep_sample_idx);
      if (!g || !s) continue;
      node(g, { id, kind: 'processing', label: run.workflow.replaceAll('-', ' '), detail, value_label: null, params: run.params, action: run.workflow }, deprecated(run));
      edge(g, upstream(g, run.params), id);
      s.cells[id] = { state: ASSEMBLY_STATE[row.assembly_state], value: null };
    }
  }

  // An alignment whose cohort the caller can't list keeps the summary's counts.
  const summaryCounts = new Map<string, LineageNode['counts']>();
  for (const { pool, alignment, cohort } of inp.alignments) {
    const id = alignNode(alignment.alignment_idx);
    const done = new Set(cohort ?? []);
    if (!cohort)
      summaryCounts.set(id, {
        completed: alignment.samples_completed,
        pending: alignment.samples_total - alignment.samples_completed
      });
    for (const g of groupsOfPool(pool)) {
      node(g, { id, kind: 'alignment', label: 'Alignment', detail: settings(alignment.params) || null, value_label: null, params: alignment.params }, deprecated(alignment));
      edge(g, upstream(g, alignment.params), id);
      for (const s of g.samples.values())
        if (s.sequenced_pool_idx === pool && cohort) s.cells[id] = { state: done.has(s.prep_sample_idx) ? 'completed' : 'pending', value: null };
    }
  }

  // A run built on a superseded one is superseded with it (an edge always points
  // downstream, so repeating until nothing changes reaches every descendant).
  for (const g of groups.values())
    for (let changed = true; changed; ) {
      changed = false;
      for (const e of g.edges.values()) {
        const src = g.nodes.get(e.source)!;
        const dst = g.nodes.get(e.target)!;
        if (src.superseded && !dst.superseded) {
          dst.superseded = `Built on superseded ${src.label.toLowerCase()}.`;
          changed = true;
        }
      }
    }

  // A sample holds one set of mask counts, the last mask's to run. They are put on
  // its mask only where that is unambiguous: one live mask completed it.
  const rows = new Map(inp.samples.map((r) => [r.prep_sample_idx, r]));
  for (const g of groups.values())
    for (const s of g.samples.values()) {
      const masked = rows.get(s.prep_sample_idx)?.masked;
      if (!masked) continue;
      const done = Object.keys(s.cells).filter((id) => {
        const n = g.nodes.get(id)!;
        return n.kind === 'mask' && !n.superseded && s.cells[id].state === 'completed';
      });
      if (done.length === 1) s.cells[done[0]].stats = { ...masked };
    }

  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([prep_protocol, g]) => {
      const samples = [...g.samples.values()].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
      const nodes = [...g.nodes.values()].map((n) => {
        const fixed = summaryCounts.get(n.id);
        if (fixed) return { ...n, counts: fixed };
        const counts: LineageNode['counts'] = {};
        for (const s of samples) {
          const st = s.cells[n.id]?.state ?? (n.kind === 'product' ? null : 'not_started');
          if (st) counts[st] = (counts[st] ?? 0) + 1;
        }
        return { ...n, counts };
      });
      return { prep_protocol, nodes, edges: [...g.edges.values()], samples };
    });
}

/** What an assembly run made of one sample, from its membership rows: its contigs,
 *  and the genomes binning drew from them. (An LCG is a circular contig, so circular
 *  contigs are not counted apart.) */
export const ASSEMBLY_STATS = {
  contigs: 'Contigs',
  mags: 'MAGs',
  lcgs: 'LCGs',
  unbinned: 'Unbinned contigs'
} as const;
export type AssemblyStat = keyof typeof ASSEMBLY_STATS;

export function assemblyStats(
  entries: { kind: string; bin_id: string }[]
): Record<AssemblyStat, number> {
  const bins = (kind: string) => new Set(entries.filter((e) => e.kind === kind).map((e) => e.bin_id)).size;
  return {
    contigs: entries.length,
    mags: bins('MAG'),
    lcgs: bins('LCG'),
    unbinned: entries.filter((e) => e.kind === 'UNBINNED').length
  };
}

/** `g` without its superseded nodes and the edges touching them. */
export function liveOnly(g: LineageGroup): LineageGroup {
  const live = new Set(g.nodes.filter((n) => !n.superseded).map((n) => n.id));
  return {
    ...g,
    nodes: g.nodes.filter((n) => live.has(n.id)),
    edges: g.edges.filter((e) => live.has(e.source) && live.has(e.target))
  };
}

/** Whether `s` can be re-run from `node`, and if not, why; null for a sample that is
 *  neither failed nor not started. A failed sample carries the ticket that failed it,
 *  and re-driving that ticket (`POST /work-ticket/{idx}/run`) runs its step again.
 *  That is the only per-sample trigger: a sample that never started has no ticket,
 *  and its step starts with its pool's run. `visible`: the tickets the caller can
 *  list, which are the ones it may re-drive. */
export function canRerun(
  s: LineageSample,
  node: LineageNode,
  visible: Set<number>
): { ok: true; ticket: number } | { ok: false; why: string } | null {
  const c = s.cells[node.id];
  const state = c?.state ?? 'not_started';
  if (state === 'not_started') return { ok: false, why: "Starts with its pool's run" };
  if (state !== 'failed') return null;
  if (c?.ticket == null) return { ok: false, why: 'No ticket to re-run' };
  if (!visible.has(c.ticket)) return { ok: false, why: 'Not your ticket' };
  return { ok: true, ticket: c.ticket };
}
