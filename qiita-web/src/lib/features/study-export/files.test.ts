import { describe, expect, it } from 'vitest';
import type { MetaField } from '$lib/api';
import { keepFeatures, parseFeatureTable } from '$lib/featureTable';
import { featureTableAnswer } from '$lib/featureTable.fixture';
import {
  assertNoIdxKeys,
  biomJson,
  featureTableTsv,
  leftOutTsv,
  prepIds,
  prepMetadataTsv,
  refDir,
  sampleMetadataTsv,
  sequencesFasta,
  tableDir,
  tableSampleMetadataTsv,
  taxonomyTsv,
  tsvCell,
  zipName,
  type ExportBiosample,
  type ExportPrep
} from './files';
import { provenance, readme, recordFields, type ExportSummary } from './readme';

const field = (value: MetaField['value']): MetaField => ({ display_name: '', description: null, data_type: 'text', value });
const bio = (qb: string, o: Partial<ExportBiosample> = {}, global: Record<string, MetaField['value']> = {}, local: Record<string, MetaField['value']> = {}): ExportBiosample => ({
  export_entity_id: qb,
  biosample_accession: null,
  ena_sample_accession: null,
  global_metadata: Object.fromEntries(Object.entries(global).map(([k, v]) => [k, field(v)])),
  local_metadata: Object.fromEntries(Object.entries(local).map(([k, v]) => [k, field(v)])),
  ...o
});

const SAMPLES = [
  bio('QB7', { biosample_accession: 'SAMEA1' }, { host_common_name: 'human', sample_name: '15663.A1' }, { diet: 'vegan' }),
  bio('QB8', {}, { host_common_name: 'mouse', sample_name: '15663.B1' }, { diet: 'chow\twith\ttabs', host_common_name: 'clash' }),
  bio('QB9', {}, { collection_date: { kind: 'missing_reason', name: 'not collected' } as unknown as MetaField['value'] })
];

const rows = (text: string) => text.replace(/\n$/, '').split('\n').map((l) => l.split('\t'));

const table = () =>
  parseFeatureTable(
    featureTableAnswer(
      {
        parameters: { trim: 150, version: '1.1.0', orient_primer: false },
        taxonomy: { name: 'gg2-mini', version: '2024.09-b' },
        samples: [
          { export_id: 'QM1', biosample: 'SAMEA1' },
          { export_id: 'QM2', biosample: 'QB8' },
          // QB8 sequenced a second time: its own column.
          { export_id: 'QM3', biosample: 'QB8' }
        ]
      },
      [
        { sample: 'QM1', feature: 'QF10', value: 5, sequence: 'ACGT', md5: 'a', ranks: { domain: 'd__Bacteria', genus: 'g__Bacteroides' } },
        { sample: 'QM2', feature: 'QF10', value: 2, sequence: 'ACGT', md5: 'a', ranks: { domain: 'd__Bacteria', genus: 'g__Bacteroides' } },
        { sample: 'QM2', feature: 'QF11', value: 7, sequence: 'TTGA', md5: 'b', ranks: {} }
      ]
    )
  );

describe('sample_metadata.tsv', () => {
  const t = rows(sampleMetadataTsv(SAMPLES));
  it('keys each biosample by its public name, QIIME 2 style, sample_name first among fields', () => {
    expect(t[0].slice(0, 5)).toEqual(['sample-id', 'qiita_biosample_id', 'biosample_accession', 'ena_sample_accession', 'sample_name']);
    expect(t.slice(1).map((r) => r[0])).toEqual(['SAMEA1', 'QB8', 'QB9']);
    expect(t.slice(1).map((r) => r[1])).toEqual(['QB7', 'QB8', 'QB9']);
  });
  it('gives a study field named like a global one its own column, and keeps every row as wide as the header', () => {
    expect(t[0]).toContain('host_common_name');
    expect(t[0]).toContain('host_common_name_study');
    expect(new Set(t[0]).size).toBe(t[0].length);
    for (const r of t) expect(r).toHaveLength(t[0].length);
  });
  it('flattens tabs and writes a missing reason by name', () => {
    const at = (name: string, row: number) => t[row][t[0].indexOf(name)];
    expect(at('diet', 2)).toBe('chow with tabs');
    expect(at('collection_date', 3)).toBe('not collected');
  });
});

