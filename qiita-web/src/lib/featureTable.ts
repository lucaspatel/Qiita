// A feature table in the browser: one `POST /feature-table` answer (one Arrow IPC
// stream, `qiita_common.feature_table_stream`), held as integer codes over the sparse
// COO. Nothing here densifies; views (the grid's visible window, the PCoA's matrix) do
// that for what they show.
import { tableFromIPC, type Table } from 'apache-arrow';
import { api, type ApiResult, type FeatureTableRequest, type Reference, type Schemas } from './api';

export type ReferenceHandle = Schemas['ReferenceHandle'];

/** Whether a table can be classified by `r`: a reference the server serves, not a host.
 *  A reference does not say whether it carries a taxonomy; one without classifies nothing. */
export const classifies = (r: Reference) => (r.status === 'active' || r.status === 'indexing') && !r.is_host;
/** What a table's values are (`qiita_common.models.feature_table.FeatureTableValueKind`). */
export type FeatureTableValueKind = 'count';
/** A run setting: a value, or a reference's `{name, version}` under the key without `_idx`. */
type Parameter = string | number | boolean | ReferenceHandle;
/** A live prep_sample of the cohort with no column (`FeatureTableLeftOut`). */
export type LeftOut = { biosample: string; reason: 'not_processed' | 'unavailable_at_ena' };

/** The table's columns, carried as JSON in the stream's schema metadata
 *  (`FeatureTableSamples`). The answer is a stream, so the OpenAPI spec does not carry
 *  this model; it is mirrored here. */
type SamplesPart = {
  method: string;
  value_kind: FeatureTableValueKind;
  parameters: Record<string, Parameter | null>;
  taxonomy?: ReferenceHandle | null;
  samples: { export_id: string; biosample: string }[];
  left_out?: LeftOut[];
};

export type FeatureTable = {
  /** The runs' method (`amplicon`). */
  method: string;
  /** Counts (rarefiable) or relative abundances (not rarefiable). */
  valueKind: FeatureTableValueKind;
  /** Every setting of the table's one run. */
  parameters: Record<string, Parameter | null>;
  /** The cohort's prep_samples the table holds no column for, by biosample. */
  leftOut: LeftOut[];
  /** The reference that classified the features, when the request named one. */
  taxonomy: ReferenceHandle | null;
  /** Column names, by code: each processed sample's QM. */
  samples: string[];
  /** Column name -> its biosample's public name (accession, else QB): the metadata join key. */
  biosampleOf: Record<string, string>;
  /** Feature handles (QF, or an accession), by code. */
  features: string[];
  /** Feature handle -> its sequence, where it has one. */
  sequenceOf: Map<string, string>;
  /** Feature handle -> its lineage under `taxonomy` (`d__...;s__...`), named ranks only;
   *  absent for a feature the reference does not classify. */
  taxonomyOf: Map<string, string>;
  /** The observations: sample code, feature code, value, one per nonzero cell. */
  s: Int32Array;
  f: Int32Array;
  c: Float64Array;
};

// The stream's schema metadata keys (`qiita_common.feature_table_stream`).
const SAMPLES_KEY = 'qiita:feature-table';
const ROWS_KEY = 'qiita:rows';

/** The rank columns, coarsest first (`qiita_common.taxonomy.RANK_COLUMNS`); a row carries
 *  them when the request named a reference. */
const RANKS = ['domain', 'phylum', 'class', 'order', 'family', 'genus', 'species', 'strain'];

function codes(values: ArrayLike<string>, names: string[], index: Map<string, number>): Int32Array {
  const out = new Int32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    let k = index.get(v);
    if (k === undefined) {
      k = names.length;
      names.push(v);
      index.set(v, k);
    }
    out[i] = k;
  }
  return out;
}

/** A column's values, dictionary entries decoded. */
const column = (t: Table, name: string): (string | null)[] => {
  const col = t.getChild(name);
  if (!col) throw new Error(`feature table stream has no ${name} column`);
  return Array.from(col) as (string | null)[];
};

/** Assemble a table from the answer's stream. Throws on a malformed answer, and on one
 *  that holds a different number of rows than it states: a stream cut between batches
 *  still parses, as a shorter table. */
