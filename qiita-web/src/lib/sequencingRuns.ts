// Every sequencing run the viewer can read, with its pools and their state. No route
// lists runs, so they are found through the studies: each study's pools name their
// runs. A run reads only for its creator and wet_lab_admin+; the rest are counted,
// not shown. Kept for the page's life so moving between the run pages is instant.
import { api, type ApiResult, type PoolCompletion, type SequencingRun } from './api';
import { enaState, instrumentOf, isEnaImportRun, readsState, runDate, worstState, type ReadsState } from './runs';

export type StudyRef = {
  study_idx: number;
  export_entity_id: string;
  label: string;
};

export type PoolRow = {
  sequenced_pool_idx: number;
  sequencing_run_idx: number;
  /** This pool's samples summed over the studies listed (a pool can hold others'). */
  samples: number;
  studies: StudyRef[];
  completion: PoolCompletion | null;
  state: ReadsState | null;
  reason: string;
};

export type RunRow = {
  run: SequencingRun;
  date: Date | null;
  instrument: string | null;
  pools: PoolRow[];
  studies: StudyRef[];
  state: ReadsState;
  ena: ReturnType<typeof enaState>;
};

export type LoadedRuns = {
  runs: RunRow[];
  unreadable: number;
  failed: string[];
};

// Under the browser's ~6 connections per host, so the page's other reads still get one.
const CONC = 4;

/** `f` again, once, when it fails without an answer: a request's timeout runs from when
 *  it is made, so one queued behind a burst can time out without reaching the server. */
async function once<T>(f: () => Promise<ApiResult<T>>): Promise<ApiResult<T>> {
  const r = await f();
  return !r.ok && r.status === 0 ? f() : r;
}

async function inBatches<T, R>(items: T[], f: (x: T) => Promise<R>, done?: (n: number) => void): Promise<R[]> {
  const out: R[] = [];
  for (let k = 0; k < items.length; k += CONC) {
    out.push(...(await Promise.all(items.slice(k, k + CONC).map(f))));
    done?.(out.length);
  }
  return out;
}

let cached: Promise<LoadedRuns> | null = null;

/** The runs, newest first; the same answer until `refresh`. `onProgress` gets 0–1. */
export function loadRuns(onProgress?: (p: number) => void): Promise<LoadedRuns> {
  cached ??= load(onProgress).catch((e) => {
    cached = null;
    throw e;
  });
  return cached;
}

/** The runs if already loaded (or loading), without starting a load. */
export const peekRuns = (): Promise<LoadedRuns> | null => cached;

export function refreshRuns(onProgress?: (p: number) => void): Promise<LoadedRuns> {
  cached = null;
  return loadRuns(onProgress);
}

async function load(onProgress?: (p: number) => void): Promise<LoadedRuns> {
  const failed: string[] = [];
  const studies: StudyRef[] = [];
  for (let after: number | undefined, more = true; more;) {
    const r = await once(() => api.studies({ after_study_idx: after, limit: 200 }));
    if (!r.ok) throw new Error(`Listing studies: HTTP ${r.status} — ${r.detail}`);
    for (const s of r.data.studies)
      if ('study_idx' in s)
        studies.push({
          study_idx: s.study_idx,
          export_entity_id: s.export_entity_id,
          label: s.alias || s.title
        });
    after = r.data.next_after_study_idx ?? undefined;
    more = after != null;
  }
  onProgress?.(0.05);

  // Pools by idx, each with the studies whose samples it holds.
  const pools = new Map<number, PoolRow>();
  await inBatches(studies, async (s) => {
    const r = await once(() => api.studyPools(s.study_idx));
    if (!r.ok) {
      if (r.status !== 403) failed.push(`${s.label}: HTTP ${r.status}`);
      return;
    }
    for (const p of r.data.sequenced_pool) {
      const row = pools.get(p.sequenced_pool_idx) ?? {
        sequenced_pool_idx: p.sequenced_pool_idx,
        sequencing_run_idx: p.sequencing_run_idx,
        samples: 0,
        studies: [],
        completion: null,
        state: null,
        reason: ''
      };
      row.samples += p.sample_count;
      row.studies.push(s);
      pools.set(p.sequenced_pool_idx, row);
    }
  });
  onProgress?.(0.2);

  const runIdxs = [...new Set([...pools.values()].map((p) => p.sequencing_run_idx))];
  const total = runIdxs.length + pools.size;
  let unreadable = 0;
  const runs = (
    await inBatches(
      runIdxs,
      async (idx) => {
        const r = await once(() => api.sequencingRun(idx));
        if (r.ok) return r.data;
        if (r.status === 403) unreadable++;
        else failed.push(`run ${idx}: HTTP ${r.status}`);
        return null;
      },
      (n) => onProgress?.(0.2 + (0.8 * n) / total)
    )
  ).filter((r): r is SequencingRun => r != null);

  const readable = new Set(runs.map((r) => r.sequencing_run_idx));
  const readablePools = [...pools.values()].filter((p) => readable.has(p.sequencing_run_idx));
  await inBatches(
    readablePools,
    async (p) => {
      const r = await once(() => api.poolCompletion(p.sequencing_run_idx, p.sequenced_pool_idx));
      if (!r.ok) {
        p.reason = `Status unavailable (HTTP ${r.status}).`;
        return;
      }
      p.completion = r.data;
      ({ state: p.state, reason: p.reason } = readsState(r.data));
    },
    (n) => onProgress?.(0.2 + (0.8 * (runs.length + n)) / total)
  );

  const rows = runs.map((run): RunRow => {
    const its = readablePools
      .filter((p) => p.sequencing_run_idx === run.sequencing_run_idx)
      .sort((a, b) => a.sequenced_pool_idx - b.sequenced_pool_idx);
    const studyMap = new Map(its.flatMap((p) => p.studies).map((s) => [s.study_idx, s]));
    return {
      run,
      date: runDate(run),
      instrument: instrumentOf(run),
      pools: its,
      studies: [...studyMap.values()],
      state: worstState(its.map((p) => p.state).filter((s): s is ReadsState => s != null)),
      ena: enaState(run.read_metrics)
    };
  });
  rows.sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0));
  onProgress?.(1);
  return { runs: rows, unreadable, failed };
}

export type Landing = { date: Date; samples: number; source: 'inhouse' | 'ena' };

/** When each run's samples landed: an in-house run on the day it was sequenced; an
 *  ENA import, which has no run date, on the day it was imported. */
export function landingsOf(rows: RunRow[]): Landing[] {
  return rows.flatMap((r) => {
    const ena = isEnaImportRun(r.run);
    const date = ena ? new Date(r.run.created_at) : r.date;
    return date ? [{ date, samples: r.run.read_metrics.sample_count, source: ena ? ('ena' as const) : ('inhouse' as const) }] : [];
  });
}
