// The whole export against a stubbed API: the zip it writes holds every file, and no
// internal idx from any answer reaches any of them. Each idx in the stubs is a number
// no public handle contains, so finding one anywhere in the zip is a leak.
import { unzipSync, strFromU8 } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult, Biosample } from '$lib/api';
import { parseFeatureTable, type FeatureTable } from '$lib/featureTable';
import { featureTableAnswer } from '$lib/featureTable.fixture';

const IDX = { study: 15663, pool: 770001, pool2: 770002, run: 880001, prep: 990001, bio: 660001, ss: 550001, proc: 440001, ticket: 330001, principal: 220001, protocol: 110001, ref: 120001 };

const field = (value: string) => ({ display_name: '', description: null, data_type: 'text' as const, value });
const biosample = (n: number, acc: string | null): Biosample =>
  ({
    biosample_idx: IDX.bio + n,
    export_entity_id: `QB${n}`,
    owner_idx: IDX.principal,
    biosample_accession: acc,
    ena_sample_accession: null,
    matrix_tube_id: null,
    created_by_idx: IDX.principal,
    global_metadata: { sample_name: field(`s${n}`) },
    local_metadata: { diet: field(n % 2 ? 'vegan' : 'omni') }
  }) as unknown as Biosample;

const ok = <T>(data: T): ApiResult<T> => ({ ok: true, status: 200, data });
const refused = { ok: false as const, status: 403, detail: 'not a reader' };

let tableAnswers: Record<string, ApiResult<FeatureTable>>;

vi.mock('$lib/miint/biom', () => ({ writeBiom: vi.fn(async () => new Uint8Array([0x89, 0x48, 0x44, 0x46])) }));
vi.mock('$lib/lineage/sources', () => ({
  studyTable: vi.fn(async (_qs: string, ref: { parameters: Record<string, unknown> }, taxonomy?: { name: string }) => {
    const key = `${ref.parameters.trim}${taxonomy ? `@${taxonomy.name}` : ''}`;
    return tableAnswers[key] ?? { ok: false, status: 404, detail: 'none' };
  })
}));
vi.mock('$lib/api', () => {
  const seq = (n: number, pool: number) => ({
    sequenced_sample_idx: IDX.ss + n,
    prep_sample_idx: IDX.prep + n,
    biosample_idx: IDX.bio + (n > 3 ? 2 : n),
    owner_idx: IDX.principal,
    prep_protocol_idx: IDX.protocol,
    sequenced_pool_idx: pool,
    sequenced_pool_item_id: String(n),
    ena_experiment_accession: null,
    ena_run_accession: n === 1 ? 'ERR42' : null,
    raw_read_count_r1r2: 1000 + n,
    biological_read_count_r1r2: null,
    quality_filtered_read_count_r1r2: null,
    spikein_read_count_r1r2: null,
    created_by_idx: IDX.principal,
    retired: false,
    global_metadata: { target_gene: field('16S') },
    local_metadata: {}
  });
  return {
    api: {
      studyPools: async () =>
        ok({ study_idx: IDX.study, sequenced_pool: [
          { sequenced_pool_idx: IDX.pool, sequencing_run_idx: IDX.run, instrument_model: 'MiSeq', sample_count: 3, created_at: '' },
          { sequenced_pool_idx: IDX.pool2, sequencing_run_idx: IDX.run, instrument_model: 'MiSeq', sample_count: 1, created_at: '' }
        ] }),
      sequencingRun: async () => ok({ sequencing_run_idx: IDX.run, instrument_run_id: '20261016_M0001', platform: 'illumina', instrument_model: 'MiSeq', created_by_idx: IDX.principal }),
      pool: async (_r: number, p: number) => (p === IDX.pool ? ok({ sequenced_pool_idx: p, run_preflight_filename: 'plate5_prep.tsv' }) : refused),
      tickets: async () => ok({ tickets: [{ work_ticket_idx: IDX.ticket, action_id: 'golay-demux', action_version: '1', state: 'completed', originator_principal_idx: IDX.principal }] }),
      references: async () =>
        ok([
          { reference_idx: IDX.ref, name: 'gg2-mini', version: '2024.09-b', kind: 'sequence_reference', status: 'active', is_host: false },
          { reference_idx: IDX.ref + 1, name: 'silva', version: '1', kind: 'sequence_reference', status: 'active', is_host: false },
          { reference_idx: IDX.ref + 2, name: 'broken', version: '1', kind: 'sequence_reference', status: 'active', is_host: false },
          { reference_idx: IDX.ref + 3, name: 'gg2-mini', version: '2024.09', kind: 'sequence_reference', status: 'failed', is_host: false },
          { reference_idx: IDX.ref + 4, name: 'grch38', version: '1', kind: 'sequence_reference', status: 'active', is_host: true }
        ]),
      prepProtocols: async () => ok([{ prep_protocol_idx: IDX.protocol, name: 'short_read_amplicon' }]),
      sequencedSampleIdxs: async () => ok({ idxs: [1, 2, 3, 4] }),
      studySequencedSample: async (_s: number, n: number) => ok(seq(n, n === 4 ? IDX.pool2 : IDX.pool)),
      processing: async () =>
        ok({
          processing: [
            { processing_idx: IDX.proc, workflow: 'amplicon', version: '1.1.0', status: 'active', params: { trim: 150, orient_primer: false, sortmerna_reference_idx: 1 } },
            { processing_idx: IDX.proc + 1, workflow: 'amplicon', version: '1.1.0', status: 'active', params: { trim: 100, orient_primer: false } },
            { processing_idx: IDX.proc + 2, workflow: 'amplicon', version: '1.0.0', status: 'active', params: { trim: 90, orient_primer: false } }
          ]
        })
    }
  };
});

