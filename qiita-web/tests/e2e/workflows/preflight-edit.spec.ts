// The preflight tool writes only locally: open a .db, change it with SQL, export it.
// What reaches the user is the exported file, so these read the download's bytes back.

import { expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { whoami } from '../data/admin';
import { preflightDb, rowsOf } from '../data/workflows';
import { test } from '../fixtures';

async function open(page: Page) {
  await page.goto('/preflight');
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'run1.preflight.db', mimeType: 'application/x-sqlite3', buffer: await preflightDb() });
  await expect(page.getByText('schema v3 · 2 tables · 0 views')).toBeVisible();
}

async function runSql(page: Page, sql: string) {
  await page.getByRole('textbox', { name: 'SQL query' }).fill(sql);
  await page.getByRole('button', { name: /^Run/ }).click();
}

async function exported(page: Page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export .db' }).click()]);
  return { name: download.suggestedFilename(), bytes: await readFile(await download.path()) };
}

test.beforeEach(async ({ api }) => {
  api.reply('get', '/api/v1/auth/whoami', whoami('wet_lab_admin'));
});

test('an edited cell is in the exported file, which is named as edited', async ({ page, api }) => {
  await open(page);
  await runSql(page, "UPDATE sample SET run_id = NULL WHERE sample_name = 'S2';");
  await expect(page.getByText('1 row(s) changed')).toBeVisible();
  await expect(page.getByText('edited', { exact: true })).toBeVisible();

  const file = await exported(page);
  expect(file.name).toBe('run1.preflight.edited.db');
  expect(await rowsOf(file.bytes, 'SELECT sample_name, run_id FROM sample ORDER BY sample_name')).toEqual([
    { sample_name: 'S1', run_id: 'RUN-EDIT-1' },
    { sample_name: 'S2', run_id: null }
  ]);
  expect(api.calls.filter((c) => !c.endsWith('/auth/whoami'))).toEqual([]);
});

test('an unedited export keeps the name and every row', async ({ page }) => {
  await open(page);
  await runSql(page, 'SELECT * FROM sample;');
  await expect(page.getByText('2 row(s)')).toBeVisible();
  const file = await exported(page);
  expect(file.name).toBe('run1.preflight.db');
  expect(await rowsOf(file.bytes, 'SELECT count(*) AS n FROM sample')).toEqual([{ n: 2 }]);
  expect(await rowsOf(file.bytes, 'PRAGMA user_version')).toEqual([{ user_version: 3 }]);
});

test('an added row and its foreign key survive the export', async ({ page }) => {
  await open(page);
  await runSql(page, "INSERT INTO sample VALUES ('S3 \"quoted\" ü', 'RUN-EDIT-1');");
  await expect(page.getByText('1 row(s) changed')).toBeVisible();
  const file = await exported(page);
  expect(await rowsOf(file.bytes, "SELECT run_id FROM sample WHERE sample_name = 'S3 \"quoted\" ü'")).toEqual([
    { run_id: 'RUN-EDIT-1' }
  ]);
});

test('a statement that fails leaves the file unedited and says why', async ({ page }) => {
  await open(page);
  await runSql(page, 'UPDATE nosuchtable SET x = 1;');
  await expect(page.getByRole('alert')).toContainText('no such table: nosuchtable');
  await expect(page.getByText('edited', { exact: true })).toHaveCount(0);
  const file = await exported(page);
  expect(file.name).toBe('run1.preflight.db');
  expect(await rowsOf(file.bytes, 'SELECT count(*) AS n FROM sample WHERE run_id IS NULL')).toEqual([{ n: 0 }]);
});
