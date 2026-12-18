import { expect, type Page } from '@playwright/test';
import type { FakeApi } from '../api';
import initSqlJs from 'sql.js';
import { expectAccessible, expectFitsViewport, expectTapTargets } from '../checks';
import { whoami } from '../data/admin';
import { test } from '../fixtures';
import { cachePyodide } from '../pyodide';
import { smokePage } from '../smoke';

const roleNotice = /requires the wet_lab_admin role or higher/;

/** A tiny two-table preflight, built here so no real run's data is involved. */
async function preflightBytes(): Promise<Buffer> {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run(`
    PRAGMA user_version = 3;
    CREATE TABLE processing_run (run_id TEXT PRIMARY KEY, instrument TEXT);
    CREATE TABLE sample (sample_name TEXT PRIMARY KEY, run_id TEXT REFERENCES processing_run(run_id));
    INSERT INTO processing_run VALUES ('RUN-SMOKE-1', 'MiSeq');
    INSERT INTO sample VALUES ('S1', 'RUN-SMOKE-1'), ('S2', 'RUN-SMOKE-1');
  `);
  const out = Buffer.from(db.export());
  db.close();
  return out;
}

// The page reads nothing but whoami (the file is opened locally), so there is no failed
// read; and a signed-out visitor gets the role notice rather than a login prompt.
smokePage('preflight', {
  path: '/preflight',
  failed: false,
  signedOut: async (page) => {
    await expect(page.getByText(roleNotice)).toBeVisible();
  },
  loaded: {
    setup: (api) => api.reply('get', '/api/v1/auth/whoami', whoami('wet_lab_admin')),
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Preflight tool' })).toBeVisible();
      await expect(page.getByRole('button', { name: /Drop metadata and pre-prep files/ })).toBeVisible();
    }
  }
});

test.describe('preflight, other states', () => {
  test('a plain user gets the role notice', async ({ page, api }, info) => {
    api.reply('get', '/api/v1/auth/whoami', whoami('user'));
    await page.goto('/preflight');
    await expect(page.getByText(roleNotice)).toBeVisible();
    await expect(page.getByRole('button', { name: /Drop metadata and pre-prep files/ })).toHaveCount(0);
    await expectFitsViewport(page);
    await expectAccessible(page);
    if (info.project.use.isMobile) await expectTapTargets(page);
  });

  const openDb = async (page: Page, api: FakeApi) => {
    api.reply('get', '/api/v1/auth/whoami', whoami('wet_lab_admin'));
    await page.goto('/preflight');
    await page.getByRole('button', { name: 'Explore' }).click();
    await page.locator('input[type=file]').setInputFiles({ name: 'smoke.preflight.db', mimeType: 'application/x-sqlite3', buffer: await preflightBytes() });
    await expect(page.getByText('schema v3 · 2 tables · 0 views')).toBeVisible();
    await page.getByRole('button', { name: /^Run/ }).click();
    await expect(page.getByText('RUN-SMOKE-1')).toBeVisible();
  };

  test('an opened .db shows its tables, query results and schema, within the screen', async ({ page, api }, info) => {
    await openDb(page, api);
    await expectFitsViewport(page);
    if (info.project.use.isMobile) await expectTapTargets(page);
    await page.getByRole('button', { name: 'Schema' }).click();
    await expect(page.locator('.svelte-flow')).toBeVisible();
    await expectFitsViewport(page);
    await expectAccessible(page);
  });

  test('the query results are accessible', async ({ page, api }) => {
    await openDb(page, api);
    await expectAccessible(page);
  });

  // A classic study's metadata and pre-prep, fixed together in the browser's Pyodide.
  const tsv = (rows: string[][]) => Buffer.from(rows.map((r) => r.join('\t')).join('\n') + '\n');
  const classicFiles = [
    {
      name: '12345_20260101-120000.txt',
      mimeType: 'text/plain',
      buffer: tsv([
        ['sample_name', 'qiita_study_id', 'sample_type', 'tube_id'],
        ['12345.s1', '12345', 'stool', '12345'],
        ['12345.ctl1', '12345', 'control blank', '']
      ])
    },
    {
      name: 'plate_1.txt',
      mimeType: 'text/plain',
      buffer: tsv([
        ['sample_name', 'barcode', 'project_name', 'TubeCode', 'control_description'],
        ['s1', 'AAAA', 'Study_12345', '0000012345', ''],
        ['ctl1', 'CCCC', 'Study_12345', '0000099999', ''],
        ['s9', 'GGGG', 'Study_12345', '0000012399', '']
      ])
    }
  ];

  test('Convert fixes a classic study\'s files and offers the zip', async ({ page, api }) => {
    test.skip(test.info().project.name !== 'chromium', 'Pyodide runs once, on desktop');
    test.setTimeout(240_000);
    await cachePyodide(page);
    api.reply('get', '/api/v1/auth/whoami', whoami('wet_lab_admin'));
    await page.goto('/preflight');
    await page.locator('input[type=file]').setInputFiles(classicFiles);
    await expect(page.getByRole('button', { name: 'Download zip' })).toBeVisible({ timeout: 200_000 });
    // The verdict: changes made, and rows that need a look.
    await expect(page.locator('dd')).toHaveText(['2', '2']);
    await expect(page.getByText('leading zeros restored')).toBeVisible();
    await expect(page.getByText('not in the metadata given (study 12345)')).toBeVisible();
    await expect(page.getByText('1 pre-prep', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Completeness' })).toBeVisible();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download zip' }).click();
    expect((await download).suggestedFilename()).toBe('12345-fixed.zip');
    await expectAccessible(page);

    // A file that is not a sheet is named in the error.
    await page.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('just words\n') });
    await expect(page.getByText('notes.txt: not a tab-separated sheet with a header and rows')).toBeVisible({ timeout: 60_000 });
  });
});
