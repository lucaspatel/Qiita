import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult, PoolCompletion, SequencingRun } from './api';

// A fake control plane: studies, each study's pools, the runs and pool rollups.
type Pool = { sequenced_pool_idx: number; sequencing_run_idx: number; sample_count: number };
const world = vi.hoisted(() => ({
  pages: [] as { studies: object[]; next_after_study_idx: number | null }[],
  studyListError: null as { status: number; detail: string } | null,
  pools: new Map<number, Pool[] | number>(), // study idx -> pools, or an HTTP error status
  runs: new Map<number, object | number>(), // run idx -> run, or an HTTP error status
  completion: new Map<number, object | number>(), // pool idx -> rollup, or an HTTP error status
  calls: { studies: [] as unknown[] }
}));

const ok = <T>(data: T): ApiResult<T> => ({ ok: true, status: 200, data });
const err = (status: number): ApiResult<never> => ({ ok: false, status, detail: `HTTP ${status}` });

vi.mock('./api', () => ({
  api: {
    studies: async (q: { after_study_idx?: number }) => {
      world.calls.studies.push(q);
      if (world.studyListError) return { ok: false, ...world.studyListError };
      const page = q.after_study_idx == null ? 0 : world.pages.findIndex((_, i) => world.pages[i - 1]?.next_after_study_idx === q.after_study_idx);
      return ok(world.pages[page]);
    },
    studyPools: async (idx: number) => {
      const p = world.pools.get(idx) ?? [];
      return typeof p === 'number' ? err(p) : ok({ sequenced_pool: p });
    },
    sequencingRun: async (idx: number) => {
      const r = world.runs.get(idx);
      return r === undefined ? err(404) : typeof r === 'number' ? err(r) : ok(r);
    },
    poolCompletion: async (_run: number, pool: number) => {
      const c = world.completion.get(pool);
      return c === undefined ? err(404) : typeof c === 'number' ? err(c) : ok(c);
    }
  }
}));

const { loadRuns, peekRuns, refreshRuns } = await import('./sequencingRuns');

const study = (study_idx: number, alias = `S${study_idx}`) => ({
  study_idx,
  export_entity_id: `QS${study_idx}`,
  alias,
  title: `Study ${study_idx}`
});

const run = (sequencing_run_idx: number, instrument_run_id: string, over: Partial<SequencingRun> = {}): SequencingRun =>
  ({
    sequencing_run_idx,
    instrument_run_id,
    instrument_serial: null,
    run_performed_at: null,
    read_metrics: { sample_count: 4, samples_fully_submitted_to_ena: 0 },
    ...over
  }) as unknown as SequencingRun;

const done = (pool: number, run: number, sample_count = 4): PoolCompletion => ({
  sequenced_pool_idx: pool,
  sequencing_run_idx: run,
  reference_idx: null,
  demux_state: 'completed',
  sample_count,
  ingest_completed: sample_count,
  ingest_in_flight: 0,
  ingest_no_data: 0,
  ingest_cancelled: 0,
  ingest_failed: 0,
  ingest_not_submitted: 0,
  ingest_complete: true,
  samples_completed: sample_count,
  samples_invalidated: 0,
  samples_in_flight: 0,
  samples_no_data: 0,
  samples_failed: 0,
  samples_cancelled: 0,
  samples_not_submitted: 0,
  samples_processed: sample_count,
  complete: true,
  fully_processed: true
});

beforeEach(() => {
  world.pages = [];
  world.studyListError = null;
  world.pools.clear();
  world.runs.clear();
  world.completion.clear();
  world.calls.studies = [];
});