const { buildStudyExport } = await import('./build');

const SAMPLES = [biosample(1, 'SAMEA1'), biosample(2, null), biosample(3, null)];
// Under gg2-mini QF1 matches; under silva QF1 and QF2 do (QF2's lineage is a domain).
const answer = (taxonomy: string | null) =>
  parseFeatureTable(
    featureTableAnswer(
      {
        parameters: { trim: 150, version: '1.1.0', orient_primer: false, sortmerna_reference: { name: 'silva', version: '1' } } as never,
        taxonomy: taxonomy ? { name: taxonomy, version: '1' } : null,
        samples: [
          { export_id: 'QM1', biosample: 'SAMEA1' },
          { export_id: 'QM2', biosample: 'QB2' },
          { export_id: 'QM4', biosample: 'QB2' }
        ]
      },
      [
        { sample: 'QM1', feature: 'QF1', value: 3, sequence: 'ACGT', md5: 'a', ranks: { domain: 'd__Bacteria' } },
        { sample: 'QM2', feature: 'QF2', value: 4, sequence: 'GGCC', md5: 'b', ranks: taxonomy === 'silva' ? { domain: 'd__Archaea' } : {} },
        { sample: 'QM4', feature: 'QF1', value: 1, sequence: 'ACGT', md5: 'a', ranks: { domain: 'd__Bacteria' } }
      ]
    )
  );

async function run() {
  const out = await buildStudyExport({
    studyIdx: IDX.study,
    record: { view: 'full', study_idx: IDX.study, export_entity_id: 'QS1083', title: 'IBD CCFA', owner_idx: IDX.principal, principal_investigator_idx: IDX.principal },
    samples: async () => SAMPLES,
    pi: null,
    signal: new AbortController().signal,
    now: new Date(2026, 11, 5)
  });
  const files = unzipSync(new Uint8Array(await out.blob.arrayBuffer()));
  return { out, files, text: (p: string) => strFromU8(files[p]) };
}

beforeEach(() => {
  tableAnswers = {
    '150': ok(answer(null)),
    '150@gg2-mini': ok(answer('gg2-mini')),
    '150@silva': ok(answer('silva')),
    '150@broken': { ok: false, status: 500, detail: 'boom' },
    '100': refused
  };
});