export function parseFeatureTable(bytes: ArrayBuffer | Uint8Array): FeatureTable {
  const t = tableFromIPC(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  const meta = t.schema.metadata;
  const json = meta.get(SAMPLES_KEY);
  const stated = meta.get(ROWS_KEY);
  if (json === undefined || stated === undefined) throw new Error('the answer carries no feature-table columns');
  if (t.numRows !== Number(stated))
    throw new Error(`the answer holds ${t.numRows} rows but states ${stated}; it was cut short, so request it again`);
  const cols = JSON.parse(json) as SamplesPart;

  // Columns in the metadata's order, so a column with no observation still exists.
  const samples = cols.samples.map((x) => x.export_id);
  const sampleIndex = new Map(samples.map((n, i) => [n, i]));
  const features: string[] = [];
  const featureIndex = new Map<string, number>();

  const ids = column(t, 'feature') as string[];
  const s = codes(column(t, 'sample') as string[], samples, sampleIndex);
  const f = codes(ids, features, featureIndex);
  const c = Float64Array.from(t.getChild('value')!.toArray() as ArrayLike<number>);
  if (samples.length !== cols.samples.length) throw new Error('the values name a sample the metadata does not');

  // Each row carries its feature's sequence and, under a reference, its ranks;
  // they are read once per feature.
  const seqs = column(t, 'sequence');
  const ranks = cols.taxonomy ? RANKS.map((r) => column(t, r)) : [];
  const sequenceOf = new Map<string, string>();
  const taxonomyOf = new Map<string, string>();
  const seen = new Set<string>();
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    if (seen.has(id)) continue;
    seen.add(id);
    if (seqs[i] != null) sequenceOf.set(id, seqs[i]!);
    const named = ranks.map((col) => col[i]).filter((x): x is string => !!x);
    if (named.length) taxonomyOf.set(id, named.join(';'));
  }

  return {
    method: cols.method,
    valueKind: cols.value_kind,
    parameters: cols.parameters,
    taxonomy: cols.taxonomy ?? null,
    leftOut: cols.left_out ?? [],
    samples,
    biosampleOf: Object.fromEntries(cols.samples.map((x) => [x.export_id, x.biosample])),
    features,
    sequenceOf,
    taxonomyOf,
    s,
    f,
    c
  };
}

/** Fetch and assemble the table `request` names. */
export async function loadFeatureTable(request: FeatureTableRequest): Promise<ApiResult<FeatureTable>> {
  const r = await api.featureTable(request);
  if (!r.ok) return r;
  try {
    return { ok: true, status: r.status, data: parseFeatureTable(r.data) };
  } catch (e) {
    return { ok: false, status: r.status, detail: `unreadable feature table: ${String(e)}` };
  }
}

/** `table` keeping only the features `keep` accepts, and the observations of them. */
export function keepFeatures(table: FeatureTable, keep: (feature: string) => boolean): FeatureTable {
  const remap = new Int32Array(table.features.length).fill(-1);
  const features: string[] = [];
  table.features.forEach((name, i) => {
    if (keep(name)) {
      remap[i] = features.length;
      features.push(name);
    }
  });
  const rows: number[] = [];
  for (let i = 0; i < table.f.length; i++) if (remap[table.f[i]] >= 0) rows.push(i);
  return {
    ...table,
    features,
    s: Int32Array.from(rows, (i) => table.s[i]),
    f: Int32Array.from(rows, (i) => remap[table.f[i]]),
    c: Float64Array.from(rows, (i) => table.c[i])
  };
}

/** `table` without the samples that have no observation, and their names. A table
 *  narrowed to the features a reference classifies can leave a sample with none,
 *  which an ordination cannot place. */
export function dropEmptySamples(table: FeatureTable): { table: FeatureTable; dropped: string[] } {
  const seen = new Uint8Array(table.samples.length);
  for (const k of table.s) seen[k] = 1;
  if (seen.every(Boolean)) return { table, dropped: [] };
  const remap = new Int32Array(table.samples.length).fill(-1);
  const samples: string[] = [];
  const dropped: string[] = [];
  table.samples.forEach((name, i) => {
    if (seen[i]) {
      remap[i] = samples.length;
      samples.push(name);
    } else dropped.push(name);
  });
  return { table: { ...table, samples, s: table.s.map((k) => remap[k]) }, dropped };
}

/** How many features each column observes, by column name. */
export function richness(table: FeatureTable): Map<string, number> {
  const n = new Int32Array(table.samples.length);
  for (let i = 0; i < table.s.length; i++) if (table.c[i] > 0) n[table.s[i]]++;
  return new Map(table.samples.map((name, k) => [name, n[k]]));
}
