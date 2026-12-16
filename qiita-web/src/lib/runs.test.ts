import { describe, expect, it } from 'vitest';
import type { PoolCompletion } from './api';
import { instrumentOf, isEnaImportRun, readsState, runDate, worstState } from './runs';

const completion = (over: Partial<PoolCompletion>): PoolCompletion => ({
  sequenced_pool_idx: 1,
  sequencing_run_idx: 1,
  reference_idx: null,
  demux_state: 'not_submitted',
  sample_count: 10,
  ingest_completed: 10,
  ingest_in_flight: 0,
  ingest_no_data: 0,
  ingest_cancelled: 0,
  ingest_failed: 0,
  ingest_not_submitted: 0,
  ingest_complete: true,
  samples_processed: 0,
  samples_completed: 0,
  samples_invalidated: 0,
  samples_in_flight: 0,
  samples_no_data: 0,
  samples_failed: 0,
  samples_cancelled: 0,
  samples_not_submitted: 0,
  complete: false,
  fully_processed: false,
  ...over
});

describe('readsState', () => {
  it('calls a fully processed pool ready, on any platform', () => {
    expect(readsState(completion({ samples_processed: 10, fully_processed: true })).state).toBe('ready');
  });

  it('needs attention when a sample failed, even with others still running', () => {
    const r = readsState(completion({ samples_processed: 5, samples_in_flight: 4, samples_failed: 1 }));
    expect(r.state).toBe('attention');
    expect(r.reason).toBe('1 failed.');
  });

  it('counts a failed load with failed masking', () => {
    const r = readsState(completion({ ingest_completed: 8, ingest_failed: 2, ingest_complete: false }));
    expect(r).toEqual({ state: 'attention', reason: '2 failed.' });
  });

  it('is in progress while reads load or mask', () => {
    expect(readsState(completion({ samples_processed: 6, samples_in_flight: 4 })).state).toBe('in_progress');
    expect(readsState(completion({ ingest_completed: 0, ingest_in_flight: 10, ingest_complete: false })).state).toBe('in_progress');
  });

  it('is not started when no sample was processed', () => {
    expect(readsState(completion({ samples_not_submitted: 10 })).state).toBe('not_started');
  });

  it('needs attention when some samples were never processed and nothing runs', () => {
    const r = readsState(completion({ samples_processed: 7 }));
    expect(r).toEqual({ state: 'attention', reason: '3 samples never processed.' });
  });

  it('needs attention when demux failed, or found no reads at all', () => {
    expect(readsState(completion({ demux_state: 'failed', samples_not_submitted: 10 })).state).toBe('attention');
    expect(readsState(completion({ ingest_completed: 0, ingest_no_data: 10 })).reason).toBe('No sample had reads.');
  });

  it('ranks a run by its worst pool', () => {
    expect(worstState(['ready', 'in_progress', 'not_started'])).toBe('in_progress');
    expect(worstState(['ready', 'attention'])).toBe('attention');
    expect(worstState([])).toBe('empty');
  });
});

describe('runDate', () => {
  const day = (id: string) => runDate({ instrument_run_id: id, run_performed_at: null })?.toISOString().slice(0, 10);
  it('reads the date the instrument wrote into the run id', () => {
    expect(day('r84137_20260623_040006')).toBe('2026-06-23');
    expect(day('221010_A01535_0207_AHJGV7DSX5')).toBe('2022-10-10');
    expect(day('20220913_FS10001773_28_BRD91222-2611')).toBe('2022-09-13');
    expect(day('PRJNA880301:illumina')).toBeUndefined();
  });
  it('prefers run_performed_at', () => {
    expect(
      runDate({
        instrument_run_id: '221010_A',
        run_performed_at: '2023-01-02T00:00:00Z'
      })?.getUTCFullYear()
    ).toBe(2023);
  });
});

describe('instrumentOf', () => {
  const of = (id: string) => instrumentOf({ instrument_run_id: id, instrument_serial: null });
  it('reads the serial from the run id', () => {
    expect(of('r84436_20261002_233714')).toBe('r84436');
    expect(of('221010_A01535_0207_AHJGV7DSX5')).toBe('A01535');
    expect(of('250606_LH00444_0355_B22VT23LT4')).toBe('LH00444');
    expect(of('20220913_FS10001773_28_BRD91222-2611')).toBe('FS10001773');
    expect(of('PRJNA880301:illumina')).toBeNull();
  });
  it('knows an ENA import run', () => {
    expect(isEnaImportRun({ instrument_run_id: 'PRJNA880301:illumina' })).toBe(true);
  });
});