describe('a table’s files', () => {
  it('sample-metadata.tsv: one row per QM, its biosample and metadata, repeated for a biosample sequenced twice', () => {
    const t = rows(tableSampleMetadataTsv(table(), SAMPLES));
    expect(t[0].slice(0, 3)).toEqual(['sample-id', 'biosample', 'qiita_biosample_id']);
    expect(t.slice(1).map((r) => r.slice(0, 3))).toEqual([
      ['QM1', 'SAMEA1', 'QB7'],
      ['QM2', 'QB8', 'QB8'],
      ['QM3', 'QB8', 'QB8']
    ]);
    expect(t[2].slice(2)).toEqual(t[3].slice(2));
  });

  it('feature-table.tsv: features down, QMs across, zeros filled, a sample with no counts kept', () => {
    const t = rows([...featureTableTsv(table(), 1)].join(''));
    expect(t).toEqual([
      ['#OTU ID', 'QM1', 'QM2', 'QM3'],
      ['QF10', '5', '2', '0'],
      ['QF11', '0', '7', '0']
    ]);
  });

  it('taxonomy: QIIME 2 header, classified features only', () => {
    expect(taxonomyTsv(table())).toBe('Feature ID\tTaxon\nQF10\td__Bacteria;g__Bacteroides\n');
    expect(refDir({ name: 'gg2-mini', version: '2024.09-b' })).toBe('gg2-mini_2024.09-b');
  });

  it('BIOM 1.0: the matched ASVs, each with its ranks as `taxonomy`, every column kept', () => {
    const t = table();
    const kept = keepFeatures(t, (f) => t.taxonomyOf.has(f));
    const doc = JSON.parse([...biomJson(kept, { id: 'x', generatedBy: 'qiita-web', date: new Date('2026-12-05T00:00:00Z') }, 1)].join(''));
    expect(doc).toMatchObject({ format: 'Biological Observation Matrix 1.0.0', matrix_type: 'sparse', matrix_element_type: 'int', shape: [1, 3] });
    expect(doc.rows).toEqual([{ id: 'QF10', metadata: { taxonomy: ['d__Bacteria', 'g__Bacteroides'] } }]);
    expect(doc.columns.map((c: { id: string }) => c.id)).toEqual(['QM1', 'QM2', 'QM3']);
    expect(doc.data).toEqual([
      [0, 0, 5],
      [0, 1, 2]
    ]);
  });

  it('BIOM 1.0: an empty table is still a valid document', () => {
    const t = keepFeatures(table(), () => false);
    const doc = JSON.parse([...biomJson(t, { id: 'x', generatedBy: 'q', date: new Date() })].join(''));
    expect(doc.shape).toEqual([0, 3]);
    expect(doc.data).toEqual([]);
  });

  it('FASTA: each feature’s sequence under its QF', () => {
    expect(sequencesFasta(table())).toBe('>QF10\nACGT\n>QF11\nTTGA\n');
  });

  it('left_out.tsv: each left-out sequenced sample and why, in words', () => {
    expect(leftOutTsv([{ biosample: 'QB9', reason: 'not_processed' }])).toBe('biosample\treason\nQB9\tnot processed by this workflow\n');
  });
});

describe('prep_metadata.tsv', () => {
  const prep = (o: Partial<ExportPrep>): ExportPrep => ({
    biosample: 'QB8',
    qiita_biosample_id: 'QB8',
    instrument_run_id: '20261016_RUN',
    platform: 'illumina',
    instrument_model: 'MiSeq',
    pool: 'run_prep.tsv',
    pool_item_id: '3',
    prep_protocol: 'short_read_amplicon',
    ena_experiment_accession: null,
    ena_run_accession: null,
    raw_read_count_r1r2: 100,
    biological_read_count_r1r2: null,
    quality_filtered_read_count_r1r2: null,
    spikein_read_count_r1r2: null,
    global_metadata: {},
    local_metadata: {},
    ...o
  });
  it('keys a sequenced sample by its run accession, else biosample.run.pool item, never twice', () => {
    expect(
      prepIds([prep({ ena_run_accession: 'ERR1' }), prep({}), prep({ instrument_run_id: 'OTHER' }), prep({})])
    ).toEqual(['ERR1', 'QB8.20261016_RUN.3', 'QB8.OTHER.3', 'QB8.20261016_RUN.3.2']);
  });
  it('writes the handles and the prep fields', () => {
    const t = rows(prepMetadataTsv([prep({ global_metadata: { target_gene: field('16S rRNA') } })]));
    expect(t[0].slice(0, 3)).toEqual(['sample-id', 'biosample', 'qiita_biosample_id']);
    expect(t[0].at(-1)).toBe('target_gene');
    expect(t[1].at(-1)).toBe('16S rRNA');
  });
});

