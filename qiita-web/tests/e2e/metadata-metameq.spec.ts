// Add samples checked by the real metameq (in Pyodide, from the on-disk cache): a mixed
// sheet of human stool and sterile water blanks, its findings fixed in place and checked
// again, and metameq's own defaults filled in.

import { expect, type Page } from '@playwright/test';
import type { FakeApi } from './api';
import { BLANK, humans, tsv, type Row } from './data/metadata';
import { stubStudy } from './data/studies';
import { biosampleField, globalField } from './data/workflows';
import { cell, test, typeInto } from './fixtures';
import { cachePyodide } from './pyodide';
import { runCheck } from './metameq';

test.setTimeout(240_000);
/** Booting Pyodide and installing metameq, on a cold cache. */
const FIRST_CHECK = 200_000;
/** A check once metameq is installed. */
const RECHECK = 60_000;

async function loadSheet(page: Page, api: FakeApi, rows: Row[]) {
  await cachePyodide(page);
  stubStudy(api);
  api.reply('get', '/api/v1/study/{study_idx}/biosample-field', [biosampleField()]);
  api.reply('get', '/api/v1/biosample-global-field', [globalField()]);
  await page.goto('/studies/QS7');
  await page.getByRole('button', { name: 'Add samples' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add samples' });
  await dialog.locator('input[type=file]').first().setInputFiles({ name: 'plate1.tsv', mimeType: 'text/tab-separated-values', buffer: Buffer.from(tsv(rows)) });
  await runCheck(dialog);
  const list = page.locator('section[aria-label="Things to fix"]');
  await expect(list).toBeVisible({ timeout: FIRST_CHECK });
  return { dialog, list };
}

/** A finding's group in the list, by its column and the start of its message. */
const group = (list: ReturnType<Page['locator']>, column: string, message: string) =>
  list.locator('li', { has: list.page().locator('span.font-mono', { hasText: column }) }).filter({ hasText: message });

const MIXED = [...humans(2, { collection_timestamp: 'yesterday' }), { sample_name: 'BLANK.1', ...BLANK }];

test('a mixed stool-and-blank sheet: a bad date is flagged on the human rows, fixed, and checked again', async ({ page, api }) => {
  const { dialog, list } = await loadSheet(page, api, MIXED);
  const bad = group(list, 'collection_timestamp', "'yesterday' is not a date");
  await expect(bad).toBeVisible();
  await expect(bad.getByRole('button', { name: 'gut.1' })).toBeVisible();
  await expect(bad.getByRole('button', { name: 'BLANK.1' })).toHaveCount(0);

  await typeInto(page, 'collection_timestamp', 0, '2026-01-04');
  await typeInto(page, 'collection_timestamp', 1, '2026-01-04 09:30');
  await expect(dialog.getByText('2 changed')).toBeVisible();
  await expect(bad).toHaveCount(0, { timeout: RECHECK });
  await expect(await cell(page, 'collection_timestamp', 1)).not.toHaveClass(/\bbg-red-50\b/);
});

test('"NA" typed where a number belongs is flagged, not passed through', async ({ page, api }) => {
  const { list } = await loadSheet(page, api, humans(2, { host_age: 'NA' }));
  await expect(group(list, 'host_age', "'NA'")).toBeVisible({ timeout: 5_000 });
});

test('an empty required cell is called empty, not "\'\' is not a number"', async ({ page, api }) => {
  // The blank's latitude is empty: the human rows give the sheet the column.
  const { list } = await loadSheet(page, api, MIXED.map((r) => ({ ...r, collection_timestamp: '2026-01-04' })));
  await expect(group(list, 'latitude', 'empty')).toBeVisible();
  await expect(list.getByText("'' is not a number", { exact: false })).toHaveCount(0, { timeout: 5_000 });
});

test("filling metameq's defaults leaves nothing metameq then rejects", async ({ page, api }) => {
  const { dialog } = await loadSheet(page, api, MIXED.map((r) => ({ ...r, collection_timestamp: '2026-01-04' })));
  await dialog.getByRole('button', { name: /^Fill \d+ defaults$/ }).click();
  await expect(dialog.getByText(/\d+ changed/)).toBeVisible();
  await expect(page.getByRole('status').getByText('Nothing to fix')).toBeVisible({ timeout: RECHECK });
});

test('a repeated sample name is caught by the check', async ({ page, api }) => {
  const { list } = await loadSheet(page, api, [...humans(2), humans(1)[0]]);
  await expect(list.getByText(/gut\.1.*(more than once|repeated|duplicate|unique)/i)).toBeVisible({ timeout: 5_000 });
});

test('a repeated sample name still lets metameq check the other findings', async ({ page, api }) => {
  const { list } = await loadSheet(page, api, [...humans(2, { host_age: 'NA' }), humans(1, { host_age: 'NA' })[0]]);
  await expect(group(list, 'host_age', "'NA'")).toBeVisible({ timeout: RECHECK });
  await expect(list.getByText(/Couldn't validate/)).toHaveCount(0);
});
