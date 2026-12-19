// A full lab template — hundreds of samples, about a hundred columns — stays usable:
// it loads, is checked, and an edit, a finding and a scroll each answer promptly.
// metameq here is the stand-in worker (tests/e2e/metameq.ts), so the times measured are
// the page's own.

import { expect, type Page } from '@playwright/test';
import { HUMAN_STOOL, wideSheet } from '../data/metadata';
import { idxs, stubStudy, studyBiosample } from '../data/studies';
import { biosampleField, globalField } from '../data/workflows';
import { cell, columnValues, test, typeInto } from '../fixtures';
import { fakeMetameq, runCheck } from '../metameq';

const ROWS = 400;
const COLUMNS = 100;
/** What an edit may take, typed to shown and checked; a person notices a lag past it. */
const PROMPT_MS = 1_500;

const findings = (page: Page) => page.locator('section[aria-label="Things to fix"]');

test(`a ${ROWS} × ${COLUMNS} sheet loads, is checked, and an edit far into it answers promptly`, async ({ page, api }) => {
  test.setTimeout(60_000);
  await fakeMetameq(page);
  stubStudy(api);
  api.reply('get', '/api/v1/study/{study_idx}/biosample-field', [biosampleField()]);
  api.reply('get', '/api/v1/biosample-global-field', [globalField()]);
  await page.goto('/studies/QS7');
  await page.getByRole('button', { name: 'Add samples' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add samples' });

  const started = Date.now();
  await dialog.locator('input[type=file]').first().setInputFiles({ name: 'big.tsv', mimeType: 'text/tab-separated-values', buffer: Buffer.from(wideSheet(ROWS, COLUMNS)) });
  await expect(dialog.getByText(`${ROWS} × ${COLUMNS}`, { exact: true })).toBeVisible();
  await runCheck(dialog);
  await expect(page.getByRole('status').getByText('Nothing to fix')).toBeVisible();
  expect(Date.now() - started, 'load and first check').toBeLessThan(10_000);
  // The grid renders only what is in view, however big the sheet.
  expect(await page.locator('[role=grid] tbody tr[data-index]').count()).toBeLessThan(100);

  const last = ROWS - 1;
  const t0 = Date.now();
  await typeInto(page, `measure_${COLUMNS - 8}`, last, 'oops');
  await typeInto(page, 'host_age', last, 'old');
  await expect(dialog.getByText('2 changed')).toBeVisible();
  await expect(findings(page).getByText("'old' is not a number", { exact: false })).toBeVisible();
  expect(Date.now() - t0, 'two edits at the far corner, shown and checked').toBeLessThan(2 * PROMPT_MS);

  // The finding's chip brings its cell back into view from the top of the sheet.
  await (await cell(page, 'host_age', 0)).click();
  await findings(page).getByRole('button', { name: `gut.${ROWS}` }).click();
  await expect(page.locator(`[role=grid] tbody tr[data-index="${last}"]`)).toBeInViewport();

  expect((await columnValues(page, 'host_age')).length).toBe(ROWS);
  // The finding must be fixed before the sheet uploads.
  await expect(dialog.getByRole('button', { name: `Upload ${ROWS} samples` })).toBeDisabled();
});

test(`a study of ${ROWS} stored samples opens on its Samples tab and saves an edit`, async ({ page, api }) => {
  test.setTimeout(60_000);
  await fakeMetameq(page);
  stubStudy(api);
  const extra = Object.fromEntries(Array.from({ length: COLUMNS - 8 }, (_, k) => [`measure_${k + 1}`, String(k)]));
  const bios = Array.from({ length: ROWS }, (_, i) => studyBiosample(i + 1, HUMAN_STOOL, extra));
  api.on('get', '/api/v1/study/{study_idx}/biosample/{biosample_idx}', ({ params }) => bios[Number(params.biosample_idx) - 1]);
  api.reply('get', '/api/v1/study/{study_idx}/biosample/list-idxs', idxs(bios.map((_, i) => i + 1)));
  const writes: unknown[] = [];
  api.on('patch', '/api/v1/study/{study_idx}/biosample/{biosample_idx}/metadata', (ctx) => (writes.push(ctx.body), { results: {} }));
  await page.goto('/studies/QS7');
  await page.getByRole('button', { name: /^Samples/ }).click();
  await runCheck(page);
  await expect(page.getByRole('status').getByText('Nothing to fix')).toBeVisible({ timeout: 30_000 });

  const t0 = Date.now();
  await typeInto(page, 'host_age', ROWS - 1, '35');
  await expect(page.getByText('1 changed')).toBeVisible();
  expect(Date.now() - t0, 'an edit at the bottom').toBeLessThan(PROMPT_MS);
  await page.getByRole('button', { name: 'Save 1' }).click();
  await expect(page.getByText(/\d+ changed/)).toHaveCount(0);
  expect(writes).toEqual([{ metadata: { host_age: '35' } }]);
});