describe('naming', () => {
  it('names the zip <QS>_<short title>_<YYYYMMDD>.zip', () => {
    expect(zipName('QS1083', 'IBD CCFA (local e2e, plates 5-6)', new Date(2026, 11, 5))).toBe('QS1083_ibd-ccfa_20261205.zip');
    expect(zipName('QS1', '16S amplicon sequence analysis of human gut microbiome', new Date(2026, 0, 9))).toBe(
      'QS1_16s-amplicon-sequence-analysis_20260109.zip'
    );
  });
  it('names a table’s folder by its method and settings, without its version or any idx', () => {
    expect(tableDir('amplicon', { trim: 150, orient_primer: false, version: '1.1.0', sortmerna_reference_idx: 1 })).toBe('amplicon_trim150');
    expect(tableDir('amplicon', { trim: 100, orient_primer: true })).toBe('amplicon_orient_primer_trim100');
  });
  it('tsvCell drops line breaks', () => expect(tsvCell('a\r\nb')).toBe('a b'));
});

const summary = (o: Partial<ExportSummary> = {}): ExportSummary => ({
  qs: 'QS1083',
  legacyId: 15663,
  title: 'IBD CCFA',
  record: recordFields({
    view: 'full',
    study_idx: 15663,
    export_entity_id: 'QS1083',
    owner_idx: 2,
    principal_investigator_idx: 4,
    title: 'IBD CCFA',
    description: 'Stool from a cohort.',
    bioproject_accession: 'PRJNA1',
    notes: null,
    extra_metadata: { funding_agency: 'CCFA', nested_idx: 3 },
    default_tier: 'member'
  }),
  pi: null,
  exportedAt: new Date('2026-12-05T10:00:00Z'),
  biosamples: 192,
  preps: 192,
  prepFields: false,
  tables: [
    {
      dir: 'amplicon_trim150',
      method: 'amplicon',
      version: '1.1.0',
      runVersions: ['1.1.0'],
      parameters: { trim: 150, version: '1.1.0', orient_primer: false, sortmerna_reference: { name: 'silva-88-otus', version: '1' } },
      samples: 173,
      biosamples: 173,
      features: 4021,
      observations: 56984,
      leftOut: [{ biosample: 'QB1170', reason: 'not_processed' }],
      filtered: [
        { reference: { name: 'gg2-mini', version: '2024.09-b' }, dir: 'gg2-mini_2024.09-b', asvs: 4021, matched: 1312, retained: 0.8214 },
        { reference: { name: 'silva-88-otus', version: '1' }, dir: 'silva-88-otus_1', asvs: 4021, matched: 0, retained: 0 }
      ],
      filterFailures: [{ reference: { name: 'gtdb', version: '220' }, detail: 'HTTP 500: boom' }],
      biomError: null,
      tsvSkipped: null,
      sequences: 4021
    }
  ],
  skipped: [{ name: 'amplicon:orient_primer=true,trim=100', detail: 'HTTP 403: not a reader' }],
  runs: [{ instrument_run_id: '20261016_RUN', platform: 'illumina', instrument_model: 'MiSeq', run_performed_at: null, pools: [] }],
  notes: [],
  ...o
});