describe('buildStudyExport', () => {
  it('writes every file under its documented path and names the zip', async () => {
    const { out, files } = await run();
    expect(out.name).toBe('QS1083_ibd-ccfa_20261205.zip');
    expect(Object.keys(files).sort()).toEqual([
      'README.md',
      'feature_tables/amplicon_trim150/dna-sequences.fasta',
      'feature_tables/amplicon_trim150/feature-table.biom',
      'feature_tables/amplicon_trim150/feature-table.tsv',
      'feature_tables/amplicon_trim150/gg2-mini_2024.09-b/feature-table.biom',
      'feature_tables/amplicon_trim150/gg2-mini_2024.09-b/taxonomy.tsv',
      'feature_tables/amplicon_trim150/sample-metadata.tsv',
      'feature_tables/amplicon_trim150/silva_1/feature-table.biom',
      'feature_tables/amplicon_trim150/silva_1/taxonomy.tsv',
      'metadata/prep_metadata.tsv',
      'metadata/sample_metadata.tsv',
      'provenance.json'
    ]);
  });

  it('leaks no internal idx into any file', async () => {
    const { files } = await run();
    for (const [path, bytes] of Object.entries(files)) {
      if (path.endsWith('/amplicon_trim150/feature-table.biom')) continue;
      const text = strFromU8(bytes);
      expect(text, path).not.toMatch(/_idx/);
      for (const [name, idx] of Object.entries(IDX)) {
        for (const v of [idx, idx + 1, idx + 2, idx + 3, idx + 4]) expect(text.includes(String(v)) && name !== 'study', `${path}: ${name} ${v}`).toBe(false);
      }
    }
  });

  it('names a refused table in the README, skips a table not in the study silently, and states the legacy id', async () => {
    const { text, out } = await run();
    const md = text('README.md');
    expect(md).toContain('Legacy Qiita study id: 15663');
    expect(md).toContain('- amplicon:orient_primer=false,trim=100: HTTP 403: not a reader');
    expect(md).not.toContain('trim=90');
    expect(out.summary.skipped).toHaveLength(1);
  });

  it('keys preps by run accession, else biosample.run.item, with pools by name', async () => {
    const { text } = await run();
    const rows = text('metadata/prep_metadata.tsv').trimEnd().split('\n').map((l) => l.split('\t'));
    const col = (n: string) => rows[0].indexOf(n);
    expect(rows.slice(1).map((r) => r[0])).toEqual(['ERR42', 'QB2.20261016_M0001.2', 'QB3.20261016_M0001.3', 'QB2.20261016_M0001.4']);
    expect(rows.slice(1).map((r) => r[col('pool')])).toEqual(['plate5_prep.tsv', 'plate5_prep.tsv', 'plate5_prep.tsv', '20261016_M0001 pool 2']);
    expect(rows[1][col('prep_protocol')]).toBe('short_read_amplicon');
    expect(rows[1][col('target_gene')]).toBe('16S');
  });

  it('joins: the table’s sample-metadata covers its columns, the taxonomy its features', async () => {
    const { text } = await run();
    const p = 'feature_tables/amplicon_trim150';
    const header = text(`${p}/feature-table.tsv`).split('\n')[0].split('\t').slice(1);
    const meta = text(`${p}/sample-metadata.tsv`).trimEnd().split('\n').slice(1).map((l) => l.split('\t')[0]);
    expect(meta).toEqual(header);
    expect(text(`${p}/gg2-mini_2024.09-b/taxonomy.tsv`)).toBe('Feature ID\tTaxon\nQF1\td__Bacteria\n');
    const prov = JSON.parse(text('provenance.json'));
    expect(prov.sequencing_runs[0].pools.map((x: { name: string }) => x.name)).toEqual(['plate5_prep.tsv', '20261016_M0001 pool 2']);
    expect(prov.sequencing_runs[0].pools[0].tickets).toEqual({ 'golay-demux 1': { completed: 1 } });
  });

  it('filters the table by every classifying reference, whether or not this browser classified it', async () => {
    const { text, out } = await run();
    const p = 'feature_tables/amplicon_trim150';
    const gg2 = JSON.parse(text(`${p}/gg2-mini_2024.09-b/feature-table.biom`));
    expect(gg2.rows).toEqual([{ id: 'QF1', metadata: { taxonomy: ['d__Bacteria'] } }]);
    expect(gg2.columns.map((c: { id: string }) => c.id)).toEqual(['QM1', 'QM2', 'QM4']);
    expect(gg2.data).toEqual([
      [0, 0, 3],
      [0, 2, 1]
    ]);
    const silva = JSON.parse(text(`${p}/silva_1/feature-table.biom`));
    expect(silva.rows.map((r: { id: string }) => r.id)).toEqual(['QF1', 'QF2']);
    expect(text(`${p}/silva_1/taxonomy.tsv`)).toBe('Feature ID\tTaxon\nQF1\td__Bacteria\nQF2\td__Archaea\n');
    const t = out.summary.tables[0];
    expect(t.filtered.map(({ dir, asvs, matched, retained }) => [dir, asvs, matched, retained])).toEqual([
      ['gg2-mini_2024.09-b', 2, 1, 0.5],
      ['silva_1', 2, 2, 1]
    ]);
    expect(t.filterFailures).toEqual([{ reference: { name: 'broken', version: '1' }, detail: 'HTTP 500: boom' }]);
    const md = text('README.md');
    expect(md).toContain('| gg2-mini 2024.09-b | 2 | 1 | 50.0% |');
    expect(md).toContain('| silva 1 | 2 | 2 | 100.0% |');
    expect(md).toContain('Not filtered by broken 1: HTTP 500: boom.');
    expect(md).not.toMatch(/grch38|2024\.09[^-]/);
  });

  it('stops with an AbortError once cancelled', async () => {
    const ctl = new AbortController();
    ctl.abort();
    await expect(
      buildStudyExport({
        studyIdx: IDX.study,
        record: { export_entity_id: 'QS1083', title: 'x' },
        samples: async () => SAMPLES,
        pi: null,
        signal: ctl.signal
      })
    ).rejects.toThrow(/abort/i);
  });
});
