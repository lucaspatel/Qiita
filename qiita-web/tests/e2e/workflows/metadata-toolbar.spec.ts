// The metadata toolbar's check controls, as a wet-lab user meets them: Validator spins
// while metameq first runs, then becomes one control with the Host and Sample type it
// checked against, the detected ones marked as a guess; changing either checks again at
// once. Which handle names the samples is chosen from the pinned column's header menu.
// metameq here is the stand-in worker (tests/e2e/metameq.ts).

import { expect, type Page } from '@playwright/test';
import type { FakeApi } from '../api';
import { BLANK, HUMAN_STOOL, humans, tsv, type Row } from '../data/metadata';
import { idxs, stubStudy, studyBiosample } from '../data/studies';
import { biosampleField, globalField } from '../data/workflows';
import { test } from '../fixtures';
import { checks, fakeMetameq, runCheck, type FakeMetameqOptions } from '../metameq';

/** Load `rows` into Add samples and, unless `check` is false, click Validate. */
async function openUploader(page: Page, api: FakeApi, rows: Row[], metameq: FakeMetameqOptions = {}, check = true) {
  await fakeMetameq(page, metameq);
  stubStudy(api);
  api.reply('get', '/api/v1/study/{study_idx}/biosample-field', [biosampleField()]);
  api.reply('get', '/api/v1/biosample-global-field', [globalField()]);
  await page.goto('/studies/QS7');
  await page.getByRole('button', { name: 'Add samples' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add samples' });
  await dialog.locator('input[type=file]').first().setInputFiles({ name: 'plate1.tsv', mimeType: 'text/tab-separated-values', buffer: Buffer.from(tsv(rows)) });
  if (check) await runCheck(dialog);
  return dialog;
}

const validator = (page: Page) => page.getByRole('group', { name: 'Validator' });
const host = (page: Page) => validator(page).getByRole('combobox', { name: 'Host' });
const sampleType = (page: Page) => validator(page).getByRole('combobox', { name: 'Sample type' });
const findings = (page: Page) => page.locator('section[aria-label="Things to fix"]');
/** What the closed dropdown shows: its hidden placeholder option, which names the pick. */
const shown = (select: ReturnType<typeof host>) => select.locator('option[value=""]');
const isGuess = (select: ReturnType<typeof host>) => expect(select).toHaveAttribute('title', /\(guess\)/);
const isPicked = (select: ReturnType<typeof host>) => expect(select).not.toHaveAttribute('title', /\(guess\)/);

/** Rows with no host_taxid, whose 9606s would otherwise name the host. */
const untaxed = (rows: Row[]) => rows.map(({ host_taxid: _, ...r }) => r);

test('on load the Host and Sample type it reads join Validate, each a guess; nothing is checked until Validate', async ({ page, api }) => {
  await openUploader(page, api, humans(3), {}, false);
  await expect(host(page)).toBeVisible();
  await expect(shown(host(page))).toHaveText(/host_common_name|host_taxid/);
  await expect(shown(sampleType(page))).toHaveText(/sample_type/);
  await isGuess(host(page));
  await isGuess(sampleType(page));
  await expect(page.getByRole('status').getByText('Nothing to fix')).toHaveCount(0);
  await expect(findings(page)).toHaveCount(0);
  expect(await checks(page)).toHaveLength(0);

  await runCheck(page);
  // Pre-filled, so the sheet is checked without the user picking anything.
  await expect(page.getByRole('status').getByText('Nothing to fix')).toBeVisible();
  expect(await checks(page)).toHaveLength(1);
});

test('Validator spins while it checks', async ({ page, api }) => {
  await openUploader(page, api, humans(3), { delayMs: 1_000 });
  await expect(validator(page).locator('svg.animate-spin')).toBeVisible();
  await expect(validator(page).locator('svg.animate-spin')).toHaveCount(0);
  await expect(page.getByRole('status').getByText('Nothing to fix')).toBeVisible();
});

test('the toolbar has one sample type picker and no "untyped" count', async ({ page, api }) => {
  await openUploader(page, api, [...humans(3), { sample_name: 'x.1', ...HUMAN_STOOL, host_common_name: 'yeti', host_taxid: '' }]);
  await expect(host(page)).toBeVisible();
  await expect(validator(page).getByRole('combobox')).toHaveCount(2);
  await expect(page.getByRole('combobox', { name: 'Sample type' })).toHaveCount(1);
  await expect(page.getByText(/^\s*·?\s*\d+ untyped\s*$/)).toHaveCount(0);
});

test('picking a host checks again at once, against that host, and it is no longer a guess', async ({ page, api }) => {
  await openUploader(page, api, untaxed(humans(3)));
  await expect(host(page)).toBeVisible();
  await expect(findings(page)).toBeVisible();
  const before = (await checks(page)).length;

  await host(page).selectOption('v:mouse');
  await expect.poll(async () => (await checks(page)).length).toBeGreaterThan(before);
  expect((await checks(page)).at(-1)!.resolution).toMatchObject({ host: { value: 'mouse' } });
  await expect(shown(host(page))).toHaveText('Host: mouse');
  await isPicked(host(page));
  // The sample type the user hasn't touched stays a guess.
  await isGuess(sampleType(page));
});

test('picking a sample type checks again at once', async ({ page, api }) => {
  await openUploader(page, api, humans(2));
  await expect(sampleType(page)).toBeVisible();
  const before = (await checks(page)).length;
  await sampleType(page).selectOption('v:saliva');
  await expect.poll(async () => (await checks(page)).length).toBeGreaterThan(before);
  expect((await checks(page)).at(-1)!.resolution).toMatchObject({ sample: { value: 'saliva' } });
  await isPicked(sampleType(page));
});

test('a sheet that names no host asks for one; the pick checks the sheet', async ({ page, api }) => {
  // No host column and no taxid: nothing to guess from.
  await openUploader(page, api, humans(2, { collection_timestamp: 'last week' }).map(({ host_common_name: _, host_taxid: __, ...r }) => r));
  await expect(findings(page).getByText(/^Not checked: pick a host/)).toBeVisible();
  await expect(host(page)).toHaveAttribute('title', /pick one/i);
  await expect(findings(page).getByText("'last week' is not a date", { exact: false })).toHaveCount(0);

  await host(page).selectOption('v:human');
  await expect(findings(page).getByText("'last week' is not a date", { exact: false })).toBeVisible();
  await expect(findings(page).getByText(/^Not checked/)).toHaveCount(0);
});

test('a column that names a host in only a few rows is offered, not guessed', async ({ page, api }) => {
  // An environmental sheet: no host column, and one free-text column with "human" once.
  const rows = untaxed(humans(4)).map(({ host_common_name: _, ...r }, i) => ({ ...r, comment: i ? 'shore' : 'human' }));
  await openUploader(page, api, rows);
  await expect(findings(page).getByText(/^Not checked: pick a host/)).toBeVisible();
  await expect(host(page)).toHaveAttribute('title', /pick one/i);
  await expect(host(page).locator('option[value="c:comment"]')).toHaveCount(1);
});

test('human stool with blanks the sheet calls "blank": the untyped rows are set from the Host dropdown and then checked', async ({ page, api }) => {
  const blanks = [1, 2].map((i) => ({ sample_name: `BLANK.${i}`, ...BLANK, host_common_name: 'blank', collection_timestamp: 'n/a' }));
  await openUploader(page, api, [...untaxed(humans(4)), ...blanks]);
  await expect(findings(page).getByText('2 rows have no host type, so they were not checked')).toBeVisible();
  await expect(host(page)).toHaveAttribute('title', /2 rows untyped/);

  await host(page).selectOption('u:sterile water blank');
  await expect(findings(page).getByText(/no host type/)).toHaveCount(0);
  // Now typed, the blanks are checked: their 'n/a' timestamps are findings.
  await expect(findings(page).getByText("'n/a' is not a date", { exact: false })).toBeVisible();
  expect((await checks(page)).at(-1)!.resolution).toMatchObject({ host: { rows: { 'BLANK.1': 'sterile water blank', 'BLANK.2': 'sterile water blank' } } });
  await expect(host(page)).toHaveAttribute('title', /2 set by row/);
});

test('rows set by type can be cleared from the same dropdown', async ({ page, api }) => {
  const blanks = [{ sample_name: 'BLANK.1', ...BLANK, host_common_name: 'blank' }];
  await openUploader(page, api, [...untaxed(humans(4)), ...blanks]);
  await expect(host(page)).toBeVisible();
  await host(page).selectOption('u:sterile water blank');
  await expect(findings(page).getByText(/no host type/)).toHaveCount(0);
  await host(page).selectOption({ label: 'Clear 1' });
  await expect(findings(page).getByText('1 row has no host type, so it was not checked')).toBeVisible();
});

test('re-picking the guessed column confirms it: no longer a guess, checked again', async ({ page, api }) => {
  await openUploader(page, api, untaxed(humans(2)));
  await expect(host(page)).toBeVisible();
  await isGuess(host(page));
  const before = (await checks(page)).length;
  await host(page).selectOption('c:host_common_name');
  await expect.poll(async () => (await checks(page)).length).toBeGreaterThan(before);
  await isPicked(host(page));
});

test('the Validator button checks again on demand', async ({ page, api }) => {
  await openUploader(page, api, humans(2));
  await expect(host(page)).toBeVisible();
  const before = (await checks(page)).length;
  await validator(page).getByRole('button').first().click();
  await expect.poll(async () => (await checks(page)).length).toBe(before + 1);
});

test.describe('the Samples tab', () => {
  async function openSamples(page: Page, api: FakeApi) {
    await fakeMetameq(page);
    stubStudy(api);
    const bios = [1, 2].map((n) => ({ ...studyBiosample(n, HUMAN_STOOL, { sample_name: `gut.${n}` }), biosample_accession: `SAMN0000${n}` }));
    api.on('get', '/api/v1/study/{study_idx}/biosample/{biosample_idx}', ({ params }) => bios[Number(params.biosample_idx) - 1]);
    api.reply('get', '/api/v1/study/{study_idx}/biosample/list-idxs', idxs([1, 2]));
    await page.goto('/studies/QS7');
    await page.getByRole('button', { name: /^Samples/ }).click();
    await expect(page.locator('[role=grid] tbody tr[data-index]')).toHaveCount(2);
  }
  const idHeader = (page: Page) => page.locator('[role=grid] thead th[data-col="__sample"]');
  const idCells = (page: Page) => page.locator('[role=grid] tbody tr[data-index] td[data-col="__sample"]');

  test('no ID selector in the toolbar: the pinned column header names the handle', async ({ page, api }) => {
    await openSamples(page, api);
    await expect(page.getByRole('combobox', { name: /^ID$/ })).toHaveCount(0);
    await expect(page.locator('label', { hasText: /^ID/ }).locator('select')).toHaveCount(0);
    await expect(idHeader(page)).toContainText('BioSample accession');
    await expect(idCells(page).first()).toHaveText('SAMN00001');
  });

  test("right-clicking the pinned header picks which handle names the samples", async ({ page, api }) => {
    await openSamples(page, api);
    await idHeader(page).click({ button: 'right' });
    await expect(page.getByText('Name samples by')).toBeVisible();
    await expect(page.getByRole('menuitemradio', { name: 'BioSample accession' })).toHaveAttribute('aria-checked', 'true');

    await page.getByRole('menuitemradio', { name: 'Qiita ID (QB)' }).click();
    await expect(idHeader(page)).toContainText('Qiita ID (QB)');
    await expect(idCells(page)).toHaveText(['QB1', 'QB2']);

    await idHeader(page).click({ button: 'right' });
    await expect(page.getByRole('menuitemradio', { name: 'Qiita ID (QB)' })).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('menuitemradio', { name: 'Sample name' }).click();
    await expect(idCells(page)).toHaveText(['gut.1', 'gut.2']);
  });

  test('a reader can still change the handle from the header menu', async ({ page, api }) => {
    api.on('get', '/api/v1/study/{study_idx}/access', () => ({ status: 403, detail: 'member or higher required' }));
    await openSamples(page, api);
    await idHeader(page).click({ button: 'right' });
    await page.getByRole('menuitemradio', { name: 'Qiita ID (QB)' }).click();
    await expect(idCells(page)).toHaveText(['QB1', 'QB2']);
  });
});
