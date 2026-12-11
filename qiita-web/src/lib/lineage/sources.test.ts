import { featureTableAnswer } from '$lib/featureTable.fixture';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '$lib/api';
import type { FeatureTable } from '$lib/featureTable';

// A fake control plane keyed by route. Each entry is the data to answer, or an
// HTTP status to fail with.
type Answer = object | number;
const fake = vi.hoisted(() => ({
  routes: new Map<string, unknown>(),
  calls: [] as string[]
}));

const answer = (key: string): ApiResult<never> => {
  fake.calls.push(key);
  const a = fake.routes.get(key);
  if (a === undefined) return { ok: false, status: 404, detail: `no fake for ${key}` };
  if (typeof a === 'number') return { ok: false, status: a, detail: `HTTP ${a}` };
  return { ok: true, status: 200, data: a as never };
};

vi.mock('$lib/api', () => ({
  api: {
    studyPools: async (s: number) => answer(`studyPools ${s}`),
    prepProtocols: async () => answer('prepProtocols'),
    sequencedSampleIdxs: async (s: number) => answer(`sequencedSampleIdxs ${s}`),
    processing: async (q: { sequenced_pool_idx?: number }) =>
      answer(q.sequenced_pool_idx == null ? 'processing' : `processing pool ${q.sequenced_pool_idx}`),
    studySequencedSample: async (s: number, ss: number) => answer(`studySequencedSample ${s} ${ss}`),
    sequenceRange: async (ps: number) => answer(`sequenceRange ${ps}`),
    poolCompletion: async (_r: number, p: number) => answer(`poolCompletion ${p}`),
    masks: async (p: number) => answer(`masks ${p}`),
    maskSamples: async (m: number, p: number) => answer(`maskSamples ${m} ${p}`),
    processingSamples: async (r: number, p: number) => answer(`processingSamples ${r} ${p}`),
    poolAlignments: async (_r: number, p: number) => answer(`poolAlignments ${p}`),
    alignmentCohort: async (_r: number, p: number, a: number) => answer(`alignmentCohort ${p} ${a}`),
    featureTable: async (body: unknown) => answer(`featureTable ${JSON.stringify(body)}`),
    reference: async (r: number) => answer(`reference ${r}`),
    tickets: async (q: { all?: boolean; sequenced_pool_idx?: number }) =>
      answer(`tickets ${q.all ? 'all' : 'own'} ${q.sequenced_pool_idx}`)
  }
}));

const { biosampleName, loadLineageInputs, studyTable, tableColumns } = await import('./sources');

const set = (key: string, a: Answer) => fake.routes.set(key, a);

const sample = (prep_sample_idx: number, over: Record<string, unknown> = {}) => ({
  prep_sample_idx,
  biosample_idx: prep_sample_idx + 1000,
  prep_protocol_idx: 1,
  sequenced_pool_idx: 10,
  retired: false,
  raw_read_count_r1r2: null,
  spikein_read_count_r1r2: null,
  biological_read_count_r1r2: null,
  quality_filtered_read_count_r1r2: null,
  ...over
});

/** A study with one pool (10, on run 100) and the given sequenced samples. */
function study(samples: Record<number, Answer>) {
  set('studyPools 1', { sequenced_pool: [{ sequenced_pool_idx: 10, sequencing_run_idx: 100, sample_count: 2 }] });
  set('prepProtocols', [{ prep_protocol_idx: 1, name: 'KL Amplicon' }]);
  set('sequencedSampleIdxs 1', { idxs: Object.keys(samples).map(Number) });
  set('processing', { processing: [] });
  for (const [ss, a] of Object.entries(samples)) set(`studySequencedSample 1 ${ss}`, a);
  set('masks 10', { masks: [] });
  set('processing pool 10', { processing: [] });
  set('poolAlignments 10', { alignments: [] });
  set('poolCompletion 10', { demux_state: 'completed' });
  set('tickets all 10', { tickets: [] });
}

beforeEach(() => {
  fake.routes.clear();
  fake.calls.length = 0;
});

describe('biosampleName', () => {
  it('prefers the BioSample accession, then the ENA sample accession, then the QB', () => {
    expect(biosampleName({ biosample_accession: 'SAMN1', ena_sample_accession: 'ERS1', export_entity_id: 'QB1' })).toEqual({
      label: 'SAMN1',
      label_source: 'biosample_accession'
    });
    expect(biosampleName({ biosample_accession: null, ena_sample_accession: 'ERS1', export_entity_id: 'QB1' })).toEqual({
      label: 'ERS1',
      label_source: 'ena_sample_accession'
    });
    expect(biosampleName({ biosample_accession: '', ena_sample_accession: null, export_entity_id: 'QB1' })).toEqual({
      label: 'QB1',
      label_source: 'export_entity_id'
    });
  });
});

