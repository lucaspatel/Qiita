// Typed builders for the Sequencing, reference-detail and prep-protocol pages' fake
// bodies: complete schema objects; override what a test cares about.

import type { components } from '../../../src/lib/api/schema';
import type { FakeApi } from '../api';

type S = components['schemas'];
const at = '2026-11-20T12:00:00Z';

export const study = (o: Partial<S['StudySummary']> = {}): S['StudySummary'] => ({
  study_idx: 1,
  export_entity_id: 'QS00000001',
  title: 'Gut microbiome survey',
  alias: 'gut-survey',
  bioproject_accession: null,
  ena_study_accession: null,
  default_tier: 'viewer',
  caller_tier: 'admin',
  access_via: 'role',
  record_view: 'full',
  updated_at: at,
  ...o
});

export const studyPool = (o: Partial<S['StudySequencedPoolSummary']> = {}): S['StudySequencedPoolSummary'] => ({
  sequenced_pool_idx: 1,
  sequencing_run_idx: 1,
  instrument_model: 'NovaSeq 6000',
  sample_count: 96,
  created_at: at,
  ...o
});

export const readMetrics = (o: Partial<S['PoolReadMetrics']> = {}): S['PoolReadMetrics'] => ({
  raw_read_count_r1r2: 48_900_000,
  biological_read_count_r1r2: 40_100_000,
  quality_filtered_read_count_r1r2: 44_000_000,
  spikein_read_count_r1r2: 1_200_000,
  sample_count: 96,
  samples_with_metrics: 96,
  samples_unprocessed: 0,
  samples_zero_reads: 2,
  samples_with_reads: 94,
  samples_with_biosample_accession: 96,
  samples_with_ena_sample_accession: 40,
  samples_with_ena_experiment_accession: 40,
  samples_with_ena_run_accession: 40,
  samples_fully_submitted_to_ena: 40,
  fraction_passing_quality_filter: 0.9,
  ...o
});

export const run = (o: Partial<S['SequencingRunResponse']> = {}): S['SequencingRunResponse'] => ({
  sequencing_run_idx: 1,
  instrument_run_id: '20261020_A01535_0123_BHXYZ',
  platform: 'illumina',
  instrument_model: 'NovaSeq 6000',
  instrument_serial: null,
  run_performed_at: null,
  extra_metadata: null,
  created_by_idx: 1,
  created_at: at,
  retired: false,
  retired_by_idx: null,
  retired_at: null,
  retire_reason: null,
  read_metrics: readMetrics(),
  ...o
});

export const poolSummary = (o: Partial<S['SequencedPoolSummary']> = {}): S['SequencedPoolSummary'] => ({
  sequenced_pool_idx: 1,
  sequencing_run_idx: 1,
  run_preflight_filename: 'plate_1_preflight.tsv',
  extra_metadata: null,
  created_by_idx: 1,
  created_at: at,
  ...o
});

export const pool = (o: Partial<S['SequencedPoolResponse']> = {}): S['SequencedPoolResponse'] => ({
  ...poolSummary(),
  read_metrics: readMetrics(),
  ...o
});

export const completion = (o: Partial<S['PoolCompletionStatus']> = {}): S['PoolCompletionStatus'] => ({
  sequenced_pool_idx: 1,
  sequencing_run_idx: 1,
  reference_idx: null,
  demux_state: 'completed',
  sample_count: 96,
  samples_completed: 90,
  samples_invalidated: 0,
  samples_in_flight: 4,
  samples_no_data: 2,
  samples_failed: 0,
  samples_cancelled: 0,
  samples_not_submitted: 0,
  complete: false,
  fully_processed: false,
  ...o
});

const mate = (): S['MateQCAggregate'] => ({
  reads: 1000,
  total_bases: 150_000,
  mean_quality: 34.2,
  gc_content: 0.48,
  n_content: 0,
  min_length: 35,
  max_length: 151,
  mean_length: 148,
  quality_histogram: {},
  gc_histogram: {},
  length_histogram: {}
});

export const qcReport = (o: Partial<S['PoolQCReport']> = {}): S['PoolQCReport'] => ({
  sequenced_pool_idx: 1,
  sequencing_run_idx: 1,
  sample_count: 96,
  samples_with_qc_report: 94,
  read_metrics: readMetrics(),
  merged: { raw: { samples: 94, read_pairs: 1000, mates: { r1: mate(), r2: mate() } }, filtered: null },
  samples: [],
  ...o
});

