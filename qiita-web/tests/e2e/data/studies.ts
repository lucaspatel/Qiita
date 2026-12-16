// Typed builders for the study pages' fake API bodies: Home, the studies list, one
// study (record, access, pools, samples, lineage inputs). Each returns a complete
// schema object; override what a test cares about.

import type { components } from '../../../src/lib/api/schema';
import type { FakeApi } from '../api';

type S = components['schemas'];
const at = '2026-11-20T12:00:00Z';

export const studySummary = (o: Partial<S['StudySummary']> = {}): S['StudySummary'] => ({
  study_idx: 7,
  export_entity_id: 'QS7',
  title: 'Gut microbiome over time',
  alias: 'gut-time',
  bioproject_accession: 'PRJNA123456',
  ena_study_accession: null,
  default_tier: 'viewer',
  caller_tier: 'admin',
  access_via: 'owner',
  record_view: 'full',
  updated_at: at,
  ...o
});

export const studyList = (studies: S['StudySummary'][], next: number | null = null): S['StudySummaryListResponse'] => ({
  studies,
  next_after_study_idx: next
});

export const studyRecord = (o: Partial<S['StudyResponse']> = {}): S['StudyResponse'] => ({
  view: 'full',
  study_idx: 7,
  export_entity_id: 'QS7',
  owner_idx: 1,
  principal_investigator_idx: 1,
  title: 'Gut microbiome over time',
  alias: 'gut-time',
  description: 'Stool samples from a longitudinal diet cohort.',
  abstract: 'We follow forty people through a change of diet and sequence their stool weekly.',
  funding: 'NIH R01',
  ena_study_accession: 'PRJEB98765',
  bioproject_accession: 'PRJNA123456',
  notes: null,
  last_submission_at: null,
  submission_error: null,
  extra_metadata: null,
  default_tier: 'viewer',
  created_by_idx: 1,
  created_at: at,
  updated_at: at,
  ...o
});

export const accessRow = (o: Partial<S['StudyAccessResponse']> = {}): S['StudyAccessResponse'] => ({
  study_idx: 7,
  principal_idx: 1,
  email: 'tech@example.org',
  access_tier: 'admin',
  granted_by_idx: null,
  granted_at: at,
  ...o
});

export const studyPool = (o: Partial<S['StudySequencedPoolSummary']> = {}): S['StudySequencedPoolSummary'] => ({
  sequenced_pool_idx: 11,
  sequencing_run_idx: 3,
  instrument_model: 'NovaSeq X',
  sample_count: 2,
  created_at: at,
  ...o
});

const entry = (display_name: string, value: string): S['MetadataEntry'] => ({
  display_name,
  description: null,
  data_type: 'text',
  value
});

export const studyBiosample = (
  n: number,
  global: Record<string, string> = {},
  local: Record<string, string> = {}
): S['StudyScopedBiosampleResponse'] => ({
  biosample_idx: n,
  export_entity_id: `QB${n}`,
  owner_idx: 1,
  metadata_checklist: null,
  biosample_accession: null,
  ena_sample_accession: null,
  matrix_tube_id: null,
  last_submission_at: null,
  submission_error: null,
  last_metadata_change_at: null,
  created_by_idx: 1,
  created_at: at,
  updated_at: at,
  retired: false,
  retired_by_idx: null,
  retired_at: null,
  retire_reason: null,
  global_metadata: Object.fromEntries(Object.entries(global).map(([k, v]) => [k, entry(k, v)])),
  caller_system_role: 'system_admin',
  local_metadata: Object.fromEntries(Object.entries(local).map(([k, v]) => [k, entry(k, v)]))
});

/** A biosample on its own (GET /biosample/{idx}): global metadata only. */
export const biosampleRecord = (n: number, o: Partial<S['BiosampleResponse']> = {}): S['BiosampleResponse'] => {
  const { local_metadata, ...rest } = studyBiosample(n);
  void local_metadata;
  return { ...rest, ...o };
};

