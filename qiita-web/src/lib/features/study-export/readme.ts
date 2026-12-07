// The export's README.md and provenance.json, from a summary of what went into the
// zip. Pure; `build.ts` fills the summary as it reads. Public handles only (see files.ts).
import type { LeftOut, ReferenceHandle } from '$lib/featureTable';
import { assertNoIdxKeys, leftOutReason, paramText, publicParameters, refName } from './files';

/** One feature table as exported. */
export type ExportedTable = {
  /** Its folder under `feature_tables/`. */
  dir: string;
  method: string;
  /** The workflow version the table states. */
  version: string | null;
  /** Every version of the runs merged into it. */
  runVersions: string[];
  parameters: Record<string, unknown>;
  samples: number;
  biosamples: number;
  features: number;
  observations: number;
  leftOut: LeftOut[];
  /** The table filtered by each taxonomy reference: the ASVs that exactly match one,
   *  in the folder `dir` (none written when `matched` is 0). */
  filtered: { reference: ReferenceHandle; dir: string; asvs: number; matched: number; retained: number }[];
  /** A reference the table could not be filtered by, and why. */
  filterFailures: { reference: ReferenceHandle; detail: string }[];
  /** Why the BIOM is missing, when it is. */
  biomError: string | null;
  /** Why the dense TSV is missing, when it is. */
  tsvSkipped: string | null;
  sequences: number;
};

export type ExportedRun = {
  instrument_run_id: string;
  platform: string | null;
  instrument_model: string | null;
  run_performed_at: string | null;
  pools: {
    name: string;
    instrument_model: string | null;
    sample_count: number;
    /** action -> ticket state -> how many. */
    tickets: Record<string, Record<string, number>>;
  }[];
};

export type ExportSummary = {
  qs: string;
  /** The legacy Qiita study id, for a study created in the reserved range. */
  legacyId: number | null;
  title: string;
  /** The study record's other fields (no idx), in the record's order. */
  record: [string, string][];
  pi: string | null;
  exportedAt: Date;
  biosamples: number;
  preps: number;
  /** Whether any sequenced sample carries prep metadata. */
  prepFields: boolean;
  tables: ExportedTable[];
  /** Tables the caller could not read, by name, with why. */
  skipped: { name: string; detail: string }[];
  runs: ExportedRun[];
  /** Anything else left out, said once each. */
  notes: string[];
};

/** The legacy-id range (CLAUDE.md, "legacy import reserved range"). */
export const LEGACY_STUDY_IDX_BELOW = 25000;

// Fields of the study record that say nothing to a reader of the export.
const RECORD_SKIP = new Set([
  'view',
  'title',
  'export_entity_id',
  'default_tier',
  'last_submission_at',
  'submission_error',
  'updated_at',
  'extra_metadata'
]);

/** The record's fields worth printing, as text: no idx, no bookkeeping, no blanks;
 *  `extra_metadata`'s own fields flattened in. */