describe('tableColumns', () => {
  it('counts features per biosample, taking the most where a biosample has several columns', () => {
    const t = {
      samples: ['QM1', 'QM2', 'QM3'],
      biosampleOf: { QM1: 'SAMN1', QM2: 'SAMN1', QM3: 'QB9' },
      s: Int32Array.from([0, 1, 1, 1, 2]),
      c: Float64Array.from([5, 1, 2, 3, 0])
    } as unknown as FeatureTable;
    expect(tableColumns(t)).toEqual(
      new Map([
        ['SAMN1', 3],
        ['QB9', 0]
      ])
    );
  });
});

describe('loadLineageInputs', () => {
  it('reads a sample, its read range and its mask counts into one row', async () => {
    study({
      5: sample(50, {
        raw_read_count_r1r2: 1000,
        spikein_read_count_r1r2: 10,
        biological_read_count_r1r2: 900,
        quality_filtered_read_count_r1r2: 800
      })
    });
    set('sequenceRange 50', { sequence_idx_start: 101, sequence_idx_stop: 200, minted_by_work_ticket_idx: 9, minted_by_work_ticket_state: 'completed' });

    const r = await loadLineageInputs(1);
    expect(r.ok && r.data.samples).toEqual([
      {
        prep_sample_idx: 50,
        biosample_idx: 1050,
        prep_protocol_idx: 1,
        sequenced_pool_idx: 10,
        range: { reads: 100, ticket: 9, ticket_state: 'completed' },
        masked: {
          raw_read_count_r1r2: 1000,
          spikein_read_count_r1r2: 10,
          biological_read_count_r1r2: 900,
          quality_filtered_read_count_r1r2: 800
        }
      }
    ]);
  });

  it('keeps a sample whose reads have not landed (404 range), with no range and no mask counts', async () => {
    study({ 5: sample(50) });
    set('sequenceRange 50', 404);
    const r = await loadLineageInputs(1);
    expect(r.ok && r.data.samples).toMatchObject([{ prep_sample_idx: 50, range: null, masked: null }]);
    expect(r.ok && r.data.unreadable).toBe(0);
  });

  it('leaves out and counts a sample whose own read or range read fails', async () => {
    study({ 5: sample(50), 6: 500, 7: sample(70) });
    set('sequenceRange 50', 503);
    set('sequenceRange 70', 404);
    const r = await loadLineageInputs(1);
    expect(r.ok && r.data.samples.map((s) => s.prep_sample_idx)).toEqual([70]);
    expect(r.ok && r.data.unreadable).toBe(2);
  });

  it('leaves out a retired sample without counting it unreadable or reading its range', async () => {
    study({ 5: sample(50, { retired: true }) });
    const r = await loadLineageInputs(1);
    expect(r.ok && r.data.samples).toEqual([]);
    expect(r.ok && r.data.unreadable).toBe(0);
    expect(fake.calls).not.toContain('sequenceRange 50');
  });

  it("fails with the listing's own error when one of the study's listings fails", async () => {
    study({});
    set('sequencedSampleIdxs 1', 403);
    expect(await loadLineageInputs(1)).toEqual({ ok: false, status: 403, detail: 'HTTP 403' });
  });

  it('collects each pool’s masks, processing runs and alignments with their rosters', async () => {
    study({});
    set('masks 10', { masks: [{ mask_idx: 7 }] });
    set('maskSamples 7 10', { samples: [{ prep_sample_idx: 50 }] });
    set('processing pool 10', { processing: [{ processing_idx: 3 }] });
    set('processingSamples 3 10', { samples: [{ prep_sample_idx: 51 }] });
    set('poolAlignments 10', { alignments: [{ alignment_idx: 4 }, { alignment_idx: 5 }] });
    set('alignmentCohort 10 4', { prep_sample_idx: [50, 51] });
    set('alignmentCohort 10 5', 403);

    const r = await loadLineageInputs(1);
    if (!r.ok) throw new Error(r.detail);
    expect(r.data.masks).toEqual([{ pool: 10, mask: { mask_idx: 7 }, samples: [{ prep_sample_idx: 50 }] }]);
    expect(r.data.processing).toEqual([{ pool: 10, run: { processing_idx: 3 }, samples: [{ prep_sample_idx: 51 }] }]);
    expect(r.data.alignments).toEqual([
      { pool: 10, alignment: { alignment_idx: 4 }, cohort: [50, 51] },
      { pool: 10, alignment: { alignment_idx: 5 }, cohort: null }
    ]);
  });

  it('gives a mask whose roster is refused an empty roster rather than failing', async () => {
    study({});
    set('masks 10', { masks: [{ mask_idx: 7 }] });
    set('maskSamples 7 10', 500);
    const r = await loadLineageInputs(1);
    expect(r.ok && r.data.masks).toEqual([{ pool: 10, mask: { mask_idx: 7 }, samples: [] }]);
  });

  it('records a pool’s demux state, and leaves it out where the caller may not read it', async () => {
    study({});
    set('studyPools 1', {
      sequenced_pool: [
        { sequenced_pool_idx: 10, sequencing_run_idx: 100, sample_count: 1 },
        { sequenced_pool_idx: 11, sequencing_run_idx: 101, sample_count: 1 }
      ]
    });
    for (const k of ['masks 11', 'processing pool 11', 'poolAlignments 11'])
      set(k, k.startsWith('masks') ? { masks: [] } : k.startsWith('processing') ? { processing: [] } : { alignments: [] });
    set('poolCompletion 11', 403);

    const r = await loadLineageInputs(1);
    if (!r.ok) throw new Error(r.detail);
    expect(r.data.demux).toEqual(new Map([[10, 'completed']]));
    expect(r.data.poolRuns).toEqual(
      new Map([
        [10, 100],
        [11, 101]
      ])
    );
    // Tickets: everyone's where the caller may list them, else its own, else none.
    expect(r.data.poolTickets).toEqual(
      new Map([
        [10, []],
        [11, []]
      ])
    );
  });

  it("lists each pool's tickets, falling back to the caller's own when it may not list all", async () => {
    study({});
    const t = { work_ticket_idx: 11, action_id: 'golay-demux', state: 'completed', scope_target: {} };
    set('tickets all 10', 403);
    set('tickets own 10', { tickets: [t] });
    const r = await loadLineageInputs(1);
    if (!r.ok) throw new Error(r.detail);
    expect(r.data.poolTickets).toEqual(new Map([[10, [{ work_ticket_idx: 11, action_id: 'golay-demux', state: 'completed' }]]]));
  });

  it('names protocols by idx and keeps only active runs of a table method as table runs', async () => {
    study({});
    set('processing', {
      processing: [
        { processing_idx: 1, workflow: 'amplicon', status: 'active' },
        { processing_idx: 2, workflow: 'amplicon', status: 'superseded' },
        { processing_idx: 3, workflow: 'long-read-assembly', status: 'active' }
      ]
    });
    const r = await loadLineageInputs(1);
    if (!r.ok) throw new Error(r.detail);
    expect(r.data.protocols).toEqual(new Map([[1, 'KL Amplicon']]));
    expect(r.data.tableRuns.map((x) => x.processing_idx)).toEqual([1]);
  });

  it('reports progress from 0 to every sample read, then every pool', async () => {
    study({ 5: sample(50), 6: sample(60) });
    set('sequenceRange 50', 404);
    set('sequenceRange 60', 404);
    const seen: [string, number, number][] = [];
    await loadLineageInputs(1, (s, d, t) => seen.push([s, d, t]));
    expect(seen).toEqual([
      ['samples', 0, 2],
      ['samples', 1, 2],
      ['samples', 2, 2],
      ['pools', 0, 1],
      ['pools', 1, 1]
    ]);
  });
});