export const idxs = (list: number[]): S['IdxsListResponse'] => ({
  idxs: list,
  count: list.length,
  truncated: false,
  caller_system_role: 'system_admin'
});

export const prepProtocol = (o: Partial<S['PrepProtocolResponse']> = {}): S['PrepProtocolResponse'] => ({
  prep_protocol_idx: 1,
  name: 'short_read_metagenomics',
  description: null,
  retired: false,
  created_by_idx: 1,
  created_at: at,
  ...o
});

export const sequencedSample = (
  n: number,
  o: Partial<S['StudyScopedSequencedSampleResponse']> = {}
): S['StudyScopedSequencedSampleResponse'] => ({
  raw_read_count_r1r2: null,
  biological_read_count_r1r2: null,
  quality_filtered_read_count_r1r2: null,
  spikein_read_count_r1r2: null,
  sequenced_sample_idx: n,
  prep_sample_idx: 100 + n,
  biosample_idx: n,
  owner_idx: 1,
  prep_protocol_idx: 1,
  metadata_checklist: null,
  sequenced_pool_idx: 11,
  sequenced_pool_item_id: null,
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
  local_metadata: {},
  fraction_passing_quality_filter: null,
  ...o
});

export const sequenceRange = (prep_sample_idx: number): S['SequenceRange'] => ({
  prep_sample_idx,
  sequence_idx_start: 1,
  sequence_idx_stop: 50_000,
  minted_by_work_ticket_idx: 1,
  minted_by_work_ticket_state: 'completed',
  created_at: at
});

export const poolCompletion = (o: Partial<S['PoolCompletionStatus']> = {}): S['PoolCompletionStatus'] => ({
  sequenced_pool_idx: 11,
  sequencing_run_idx: 3,
  reference_idx: null,
  demux_state: 'completed',
  sample_count: 2,
  ingest_completed: 2,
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
  samples_not_submitted: 2,
  complete: false,
  fully_processed: false,
  ...o
});

/** Answer every read the study page (`/studies/QS7`) makes: the handle lookup, the
 *  record, access, pools, two biosamples, and the lineage's inputs (one pool, two
 *  sequenced samples with landed reads, nothing processed yet). */
export function stubStudy(
  api: FakeApi,
  {
    record = studyRecord(),
    samples = [1, 2],
    pools = [studyPool()]
  }: {
    record?: S['StudyResponse'];
    samples?: number[];
    pools?: S['StudySequencedPoolSummary'][];
  } = {}
) {
  const bios = [
    studyBiosample(1, { host_common_name: 'human', collection_date: '2026-01-05' }, { diet: 'vegan' }),
    studyBiosample(2, { host_common_name: 'human', collection_date: '2026-01-12' }, { diet: 'omnivore' })
  ];
  // Newest handler wins, so the {idx} routes go first and list-idxs overrides them.
  api
    .on('get', '/api/v1/study/{study_idx}/biosample/{biosample_idx}', ({ params }) => bios[Number(params.biosample_idx) - 1])
    .on('get', '/api/v1/study/{study_idx}/sequenced-sample/{sequenced_sample_idx}', ({ params }) =>
      sequencedSample(Number(params.sequenced_sample_idx))
    )
    .on('post', '/api/v1/study/lookup', (ctx) => {
      const values = (ctx.body as { values: string[] }).values;
      return {
        resolved: Object.fromEntries(values.filter((v) => v === 'QS7').map((v) => [v, 7])),
        missing: values.filter((v) => v !== 'QS7')
      };
    })
    .reply('get', '/api/v1/study/{study_idx}', record)
    .reply('get', '/api/v1/study/{study_idx}/access', [
      accessRow(),
      accessRow({
        principal_idx: 2,
        email: 'pi@example.org',
        access_tier: 'member',
        granted_by_idx: 1
      })
    ])
    .reply('get', '/api/v1/study/{study_idx}/sequenced-pool', {
      study_idx: 7,
      sequenced_pool: pools,
      count: pools.length,
      truncated: false
    })
    .reply('get', '/api/v1/study/{study_idx}/biosample/list-idxs', idxs(samples))
    .reply('get', '/api/v1/prep-protocol', [prepProtocol()])
    .reply('get', '/api/v1/study/{study_idx}/sequenced-sample/list-idxs', idxs(pools.length ? samples : []))
    .on('get', '/api/v1/sequence-range/{prep_sample_idx}', ({ params }) => sequenceRange(Number(params.prep_sample_idx)))
    .reply('get', '/api/v1/processing', { processing: [], count: 0 })
    .reply('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/completion', poolCompletion())
    .reply('get', '/api/v1/mask-definition', { masks: [], count: 0 })
    .reply('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/alignment', {
      sequencing_run_idx: 3,
      sequenced_pool_idx: 11,
      alignments: []
    });
}