export const poolSample = (o: Partial<S['SequencedSampleListItem']> = {}): S['SequencedSampleListItem'] => ({
  raw_read_count_r1r2: 520_000,
  biological_read_count_r1r2: 430_000,
  quality_filtered_read_count_r1r2: 470_000,
  spikein_read_count_r1r2: 10_000,
  sequenced_sample_idx: 1,
  prep_sample_idx: 1,
  biosample_idx: 1,
  sequenced_pool_item_id: '1',
  ena_experiment_accession: null,
  ena_run_accession: 'ERR9000001',
  biosample_accession: 'SAMEA1000001',
  ena_sample_accession: null,
  host_filter: null,
  sheet_type: null,
  twist_adaptor_id: null,
  syndna_is_twisted: null,
  has_read_mask_ticket: true,
  fraction_passing_quality_filter: 0.904,
  ...o
});

/** One mate of a stored qc_report.json (the producer's shape): `reads` reads around a
 *  quality mode and a GC peak, 151 bp unless told otherwise. */
export const qcMate = (o: { reads?: number; q?: number; gc?: Record<string, number>; lengths?: Record<string, number> } = {}) => {
  const reads = o.reads ?? 40_000;
  const q = o.q ?? 36;
  return {
    reads,
    total_bases: reads * 151,
    mean_quality: q,
    gc_content: 0.52,
    n_content: 0.001,
    min_length: 151,
    max_length: 151,
    mean_length: 151,
    quality_histogram: { [q - 1]: reads / 4, [q]: reads / 2, [q + 1]: reads / 4 },
    gc_histogram: o.gc ?? { '50': reads / 4, '52': reads / 2, '54': reads / 4 },
    length_histogram: o.lengths ?? { '151': reads }
  };
};
export const qcDoc = (r1: ReturnType<typeof qcMate> | null = qcMate(), r2: ReturnType<typeof qcMate> | null = qcMate()) => ({
  point: 'raw',
  layout: r2 ? 'paired' : 'single',
  read_pairs: r1?.reads ?? 0,
  mates: { r1, r2 }
});

/** A biosample whose tube barcode is 03630000 + its idx. */
export const biosample = (o: Partial<S['BiosampleResponse']> = {}): S['BiosampleResponse'] => {
  const idx = o.biosample_idx ?? 1;
  return {
    biosample_idx: idx,
    export_entity_id: `QB${idx}`,
    owner_idx: 1,
    metadata_checklist: null,
    biosample_accession: null,
    ena_sample_accession: null,
    matrix_tube_id: `03630000${String(idx).padStart(2, '0')}`,
    last_submission_at: null,
    submission_error: null,
    last_metadata_change_at: null,
    created_by_idx: 1,
    created_at: '2026-10-01T09:00:00Z',
    updated_at: '2026-10-01T09:00:00Z',
    retired: false,
    retired_by_idx: null,
    retired_at: null,
    retire_reason: null,
    global_metadata: {},
    caller_system_role: 'system_admin',
    ...o
  };
};

export const sequencedSample = (o: Partial<S['SequencedSampleResponse']> = {}): S['SequencedSampleResponse'] => ({
  raw_read_count_r1r2: null,
  biological_read_count_r1r2: null,
  quality_filtered_read_count_r1r2: null,
  spikein_read_count_r1r2: null,
  sequenced_sample_idx: 1,
  prep_sample_idx: 1,
  biosample_idx: 1,
  owner_idx: 1,
  prep_protocol_idx: 1,
  metadata_checklist: null,
  sequenced_pool_idx: 1,
  sequenced_pool_item_id: '1',
  ena_experiment_accession: null,
  ena_run_accession: null,
  last_submission_at: null,
  submission_error: null,
  last_metadata_change_at: null,
  created_by_idx: 1,
  created_at: at,
  effective_updated_at: at,
  retired: false,
  retired_by_idx: null,
  retired_at: null,
  retire_reason: null,
  global_metadata: {},
  caller_system_role: 'system_admin',
  fraction_passing_quality_filter: null,
  ...o
});

export const referenceIndex =(o: Partial<S['ReferenceIndex']> = {}): S['ReferenceIndex'] => ({
  reference_index_idx: 1,
  reference_idx: 1,
  index_type: 'minimap2',
  fs_path: '/scratch/references/gg2/2024.09/minimap2/gg2.mmi',
  params: { num_subjects: 331_269 },
  created_at: at,
  shard_id: null,
  ...o
});

export const exclusion = (o: Partial<S['ReferenceExclusionListItem']> = {}): S['ReferenceExclusionListItem'] => ({
  feature_idx: 1,
  genome_idx: null,
  reason: 'contaminant',
  excluded_by_idx: 1,
  excluded_at: at,
  source: null,
  source_id: null,
  accession: null,
  direct_block: true,
  via_genome: false,
  ...o
});

