// Where the lineage's rows come from: the study's pools and sequenced samples, each
// pool's masks, processing runs and alignments with their per-sample rosters, and
// the feature tables of the runs that serve one. All study-tier reads but the pool's
// demux state (the run's creator, or wet_lab_admin): a pool that refuses it leaves
// its samples' missing reads unexplained, nothing more.
//
// There is no study-wide roster yet, so the sequenced samples (and each one's read
// range) are a read each, CONC at a time, like the biosamples (`studyMetadata`).
import { api, type ApiResult, type Biosample, type Schemas } from '$lib/api';
import { loadFeatureTable, richness, type FeatureTable } from '$lib/featureTable';
import {
  MASK_STATS,
  TABLE_PARAMETERS,
  type MaskStat,
  tableKey,
  type BiosampleName,
  type LineageInputs,
  type PoolTicket,
  type SampleRow,
  type TableColumns,
  type TableRef
} from './model';

export type MaskDefinitionSummary = Schemas['MaskDefinitionSummary'];
export type MaskPrepSample = Schemas['MaskPrepSample'];
export type Processing = Schemas['Processing'];
export type ProcessingPrepSample = Schemas['ProcessingPrepSample'];
export type PoolAlignmentSummary = Schemas['PoolAlignmentSummary'];
export type PoolDemuxState = Schemas['PoolCompletionStatus']['demux_state'];
export type WorkTicketState = Schemas['WorkTicket']['state'];

const CONC = 12;

async function inBatches<T, R>(items: T[], f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let k = 0; k < items.length; k += CONC) out.push(...(await Promise.all(items.slice(k, k + CONC).map(f))));
  return out;
}

/** A biosample's public name: its BioSample accession, else its ENA sample
 *  accession, else its QB (`sample_names.BIOSAMPLE_NAME_SQL`). */
export function biosampleName(b: Pick<Biosample, 'biosample_accession' | 'ena_sample_accession' | 'export_entity_id'>): BiosampleName {
  if (b.biosample_accession) return { label: b.biosample_accession, label_source: 'biosample_accession' };
  if (b.ena_sample_accession) return { label: b.ena_sample_accession, label_source: 'ena_sample_accession' };
  return { label: b.export_entity_id, label_source: 'export_entity_id' };
}

// Each table a study's lineage reads, fetched once per page load and shared by its
// node and the plots off it; a failed read is dropped so the next asks again.
const tables = new Map<string, Promise<ApiResult<FeatureTable>>>();

/** The table `ref` names over the study `study` (its QS), with `taxonomy` when given. */
export function studyTable(
  study: string,
  ref: TableRef,
  taxonomy?: Schemas['ReferenceHandle']
): Promise<ApiResult<FeatureTable>> {
  const key = JSON.stringify([study, tableKey(ref), taxonomy ?? null]);
  let p = tables.get(key);
  if (!p) {
    p = withReferenceHandles(ref.parameters).then((parameters) =>
      parameters.ok
        ? loadFeatureTable({
            method: ref.method,
            parameters: parameters.data,
            study: { key: 'export_entity_id', value: study },
            taxonomy: taxonomy ?? null
          })
        : parameters
    );
    tables.set(key, p);
    p.then((r) => !r.ok && tables.delete(key));
  }
  return p;
}

const REFERENCE_IDX = /^(.+)_reference_idx$/;

/** `parameters` with each `<name>_reference_idx` sent as `<name>_reference`, the
 *  reference's `{name, version}`, as `POST /feature-table` takes it. */
async function withReferenceHandles(
  parameters: TableRef['parameters']
): Promise<ApiResult<Record<string, string | number | boolean | Schemas['ReferenceHandle']>>> {
  const out: Record<string, string | number | boolean | Schemas['ReferenceHandle']> = {};
  for (const [k, v] of Object.entries(parameters)) {
    const m = REFERENCE_IDX.exec(k);
    if (!m || typeof v !== 'number') {
      out[k] = v;
      continue;
    }
    const r = await api.reference(v);
    if (!r.ok) return r;
    out[`${m[1]}_reference`] = { name: r.data.name, version: r.data.version };
  }
  return { ok: true, status: 200, data: out };
}

/** A table's columns as the lineage shows them: features per biosample name (the
 *  most, where a biosample has more than one processed sample). */
export function tableColumns(t: FeatureTable): TableColumns {
  const out: TableColumns = new Map();
  for (const [qm, n] of richness(t)) {
    const b = t.biosampleOf[qm];
    out.set(b, Math.max(out.get(b) ?? 0, n));
  }
  return out;
}

/** The tickets touching `pool`: everyone's where the caller may list them
 *  (wet_lab_admin), else the caller's own; none where neither read answers. */
async function poolTickets(pool: number): Promise<PoolTicket[]> {
  let r = await api.tickets({ all: true, sequenced_pool_idx: pool, limit: 200 });
  if (!r.ok && r.status === 403) r = await api.tickets({ sequenced_pool_idx: pool, limit: 200 });
  return r.ok ? r.data.tickets.map(({ work_ticket_idx, action_id, state }) => ({ work_ticket_idx, action_id, state })) : [];
}

/** What `loadLineageInputs` reads: everything but the biosample names (the study's
 *  metadata load brings those) and the feature tables (see `studyTable`). */
