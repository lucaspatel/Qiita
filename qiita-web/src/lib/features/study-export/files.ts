// The files of a study export, built from what the page already reads. Pure: each
// builder takes plain data and returns text, so a test checks the same bytes the zip
// holds.
//
// Nothing here may write an internal `*_idx` (CLAUDE.md, "opaque identifiers"): rows
// are keyed by public handles only. A biosample by its public name (BioSample
// accession, else ENA sample accession, else QB); a processed sample by its QM; a
// feature by its QF; a sequenced sample by its run accession, else its biosample, run
// and pool item. `assertNoIdxKeys` guards the JSON.
import type { MetaField } from '$lib/api';
import type { FeatureTable, LeftOut, ReferenceHandle } from '$lib/featureTable';

// --- TSV ----------------------------------------------------------------------

/** A cell as one TSV field: tabs and line breaks would split it, so they become spaces. */
export const tsvCell = (v: unknown): string => (v == null ? '' : String(v).replace(/[\t\r\n]+/g, ' ').trim());

export const tsvLine = (cells: unknown[]): string => cells.map(tsvCell).join('\t') + '\n';

export function tsv(header: string[], rows: unknown[][]): string {
  return tsvLine(header) + rows.map(tsvLine).join('');
}

/** A metadata value as text: a missing reason by its name, a term by its label. */
export function fieldText(f: MetaField | undefined): string {
  if (!f || f.value == null) return '';
  const v = f.value;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (o.kind === 'missing_reason') return String(o.name ?? '');
    if (o.kind === 'terminology_term') return String(o.label ?? o.term_id ?? '');
    return JSON.stringify(v);
  }
  return String(v);
}

type Fields = { global_metadata?: Record<string, MetaField>; local_metadata?: Record<string, MetaField> };

/** The field columns over `rows`: global fields first, then the study's own, each in
 *  first-seen order. A study field named like a global one, or like one of `reserved`,
 *  takes a `_study` suffix so no column hides another. Returns each column's header and
 *  how to read it. */
function fieldColumns(rows: Fields[], reserved: Set<string>): { header: string; read: (r: Fields) => string }[] {
  const globals = new Set<string>();
  const locals = new Set<string>();
  for (const r of rows) {
    for (const k of Object.keys(r.global_metadata ?? {})) globals.add(k);
    for (const k of Object.keys(r.local_metadata ?? {})) locals.add(k);
  }
  const taken = new Set(reserved);
  const unique = (k: string, suffix: string) => {
    let h = taken.has(k) ? `${k}${suffix}` : k;
    for (let n = 2; taken.has(h); n++) h = `${k}${suffix}${n}`;
    taken.add(h);
    return h;
  };
  // sample_name leads: it is the name the lab knows a sample by.
  const order = (ks: Set<string>) => [...ks].sort((a, b) => Number(b === 'sample_name') - Number(a === 'sample_name'));
  return [
    ...order(globals).map((k) => ({ header: unique(k, '_metadata'), read: (r: Fields) => fieldText(r.global_metadata?.[k]) })),
    ...order(locals).map((k) => ({ header: unique(k, '_study'), read: (r: Fields) => fieldText(r.local_metadata?.[k]) }))
  ];
}

// --- samples ------------------------------------------------------------------

/** A biosample as the export reads it: public handles and metadata, no idx. */
export type ExportBiosample = Fields & {
  export_entity_id: string;
  biosample_accession: string | null;
  ena_sample_accession: string | null;
  matrix_tube_id?: string | null;
};

/** A biosample's public name, as `POST /feature-table` names it (`sample_names.BIOSAMPLE_NAME_SQL`). */
export const biosampleLabel = (b: ExportBiosample): string =>
  b.biosample_accession ?? b.ena_sample_accession ?? b.export_entity_id;

