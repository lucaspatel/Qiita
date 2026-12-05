// Build a study's export zip in the browser: read what the viewer can read (the study's
// metadata, sequenced samples, pools and feature tables), write each file with
// `files.ts`, and deflate them into one zip with fflate. Nothing new is asked of the
// server. A table the viewer cannot read is left out and named in the README, not a
// failure. Long steps pause between chunks so the tab stays responsive, and every
// step checks `signal` so the export can be cancelled.
import { Zip, ZipDeflate, ZipPassThrough, strToU8 } from 'fflate';
import { api, type Biosample, type Schemas } from '$lib/api';
import { classifies, keepFeatures, type FeatureTable, type ReferenceHandle } from '$lib/featureTable';
import { tableKey, tableRef, TABLE_PARAMETERS, type TableRef } from '$lib/lineage/model';
import { studyTable } from '$lib/lineage/sources';
import { writeBiom } from '$lib/miint/biom';
import {
  biomJson,
  biosampleLabel,
  DENSE_TSV_MAX_CELLS,
  featureTableTsv,
  hasPrepFields,
  leftOutTsv,
  prepMetadataTsv,
  refDir,
  sampleMetadataTsv,
  sequencesFasta,
  tableDir,
  tableSampleMetadataTsv,
  taxonomyTsv,
  zipName,
  type ExportPrep
} from './files';
import {
  LEGACY_STUDY_IDX_BELOW,
  provenance,
  readme,
  recordFields,
  type ExportedRun,
  type ExportedTable,
  type ExportSummary
} from './readme';

export type ExportProgress = { label: string; fraction: number };

export type ExportInput = {
  studyIdx: number;
  record: Record<string, unknown>;
  /** The study's biosamples, metadata included (the page's shared load). */
  samples: () => Promise<Biosample[]>;
  /** The PI's name, where this browser knows it. */
  pi: string | null;
  signal: AbortSignal;
  onProgress?: (p: ExportProgress) => void;
  /** For tests: the clock. */
  now?: Date;
};

export type ExportResult = { name: string; blob: Blob; summary: ExportSummary };

const CONC = 12;
const pause = () => new Promise<void>((r) => setTimeout(r, 0));

async function inBatches<T, R>(items: T[], f: (x: T) => Promise<R>, signal: AbortSignal, onBatch?: (done: number) => void) {
  const out: R[] = [];
  for (let k = 0; k < items.length; k += CONC) {
    signal.throwIfAborted();
    out.push(...(await Promise.all(items.slice(k, k + CONC).map(f))));
    onBatch?.(out.length);
  }
  return out;
}

/** A zip written as it is fed, file by file. */
class ZipWriter {
  #parts: Uint8Array[] = [];
  #zip: Zip;
  #done: Promise<void>;
  constructor() {
    let resolve!: () => void;
    let reject!: (e: unknown) => void;
    this.#done = new Promise((res, rej) => ((resolve = res), (reject = rej)));
    this.#zip = new Zip((err, chunk, final) => {
      if (err) return reject(err);
      this.#parts.push(chunk);
      if (final) resolve();
    });
  }
  text(path: string, text: string) {
    const f = new ZipDeflate(path, { level: 6 });
    this.#zip.add(f);
    f.push(strToU8(text), true);
  }
  /** A text file fed in chunks, pausing between them. */
  async chunks(path: string, chunks: Iterable<string>, signal: AbortSignal) {
    const f = new ZipDeflate(path, { level: 6 });
    this.#zip.add(f);
    for (const c of chunks) {
      signal.throwIfAborted();
      f.push(strToU8(c));
      await pause();
    }
    f.push(new Uint8Array(0), true);
  }
  /** Bytes stored as they are (a BIOM is HDF5, already compressed inside). */
  bytes(path: string, bytes: Uint8Array) {
    const f = new ZipPassThrough(path);
    this.#zip.add(f);
    f.push(bytes, true);
  }
  async finish(): Promise<Blob> {
    this.#zip.end();
    await this.#done;
    return new Blob(this.#parts as BlobPart[], { type: 'application/zip' });
  }
}

type Seq = Schemas['StudyScopedSequencedSampleResponse'];