export function recordFields(rec: Record<string, unknown>): [string, string][] {
  const out: [string, string][] = [];
  const add = (k: string, v: unknown) => {
    if (k.endsWith('_idx') || v == null || v === '') return;
    out.push([k, typeof v === 'object' ? JSON.stringify(v) : String(v)]);
  };
  for (const [k, v] of Object.entries(rec)) if (!RECORD_SKIP.has(k)) add(k, v);
  const extra = rec.extra_metadata;
  if (extra && typeof extra === 'object' && !Array.isArray(extra)) for (const [k, v] of Object.entries(extra)) add(k, v);
  return out;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const md = (s: string) => s.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
const LEFT_OUT_SHOWN = 30;

function tableSection(t: ExportedTable): string {
  const p = `feature_tables/${t.dir}`;
  const params = Object.entries(publicParameters(t.parameters));
  const lines = [
    `### \`${t.dir}\``,
    '',
    `- Workflow: **${t.method}**${t.version ? ` ${t.version}` : ''}${
      t.runVersions.length && (t.runVersions.length > 1 || t.runVersions[0] !== t.version) ? ` (runs: ${t.runVersions.join(', ')})` : ''
    }`,
    ...(params.length ? [`- Parameters: ${params.map(([k, v]) => `${k} = ${paramText(v)}`).join('; ')}`] : []),
    `- ${plural(t.samples, 'sample')} (${plural(t.biosamples, 'biosample')}) × ${plural(t.features, 'feature')}, ${plural(t.observations, 'nonzero count')}`,
    `- Values: raw counts`,
    '',
    '| File | What it is |',
    '| --- | --- |',
    t.biomError
      ? `| _(no feature-table.biom)_ | ${md(`the BIOM could not be written here (${t.biomError}); convert the TSV with \`biom convert\``)} |`
      : `| \`${p}/feature-table.biom\` | the table, BIOM 2.1 (HDF5): features × samples |`,
    t.tsvSkipped
      ? `| _(no feature-table.tsv)_ | ${md(t.tsvSkipped)} |`
      : `| \`${p}/feature-table.tsv\` | the same table as tab-separated text: one row per feature, one column per sample |`,
    `| \`${p}/sample-metadata.tsv\` | one row per column of the table (its QM), with its biosample and that biosample's metadata |`,
    ...(t.sequences ? [`| \`${p}/dna-sequences.fasta\` | each feature's sequence (ASV), under its feature id |`] : []),
    ...t.filtered.flatMap((r) =>
      r.matched
        ? [
            `| \`${p}/${r.dir}/feature-table.biom\` | the ASVs that exactly match ${refName(r.reference)}, BIOM 1.0 (JSON), each with its lineage as \`taxonomy\` |`,
            `| \`${p}/${r.dir}/taxonomy.tsv\` | those ASVs' lineage, QIIME 2 \`FeatureData[Taxonomy]\` |`
          ]
        : []
    ),
    ...(t.leftOut.length ? [`| \`${p}/left_out.tsv\` | the study's sequenced samples this table has no column for, and why |`] : []),
    ''
  ];
  if (t.filtered.length) {
    lines.push('| Reference | ASVs | Matched | Reads retained |', '| --- | --- | --- | --- |');
    for (const r of t.filtered)
      lines.push(`| ${md(refName(r.reference))} | ${r.asvs.toLocaleString('en-US')} | ${r.matched.toLocaleString('en-US')} | ${(100 * r.retained).toFixed(1)}% |`);
    lines.push('');
  }
  for (const f of t.filterFailures) lines.push(`Not filtered by ${refName(f.reference)}: ${md(f.detail)}.`, '');
  if (t.leftOut.length) {
    lines.push(`Left out: ${plural(t.leftOut.length, 'sequenced sample')}.`, '');
    for (const l of t.leftOut.slice(0, LEFT_OUT_SHOWN)) lines.push(`- ${l.biosample}: ${leftOutReason(l.reason)}`);
    if (t.leftOut.length > LEFT_OUT_SHOWN) lines.push(`- … ${t.leftOut.length - LEFT_OUT_SHOWN} more in \`left_out.tsv\``);
    lines.push('');
  }
  return lines.join('\n');
}

function howToLoad(t: ExportedTable | undefined): string {
  const p = t ? `feature_tables/${t.dir}` : 'feature_tables/<table>';
  const f = t?.filtered.find((r) => r.matched);
  const q = f ? `${p}/${f.dir}` : `${p}/<reference>`;
  return [
    '## Loading the tables',
    '',
    'QIIME 2:',
    '',
    '```sh',
    `qiime tools import --type 'FeatureTable[Frequency]' --input-format BIOMV210Format \\`,
    `  --input-path ${p}/feature-table.biom --output-path table.qza`,
    `qiime tools import --type 'FeatureTable[Frequency]' --input-format BIOMV100Format \\`,
    `  --input-path ${q}/feature-table.biom --output-path table-classified.qza`,
    `qiime tools import --type 'FeatureData[Taxonomy]' --input-format TSVTaxonomyFormat \\`,
    `  --input-path ${q}/taxonomy.tsv --output-path taxonomy.qza`,
    `qiime tools import --type 'FeatureData[Sequence]' \\`,
    `  --input-path ${p}/dna-sequences.fasta --output-path rep-seqs.qza`,
    `qiime feature-table summarize --i-table table.qza \\`,
    `  --m-sample-metadata-file ${p}/sample-metadata.tsv --o-visualization table.qzv`,
    '```',
    '',
    'R:',
    '',
    '```r',
    `counts <- read.delim("${p}/feature-table.tsv", row.names = 1, check.names = FALSE, comment.char = "")`,
    `meta <- read.delim("${p}/sample-metadata.tsv", row.names = 1, check.names = FALSE)`,
    `taxonomy <- read.delim("${q}/taxonomy.tsv", row.names = 1)`,
    `meta <- meta[colnames(counts), ]  # one row per column of the table`,
    '```',
    '',
    'Python (pandas, or the `biom` package):',
    '',
    '```python',
    'import pandas as pd',
    `counts = pd.read_csv("${p}/feature-table.tsv", sep="\\t", index_col=0)`,
    `meta = pd.read_csv("${p}/sample-metadata.tsv", sep="\\t", index_col=0, dtype=str)`,
    `taxonomy = pd.read_csv("${q}/taxonomy.tsv", sep="\\t", index_col=0)`,
    '# or: import biom; table = biom.load_table("' + p + '/feature-table.biom")',
    '```',
    ''
  ].join('\n');
}