export const prepProtocol = (o: Partial<S['PrepProtocolResponse']> = {}): S['PrepProtocolResponse'] => ({
  prep_protocol_idx: 1,
  name: 'short_read_amplicon',
  description: 'Illumina 16S V4 amplicon library prep.',
  retired: false,
  created_by_idx: 1,
  created_at: at,
  ...o
});

/** A small lab: two studies, an Illumina run with two pools (one shared by both studies)
 *  and an ENA import with one, every run readable. Answers everything the Sequencing
 *  list's study walk, a run page and a pool page read. */
export function sequencingLab(api: FakeApi) {
  const runs = [
    run(),
    run({
      sequencing_run_idx: 2,
      instrument_run_id: 'PRJEB12345:illumina',
      instrument_model: 'Illumina MiSeq',
      created_at: '2026-10-01T09:00:00Z',
      read_metrics: readMetrics({ sample_count: 12, raw_read_count_r1r2: 812_000, fraction_passing_quality_filter: 0.82, samples_fully_submitted_to_ena: 12, samples_zero_reads: 0 })
    }),
    run({
      sequencing_run_idx: 3,
      instrument_run_id: 'r84137_20261005_201500',
      platform: 'pacbio_smrt',
      instrument_model: 'Revio',
      read_metrics: readMetrics({ sample_count: 24, fraction_passing_quality_filter: 0.95, samples_fully_submitted_to_ena: 0 })
    })
  ];
  const pools = [poolSummary(), poolSummary({ sequenced_pool_idx: 2, run_preflight_filename: 'plate_2_preflight.tsv' }), poolSummary({ sequenced_pool_idx: 3, sequencing_run_idx: 2, run_preflight_filename: null }), poolSummary({ sequenced_pool_idx: 4, sequencing_run_idx: 3, run_preflight_filename: 'revio_preflight.tsv' })];
  api
    .reply('get', '/api/v1/study', {
      studies: [study(), study({ study_idx: 2, export_entity_id: 'QS00000002', title: 'Soil carbon', alias: null })],
      next_after_study_idx: null
    })
    .on('get', '/api/v1/study/{study_idx}/sequenced-pool', ({ params }) => {
      const s = Number(params.study_idx);
      const mine = s === 1 ? [studyPool(), studyPool({ sequenced_pool_idx: 2, sample_count: 48 })] : [studyPool({ sequenced_pool_idx: 2, sample_count: 48 }), studyPool({ sequenced_pool_idx: 3, sequencing_run_idx: 2, sample_count: 12 }), studyPool({ sequenced_pool_idx: 4, sequencing_run_idx: 3, instrument_model: 'Revio', sample_count: 24 })];
      return { study_idx: s, sequenced_pool: mine, count: mine.length };
    })
    .on('get', '/api/v1/sequencing-run/{sequencing_run_idx}', ({ params }) => runs.find((r) => r.sequencing_run_idx === Number(params.sequencing_run_idx)) ?? { status: 404, detail: 'no such run' })
    .on('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool', ({ params }) => {
      const r = Number(params.sequencing_run_idx);
      const mine = pools.filter((p) => p.sequencing_run_idx === r);
      return { sequencing_run_idx: r, sequenced_pool: mine, count: mine.length };
    })
    .on('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}', ({ params }) => {
      const p = pools.find((x) => x.sequenced_pool_idx === Number(params.sequenced_pool_idx));
      return p ? pool({ ...p }) : { status: 404, detail: 'no such pool' };
    })
    .on('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/completion', ({ params }) => {
      const p = Number(params.sequenced_pool_idx);
      const r = Number(params.sequencing_run_idx);
      return p === 1 ? completion() : completion({ sequenced_pool_idx: p, sequencing_run_idx: r, samples_completed: 46, samples_in_flight: 0, sample_count: 48, complete: true });
    })
    .on('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/qc-report', () => qcReport())
    .on('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample/list', () => ({
      samples: [poolSample(), poolSample({ sequenced_sample_idx: 2, prep_sample_idx: 2, biosample_idx: 2, sequenced_pool_item_id: '2', biosample_accession: 'SAMEA1000002', ena_run_accession: null })],
      count: 2,
      truncated: false,
      caller_system_role: 'system_admin' as const
    }))
    .on('get', '/api/v1/biosample/{biosample_idx}', ({ params }) => biosample({ biosample_idx: Number(params.biosample_idx) }))
    .on('get', '/api/v1/mask-definition', ({ query }) => ({ masks: [], count: 0, sequenced_pool_idx: Number(query.get('sequenced_pool_idx')) }));
}