/** The study's runs and pools under public names, and a pool's name by its idx. */
async function readRuns(studyIdx: number, signal: AbortSignal) {
  const notes: string[] = [];
  const pools = await api.studyPools(studyIdx);
  signal.throwIfAborted();
  const list = pools.ok ? [...pools.data.sequenced_pool].sort((a, b) => a.sequenced_pool_idx - b.sequenced_pool_idx) : [];
  if (!pools.ok) notes.push(`The study's sequencing pools could not be read (HTTP ${pools.status}); provenance.json lists none.`);
  const runIdxs = [...new Set(list.map((p) => p.sequencing_run_idx))].sort((a, b) => a - b);
  const runs = await Promise.all(runIdxs.map((r) => api.sequencingRun(r)));
  const unnamed = runs.filter((r) => !r.ok).length;
  if (unnamed)
    notes.push(
      `${unnamed} sequencing run${unnamed === 1 ? '' : 's'} could not be read by the exporting account, so ${unnamed === 1 ? 'it is' : 'they are'} named run-1, run-2… instead of by instrument run id.`
    );
  let anon = 0;
  const runName = new Map<number, string>();
  const exported = new Map<number, ExportedRun>();
  runIdxs.forEach((idx, i) => {
    const r = runs[i];
    const name = r.ok ? r.data.instrument_run_id : `run-${++anon}`;
    runName.set(idx, name);
    exported.set(idx, {
      instrument_run_id: name,
      platform: r.ok ? r.data.platform : null,
      instrument_model: r.ok ? (r.data.instrument_model ?? null) : null,
      run_performed_at: r.ok ? (r.data.run_performed_at ?? null) : null,
      pools: []
    });
  });
  const poolName = new Map<number, string>();
  const perRun = new Map<number, number>();
  const details = await Promise.all(
    list.map(async (p) => {
      const [pool, tickets] = await Promise.all([
        api.pool(p.sequencing_run_idx, p.sequenced_pool_idx),
        api.tickets({ all: true, sequenced_pool_idx: p.sequenced_pool_idx, limit: 200 }).then((r) =>
          !r.ok && r.status === 403 ? api.tickets({ sequenced_pool_idx: p.sequenced_pool_idx, limit: 200 }) : r
        )
      ]);
      return { pool, tickets };
    })
  );
  signal.throwIfAborted();
  list.forEach((p, i) => {
    const k = (perRun.get(p.sequencing_run_idx) ?? 0) + 1;
    perRun.set(p.sequencing_run_idx, k);
    const { pool, tickets } = details[i];
    const fallback = `${runName.get(p.sequencing_run_idx)} pool ${k}`;
    const file = pool.ok ? pool.data.run_preflight_filename : null;
    // Two pools of a run can come from one sheet; the ordinal tells them apart.
    const name = file && !exported.get(p.sequencing_run_idx)!.pools.some((x) => x.name === file) ? file : file ? `${file} pool ${k}` : fallback;
    poolName.set(p.sequenced_pool_idx, name);
    const counts: Record<string, Record<string, number>> = {};
    for (const t of tickets.ok ? tickets.data.tickets : []) {
      const a = (counts[`${t.action_id} ${t.action_version}`] ??= {});
      a[t.state] = (a[t.state] ?? 0) + 1;
    }
    exported.get(p.sequencing_run_idx)!.pools.push({
      name,
      instrument_model: p.instrument_model,
      sample_count: p.sample_count,
      tickets: counts
    });
  });
  return { runs: [...exported.values()], runOf: exported, runName, poolName, poolRun: new Map(list.map((p) => [p.sequenced_pool_idx, p.sequencing_run_idx])), notes };
}