describe('loadRuns', () => {
  it('lists a pool two studies share once, summing their samples and naming both studies', async () => {
    world.pages = [{ studies: [study(1), study(2)], next_after_study_idx: null }];
    world.pools.set(1, [{ sequenced_pool_idx: 10, sequencing_run_idx: 100, sample_count: 3 }]);
    world.pools.set(2, [{ sequenced_pool_idx: 10, sequencing_run_idx: 100, sample_count: 5 }]);
    world.runs.set(100, run(100, '250101_A01535_0001_AXXX'));
    world.completion.set(10, done(10, 100, 8));

    const { runs } = await refreshRuns();
    expect(runs).toHaveLength(1);
    expect(runs[0].pools).toHaveLength(1);
    expect(runs[0].pools[0].samples).toBe(8);
    expect(runs[0].pools[0].studies.map((s) => s.study_idx)).toEqual([1, 2]);
    expect(runs[0].studies.map((s) => s.label)).toEqual(['S1', 'S2']);
  });

  it('reads instrument runs and ENA-import stand-in runs alike, newest first', async () => {
    world.pages = [{ studies: [study(1)], next_after_study_idx: null }];
    world.pools.set(1, [
      { sequenced_pool_idx: 10, sequencing_run_idx: 100, sample_count: 4 },
      { sequenced_pool_idx: 20, sequencing_run_idx: 200, sample_count: 4 }
    ]);
    world.runs.set(100, run(100, '230315_A01535_0001_AXXX'));
    world.runs.set(200, run(200, 'PRJEB1:ILLUMINA', { run_performed_at: '2024-06-01T00:00:00Z' }));
    world.completion.set(10, done(10, 100));
    world.completion.set(20, done(20, 200));

    const { runs } = await refreshRuns();
    expect(runs.map((r) => r.run.instrument_run_id)).toEqual(['PRJEB1:ILLUMINA', '230315_A01535_0001_AXXX']);
    expect(runs[1].instrument).toBe('A01535');
    expect(runs[0].instrument).toBeNull();
    expect(runs.map((r) => r.state)).toEqual(['ready', 'ready']);
  });

  it('keeps going when one study refuses its pools, and names the failure unless it was a 403', async () => {
    world.pages = [{ studies: [study(1), study(2), study(3)], next_after_study_idx: null }];
    world.pools.set(1, 500);
    world.pools.set(2, 403);
    world.pools.set(3, [{ sequenced_pool_idx: 30, sequencing_run_idx: 300, sample_count: 2 }]);
    world.runs.set(300, run(300, '240101_A01535_0002_BXXX'));
    world.completion.set(30, done(30, 300, 2));

    const r = await refreshRuns();
    expect(r.runs.map((x) => x.run.sequencing_run_idx)).toEqual([300]);
    expect(r.failed).toEqual(['S1: HTTP 500']);
  });

  it('counts a run the viewer may not read instead of showing it, and names other run failures', async () => {
    world.pages = [{ studies: [study(1)], next_after_study_idx: null }];
    world.pools.set(1, [
      { sequenced_pool_idx: 10, sequencing_run_idx: 100, sample_count: 1 },
      { sequenced_pool_idx: 11, sequencing_run_idx: 101, sample_count: 1 },
      { sequenced_pool_idx: 12, sequencing_run_idx: 102, sample_count: 1 }
    ]);
    world.runs.set(100, 403);
    world.runs.set(101, 500);
    world.runs.set(102, run(102, '240101_A01535_0002_BXXX'));
    world.completion.set(12, done(12, 102, 1));

    const r = await refreshRuns();
    expect(r.runs.map((x) => x.run.sequencing_run_idx)).toEqual([102]);
    expect(r.unreadable).toBe(1);
    expect(r.failed).toEqual(['run 101: HTTP 500']);
  });

  it('keeps a pool whose rollup is refused, with no state and the reason why', async () => {
    world.pages = [{ studies: [study(1)], next_after_study_idx: null }];
    world.pools.set(1, [{ sequenced_pool_idx: 10, sequencing_run_idx: 100, sample_count: 1 }]);
    world.runs.set(100, run(100, '240101_A01535_0002_BXXX'));
    world.completion.set(10, 403);

    const [row] = (await refreshRuns()).runs;
    expect(row.pools[0]).toMatchObject({ state: null, completion: null, reason: 'Status unavailable (HTTP 403).' });
    expect(row.state).toBe('empty');
  });

  it('walks every page of studies and skips public rows that carry no idx', async () => {
    world.pages = [
      { studies: [study(1), { export_entity_id: 'QS9', title: 'public only' }], next_after_study_idx: 1 },
      { studies: [study(2)], next_after_study_idx: null }
    ];
    world.pools.set(2, [{ sequenced_pool_idx: 20, sequencing_run_idx: 200, sample_count: 1 }]);
    world.runs.set(200, run(200, '240101_A01535_0002_BXXX'));
    world.completion.set(20, done(20, 200, 1));

    const r = await refreshRuns();
    expect(world.calls.studies).toEqual([
      { after_study_idx: undefined, limit: 200 },
      { after_study_idx: 1, limit: 200 }
    ]);
    expect(r.runs[0].studies.map((s) => s.study_idx)).toEqual([2]);
  });

  it('labels a study by its title when it has no alias', async () => {
    world.pages = [{ studies: [study(1, '')], next_after_study_idx: null }];
    world.pools.set(1, [{ sequenced_pool_idx: 10, sequencing_run_idx: 100, sample_count: 1 }]);
    world.runs.set(100, run(100, '240101_A01535_0002_BXXX'));
    world.completion.set(10, done(10, 100, 1));
    expect((await refreshRuns()).runs[0].studies[0].label).toBe('Study 1');
  });

  it('reports progress rising to 1', async () => {
    world.pages = [{ studies: [study(1)], next_after_study_idx: null }];
    world.pools.set(1, [{ sequenced_pool_idx: 10, sequencing_run_idx: 100, sample_count: 1 }]);
    world.runs.set(100, run(100, '240101_A01535_0002_BXXX'));
    world.completion.set(10, done(10, 100, 1));
    const seen: number[] = [];
    await refreshRuns((p) => seen.push(p));
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen.at(-1)).toBe(1);
  });

  it('answers the same load until refreshed', async () => {
    world.pages = [{ studies: [], next_after_study_idx: null }];
    const first = refreshRuns();
    expect(loadRuns()).toBe(first);
    expect(peekRuns()).toBe(first);
    await first;
    expect(refreshRuns()).not.toBe(first);
  });

  it('fails when the study list itself fails, and forgets the failure so the next load retries', async () => {
    world.studyListError = { status: 503, detail: 'down' };
    await expect(refreshRuns()).rejects.toThrow('Listing studies: HTTP 503 — down');
    expect(peekRuns()).toBeNull();
    world.studyListError = null;
    world.pages = [{ studies: [], next_after_study_idx: null }];
    await expect(loadRuns()).resolves.toEqual({ runs: [], unreadable: 0, failed: [] });
  });
});
