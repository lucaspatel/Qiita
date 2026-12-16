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
  ingest_completed: 94,
  ingest_in_flight: 0,
  ingest_no_data: 2,
  ingest_cancelled: 0,
  ingest_failed: 0,
  ingest_not_submitted: 0,
  ingest_complete: true,
  samples_processed: 92,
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
  input_plate: null,
  input_well: null,
  prepped_well: null,
  has_read_mask_ticket: true,
  fraction_passing_quality_filter: 0.904,
  ...o
});

/** One mate of a stored qc_report.json (the producer's shape): `reads` reads around a
 *  quality mode and a GC peak, `len` (151) bp unless told otherwise. */
export const qcMate = (o: { reads?: number; q?: number; len?: number; gc?: Record<string, number>; lengths?: Record<string, number> } = {}) => {
  const reads = o.reads ?? 40_000;
  const q = o.q ?? 36;
  const len = o.len ?? 151;
  const quarter = Math.floor(reads / 4);
  const around = (a: number, b: number, c: number) => ({ [a]: quarter, [b]: reads - 2 * quarter, [c]: quarter });
  const gc = Object.entries(o.gc ?? { 52: 1 });
  return {
    reads,
    total_bases: reads * len,
    mean_quality: q,
    gc_content: gc.reduce((a, [k, v]) => a + Number(k) * v, 0) / gc.reduce((a, [, v]) => a + v, 0) / 100,
    n_content: 0.001,
    min_length: len,
    max_length: len,
    mean_length: len,
    quality_histogram: around(q - 1, q, q + 1),
    gc_histogram: o.gc ?? around(50, 52, 54),
    length_histogram: o.lengths ?? { [len]: reads }
  };
};
export const qcDoc = (r1: ReturnType<typeof qcMate> | null = qcMate(), r2: ReturnType<typeof qcMate> | null = qcMate(), point: 'raw' | 'filtered' = 'raw') => ({
  point,
  layout: r2 ? 'paired' : 'single',
  read_pairs: r1?.reads ?? 0,
  mates: { r1, r2 }
});

