// The workflows a lineage node can be run through, as plain data. The DAG offers a
// "Run workflow" launcher off every node that something runnable applies to; picking
// a workflow shows `WorkflowForm`, which renders its fields and submits one work
// ticket per target. A `view` entry submits nothing: it is read on demand and only
// adds a dashed node (StudyLineage renders its form).
//
// The fields are written by hand here, shaped as the subset of JSON Schema the
// workflow YAMLs' `context_schema` uses (with `target_kind` and `audience` beside it),
// so a server listing of each action's schema can replace them.
import type { Reference, WorkTicketCreateRequest } from './api';
import type { LineageGroup, LineageNode, LineageSample, LineageState } from './lineage/model';
import { ASVS } from './registerRun';
import { isViewId } from './tableViews';

/** One `action_context` key: a JSON Schema property plus its key and whether it is
 *  `required`. `ref` makes an integer a reference picker: the reference's idx, over
 *  the active non-host references of `kind`, preselecting the newest named `prefer`
 *  (and, with `only`, greying out the rest). */
export type Field = { key: string; title?: string; description?: string; required?: boolean } & (
  | {
      type: 'integer';
      minimum?: number;
      maximum?: number;
      enum?: number[];
      default?: number;
      ref?: { kind: Reference['kind']; prefer?: string; only?: boolean };
    }
  | { type: 'string'; enum?: string[]; default?: string }
  | { type: 'boolean'; default?: boolean }
);

/** Which nodes a workflow runs from: their kinds, and the prep protocols of their group
 *  (any, when absent). */
export type NodeMatch = { kinds: LineageNode['kind'][]; protocols?: string[] };

/** What one ticket is about (`scope_target`). Each kind maps a node to its targets in
 *  `targetsFor`; `study_prep` and the rest are added there when an entry needs one. */
export type TargetKind = 'sequenced_pool' | 'prep_sample';
export type ScopeTarget = WorkTicketCreateRequest['scope_target'];
/** What the form calls a kind's targets. */
export const TARGET_NOUN: Record<TargetKind, string> = { sequenced_pool: 'Pool', prep_sample: 'Samples' };

export type NodeWorkflow = { id: string; label: string; from: NodeMatch } & (
  | { action_id: string; action_version: string; target: TargetKind; fields: Field[] }
  | { view: 'classify' }
  /** Listed, not runnable. */
  | { note: string }
);
export type RunnableWorkflow = Extract<NodeWorkflow, { action_id: string }>;

const AMPLICON = ['short_read_amplicon', 'long_read_amplicon'];
const METAGENOMIC = ['short_read_metagenomics', 'long_read_metagenomics'];

export const NODE_WORKFLOWS: NodeWorkflow[] = [
  {
    id: 'denoise-asvs',
    label: 'Denoise ASVs',
    from: { kinds: ['reads'], protocols: AMPLICON },
    action_id: ASVS.action_id,
    action_version: ASVS.action_version,
    target: 'sequenced_pool',
    fields: [
      {
        key: 'sortmerna_reference_idx',
        title: 'Reference',
        type: 'integer',
        minimum: 1,
        required: true,
        ref: { kind: 'sequence_reference', prefer: ASVS.reference, only: true }
      },
      { key: 'trim', title: 'Trim', type: 'integer', enum: [90, 100, 150], default: ASVS.trim, required: true }
    ]
  },
  { id: 'mask-reads', label: 'Mask reads', from: { kinds: ['reads'], protocols: METAGENOMIC }, note: 'not available yet' },
  { id: 'classify', label: "Filter by a reference's taxonomy", from: { kinds: ['product'] }, view: 'classify' }
];

export const isRunnable = (w: NodeWorkflow): w is RunnableWorkflow => 'action_id' in w;
const matches = (w: NodeWorkflow, n: LineageNode, g: LineageGroup) =>
  w.from.kinds.includes(n.kind) && (!w.from.protocols || w.from.protocols.includes(g.prep_protocol));

/** One thing a ticket can be about: what the form names it by, and lists it as. */
export type Target = { key: string; name: string; label: string; scope_target: ScopeTarget };

const IN_FLIGHT: (LineageState | undefined)[] = ['pending', 'processing'];
/** A sample has something at `n` to run on: it completed there, with data (a 0 is
 *  "completed with none"). */
const hasData = (s: LineageSample, n: LineageNode) => s.cells[n.id]?.state === 'completed' && s.cells[n.id]?.value !== 0;