/** Build the zip. Rejects with an AbortError when `signal` aborts. */
export async function buildStudyExport(input: ExportInput): Promise<ExportResult> {
  const { studyIdx, record, signal } = input;
  const say = (label: string, fraction: number) => input.onProgress?.({ label, fraction: Math.min(1, fraction) });
  const now = input.now ?? new Date();
  const qs = String(record.export_entity_id ?? '');
  if (!/^QS\d+$/.test(qs)) throw new Error('the study record carries no QS id');
  const title = typeof record.title === 'string' && record.title ? record.title : qs;
  const notes: string[] = [];
  const zip = new ZipWriter();

  // Metadata.
  say('Samples…', 0.02);
  const samples = await input.samples();
  signal.throwIfAborted();
  const byIdx = new Map(samples.map((b) => [b.biosample_idx, b]));
  zip.text('metadata/sample_metadata.tsv', sampleMetadataTsv(samples));

  // Sequenced samples, and the runs and pools that name them.
  say('Runs…', 0.1);
  const [runInfo, protocols, seqIdxs] = await Promise.all([
    readRuns(studyIdx, signal),
    api.prepProtocols(),
    api.sequencedSampleIdxs(studyIdx)
  ]);
  notes.push(...runInfo.notes);
  const protocolName = new Map((protocols.ok ? protocols.data : []).map((p) => [p.prep_protocol_idx, p.name]));
  const ids = seqIdxs.ok ? seqIdxs.data.idxs : [];
  if (!seqIdxs.ok) notes.push(`The study's sequenced samples could not be listed (HTTP ${seqIdxs.status}); prep_metadata.tsv is left out.`);
  const read = await inBatches(ids, (x) => api.studySequencedSample(studyIdx, x), signal, (n) =>
    say(`Sequenced samples ${n}/${ids.length}…`, 0.1 + 0.3 * (n / Math.max(1, ids.length)))
  );
  const unreadable = read.filter((r) => !r.ok).length;
  if (unreadable) notes.push(`${unreadable} sequenced sample${unreadable === 1 ? '' : 's'} could not be read and ${unreadable === 1 ? 'is' : 'are'} left out of prep_metadata.tsv.`);
  const seqs = read.flatMap((r) => (r.ok && !r.data.retired ? [r.data as Seq] : []));
  const preps: ExportPrep[] = seqs.map((s) => {
    const b = byIdx.get(s.biosample_idx);
    const pool = s.sequenced_pool_idx;
    const run = pool == null ? undefined : runInfo.poolRun.get(pool);
    const runRow = run == null ? undefined : runInfo.runOf.get(run);
    return {
      biosample: b ? biosampleLabel(b) : '',
      qiita_biosample_id: b?.export_entity_id ?? '',
      instrument_run_id: run == null ? '' : (runInfo.runName.get(run) ?? ''),
      platform: runRow?.platform ?? null,
      instrument_model: runRow?.instrument_model ?? null,
      pool: pool == null ? '' : (runInfo.poolName.get(pool) ?? ''),
      pool_item_id: s.sequenced_pool_item_id,
      prep_protocol: protocolName.get(s.prep_protocol_idx) ?? '',
      ena_experiment_accession: s.ena_experiment_accession,
      ena_run_accession: s.ena_run_accession,
      raw_read_count_r1r2: s.raw_read_count_r1r2,
      biological_read_count_r1r2: s.biological_read_count_r1r2,
      quality_filtered_read_count_r1r2: s.quality_filtered_read_count_r1r2,
      spikein_read_count_r1r2: s.spikein_read_count_r1r2,
      global_metadata: s.global_metadata,
      local_metadata: s.local_metadata
    };
  });
  if (preps.length) zip.text('metadata/prep_metadata.tsv', prepMetadataTsv(preps));

  // Feature tables: one per distinct setting of a table method's active runs; a setting
  // no run of which covered this study answers 404 and is not the study's.
  say('Feature tables…', 0.42);
  const [runs, references] = await Promise.all([api.processing({}), api.references()]);
  signal.throwIfAborted();
  if (!references.ok) notes.push(`The references could not be listed (HTTP ${references.status}); no table is filtered by one.`);
  const taxonomies: ReferenceHandle[] = references.ok ? references.data.filter(classifies).map(({ name, version }) => ({ name, version })) : [];
  const skipped: ExportSummary['skipped'] = [];
  if (!runs.ok) skipped.push({ name: 'feature tables', detail: `the processing runs could not be listed (HTTP ${runs.status})` });
  const tableRuns = runs.ok ? runs.data.processing.filter((r) => r.workflow in TABLE_PARAMETERS && r.status === 'active') : [];
  const refs = new Map<string, { ref: TableRef; versions: Set<string> }>();
  for (const r of tableRuns) {
    const key = tableKey(tableRef(r));
    const e = refs.get(key) ?? { ref: tableRef(r), versions: new Set<string>() };
    e.versions.add(r.version);
    refs.set(key, e);
  }
  const tables: ExportedTable[] = [];
  const dirs = new Set<string>();
  let k = 0;
  for (const [key, { ref, versions }] of refs) {
    const at = 0.42 + 0.5 * (k++ / refs.size);
    const span = 0.5 / refs.size;
    say(`Feature table ${k}/${refs.size}…`, at);
    const got = await studyTable(qs, ref);
    signal.throwIfAborted();
    if (!got.ok) {
      if (got.status !== 404) skipped.push({ name: key, detail: `HTTP ${got.status}: ${got.detail}` });
      continue;
    }
    const t = got.data;
    let dir = tableDir(t.method, t.parameters);
    for (let n = 2; dirs.has(dir); n++) dir = `${tableDir(t.method, t.parameters)}_${n}`;
    dirs.add(dir);
    const p = `feature_tables/${dir}`;
    const entry = await writeTable(zip, p, t, samples, signal, (label, f) => say(`Table ${k}/${refs.size}: ${label}`, at + span * f));
    const filtered: ExportedTable['filtered'] = [];
    const filterFailures: ExportedTable['filterFailures'] = [];
    for (const [i, reference] of taxonomies.entries()) {
      say(`Table ${k}/${refs.size}: ${reference.name} ${reference.version}…`, at + span * (0.6 + (0.4 * i) / taxonomies.length));
      const v = await studyTable(qs, ref, reference);
      signal.throwIfAborted();
      if (!v.ok) {
        filterFailures.push({ reference, detail: `HTTP ${v.status}: ${v.detail}` });
        continue;
      }
      const kept = keepFeatures(v.data, (f) => v.data.taxonomyOf.has(f));
      const sum = (c: Float64Array) => c.reduce((a, b) => a + b, 0);
      const total = sum(v.data.c);
      const sub = refDir(reference);
      filtered.push({ reference, dir: sub, asvs: v.data.features.length, matched: kept.features.length, retained: total ? sum(kept.c) / total : 0 });
      if (!kept.features.length) continue;
      await zip.chunks(`${p}/${sub}/feature-table.biom`, biomJson(kept, { id: `${dir}/${sub}`, generatedBy: 'qiita-web', date: now }), signal);
      zip.text(`${p}/${sub}/taxonomy.tsv`, taxonomyTsv(kept));
    }
    tables.push({
      dir,
      method: t.method,
      version: typeof t.parameters.version === 'string' ? t.parameters.version : null,
      runVersions: [...versions].sort(),
      parameters: t.parameters,
      samples: t.samples.length,
      biosamples: new Set(Object.values(t.biosampleOf)).size,
      features: t.features.length,
      observations: t.c.length,
      leftOut: t.leftOut,
      filtered,
      filterFailures,
      ...entry
    });
  }

  const summary: ExportSummary = {
    qs,
    legacyId: studyIdx < LEGACY_STUDY_IDX_BELOW ? studyIdx : null,
    title,
    record: recordFields(record),
    pi: input.pi,
    exportedAt: now,
    biosamples: samples.length,
    preps: preps.length,
    prepFields: hasPrepFields(preps),
    tables,
    skipped,
    runs: runInfo.runs,
    notes
  };
  say('Zipping…', 0.95);
  zip.text('README.md', readme(summary));
  zip.text('provenance.json', provenance(summary));
  const blob = await zip.finish();
  say('Done', 1);
  return { name: zipName(qs, title, now), blob, summary };
}

