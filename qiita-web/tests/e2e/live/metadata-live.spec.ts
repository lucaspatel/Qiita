// Live checks of the metadata-fixing flow against a local stack, the real control plane
// and the real metameq: the vite dev server on :5180 proxying a control plane on :8180,
// seeded with QS1083 (IBD CCFA, 192 samples, 81+ metadata fields) and the messy "Seed:" studies
// (scripts/seed_messy_studies.py). Skipped unless QIITA_LIVE=1. Nothing here writes: an
// edit is made, checked and undone, never saved, and any write the page tries fails the test.
//
//   QIITA_LIVE=1 npx playwright test tests/e2e/live
//
// The token is the local admin's, read from QIITA_LIVE_TOKEN_FILE (default
// ~/.qiita-local/v2/secrets/admin.token).

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { runCheck } from '../metameq';
import { cachePyodide } from '../pyodide';

test.skip(!process.env.QIITA_LIVE, 'needs the local stack (QIITA_LIVE=1)');
test.use({ baseURL: process.env.QIITA_LIVE_WEB ?? 'http://127.0.0.1:5180' });
test.setTimeout(300_000);

const FIRST_CHECK = 240_000;

async function signIn(page: Page) {
  const token = readFileSync(process.env.QIITA_LIVE_TOKEN_FILE ?? join(homedir(), '.qiita-local/v2/secrets/admin.token'), 'utf8').trim();
  await page.addInitScript((t) => {
    for (const k of ['qiita_token', 'qiita_token:custom']) localStorage.setItem(k, t);
  }, token);
  await cachePyodide(page);
  const writes: string[] = [];
  await page.route('**/_env/**', (route) => {
    const m = route.request().method();
    // POST is also how the page queries (lookups, feature tables); only these write metadata.
    const write = m === 'PATCH' || m === 'PUT' || m === 'DELETE' || (m === 'POST' && /\/biosample(-field|\/bulk)?$/.test(route.request().url()));
    if (!write) return route.fallback();
    writes.push(`${m} ${route.request().url()}`);
    return route.abort();
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => !/ResizeObserver loop/.test(e.message) && errors.push(e.message));
  return { writes, errors };
}

async function openSamples(page: Page, study: string) {
  await page.goto(`/studies/${study}`);
  const list = page.locator('section[aria-label="Things to fix"]');
  // The study loads for a while; a click before the tab is ready is lost, so click until the grid shows.
  await expect(async () => {
    await page.getByRole('button', { name: /^Samples \(\d+\)/ }).click();
    await expect(page.locator('[role=grid]')).toBeVisible({ timeout: 10_000 });
  }).toPass({ timeout: 120_000 });
  await runCheck(page);
  await expect(list).toBeVisible({ timeout: FIRST_CHECK });
  return list;
}

test('QS1083: every sample and field loads, and the check names what it checked against', async ({ page }) => {
  const { writes, errors } = await signIn(page);
  const list = await openSamples(page, 'QS1083');
  const size = await page.getByText(/^\d+ × \d+$/).first().textContent();
  const [rows, cols] = size!.split('×').map((n) => Number(n.trim()));
  expect(rows).toBe(192);
  // Its metadata fields, plus the pinned name column.
  expect(cols).toBeGreaterThanOrEqual(82);
  const validator = page.getByRole('group', { name: 'Validator' });
  await expect(validator.getByRole('combobox', { name: 'Host' })).toBeVisible();
  await expect(validator.getByRole('combobox', { name: 'Sample type' })).toBeVisible();
  await expect(list.locator('h3')).toHaveText(/things? to fix|Nothing to fix/);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test('Seed: Human gut cohort — a flagged cell, edited, clears on the next check; Undo puts it back', async ({ page }) => {
  const { writes, errors } = await signIn(page);
  const list = await openSamples(page, 'QS522');
  const flagged = page.locator('[role=grid] tbody td.bg-red-50').first();
  await expect(flagged).toBeVisible();
  const column = (await flagged.getAttribute('data-col'))!;
  const message = (await flagged.getAttribute('title'))!;
  const before = (await flagged.textContent())!.trim();
  const groupOf = list.locator('li').filter({ hasText: message.split(';')[0] });
  const n = Number(await groupOf.first().locator('span.tabular-nums').textContent().catch(() => '1')) || 1;

  await flagged.click();
  await page.keyboard.press('F2');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('not provided');
  await page.keyboard.press('Enter');
  await expect(page.getByText('1 changed')).toBeVisible();
  // The edited cell is no longer marked; the rest of its group stays.
  await expect(page.locator(`[role=grid] tbody td.bg-teal-50[data-col="${column}"]`)).toHaveCount(1);
  if (n > 1) await expect(groupOf.first()).toBeVisible({ timeout: 60_000 });

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText(/\d+ changed/)).toHaveCount(0);
  await expect(page.locator(`[role=grid] tbody td[data-col="${column}"]`).filter({ hasText: before }).first()).toBeVisible();
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test('Seed: Extraction batch 7 — a plate of controls is checked against a host and sample type', async ({ page }) => {
  const { writes, errors } = await signIn(page);
  const list = await openSamples(page, 'QS959');
  const validator = page.getByRole('group', { name: 'Validator' });
  const host = validator.getByRole('combobox', { name: 'Host' });
  await expect(host).toBeVisible();
  // Not left unpicked: a sheet of blanks still names what it is checked as.
  await expect(list.getByText(/^Not checked: pick a/)).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});