/** README.md. */
export function readme(s: ExportSummary): string {
  const date = s.exportedAt.toISOString().slice(0, 10);
  const refs = new Map<string, string[]>();
  const use = (r: string, u: string) => refs.set(r, [...(refs.get(r) ?? []), u]);
  for (const t of s.tables) {
    for (const [k, v] of Object.entries(publicParameters(t.parameters)))
      if (v && typeof v === 'object') use(paramText(v), `${k.replace(/_reference$/, '')} reference of \`${t.dir}\``);
    for (const r of t.filtered) if (r.matched) use(refName(r.reference), `taxonomy of \`${t.dir}\``);
  }
  const out = [
    `# ${md(s.title)}`,
    '',
    `- Qiita study: **${s.qs}**`,
    ...(s.legacyId != null ? [`- Legacy Qiita study id: ${s.legacyId}`] : []),
    ...(s.pi ? [`- Principal investigator: ${md(s.pi)}`] : []),
    ...s.record.map(([k, v]) => `- ${k}: ${md(v)}`),
    `- Exported: ${date}, from the Qiita web app, with what the exporting account could read`,
    '',
    '## Files',
    '',
    '| File | What it is |',
    '| --- | --- |',
    '| `README.md` | this file |',
    `| \`metadata/sample_metadata.tsv\` | ${plural(s.biosamples, 'biosample')}, one row each: its id, accessions and every metadata field of the study |`,
    ...(s.preps
      ? [
          `| \`metadata/prep_metadata.tsv\` | ${plural(s.preps, 'sequenced sample')}, one row each: run, pool, protocol, read counts${
            s.prepFields ? ' and prep metadata' : ' (no prep metadata is recorded)'
          } |`
        ]
      : []),
    '| `feature_tables/<table>/` | one folder per feature table, below; in it, a folder per taxonomy reference with the ASVs that match it |',
    '| `provenance.json` | the sequencing runs and pools, workflow versions and settings, and ticket outcomes |',
    '',
    '## Sample ids',
    '',
    '- **Biosample** (`sample_metadata.tsv`, `sample-id`): its BioSample accession, else its ENA sample accession, else its Qiita id (QB…). The `qiita_biosample_id` column always holds the QB.',
    '- **Sequenced sample** (`prep_metadata.tsv`, `sample-id`): its ENA run accession, else `<biosample>.<instrument run id>.<pool item>`. Its `biosample` column joins it to `sample_metadata.tsv`.',
    '- **Feature-table column** (QM…): one processed sample. A biosample sequenced more than once (in several pools or runs) is one column per sequencing, each its own QM, so the table never sums them. Each table\'s `sample-metadata.tsv` is keyed by QM and names the biosample, repeating its metadata on each of its rows; it loads into QIIME 2 beside the table as is.',
    '- **Feature** (QF…): one sequence (ASV), the same id in every table and study.',
    ''
  ];
  if (s.tables.length) out.push('## Feature tables', '', ...s.tables.map(tableSection));
  else out.push('## Feature tables', '', 'This study has no feature table the exporting account could read.', '');
  if (s.skipped.length) {
    out.push('Not included (the account could not read them):', '');
    for (const k of s.skipped) out.push(`- ${md(k.name)}: ${md(k.detail)}`);
    out.push('');
  }
  if (refs.size) {
    out.push('## References', '', '| Reference | Used as |', '| --- | --- |');
    for (const [r, uses] of refs) out.push(`| ${md(r)} | ${uses.join('; ')} |`);
    out.push('');
  }
  if (s.notes.length) out.push('## Notes', '', ...s.notes.map((n) => `- ${md(n)}`), '');
  out.push(howToLoad(s.tables[0]));
  return out.join('\n');
}

/** provenance.json. Throws if anything in it is keyed by an internal idx. */
export function provenance(s: ExportSummary): string {
  const doc = {
    study: { id: s.qs, legacy_qiita_id: s.legacyId, title: s.title },
    exported_at: s.exportedAt.toISOString(),
    exported_by: 'qiita-web',
    sequencing_runs: s.runs,
    feature_tables: s.tables.map((t) => ({
      folder: `feature_tables/${t.dir}`,
      workflow: t.method,
      version: t.version,
      run_versions: t.runVersions,
      parameters: publicParameters(t.parameters),
      samples: t.samples,
      biosamples: t.biosamples,
      features: t.features,
      left_out: t.leftOut.length,
      filtered: t.filtered.map((r) => ({
        reference: r.reference,
        folder: r.matched ? `feature_tables/${t.dir}/${r.dir}` : null,
        asvs: r.asvs,
        asvs_matched: r.matched,
        reads_retained: r.retained
      }))
    })),
    not_included: s.skipped
  };
  assertNoIdxKeys(doc);
  return JSON.stringify(doc, null, 2) + '\n';
}