describe('studyTable', () => {
  const ref = { method: 'amplicon', parameters: { trim: 150 } };
  const featureTableKey = (study: string) =>
    `featureTable ${JSON.stringify({ method: 'amplicon', parameters: { trim: 150 }, study: { key: 'export_entity_id', value: study }, taxonomy: null })}`;
  const stream = () =>
    featureTableAnswer({ parameters: { trim: 150 }, samples: [{ export_id: 'QM1', biosample: 'SAMEA1' }] }, [
      { sample: 'QM1', feature: 'QF1', value: 5, sequence: 'ACGT', md5: 'm1' }
    ]).buffer;

  it('asks for the table over the study by its public handle, once per page load', async () => {
    set(featureTableKey('QS1'), stream());
    const a = await studyTable('QS1', ref);
    const b = await studyTable('QS1', ref);
    expect(a.ok && a.data.samples).toEqual(['QM1']);
    expect(b).toBe(a);
    expect(fake.calls.filter((c) => c.startsWith('featureTable'))).toEqual([featureTableKey('QS1')]);
  });

  it('drops a failed read so the next ask tries again', async () => {
    set(featureTableKey('QS2'), 500);
    const first = await studyTable('QS2', ref);
    expect(first.ok).toBe(false);
    await Promise.resolve();
    await studyTable('QS2', ref);
    expect(fake.calls.filter((c) => c === featureTableKey('QS2'))).toHaveLength(2);
  });

  it("sends a run's reference by its name and version, never its idx", async () => {
    set('reference 4', { name: 'silva', version: '138' });
    const key = `featureTable ${JSON.stringify({
      method: 'amplicon',
      parameters: { trim: 150, sortmerna_reference: { name: 'silva', version: '138' } },
      study: { key: 'export_entity_id', value: 'QS3' },
      taxonomy: null
    })}`;
    set(key, stream());
    const got = await studyTable('QS3', { method: 'amplicon', parameters: { trim: 150, sortmerna_reference_idx: 4 } });
    expect(got.ok).toBe(true);
    expect(fake.calls).toContain(key);
  });

  it('answers a reference that cannot be read with its failure', async () => {
    set('reference 5', 403);
    const got = await studyTable('QS4', { method: 'amplicon', parameters: { sortmerna_reference_idx: 5 } });
    expect(got.ok || got.status).toBe(403);
    expect(fake.calls.some((c) => c.startsWith('featureTable') && c.includes('QS4'))).toBe(false);
  });
});
