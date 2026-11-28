// The long-read flow's run-prep sheet: the same two-views-of-one-prep contract as the
// amplicon sheet (library-prep.spec.ts), over the pool, the protocol details and the run.

import { readFileSync } from 'node:fs';
import { cell, columnsOf, expect, openSheet, showSteps, test, text, typeInto } from './fixtures';

// Long-read is paused in the UI (see isEnabledProtocol on the library-prep page).
test.skip(true, 'long-read is paused in the UI');

test.beforeEach(async ({ page, errors }) => {
  void errors;
  await page.goto('/library-prep');
  await page.selectOption('#protocol', 'long_read_amplicon');
  await page.locator('#primers').selectOption({ index: 1 });
  await page.getByRole('button', { name: /^Next:/ }).click();
  await page.getByRole('button', { name: 'use the demo pool' }).click();
  await expect(page.getByText('8 samples', { exact: false }).first()).toBeVisible();
});

test('the pool sets a sample\'s ID and barcode: the sheet shows them locked', async ({ page }) => {
  await openSheet(page);
  const col = await columnsOf(page);
  for (const column of [col.unique_sample_ID, col.LP_barcodes_ID]) {
    const td = await cell(page, column, 2);
    const before = await text(td);
    await td.click();
    await page.keyboard.type('GUT.99');
    await page.keyboard.press('Enter');
    await expect(td).toHaveText(before);
  }
  await showSteps(page);
  await expect(page.getByText('GUT.99')).toHaveCount(0);
});

test('a primer set on the Details step shows on every row, and a sheet edit to it shows on Details', async ({ page }) => {
  await page.getByRole('button', { name: /^Next:/ }).click(); // Barcodes
  await page.getByRole('button', { name: /^Next:/ }).click(); // Details
  const umi = page.getByLabel('UMI pattern');
  await umi.fill('NNNNYRNNNN');
  await openSheet(page);
  const col = await columnsOf(page);
  await expect(await cell(page, col.PCR1_primer_fwd_UMI, 0)).toHaveText('NNNNYRNNNN');
  await expect(await cell(page, col.PCR1_primer_rev_UMI, 7)).toHaveText('NNNNYRNNNN');
  await typeInto(page, col.PCR1_primer_fwd_UMI, 3, 'NNNYRNNN');
  await showSteps(page);
  await expect(umi).toHaveValue('NNNYRNNN');
});

test('a bench value stays on its sample; a shared method value goes on every row', async ({ page }) => {
  await openSheet(page);
  const col = await columnsOf(page);
  await typeInto(page, col.PCR2_Conc_ng_uL, 4, '12.5');
  await typeInto(page, col.PCR1_annealing, 0, '57 C');
  await expect(await cell(page, col.PCR2_Conc_ng_uL, 4)).toHaveText('12.5');
  await expect(await cell(page, col.PCR2_Conc_ng_uL, 5)).toHaveText('');
  await expect(await cell(page, col.PCR1_annealing, 7)).toHaveText('57 C');
});

test('loading the downloaded file changes nothing; an edited one is applied', async ({ page }) => {
  await openSheet(page);
  const col = await columnsOf(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download', exact: true }).click()]);
  const original = readFileSync((await download.path())!, 'utf8');
  const load = (name: string, body: string) => page.locator('input[type=file]').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(body) });
  await load('same.txt', original);
  await expect(page.getByText('Loaded same.txt: 0 cells changed.')).toBeVisible();
  const lines = original.split('\n');
  const at = lines[0].split('\t').indexOf('PCR2_Conc_ng_uL');
  const edited = lines.map((l, i) => (i === 3 ? l.split('\t').map((c, j) => (j === at ? '9.9' : c)).join('\t') : l));
  await load('edited.txt', edited.join('\n'));
  await expect(page.getByText('Loaded edited.txt: 1 cell changed.')).toBeVisible();
  await expect(await cell(page, col.PCR2_Conc_ng_uL, 2)).toHaveText('9.9');
  expect(await text(await cell(page, col.PCR2_Conc_ng_uL, 1))).toBe('');
});

test('a resumed draft brings back the sheet\'s edits', async ({ page }) => {
  await openSheet(page);
  const col = await columnsOf(page);
  await typeInto(page, col.PCR2_Conc_ng_uL, 1, '7.5');
  await page.reload();
  await page.getByRole('button', { name: 'Resume' }).first().click();
  await openSheet(page, { unlock: false });
  await expect(await cell(page, col.PCR2_Conc_ng_uL, 1)).toHaveText('7.5');
});
