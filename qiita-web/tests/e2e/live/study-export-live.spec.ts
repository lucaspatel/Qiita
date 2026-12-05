// Live checks of the study export against a local stack (see metadata-live.spec.ts):
// QS1083 (192 samples, an amplicon table of 173 × 4021, with its gg2-mini view saved)
// and QS1. Skipped unless QIITA_LIVE=1. Nothing here writes: any write the page tries
// fails the test. Each zip is saved to QIITA_LIVE_EXPORT_DIR, when set, with a
// screenshot of the export in progress.
//
//   QIITA_LIVE=1 QIITA_LIVE_EXPORT_DIR=… npx playwright test tests/e2e/live/study-export-live.spec.ts
//
// The token is QIITA_TOKEN, else the file QIITA_LIVE_TOKEN_FILE names (default
// ~/.qiita-local/v2/secrets/admin.token).

import { strFromU8, unzipSync } from 'fflate';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

test.skip(!process.env.QIITA_LIVE, 'needs the local stack (QIITA_LIVE=1)');
test.use({ baseURL: process.env.QIITA_LIVE_WEB ?? 'http://127.0.0.1:5180', viewport: { width: 1440, height: 1000 } });
test.setTimeout(600_000);

const OUT = process.env.QIITA_LIVE_EXPORT_DIR;
const GG2 = { name: 'gg2-mini', version: '2024.09-b' };

async function signIn(page: Page, views: Record<string, unknown[]> = {}) {
  const token =
    process.env.QIITA_TOKEN ??
    readFileSync(process.env.QIITA_LIVE_TOKEN_FILE ?? join(homedir(), '.qiita-local/v2/secrets/admin.token'), 'utf8').trim();
  await page.addInitScript(
    ([t, v]) => {
      for (const k of ['qiita_token', 'qiita_token:custom']) localStorage.setItem(k, t as string);
      const envs = Object.keys(localStorage).filter((k) => k.startsWith('qiita_token:')).map((k) => k.slice('qiita_token:'.length));
      for (const [key, list] of Object.entries(v as Record<string, unknown[]>))
        for (const env of envs) localStorage.setItem(`${key}:${env}`, JSON.stringify(list));
    },
    [token, views] as const
  );
  const writes: string[] = [];
  await page.route('**/_env/**', (route) => {
    const m = route.request().method();
    // POST is also how the page reads (lookups, feature tables); these are its writes.
    const write = m === 'PATCH' || m === 'PUT' || m === 'DELETE' || (m === 'POST' && /\/(biosample(-field|\/bulk)?|work-ticket|exported-identifier.*)$/.test(route.request().url()));
    if (!write) return route.fallback();
    writes.push(`${m} ${route.request().url()}`);
    return route.abort();
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => !/ResizeObserver loop/.test(e.message) && errors.push(e.message));
  return { writes, errors };
}

async function exportStudy(page: Page, study: string) {
  await page.goto(`/studies/${study}`);
  const button = page.getByRole('button', { name: 'Export', exact: true });
  await expect(button).toBeVisible({ timeout: 60_000 });
  const downloading = page.waitForEvent('download', { timeout: 540_000 });
  await button.click();
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
  if (OUT) {
    await expect(page.getByRole('progressbar', { name: /Feature table|Table|Sequenced samples/ })).toBeVisible({ timeout: 120_000 });
    await page.screenshot({ path: join(OUT, `${study}-progress.png`) });
  }
  const download = await downloading;
  if (OUT) {
    await download.saveAs(join(OUT, download.suggestedFilename()));
    await page.screenshot({ path: join(OUT, `${study}-done.png`) });
  }
  const files = unzipSync(new Uint8Array(readFileSync((await download.path())!)));
  return { name: download.suggestedFilename(), files, text: (p: string) => strFromU8(files[p]) };
}

const rows = (s: string) => s.replace(/\n$/, '').split('\n').map((l) => l.split('\t'));

test('QS1083: metadata, the 173-sample table with its gg2-mini taxonomy, README', async ({ page }) => {
  const { writes, errors } = await signIn(page, {
    'qiita-web:table-views:15663:short_read_amplicon': [{ from: 'table:amplicon:orient_primer=false,trim=150', taxonomy: GG2 }]
  });
  const { name, files, text } = await exportStudy(page, 'QS1083');
  expect(name).toMatch(/^QS1083_ibd-ccfa_\d{8}\.zip$/);
  const t = 'feature_tables/amplicon_trim150';
  expect(Object.keys(files)).toEqual(
    expect.arrayContaining([
      'README.md',
      'provenance.json',
      'metadata/sample_metadata.tsv',
      'metadata/prep_metadata.tsv',
      `${t}/feature-table.biom`,
      `${t}/feature-table.tsv`,
      `${t}/sample-metadata.tsv`,
      `${t}/dna-sequences.fasta`,
      `${t}/taxonomy_gg2-mini_2024.09-b.tsv`,
      `${t}/left_out.tsv`
    ])
  );
  expect(rows(text('metadata/sample_metadata.tsv'))).toHaveLength(193);
  const table = rows(text(`${t}/feature-table.tsv`));
  expect(table[0]).toHaveLength(174);
  // ~4021 features; the README states the count the table has.
  expect(table.length).toBeGreaterThan(4000);
  const readme = text('README.md');
  expect(readme).toContain('Legacy Qiita study id: 15663');
  expect(readme).toContain(`173 samples (173 biosamples) × ${(table.length - 1).toLocaleString('en-US')} features`);
  for (const [path, bytes] of Object.entries(files)) if (!path.endsWith('.biom')) expect(strFromU8(bytes), path).not.toMatch(/_idx/);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test('QS1: a public study sequenced in several pools', async ({ page }) => {
  const { writes, errors } = await signIn(page);
  const { name, files, text } = await exportStudy(page, 'QS1');
  expect(name).toMatch(/^QS1_16s-amplicon-sequence-analysis_\d{8}\.zip$/);
  expect(Object.keys(files)).toEqual(expect.arrayContaining(['README.md', 'metadata/sample_metadata.tsv', 'metadata/prep_metadata.tsv']));
  const preps = rows(text('metadata/prep_metadata.tsv'));
  expect(new Set(preps.slice(1).map((r) => r[0])).size).toBe(preps.length - 1);
  expect(text('README.md')).not.toContain('Legacy');
  for (const [path, bytes] of Object.entries(files)) if (!path.endsWith('.biom')) expect(strFromU8(bytes), path).not.toMatch(/_idx/);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});