/** One table's files: BIOM, dense TSV, sample metadata, sequences, left-out samples. */
async function writeTable(
  zip: ZipWriter,
  p: string,
  t: FeatureTable,
  samples: Biosample[],
  signal: AbortSignal,
  say: (label: string, fraction: number) => void
): Promise<Pick<ExportedTable, 'biomError' | 'tsvSkipped' | 'sequences'>> {
  let biomError: string | null = null;
  say('BIOM…', 0.05);
  try {
    zip.bytes(`${p}/feature-table.biom`, await writeBiom(t, { id: p.split('/').pop()!, generatedBy: 'qiita-web' }));
  } catch (e) {
    biomError = e instanceof Error ? e.message : String(e);
  }
  signal.throwIfAborted();
  let tsvSkipped: string | null = null;
  const cells = t.samples.length * t.features.length;
  if (cells > DENSE_TSV_MAX_CELLS)
    tsvSkipped = `the table is too large to write densely (${t.samples.length.toLocaleString('en-US')} × ${t.features.length.toLocaleString('en-US')}); use the BIOM`;
  else {
    say('TSV…', 0.3);
    await zip.chunks(`${p}/feature-table.tsv`, featureTableTsv(t), signal);
  }
  zip.text(`${p}/sample-metadata.tsv`, tableSampleMetadataTsv(t, samples));
  const fasta = sequencesFasta(t);
  if (fasta) zip.text(`${p}/dna-sequences.fasta`, fasta);
  if (t.leftOut.length) zip.text(`${p}/left_out.tsv`, leftOutTsv(t.leftOut));
  return { biomError, tsvSkipped, sequences: t.sequenceOf.size };
}