describe('README.md', () => {
  const text = readme(summary());
  it('names the study by its QS and legacy id, with its record fields and no idx', () => {
    expect(text).toMatch(/^# IBD CCFA\n/);
    expect(text).toContain('Qiita study: **QS1083**');
    expect(text).toContain('Legacy Qiita study id: 15663');
    expect(text).toContain('- description: Stool from a cohort.');
    expect(text).toContain('- funding_agency: CCFA');
    expect(text).toContain('Exported: 2026-12-05');
    expect(text).not.toMatch(/_idx|owner|default_tier/);
  });
  it('describes each table: workflow, settings, references, size, left-out samples and its files', () => {
    expect(text).toContain('Workflow: **amplicon** 1.1.0');
    expect(text).toContain('trim = 150; orient_primer = false; sortmerna_reference = silva-88-otus 1');
    expect(text).toContain('173 samples (173 biosamples) × 4,021 features');
    expect(text).toContain('- QB1170: not processed by this workflow');
    expect(text).toContain('`feature_tables/amplicon_trim150/feature-table.biom`');
    expect(text).toContain('`feature_tables/amplicon_trim150/gg2-mini_2024.09-b/feature-table.biom`');
    expect(text).toContain('`feature_tables/amplicon_trim150/gg2-mini_2024.09-b/taxonomy.tsv`');
    expect(text).not.toContain('silva-88-otus_1/');
    expect(text).toContain('| gg2-mini 2024.09-b | 4,021 | 1,312 | 82.1% |');
    expect(text).toContain('| silva-88-otus 1 | 4,021 | 0 | 0.0% |');
    expect(text).toContain('Not filtered by gtdb 220: HTTP 500: boom.');
    expect(text).toContain('| silva-88-otus 1 | sortmerna reference of `amplicon_trim150` |');
    expect(text).toContain('| gg2-mini 2024.09-b | taxonomy of `amplicon_trim150` |');
  });
  it('names a table it could not read, says how ids are keyed, and how to load them', () => {
    expect(text).toContain('- amplicon:orient_primer=true,trim=100: HTTP 403: not a reader');
    expect(text).toContain('one column per sequencing, each its own QM');
    expect(text).toContain("qiime tools import --type 'FeatureTable[Frequency]'");
    expect(text).toContain('--input-format BIOMV100Format');
    expect(text).toContain('--input-path feature_tables/amplicon_trim150/gg2-mini_2024.09-b/taxonomy.tsv');
    expect(text).toContain('read.delim(');
    expect(text).toContain('pd.read_csv(');
  });
  it('leaves the legacy id out for a study minted past the reserved range', () => {
    expect(readme(summary({ legacyId: null }))).not.toContain('Legacy');
  });
  it('says where the BIOM is missing and why', () => {
    const t = summary().tables[0];
    expect(readme(summary({ tables: [{ ...t, biomError: 'offline' }] }))).toContain('the BIOM could not be written here (offline)');
  });
});

describe('provenance.json', () => {
  it('holds runs, tables and versions with no idx key', () => {
    const doc = JSON.parse(provenance(summary()));
    expect(doc.study).toEqual({ id: 'QS1083', legacy_qiita_id: 15663, title: 'IBD CCFA' });
    expect(doc.feature_tables[0].filtered[0]).toEqual({
      reference: { name: 'gg2-mini', version: '2024.09-b' },
      folder: 'feature_tables/amplicon_trim150/gg2-mini_2024.09-b',
      asvs: 4021,
      asvs_matched: 1312,
      reads_retained: 0.8214
    });
    expect(doc.feature_tables[0].filtered[1].folder).toBeNull();
    expect(doc.feature_tables[0].parameters).toEqual({ trim: 150, orient_primer: false, sortmerna_reference: { name: 'silva-88-otus', version: '1' } });
    expect(JSON.stringify(doc)).not.toMatch(/_idx/);
  });
  it('refuses to write an idx key', () => {
    expect(() => assertNoIdxKeys({ a: [{ sequenced_pool_idx: 1 }] })).toThrow(/\$\.a\[0\]\.sequenced_pool_idx/);
    const t = summary().tables[0];
    expect(() => provenance(summary({ tables: [{ ...t, filtered: [{ ...t.filtered[0], reference: { name: 'x', version: '1', reference_idx: 3 } as never }] }] }))).toThrow();
  });
});