/** The biosamples as columns after the id: handles, then every metadata field. */
function biosampleColumns(samples: ExportBiosample[], idColumns: string[]) {
  const tubes = samples.some((b) => b.matrix_tube_id);
  const handles: { header: string; read: (b: ExportBiosample) => string }[] = [
    { header: 'qiita_biosample_id', read: (b) => b.export_entity_id },
    { header: 'biosample_accession', read: (b) => b.biosample_accession ?? '' },
    { header: 'ena_sample_accession', read: (b) => b.ena_sample_accession ?? '' },
    ...(tubes ? [{ header: 'matrix_tube_id', read: (b: ExportBiosample) => b.matrix_tube_id ?? '' }] : [])
  ];
  const fields = fieldColumns(samples, new Set([...idColumns, ...handles.map((h) => h.header)]));
  return [...handles, ...fields] as { header: string; read: (b: ExportBiosample) => string }[];
}

/** `metadata/sample_metadata.tsv`: one row per biosample, keyed (`sample-id`) by its
 *  public name, the name a feature table's `biosample` column carries. */
export function sampleMetadataTsv(samples: ExportBiosample[]): string {
  const cols = biosampleColumns(samples, ['sample-id']);
  return tsv(
    ['sample-id', ...cols.map((c) => c.header)],
    samples.map((b) => [biosampleLabel(b), ...cols.map((c) => c.read(b))])
  );
}

/** A table's `sample-metadata.tsv`: one row per column of the table (its QM), with its
 *  biosample's public name and metadata, so QIIME 2 joins it to the table as is. A
 *  biosample sequenced more than once is one row per QM, its metadata repeated. */
export function tableSampleMetadataTsv(table: Pick<FeatureTable, 'samples' | 'biosampleOf'>, samples: ExportBiosample[]): string {
  const byLabel = new Map(samples.map((b) => [biosampleLabel(b), b]));
  const cols = biosampleColumns(samples, ['sample-id', 'biosample']);
  return tsv(
    ['sample-id', 'biosample', ...cols.map((c) => c.header)],
    table.samples.map((qm) => {
      const label = table.biosampleOf[qm] ?? '';
      const b = byLabel.get(label);
      return [qm, label, ...cols.map((c) => (b ? c.read(b) : ''))];
    })
  );
}

// --- sequenced (prep) samples -------------------------------------------------

/** A sequenced sample, reduced to public handles: the caller resolves its pool's run
 *  to the instrument run id and its protocol to a name. */
export type ExportPrep = Fields & {
  biosample: string;
  qiita_biosample_id: string;
  instrument_run_id: string;
  platform: string | null;
  instrument_model: string | null;
  pool: string;
  pool_item_id: string | null;
  prep_protocol: string;
  ena_experiment_accession: string | null;
  ena_run_accession: string | null;
  raw_read_count_r1r2: number | null;
  biological_read_count_r1r2: number | null;
  quality_filtered_read_count_r1r2: number | null;
  spikein_read_count_r1r2: number | null;
};

const PREP_HANDLES = [
  'biosample',
  'qiita_biosample_id',
  'prep_protocol',
  'instrument_run_id',
  'platform',
  'instrument_model',
  'pool',
  'pool_item_id',
  'ena_experiment_accession',
  'ena_run_accession',
  'raw_read_count_r1r2',
  'biological_read_count_r1r2',
  'quality_filtered_read_count_r1r2',
  'spikein_read_count_r1r2'
] as const;

/** A sequenced sample's id: its ENA run accession, else `<biosample>.<run>.<pool item>`.
 *  An id already taken gets `.2`, `.3`… so every row has its own. */
