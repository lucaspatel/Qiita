// What the Sequencing pages say about a run or a pool, worked out from the server's
// rollups. The server's `fully_processed` is not used: it needs the Illumina demux
// ticket, which a PacBio or an ENA-imported run never has, so it is false on every
// such pool however finished its samples are. What a pool can say is narrower and
// true on every platform: whether its samples' reads are masked and usable.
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

/** Whether a pool's samples have usable (masked) reads, and why not. */
export function readsState(c: PoolCompletion): {
  state: ReadsState;
  reason: string;
} {
  const stuck = c.samples_failed + c.samples_cancelled + c.samples_invalidated;
  if (c.sample_count === 0) return { state: 'empty', reason: 'The pool holds no samples.' };
  if (c.demux_state === 'failed') return { state: 'attention', reason: 'Demultiplexing failed.' };
  if (stuck)
    return {
      state: 'attention',
      reason: plural([
        [c.samples_failed, 'failed'],
        [c.samples_cancelled, 'cancelled'],
        [c.samples_invalidated, 'withdrawn']
      ])
    };
  if (c.samples_in_flight || c.demux_state === 'in_flight')
    return {
      state: 'in_progress',
      reason: `${c.samples_in_flight} of ${c.sample_count} samples masking.`
    };
  if (c.samples_not_submitted === c.sample_count)
    return {
      state: 'not_started',
      reason: 'No sample has been submitted for masking.'
    };
  // Some masked, the rest never submitted, nothing running: it will not finish alone.
  if (c.samples_not_submitted)
    return {
      state: 'attention',
      reason: `${c.samples_not_submitted} samples never submitted for masking.`
    };
  return {
    state: 'ready',
    reason: 'Every sample is masked, or its well was empty.'
  };
}

export function worstState(states: ReadsState[]): ReadsState {
  return RANK.find((s) => states.includes(s)) ?? 'empty';
}

function plural(parts: [number, string][]): string {
  return (
    parts
      .filter(([n]) => n)
      .map(([n, w]) => `${n} ${w}`)
      .join(', ') + '.'
  );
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