export type LoadedLineage = Omit<LineageInputs, 'tables' | 'names'> & {
  /** Sequenced samples whose own read failed, so they are left out. */
  unreadable: number;
};

/** What `loadLineageInputs` reads in turn, each counted as it goes. */
export type LineageStep = 'samples' | 'pools';

/** Fails only when the study's own listings do. A sample whose read fails is left out
 *  and counted; a pool-level read that is refused leaves that part of the graph out.
 *  `onProgress` hears how many of the study's sequenced samples, then of its pools,
 *  have been read. */
export async function loadLineageInputs(
  studyIdx: number,
  onProgress?: (step: LineageStep, done: number, total: number) => void
): Promise<ApiResult<LoadedLineage>> {
  // Every run, unfiltered, for the table methods' runs: the pool filter finds a run
  // through the assembly gate only, so it never lists an amplicon run.
  const [pools, protocols, idxs, runs] = await Promise.all([
    api.studyPools(studyIdx),
    api.prepProtocols(),
    api.sequencedSampleIdxs(studyIdx),
    api.processing({})
  ]);
  if (!pools.ok) return pools;
  if (!protocols.ok) return protocols;
  if (!idxs.ok) return idxs;
  if (!runs.ok) return runs;

  const total = idxs.data.idxs.length;
  let done = 0;
  onProgress?.('samples', done, total);
  const read = await inBatches(idxs.data.idxs, async (ss) => {
    const r = await api.studySequencedSample(studyIdx, ss);
    const range = r.ok && !r.data.retired ? await api.sequenceRange(r.data.prep_sample_idx) : null;
    onProgress?.('samples', ++done, total);
    if (!r.ok || !range) return r;
    // 404 is the answer for a sample whose reads have not landed.
    if (!range.ok && range.status !== 404) return range;
    return { ...r, range: range.ok ? range.data : null };
  });
  const samples: SampleRow[] = read.flatMap((r) =>
    r.ok && !r.data.retired && 'range' in r
      ? [
          {
            prep_sample_idx: r.data.prep_sample_idx,
            biosample_idx: r.data.biosample_idx,
            prep_protocol_idx: r.data.prep_protocol_idx,
            sequenced_pool_idx: r.data.sequenced_pool_idx,
            range: r.range && {
              reads: r.range.sequence_idx_stop - r.range.sequence_idx_start + 1,
              ticket: r.range.minted_by_work_ticket_idx ?? null,
              ticket_state: r.range.minted_by_work_ticket_state ?? null
            },
            // All set or all null (the write refuses a mix), so raw stands for the four.
            masked:
              r.data.raw_read_count_r1r2 == null
                ? null
                : (Object.fromEntries(
                    (Object.keys(MASK_STATS) as MaskStat[]).map((k) => [k, r.data[k] ?? null])
                  ) as Record<MaskStat, number | null>)
          }
        ]
      : []
  );

  const poolList = pools.data.sequenced_pool;
  let poolsDone = 0;
  onProgress?.('pools', 0, poolList.length);
  const perPool = await Promise.all(
    poolList.map(async (p) => {
      const pool = p.sequenced_pool_idx;
      const [completion, masks, poolRuns, alignments, tickets] = await Promise.all([
        api.poolCompletion(p.sequencing_run_idx, pool),
        api.masks(pool),
        api.processing({ sequenced_pool_idx: pool }),
        api.poolAlignments(p.sequencing_run_idx, pool),
        poolTickets(pool)
      ]);
      const maskRows = await Promise.all(
        (masks.ok ? masks.data.masks : []).map(async (mask) => {
          const r = await api.maskSamples(mask.mask_idx, pool);
          return { pool, mask, samples: r.ok ? r.data.samples : [] };
        })
      );
      const runRows = await Promise.all(
        (poolRuns.ok ? poolRuns.data.processing : []).map(async (run) => {
          const r = await api.processingSamples(run.processing_idx, pool);
          return { pool, run, samples: r.ok ? r.data.samples : [] };
        })
      );
      const alignRows = await Promise.all(
        (alignments.ok ? alignments.data.alignments : []).map(async (alignment) => {
          const r = await api.alignmentCohort(p.sequencing_run_idx, pool, alignment.alignment_idx);
          return { pool, alignment, cohort: r.ok ? r.data.prep_sample_idx : null };
        })
      );
      onProgress?.('pools', ++poolsDone, poolList.length);
      return {
        demux: completion.ok ? ([[pool, completion.data.demux_state]] as const) : [],
        tickets: [[pool, tickets]] as const,
        masks: maskRows,
        processing: runRows,
        alignments: alignRows
      };
    })
  );

  return {
    ok: true,
    status: 200,
    data: {
      protocols: new Map(protocols.data.map((x) => [x.prep_protocol_idx, x.name])),
      poolRuns: new Map(poolList.map((p) => [p.sequenced_pool_idx, p.sequencing_run_idx])),
      samples,
      unreadable: read.filter((r) => !r.ok).length,
      demux: new Map(perPool.flatMap((x) => x.demux)),
      poolTickets: new Map(perPool.flatMap((x) => x.tickets)),
      masks: perPool.flatMap((x) => x.masks),
      processing: perPool.flatMap((x) => x.processing),
      tableRuns: runs.data.processing.filter((r) => r.workflow in TABLE_PARAMETERS && r.status === 'active'),
      alignments: perPool.flatMap((x) => x.alignments)
    }
  };
}