export function prepIds(preps: ExportPrep[]): string[] {
  const seen = new Map<string, number>();
  return preps.map((p) => {
    const base = p.ena_run_accession || [p.biosample, p.instrument_run_id, p.pool_item_id].filter(Boolean).join('.');
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}.${n}`;
  });
}

/** `metadata/prep_metadata.tsv`: one row per sequenced sample; `biosample` joins it to
 *  `sample_metadata.tsv`. */
export function prepMetadataTsv(preps: ExportPrep[]): string {
  const fields = fieldColumns(preps, new Set(['sample-id', ...PREP_HANDLES]));
  const ids = prepIds(preps);
  return tsv(
    ['sample-id', ...PREP_HANDLES, ...fields.map((f) => f.header)],
    preps.map((p, i) => [ids[i], ...PREP_HANDLES.map((k) => p[k]), ...fields.map((f) => f.read(p))])
  );
}

/** Whether any sequenced sample carries prep metadata worth a file of its own. */
export const hasPrepFields = (preps: ExportPrep[]) =>
  preps.some((p) => Object.keys(p.global_metadata ?? {}).length || Object.keys(p.local_metadata ?? {}).length);

// --- a feature table ----------------------------------------------------------

/** Past this many cells the dense TSV is left out (the BIOM holds the table sparse). */
export const DENSE_TSV_MAX_CELLS = 50_000_000;

/** The table as a dense TSV, features down and samples (QMs) across, as `biom convert
 *  --to-tsv` writes it; yielded `chunk` features at a time so a caller can pause
 *  between them. */
export function* featureTableTsv(table: FeatureTable, chunk = 500): Generator<string> {
  const nS = table.samples.length;
  const nF = table.features.length;
  // The observations grouped by feature (counting sort), so each row is one pass.
  const start = new Int32Array(nF + 1);
  for (let i = 0; i < table.f.length; i++) start[table.f[i] + 1]++;
  for (let k = 0; k < nF; k++) start[k + 1] += start[k];
  const at = start.slice(0, nF);
  const order = new Int32Array(table.f.length);
  for (let i = 0; i < table.f.length; i++) order[at[table.f[i]]++] = i;

  yield tsvLine(['#OTU ID', ...table.samples]);
  const row = new Float64Array(nS);
  let out: string[] = [];
  for (let k = 0; k < nF; k++) {
    row.fill(0);
    for (let j = start[k]; j < start[k + 1]; j++) row[table.s[order[j]]] += table.c[order[j]];
    out.push(tsvCell(table.features[k]) + '\t' + Array.from(row, String).join('\t') + '\n');
    if (out.length >= chunk) {
      yield out.join('');
      out = [];
    }
  }
  if (out.length) yield out.join('');
}

/** A filtered table's `taxonomy.tsv`, as QIIME 2's `FeatureData[Taxonomy]` reads it:
 *  each classified feature's lineage. No Confidence column: the lineage is the
 *  reference's own record for an identical sequence, not a classifier's call. */
export function taxonomyTsv(table: Pick<FeatureTable, 'features' | 'taxonomyOf'>): string {
  return tsv(
    ['Feature ID', 'Taxon'],
    table.features.flatMap((f) => {
      const t = table.taxonomyOf.get(f);
      return t ? [[f, t]] : [];
    })
  );
}

/** The table as a BIOM 1.0 (JSON) file, each feature's lineage under `taxonomy` as a
 *  list of ranks, the way biom-format and QIIME 2 read it; yielded in chunks so a
 *  caller can pause between them. JSON because miint's `COPY … (FORMAT BIOM)` writes
 *  no metadata (duckdb-miint#303). */
export function* biomJson(
  table: Pick<FeatureTable, 'samples' | 'features' | 'taxonomyOf' | 's' | 'f' | 'c'>,
  { id, generatedBy, date }: { id: string; generatedBy: string; date: Date },
  chunk = 5000
): Generator<string> {
  const ints = table.c.every(Number.isInteger);
  const head = {
    id,
    format: 'Biological Observation Matrix 1.0.0',
    format_url: 'http://biom-format.org',
    type: 'OTU table',
    generated_by: generatedBy,
    date: date.toISOString(),
    matrix_type: 'sparse',
    matrix_element_type: ints ? 'int' : 'float',
    shape: [table.features.length, table.samples.length]
  };
  const rows = table.features.map((f) => ({ id: f, metadata: { taxonomy: table.taxonomyOf.get(f)?.split(';') ?? [] } }));
  const columns = table.samples.map((s) => ({ id: s, metadata: null }));
  yield `${JSON.stringify(head).slice(0, -1)},"rows":${JSON.stringify(rows)},"columns":${JSON.stringify(columns)},"data":[`;
  for (let i = 0; i < table.c.length; i += chunk) {
    const end = Math.min(table.c.length, i + chunk);
    const out: string[] = [];
    for (let k = i; k < end; k++) out.push(`[${table.f[k]},${table.s[k]},${table.c[k]}]`);
    yield (i ? ',' : '') + out.join(',');
  }
  yield ']}\n';
}

/** `dna-sequences.fasta`: each feature's sequence under its QF. */
export function sequencesFasta(table: Pick<FeatureTable, 'features' | 'sequenceOf'>): string {
  return table.features.flatMap((f) => {
    const s = table.sequenceOf.get(f);
    return s ? [`>${f}\n${s}\n`] : [];
  }).join('');
}

const LEFT_OUT_REASON: Record<LeftOut['reason'], string> = {
  not_processed: 'not processed by this workflow',
  unavailable_at_ena: 'reads unavailable at ENA'
};
export const leftOutReason = (r: LeftOut['reason']) => LEFT_OUT_REASON[r] ?? r;

/** `left_out.tsv`: one row per sequenced sample of the study the table holds no column for. */
export function leftOutTsv(leftOut: LeftOut[]): string {
  return tsv(['biosample', 'reason'], leftOut.map((l) => [l.biosample, leftOutReason(l.reason)]));
}

// --- naming -------------------------------------------------------------------

const slug = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** `<QS>_<short title>_<YYYYMMDD>.zip`: the title's first few words, slugged. */
export function zipName(qs: string, title: string, date: Date): string {
  const short = slug(title.replace(/\(.*?\)/g, ' ')).split('-').filter(Boolean).slice(0, 4).join('-').slice(0, 40);
  const ymd = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
  return [qs, short, ymd].filter(Boolean).join('_') + '.zip';
}

/** A run setting as text: a reference as `name version`. */
export const paramText = (v: unknown): string =>
  v != null && typeof v === 'object' && 'name' in v && 'version' in v
    ? `${(v as ReferenceHandle).name} ${(v as ReferenceHandle).version}`
    : String(v);

/** A table's settings without the internal ones (a key ending `_idx`) or the version,
 *  which is named apart. */
export const publicParameters = (p: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(p).filter(([k, v]) => !k.endsWith('_idx') && k !== 'version' && k !== 'workflow' && v != null));

/** A table's folder: its method and settings (`amplicon_trim150`); a true flag by its
 *  name, a false one left out. */
export function tableDir(method: string, parameters: Record<string, unknown>): string {
  const parts = Object.entries(publicParameters(parameters))
    .filter(([, v]) => typeof v !== 'object')
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([k, v]) => (v === false ? [] : v === true ? [k] : [`${k}${v}`]));
  return slug([method, ...parts].join('_')).replace(/-/g, '_');
}

export const refName = (r: ReferenceHandle) => `${r.name} ${r.version}`;
/** A filtered table's folder under its table's: the reference and its version. */
export const refDir = (r: ReferenceHandle) => `${slug(r.name)}_${slug(r.version)}`;

// --- guards -------------------------------------------------------------------

/** Throw if any key anywhere in `value` is an internal idx. */
export function assertNoIdxKeys(value: unknown, path = '$'): void {
  if (Array.isArray(value)) value.forEach((v, i) => assertNoIdxKeys(v, `${path}[${i}]`));
  else if (value && typeof value === 'object')
    for (const [k, v] of Object.entries(value)) {
      if (/_idx$/.test(k)) throw new Error(`export would publish an internal id at ${path}.${k}`);
      assertNoIdxKeys(v, `${path}.${k}`);
    }
}
