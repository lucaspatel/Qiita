// What the Sequencing pages say about a run or a pool, worked out from the server's
// rollups.
import type { PoolCompletion, PoolReadMetrics, SequencingRun } from './api';

export type ReadsState = 'empty' | 'not_started' | 'in_progress' | 'attention' | 'ready';

export const READS_STATE_LABEL: Record<ReadsState, string> = {
  empty: 'No samples',
  not_started: 'Not started',
  in_progress: 'In progress',
  attention: 'Needs attention',
  ready: 'Reads ready'
};

/** Worst first: a run shows the worst of its pools. */
const RANK: ReadsState[] = ['attention', 'in_progress', 'not_started', 'ready', 'empty'];

/** Whether a pool's samples are through their last stage (`samples_processed`: loaded
 *  for amplicon, masked for the rest), and why not. */
export function readsState(c: PoolCompletion): {
  state: ReadsState;
  reason: string;
} {
  if (c.sample_count === 0) return { state: 'empty', reason: 'The pool holds no samples.' };
  if (c.fully_processed) return { state: 'ready', reason: 'Every sample is processed.' };
  const stuck = plural([
    [c.ingest_failed + c.samples_failed, 'failed'],
    [c.ingest_cancelled + c.samples_cancelled, 'cancelled'],
    [c.samples_invalidated, 'withdrawn']
  ]);
  if (c.demux_state === 'failed' || stuck) return { state: 'attention', reason: stuck || 'Demultiplexing failed.' };
  if (c.ingest_in_flight || c.samples_in_flight || c.demux_state === 'in_flight')
    return { state: 'in_progress', reason: `${c.samples_processed} of ${c.sample_count} samples processed.` };
  if (c.ingest_complete && !c.ingest_completed) return { state: 'attention', reason: 'No sample had reads.' };
  if (!c.samples_processed) return { state: 'not_started', reason: 'No sample processed yet.' };
  // Some processed, the rest never submitted, nothing running: it will not finish alone.
  return { state: 'attention', reason: `${c.sample_count - c.samples_processed} samples never processed.` };
}

export function worstState(states: ReadsState[]): ReadsState {
  return RANK.find((s) => states.includes(s)) ?? 'empty';
}

/** `3 failed, 1 cancelled.`; empty when every count is 0. */
function plural(parts: [number, string][]): string {
  const said = parts.filter(([n]) => n).map(([n, w]) => `${n} ${w}`);
  return said.length ? `${said.join(', ')}.` : '';
}

/** How far a run's or pool's samples are through ENA submission. */
export function enaState(m: PoolReadMetrics): {
  done: number;
  of: number;
  state: 'none' | 'partial' | 'all';
} {
  const done = m.samples_fully_submitted_to_ena;
  const of = m.sample_count;
  return {
    done,
    of,
    state: done === 0 ? 'none' : done === of ? 'all' : 'partial'
  };
}

/** An ENA import's stand-in run, named `<project>:<platform>` rather than by an instrument. */
export const isEnaImportRun = (r: Pick<SequencingRun, 'instrument_run_id'>) => r.instrument_run_id.includes(':');

/**
 * When the run was sequenced. `run_performed_at` when set; otherwise the date the
 * instrument wrote into the run id (Illumina `YYMMDD_…` or `YYYYMMDD_…`, PacBio
 * `r<serial>_YYYYMMDD_…`). Null when neither says.
 */
export function runDate(r: Pick<SequencingRun, 'instrument_run_id' | 'run_performed_at'>): Date | null {
  if (r.run_performed_at) return new Date(r.run_performed_at);
  const id = r.instrument_run_id;
  const m = /^r\d+_(\d{4})(\d{2})(\d{2})_/.exec(id) ?? /^(\d{4})(\d{2})(\d{2})_/.exec(id);
  if (m) return utc(+m[1], +m[2], +m[3]);
  const s = /^(\d{2})(\d{2})(\d{2})_/.exec(id);
  if (s) return utc(2000 + +s[1], +s[2], +s[3]);
  return null;
}

function utc(y: number, mo: number, d: number): Date | null {
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? t : null;
}

/**
 * The instrument a run came off. `instrument_serial` when set; otherwise the
 * serial in the run id (PacBio `r84137_…`, Illumina `…_A01535_…`).
 */
export function instrumentOf(r: Pick<SequencingRun, 'instrument_run_id' | 'instrument_serial'>): string | null {
  if (r.instrument_serial) return r.instrument_serial;
  const id = r.instrument_run_id;
  return /^(r\d+)_/.exec(id)?.[1] ?? /^\d{6,8}_([A-Z]+[A-Z0-9]*?\d+)_/.exec(id)?.[1] ?? null;
}

export const isoDay = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : '—');

/** A read count at a glance: 48.9M, 812k, 811. */
export function compact(n: number | null | undefined): string {
  if (n == null) return '—';
  return Intl.NumberFormat('en', {
    notation: 'compact',
    maximumFractionDigits: 1
  }).format(n);
}

/** A 0–1 fraction as a percentage, or a dash. */
export const pct = (f: number | null | undefined) => (f == null ? '—' : `${(f * 100).toFixed(1)}%`);
