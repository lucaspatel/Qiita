// A feature table in the browser: one `POST /feature-table` answer (a zip of the
// columns as JSON and the values, features and, on request, taxonomy as Arrow IPC),
// held as integer codes over the sparse COO. Nothing here densifies; views (the
// grid's visible window, the PCoA's matrix) do that for what they show.
import { tableFromIPC, type Table } from 'apache-arrow';
import { strFromU8, unzipSync } from 'fflate';
import { api, type ApiResult, type FeatureTableRequest, type Schemas } from './api';

export type ReferenceHandle = Schemas['ReferenceHandle'];
/** What a table's values are (`qiita_common.models.feature_table.FeatureTableValueKind`). */
export type FeatureTableValueKind = 'count';
type Parameter = string | number | boolean;

/** The zip's `samples.json` (`FeatureTableSamples`). The answer is a zip, so the
 *  OpenAPI spec does not carry this model; it is mirrored here. */
type SamplesPart = {
  method: string;
  value_kind: FeatureTableValueKind;
  parameters: Record<string, Parameter | null>;
  taxonomy?: ReferenceHandle | null;
  samples: { export_id: string; biosample: string }[];
};

export type FeatureTable = {
  /** The runs' method (`amplicon`). */
  method: string;
  /** Counts (rarefiable) or relative abundances (not rarefiable). */
  valueKind: FeatureTableValueKind;
  /** The settings the runs share. */
  parameters: Record<string, Parameter | null>;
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
  /** Feature handle -> the md5 of its stored sequence. */
  md5Of: Map<string, string>;
  /** Feature handle -> its lineage under `taxonomy` (`d__...;s__...`), named ranks only;
   *  absent for a feature the reference does not classify. */
  taxonomyOf: Map<string, string>;
  /** The observations: sample code, feature code, value, one per nonzero cell. */
  s: Int32Array;
  f: Int32Array;
  c: Float64Array;
};

// The zip's parts (`stored_feature_table.pack_feature_table`).
const SAMPLES = 'samples.json';
const VALUES = 'values.arrows';
const FEATURES = 'features.arrows';
const TAXONOMY = 'taxonomy.arrows';

/** The taxonomy part's rank columns, coarsest first (`qiita_common.taxonomy.RANK_COLUMNS`). */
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

const strings = (t: Table, column: string): (string | null)[] => {
  const col = t.getChild(column);
  if (!col) throw new Error(`feature table part has no ${column} column`);
  return col.toArray() as (string | null)[];
};

/** Assemble a table from the answer's zip. Throws on a malformed answer. */
export function parseFeatureTable(zip: ArrayBuffer | Uint8Array): FeatureTable {
  const parts = unzipSync(zip instanceof Uint8Array ? zip : new Uint8Array(zip));
  for (const name of [SAMPLES, VALUES, FEATURES])
    if (!parts[name]) throw new Error(`feature table answer has no ${name}`);
  const cols = JSON.parse(strFromU8(parts[SAMPLES])) as SamplesPart;

  // Columns in the sidecar's order, so a column with no observation still exists.
  const samples = cols.samples.map((x) => x.export_id);
  const sampleIndex = new Map(samples.map((n, i) => [n, i]));
  const features: string[] = [];
  const featureIndex = new Map<string, number>();

  const coo = tableFromIPC(parts[VALUES]);
  const s = codes(strings(coo, 'sample') as string[], samples, sampleIndex);
  const f = codes(strings(coo, 'feature') as string[], features, featureIndex);
  const c = Float64Array.from(coo.getChild('value')!.toArray() as ArrayLike<number>);
  if (samples.length !== cols.samples.length) throw new Error('the values name a sample the sidecar does not');

  const ft = tableFromIPC(parts[FEATURES]);
  const ids = strings(ft, 'feature') as string[];
  const seqs = strings(ft, 'sequence');
  const md5s = strings(ft, 'md5');
  const sequenceOf = new Map<string, string>();
  const md5Of = new Map<string, string>();
  for (let i = 0; i < ids.length; i++) {
    if (seqs[i] != null) sequenceOf.set(ids[i], seqs[i]!);
    if (md5s[i] != null) md5Of.set(ids[i], md5s[i]!);
  }

  const taxonomyOf = new Map<string, string>();
  if (parts[TAXONOMY]) {
    const tx = tableFromIPC(parts[TAXONOMY]);
    const txIds = strings(tx, 'feature') as string[];
    const ranks = RANKS.map((r) => strings(tx, r));
    for (let i = 0; i < txIds.length; i++) {
      const named = ranks.map((col) => col[i]).filter((x): x is string => !!x);
      if (named.length) taxonomyOf.set(txIds[i], named.join(';'));
    }
  }

  return {
    method: cols.method,
    valueKind: cols.value_kind,
    parameters: cols.parameters,
    taxonomy: cols.taxonomy ?? null,
    samples,
    biosampleOf: Object.fromEntries(cols.samples.map((x) => [x.export_id, x.biosample])),
    features,
    sequenceOf,
    md5Of,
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