/** Whether a per-sample workflow can take `s` from `n`; absent for one that isn't per
 *  sample, whose node table stays as it is. */
export const takesFor = (w: NodeWorkflow) => (isRunnable(w) && w.target === 'prep_sample' ? hasData : undefined);

/** What `w` can run on from `n`: for a pool, each pool of the group with data at `n`,
 *  none still in flight there, and none already holding `w`'s output (the server
 *  refuses a second run over a pool), newest first; for a sample, each of `chosen` it
 *  can take. */
export function targetsFor(w: RunnableWorkflow, n: LineageNode, g: LineageGroup, chosen: number[] = []): Target[] {
  if (w.target === 'prep_sample') {
    const pick = new Set(chosen);
    return g.samples
      .filter((s) => pick.has(s.prep_sample_idx) && hasData(s, n))
      .map((s) => ({ key: String(s.prep_sample_idx), name: s.label, label: s.label, scope_target: { kind: 'prep_sample', prep_sample_idx: s.prep_sample_idx } }));
  }
  const made = new Set(g.nodes.filter((x) => x.action === w.action_id).map((x) => x.id));
  const blocked = new Set(
    g.samples
      .filter((s) => IN_FLIGHT.includes(s.cells[n.id]?.state) || Object.keys(s.cells).some((id) => made.has(id)))
      .map((s) => s.sequenced_pool_idx)
  );
  const pools = new Map<number, { run: number; samples: number }>();
  for (const s of g.samples) {
    const pool = s.sequenced_pool_idx;
    const run = s.sequencing_run_idx;
    if (pool == null || run == null || blocked.has(pool) || !hasData(s, n)) continue;
    pools.set(pool, { run, samples: (pools.get(pool)?.samples ?? 0) + 1 });
  }
  return [...pools]
    .sort(([a], [b]) => b - a)
    .map(([pool, p]) => ({
      key: String(pool),
      name: `Pool ${pool}`,
      label: `Pool ${pool} · ${p.samples} samples`,
      scope_target: { kind: 'sequenced_pool', sequencing_run_idx: p.run, sequenced_pool_idx: pool }
    }));
}

/** The workflows listed off `n`: none unless one can run there now. A view of a table
 *  is computed in the browser, so nothing runs from it. */
export function workflowsFor(n: LineageNode, g: LineageGroup): NodeWorkflow[] {
  if (isViewId(n.id)) return [];
  const live = (w: NodeWorkflow) =>
    'view' in w ||
    (isRunnable(w) && (w.target === 'prep_sample' ? g.samples.some((s) => hasData(s, n)) : targetsFor(w, n, g).length > 0));
  const all = NODE_WORKFLOWS.filter((w) => matches(w, n, g) && (!isRunnable(w) || live(w)));
  return all.some(live) ? all : [];
}

/** A reference field's choices, and the one to preselect (null when `prefer` names
 *  none loaded). */
export function referenceChoices(refs: Reference[], ref: { kind: Reference['kind']; prefer?: string }) {
  const usable = refs.filter((r) => r.kind === ref.kind && r.status === 'active' && !r.is_host);
  const preset = ref.prefer
    ? (usable.filter((r) => r.name === ref.prefer).sort((a, b) => b.reference_idx - a.reference_idx)[0] ?? null)
    : null;
  return { refs: usable, preset };
}

/** A field's value is one the server accepts; an absent optional one is fine. */
export function fieldOk(f: Field, v: unknown): boolean {
  if (v == null || v === '') return !f.required;
  if (f.type === 'integer')
    return (
      typeof v === 'number' &&
      Number.isInteger(v) &&
      (f.minimum == null || v >= f.minimum) &&
      (f.maximum == null || v <= f.maximum) &&
      (!f.enum || f.enum.includes(v))
    );
  if (f.type === 'string') return typeof v === 'string' && (!f.enum || f.enum.includes(v));
  return typeof v === 'boolean';
}

/** The tickets a run submits: one per target, each with the filled fields as its
 *  context (an empty optional one left out). */
export function ticketBodies(w: RunnableWorkflow, targets: Target[], values: Record<string, unknown>): WorkTicketCreateRequest[] {
  const action_context = Object.fromEntries(
    w.fields.filter((f) => values[f.key] != null && values[f.key] !== '').map((f) => [f.key, values[f.key]])
  );
  return targets.map((t) => ({ action_id: w.action_id, action_version: w.action_version, scope_target: t.scope_target, action_context }));
}