/** A biosample whose tube barcode is 03630 + its idx, five digits. */
export const biosample = (o: Partial<S['BiosampleResponse']> = {}): S['BiosampleResponse'] => {
  const idx = o.biosample_idx ?? 1;
  return {
    biosample_idx: idx,
    export_entity_id: `QB${idx}`,
    owner_idx: 1,
    metadata_checklist: null,
    biosample_accession: null,
    ena_sample_accession: null,
    matrix_tube_id: `03630${String(idx).padStart(5, '0')}`,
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

// ---- Pools shaped like real ones ---------------------------------------------------

/** Real production pools in summary, no ids: the samples' raw reads (R1+R2) every 5%
 *  (from the second lowest; a pool's one outlier is the test's own zero-read sample),
 *  the blanks' and the share passing QC every 10%, and the blank count. */
const PROFILE = {
  novaseq6000: {
    n: 384,
    blanks: 56,
    reads: [388_568, 1_797_442, 3_722_774, 6_120_980, 8_522_986, 10_424_800, 11_704_206, 13_559_312, 14_694_020, 16_715_684, 17_807_552, 19_463_652, 20_808_314, 21_813_426, 23_000_782, 23_911_022, 24_607_646, 25_761_802, 27_270_116, 28_936_394, 37_634_866],
    blankReads: [1468, 2166, 2734, 3158, 3568, 6580, 7630, 12_190, 18_586, 46_562, 968_102],
    pass: [0.048, 0.923, 0.938, 0.948, 0.955, 0.962, 0.969, 0.975, 0.98, 0.983, 0.992]
  },
  iseq: {
    n: 373,
    blanks: 45,
    reads: [72, 550, 1550, 2828, 3602, 4210, 4578, 5034, 5554, 6154, 6988, 7884, 8580, 9248, 12_096, 14_484, 20_310, 27_110, 38_008, 48_470, 75_832],
    blankReads: [2, 2, 2, 4, 4, 6, 8, 10, 16, 36, 290],
    pass: [0.629, 0.892, 0.909, 0.92, 0.93, 0.937, 0.947, 0.956, 0.965, 0.972, 1]
  },
  revio: {
    n: 25,
    blanks: 1,
    reads: [1_578_811, 1_752_532, 1_812_337, 1_818_632, 1_825_824, 1_908_345, 1_934_745, 1_950_427, 1_964_946, 2_022_510, 2_028_086, 2_034_300, 2_075_335, 2_169_680, 2_175_839, 2_184_744, 2_284_442, 2_297_514, 2_333_142, 2_353_647, 2_877_737],
    blankReads: [1_409_252, 1_409_252],
    pass: [0.72, 0.742, 0.754, 0.758, 0.759, 0.763, 0.766, 0.777, 0.789, 0.791, 0.796]
  }
};

/** A seeded uniform draw, so every run of a test sees the same pool. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** A draw from evenly spaced quantiles, interpolated (on a log scale for reads). */
const fromQuantiles = (d: number[], u: number, log = false) => {
  const x = u * (d.length - 1), i = Math.min(Math.floor(x), d.length - 2), f = x - i;
  return log ? Math.exp(Math.log(d[i] + 1) * (1 - f) + Math.log(d[i + 1] + 1) * f) - 1 : d[i] * (1 - f) + d[i + 1] * f;
};

const ROWS = 'ABCDEFGHIJKLMNOP';
const even = (x: number) => 2 * Math.round(x / 2);
/** A shotgun library's per-read GC: a bell around `mu`%, whole reads, the rounding
 *  left in the peak. */
const bellGc = (reads: number, mu: number, sd = 8) => {
  const out: Record<number, number> = {};
  for (let x = 0; x <= 100; x++) {
    const c = Math.floor((reads * Math.exp(-((x - mu) ** 2) / (2 * sd * sd))) / (sd * Math.sqrt(2 * Math.PI)));
    if (c) out[x] = c;
  }
  out[mu] = (out[mu] ?? 0) + reads - Object.values(out).reduce((a, b) => a + b, 0);
  return out;
};

/** A pool drawn from a profile, its samples as the list route returns them, with the
 *  stored QC reports to match. Illumina: up to four 96-well sample plates, blanks in
 *  each one's last wells, compressed into one 384-well library plate by interleaved
 *  quadrants (plate 1 → A1, A3…; 2 → A2…; 3 → B1…; 4 → B2…). PacBio: one 96-well
 *  plate, no input well on the sheet. `dropColumn`: a library-plate column whose wells
 *  got almost nothing (a robot fault); `zero`: one sample with no reads. */
export function realPool(o: {
  pool: number;
  profile: keyof typeof PROFILE;
  seed: number;
  plates?: string[];
  n?: number;
  blanks?: number;
  dropColumn?: number;
  zero?: boolean;
}) {
  const p = PROFILE[o.profile];
  const pacbio = o.profile === 'revio';
  const n = o.n ?? p.n;
  const nBlank = o.blanks ?? p.blanks;
  const r = rng(o.seed);
  const plates = o.plates ?? [];
  const sizes = plates.map((_, i) => Math.max(0, Math.min(96, n - 96 * i)));
  const samples: S['SequencedSampleListItem'][] = [];
  const reports: S['PoolQCReport']['samples'] = [];
  let left = nBlank;
  sizes.forEach((size, q) => {
    const blanks = q === sizes.length - 1 ? left : Math.round((nBlank * size) / n);
    left -= blanks;
    for (let k = 0; k < size; k++) {
      // Column-major, the way the plate is filled.
      const row = k % 8, col = Math.floor(k / 8);
      const well = `${ROWS[row]}${col + 1}`;
      const prepped = pacbio ? well : `${ROWS[2 * row + (q >> 1)]}${2 * col + (q & 1) + 1}`;
      const blank = k >= size - blanks;
      const idx = o.pool * 1000 + samples.length + 1;
      let raw = even(fromQuantiles(blank ? p.blankReads : p.reads, r(), true));
      let q36 = 36;
      if (!blank && Number(prepped.slice(1)) === o.dropColumn) {
        raw = even(raw * 0.01);
        q36 = 26;
      }
      if (o.zero && !blank && samples.length === Math.floor(n * 0.4)) raw = 0;
      const frac = fromQuantiles(p.pass, r());
      const gc = 40 + Math.floor(r() * 12);
      const filtered = even(raw * frac);
      const item = blank ? `BLANK.${plates[q]}.${well}` : String(samples.length + 1);
      samples.push(
        poolSample({
          sequenced_sample_idx: idx,
          prep_sample_idx: idx,
          biosample_idx: idx,
          sequenced_pool_item_id: item,
          raw_read_count_r1r2: raw,
          biological_read_count_r1r2: even(raw * Math.min(1, frac + 0.01)),
          quality_filtered_read_count_r1r2: filtered,
          spikein_read_count_r1r2: pacbio ? Math.round(raw * 2e-5) : null,
          fraction_passing_quality_filter: raw ? filtered / raw : null,
          ena_run_accession: null,
          biosample_accession: null,
          host_filter: blank ? { outcome: 'control', reason: 'a control sample' } : null,
          input_plate: plates[q],
          input_well: pacbio ? null : well,
          prepped_well: prepped
        })
      );
      // Illumina counts both mates; a mate holds half.
      const doc = (reads: number, point: 'raw' | 'filtered') => {
        const per = pacbio ? reads : reads / 2;
        if (!per) return qcDoc(null, null, point);
        const m = (qq: number) => qcMate({ reads: per, q: pacbio ? 38 : qq, len: pacbio ? 15_000 : 151, gc: bellGc(per, gc) });
        return qcDoc(m(q36), pacbio ? null : m(q36 - 1), point);
      };
      reports.push({
        prep_sample_idx: idx,
        sequenced_pool_item_id: item,
        raw_qc_report: doc(raw, 'raw'),
        filtered_qc_report: doc(filtered, 'filtered')
      });
    }
  });
  return { samples, reports };
}

/** An ENA import: counts and reports, but no sheet, so no plate or wells. */
const enaPool = () => {
  const { samples, reports } = realPool({ pool: 3, profile: 'iseq', seed: 3, plates: ['ENA'], n: 12, blanks: 0 });
  return { samples: samples.map((s) => ({ ...s, input_plate: null, input_well: null, prepped_well: null })), reports };
};

/** A small lab: two studies, an Illumina run with two pools (one shared by both studies),
 *  an ENA import with one, a Revio run and an iSeq run, every run readable; each pool's
 *  samples drawn from a real pool's shape (pool 1 has a library-plate column that got
 *  almost nothing, and a sample with no reads). Answers everything the Sequencing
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
      read_metrics: readMetrics({ sample_count: 25, fraction_passing_quality_filter: 0.76, samples_fully_submitted_to_ena: 0 })
    }),
    run({
      sequencing_run_idx: 4,
      instrument_run_id: '20261101_FS10000123_42_BRB11604-1517',
      instrument_model: 'Illumina iSeq',
      read_metrics: readMetrics({ sample_count: 373, raw_read_count_r1r2: 4_100_000, fraction_passing_quality_filter: 0.93, samples_fully_submitted_to_ena: 0 })
    })
  ];
  const pools = [poolSummary(), poolSummary({ sequenced_pool_idx: 2, run_preflight_filename: 'plate_2_preflight.tsv' }), poolSummary({ sequenced_pool_idx: 3, sequencing_run_idx: 2, run_preflight_filename: null }), poolSummary({ sequenced_pool_idx: 4, sequencing_run_idx: 3, run_preflight_filename: 'revio_preflight.tsv' }), poolSummary({ sequenced_pool_idx: 5, sequencing_run_idx: 4, run_preflight_filename: 'iseq_preflight.tsv' })];
  const drawn = new Map<number, ReturnType<typeof realPool>>();
  const members = (p: number) => {
    if (!drawn.has(p))
      drawn.set(
        p,
        p === 1
          ? realPool({ pool: 1, profile: 'novaseq6000', seed: 1, plates: ['GUT_P1', 'GUT_P2', 'GUT_P3', 'GUT_P4'], dropColumn: 14, zero: true })
          : p === 2
            ? realPool({ pool: 2, profile: 'novaseq6000', seed: 2, plates: ['SOIL_P1'], n: 48, blanks: 6 })
            : p === 3
              ? enaPool()
              : p === 4
                ? realPool({ pool: 4, profile: 'revio', seed: 4, plates: ['REVIO_P1'], zero: true })
                : realPool({ pool: 5, profile: 'iseq', seed: 5, plates: ['SOIL_P2', 'SOIL_P3', 'SOIL_P4', 'SOIL_P5'] })
      );
    return drawn.get(p)!;
  };
  api
    .reply('get', '/api/v1/study', {
      studies: [study(), study({ study_idx: 2, export_entity_id: 'QS00000002', title: 'Soil carbon', alias: null })],
      next_after_study_idx: null
    })
    .on('get', '/api/v1/study/{study_idx}/sequenced-pool', ({ params }) => {
      const s = Number(params.study_idx);
      const mine =
        s === 1
          ? [studyPool({ sample_count: 384 }), studyPool({ sequenced_pool_idx: 2, sample_count: 48 })]
          : [
              studyPool({ sequenced_pool_idx: 2, sample_count: 48 }),
              studyPool({ sequenced_pool_idx: 3, sequencing_run_idx: 2, sample_count: 12 }),
              studyPool({ sequenced_pool_idx: 4, sequencing_run_idx: 3, instrument_model: 'Revio', sample_count: 25 }),
              studyPool({ sequenced_pool_idx: 5, sequencing_run_idx: 4, instrument_model: 'Illumina iSeq', sample_count: 373 })
            ];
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
      return p ? pool({ ...p, read_metrics: readMetrics({ sample_count: members(p.sequenced_pool_idx).samples.length }) }) : { status: 404, detail: 'no such pool' };
    })
    .on('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/completion', ({ params }) => {
      const p = Number(params.sequenced_pool_idx);
      const r = Number(params.sequencing_run_idx);
      return p === 1 ? completion() : completion({ sequenced_pool_idx: p, sequencing_run_idx: r, samples_completed: 46, samples_in_flight: 0, sample_count: 48, complete: true });
    })
    .on('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/qc-report', ({ params }) => {
      const p = Number(params.sequenced_pool_idx);
      const { reports } = members(p);
      return qcReport({ sequenced_pool_idx: p, sample_count: reports.length, samples_with_qc_report: reports.length, samples: reports });
    })
    .on('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample/list', ({ params }) => {
      const { samples } = members(Number(params.sequenced_pool_idx));
      return { samples, count: samples.length, truncated: false, caller_system_role: 'system_admin' as const };
    })
    .on('get', '/api/v1/biosample/{biosample_idx}', ({ params }) => biosample({ biosample_idx: Number(params.biosample_idx) }))
    .reply('get', '/api/v1/sequenced-sample/{sequenced_sample_idx}', sequencedSample({ prep_protocol_idx: 2 }))
    .reply('get', '/api/v1/prep-protocol', [prepProtocol(), prepProtocol({ prep_protocol_idx: 2, name: 'short_read_shotgun', description: 'Illumina shotgun library prep.' })])
    .on('get', '/api/v1/mask-definition', ({ query }) => ({ masks: [], count: 0, sequenced_pool_idx: Number(query.get('sequenced_pool_idx')) }));
}
