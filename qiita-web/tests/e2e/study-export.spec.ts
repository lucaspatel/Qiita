// The study's Export button: the zip it saves holds the study's metadata, its feature
// table (BIOM, TSV, sequences), that table filtered by every taxonomy reference the
// server serves (BIOM with lineage, taxonomy.tsv), and a README,
// keyed by public handles only. The table answer is an Arrow stream, so it is routed
// here rather than through the JSON FakeApi. Writing the BIOM boots DuckDB-Wasm and
// downloads miint, so the first export takes a while.

import { strFromU8, unzipSync } from 'fflate';
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { featureTableAnswer } from '../../src/lib/featureTable.fixture';
import { reference } from './data';
import { stubStudy } from './data/studies';
import { expect, test } from './fixtures';

test.setTimeout(180_000);

const RUN = (processing_idx: number, trim: number) => ({
  processing_idx,
  workflow: 'amplicon',
  version: '1.1.0',
  params: { trim, orient_primer: false, workflow: 'amplicon', version: '1.1.0' },
  created_at: '2026-11-20T12:00:00Z',
  status: 'active' as const,
  samples_completed: 2,
  samples_pending: 0,
  samples_no_data: 0,
  samples_invalidated: 0
});

type Taxonomy = { name: string; version: string } | null;

// gg2-mini classifies QF9 only; silva both features; `broken` answers 500.
function answer(taxonomy: Taxonomy) {
  const ranks = { domain: 'd__Bacteria', genus: 'g__Bacteroides' };
  return featureTableAnswer(
    {
      parameters: { trim: 150, orient_primer: false, version: '1.1.0' },
      taxonomy,
      samples: [
        { export_id: 'QM41', biosample: 'QB1' },
        { export_id: 'QM42', biosample: 'QB2' }
      ]
    },
    [
      { sample: 'QM41', feature: 'QF9', value: 12, sequence: 'ACGTACGT', md5: 'a', ranks },
      { sample: 'QM42', feature: 'QF9', value: 3, sequence: 'ACGTACGT', md5: 'a', ranks },
      { sample: 'QM42', feature: 'QF10', value: 8, sequence: 'GGGTTTAA', md5: 'b', ranks: taxonomy?.name === 'silva' ? { domain: 'd__Archaea' } : {} }
    ]
  );
}

async function stub(page: Page, api: Parameters<typeof stubStudy>[0], { delay = 0 } = {}) {
  stubStudy(api);
  api.reply('get', '/api/v1/processing', { processing: [RUN(1, 150), RUN(2, 100)], count: 2 });
  // None of these has been classified in this browser; the export reads each anyway.
  api.reply('get', '/api/v1/reference', [
    reference({ reference_idx: 1, name: 'gg2-mini', version: '2024.09-b' }),
    reference({ reference_idx: 2, name: 'silva', version: '1' }),
    reference({ reference_idx: 3, name: 'broken', version: '1' }),
    reference({ reference_idx: 4, name: 'grch38', version: '1', is_host: true })
  ]);
  await page.route(/\/feature-table$/, async (route) => {
    const body = route.request().postDataJSON() as { parameters: { trim: number }; taxonomy: Taxonomy };
    if (delay) await new Promise((r) => setTimeout(r, delay));
    if (body.parameters.trim === 100) return route.fulfill({ status: 403, json: { detail: 'not a reader of that run' } });
    if (body.taxonomy?.name === 'broken') return route.fulfill({ status: 500, json: { detail: 'boom' } });
    return route.fulfill({ body: Buffer.from(answer(body.taxonomy)), contentType: 'application/vnd.apache.arrow.stream' });
  });
}

const ymd = (d = new Date()) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
const tsvRows = (s: string) => s.replace(/\n$/, '').split('\n').map((l) => l.split('\t'));