const STUDIES = { 7: 'QS7', 12: 'QSa1', 20: 'QS20', 30: 'QS30' } as const;
const TITLES: Record<number, string> = { 7: 'Gut microbiome over time', 12: 'Soil cores', 20: 'Infant cohort', 30: 'Ocean transect' };

/** The study page's reads (`stubStudy`) plus the sample pages': QB2 (accession
 *  SAMEA3604232, tube 0363132553) is in QS7 and QSa1, QB6 in no study, and nothing
 *  else resolves. The caller administers every study but QS30. Returns the links, by
 *  biosample idx, for a test to change. */
export function stubSamples(api: FakeApi, links: Record<number, number[]> = { 2: [7, 12], 6: [] }) {
  stubStudy(api);
  const handles: Record<string, number> = { QB2: 2, QB6: 6, SAMEA3604232: 2 };
  api
    .reply(
      'get',
      '/api/v1/study',
      studyList(
        Object.entries(STUDIES).map(([i, h]) =>
          studySummary({ study_idx: Number(i), export_entity_id: h, title: TITLES[Number(i)], caller_tier: Number(i) === 30 ? 'viewer' : 'admin' })
        )
      )
    )
    .on('post', '/api/v1/biosample/lookup', ({ body }) => {
      const { key, values } = body as { key: string; values: string[] };
      const hit = (v: string) => (key === 'export_entity_id' ? /^QB/.test(v) : key === 'biosample_accession') && handles[v] != null;
      return { resolved: Object.fromEntries(values.filter(hit).map((v) => [v, handles[v]])), missing: values.filter((v) => !hit(v)) };
    })
    .on('get', '/api/v1/biosample/{biosample_idx}', ({ params }) => {
      const n = Number(params.biosample_idx);
      return biosampleRecord(n, n === 2 ? { biosample_accession: 'SAMEA3604232', matrix_tube_id: '0363132553' } : {});
    })
    .on('get', '/api/v1/biosample/{biosample_idx}/study/list', ({ params }) => {
      const ids = links[Number(params.biosample_idx)] ?? [];
      return {
        studies: ids.map((study_idx) => ({ study_idx, export_entity_id: STUDIES[study_idx as keyof typeof STUDIES], title: TITLES[study_idx as keyof typeof TITLES], bioproject_accession: null, ena_study_accession: null, record_view: 'full' as const })),
        count: ids.length,
        truncated: false,
        caller_system_role: 'system_admin' as const
      };
    })
    .on('get', '/api/v1/study/{study_idx}', ({ params }) => {
      const i = Number(params.study_idx) as keyof typeof STUDIES;
      return studyRecord({ study_idx: i, export_entity_id: STUDIES[i], title: TITLES[i] });
    });
  return links;
}

export const workTicket = (n: number, o: Partial<S['WorkTicketSummary']> = {}): S['WorkTicketSummary'] => ({
  work_ticket_idx: n,
  action_id: 'sylph-profile',
  action_version: '1',
  originator_principal_idx: 1,
  scope_target: { kind: 'prep_sample', prep_sample_idx: 100 + n },
  action_context: {},
  state: 'completed',
  failure_step_name: null,
  created_at: at,
  updated_at: at,
  ...o
});