test('Export saves the study as a zip of metadata, its table, the table filtered by each reference and a README', async ({ page, api }) => {
  await stub(page, api);
  await page.goto('/studies/QS7');
  await expect(page.getByRole('heading', { name: 'Gut microbiome over time' })).toBeVisible();
  const downloading = page.waitForEvent('download', { timeout: 150_000 });
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(`QS7_gut-microbiome-over-time_${ymd()}.zip`);
  const files = unzipSync(new Uint8Array(readFileSync((await download.path())!)));
  const text = (p: string) => strFromU8(files[p]);
  const t = 'feature_tables/amplicon_trim150';

  expect(Object.keys(files).sort()).toEqual([
    'README.md',
    `${t}/dna-sequences.fasta`,
    `${t}/feature-table.biom`,
    `${t}/feature-table.tsv`,
    `${t}/gg2-mini_2024.09-b/feature-table.biom`,
    `${t}/gg2-mini_2024.09-b/taxonomy.tsv`,
    `${t}/sample-metadata.tsv`,
    `${t}/silva_1/feature-table.biom`,
    `${t}/silva_1/taxonomy.tsv`,
    'metadata/prep_metadata.tsv',
    'metadata/sample_metadata.tsv',
    'provenance.json'
  ]);
  // HDF5's signature: a real BIOM, written by miint.
  expect([...files[`${t}/feature-table.biom`].slice(0, 4)]).toEqual([0x89, 0x48, 0x44, 0x46]);
  expect(tsvRows(text(`${t}/feature-table.tsv`))).toEqual([
    ['#OTU ID', 'QM41', 'QM42'],
    ['QF9', '12', '3'],
    ['QF10', '0', '8']
  ]);
  expect(text(`${t}/gg2-mini_2024.09-b/taxonomy.tsv`)).toBe('Feature ID\tTaxon\nQF9\td__Bacteria;g__Bacteroides\n');
  const gg2 = JSON.parse(text(`${t}/gg2-mini_2024.09-b/feature-table.biom`));
  expect(gg2.rows).toEqual([{ id: 'QF9', metadata: { taxonomy: ['d__Bacteria', 'g__Bacteroides'] } }]);
  expect(gg2.shape).toEqual([1, 2]);
  expect(JSON.parse(text(`${t}/silva_1/feature-table.biom`)).shape).toEqual([2, 2]);
  expect(text(`${t}/dna-sequences.fasta`)).toBe('>QF9\nACGTACGT\n>QF10\nGGGTTTAA\n');
  const meta = tsvRows(text(`${t}/sample-metadata.tsv`));
  expect(meta.slice(1).map((r) => r.slice(0, 2))).toEqual([
    ['QM41', 'QB1'],
    ['QM42', 'QB2']
  ]);
  expect(meta[0]).toEqual(expect.arrayContaining(['host_common_name', 'diet']));
  const samples = tsvRows(text('metadata/sample_metadata.tsv'));
  expect(samples.slice(1).map((r) => r[0])).toEqual(['QB1', 'QB2']);

  const readme = text('README.md');
  expect(readme).toContain('# Gut microbiome over time');
  expect(readme).toContain('Qiita study: **QS7**');
  // QS7 sits in the legacy range (study_idx 7), so its old id is quoted.
  expect(readme).toContain('Legacy Qiita study id: 7');
  expect(readme).toContain('- amplicon:orient_primer=false,trim=100: HTTP 403: not a reader of that run');
  expect(readme).toContain('2 samples (2 biosamples) × 2 features');
  expect(readme).toContain('| gg2-mini 2024.09-b | 2 | 1 | 65.2% |');
  expect(readme).toContain('| silva 1 | 2 | 2 | 100.0% |');
  expect(readme).toContain('Not filtered by broken 1: HTTP 500: boom.');
  expect(readme).not.toContain('grch38');
  for (const [path, bytes] of Object.entries(files)) if (!path.endsWith('.biom')) expect(strFromU8(bytes), path).not.toMatch(/_idx/);
});

test('Cancel stops the export and saves nothing', async ({ page, api }) => {
  await stub(page, api, { delay: 3_000 });
  let saved = false;
  page.on('download', () => (saved = true));
  await page.goto('/studies/QS7');
  await expect(page.getByRole('heading', { name: 'Gut microbiome over time' })).toBeVisible();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByRole('progressbar', { name: /^Feature table 1\/2/ })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
  await page.waitForTimeout(4_000);
  expect(saved).toBe(false);
});
