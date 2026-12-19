// Undo and redo on a study's sample metadata: one history for the sheet, each action
// (an edit, an Apply, an Apply to N, Fill defaults, Revert all) one step, the findings
// checked again after every step. metameq here is the stand-in worker
// (tests/e2e/metameq.ts).

import { expect, type Locator, type Page } from '@playwright/test';
import type { FakeApi } from '../api';
import { HUMAN_STOOL, type Row } from '../data/metadata';
import { idxs, stubStudy, studyBiosample } from '../data/studies';
import { biosampleField, globalField } from '../data/workflows';
import { cell, test, typeInto } from '../fixtures';
import { fakeMetameq, runCheck } from '../metameq';

type Bio = ReturnType<typeof studyBiosample>;
const stored = (n: number, o: Row = {}): Bio => studyBiosample(n, { ...HUMAN_STOOL, ...o });
const noTaxid = (n: number, o: Row = {}): Bio => studyBiosample(n, { ...Object.fromEntries(Object.entries(HUMAN_STOOL).filter(([k]) => k !== 'host_taxid')), ...o });

/** The Samples tab over `bios`; a write is stored back into `bios` unless `refuse` says no. */
async function openSamples(page: Page, api: FakeApi, bios: Bio[], refuse: (sample: number) => boolean = () => false) {
  await fakeMetameq(page);
  stubStudy(api);
  api.on('get', '/api/v1/study/{study_idx}/biosample/{biosample_idx}', ({ params }) => bios[Number(params.biosample_idx) - 1]);
  api.reply('get', '/api/v1/study/{study_idx}/biosample/list-idxs', idxs(bios.map((_, i) => i + 1)));
  api.reply('get', '/api/v1/study/{study_idx}/biosample-field', Object.keys(HUMAN_STOOL).map((display_name, i) => biosampleField({ biosample_study_field_idx: i + 2, display_name, unique_in_study: false })));
  api.reply('get', '/api/v1/biosample-global-field', [globalField({ internal_name: 'host_taxid', display_name: 'host_taxid' })]);
  api.on('patch', '/api/v1/study/{study_idx}/biosample/{biosample_idx}/metadata', (ctx) => {
    const n = Number(ctx.params.biosample_idx);
    if (refuse(n)) return { status: 422, detail: 'host_age: below the minimum' };
    const global = Object.fromEntries(Object.entries(bios[n - 1].global_metadata).map(([k, f]) => [k, String(f.value)]));
    bios[n - 1] = studyBiosample(n, { ...global, ...(ctx.body as { metadata: Row }).metadata });
    return { results: {} };
  });
  await page.goto('/studies/QS7');
  await page.getByRole('button', { name: /^Samples/ }).click();
  await expect(page.locator('[role=grid] tbody tr[data-index]')).toHaveCount(bios.length);
  await runCheck(page);
  await expect(findings(page)).toBeVisible();
}

const findings = (page: Page) => page.locator('section[aria-label="Things to fix"]');
const undoButton = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true });
const redoButton = (page: Page) => page.getByRole('button', { name: 'Redo', exact: true });
const saveButton = (page: Page) => page.getByRole('button', { name: /^(Save( \d+)?|Saving…)$/ });
const changed = (page: Page, n: number) =>
  n ? expect(page.getByText(`${n} changed`, { exact: true })).toBeVisible() : expect(page.getByText(/^\d+ changed$/)).toHaveCount(0);
const flagged = (td: Locator) => expect(td).toHaveClass(/\bbg-red-50\b/);
const notAdult = (page: Page) => findings(page).getByText("'adult' is not a number", { exact: false });
const fills = (page: Page) => findings(page).getByText(/metameq (fills|adds) '9606'/);

test('an edit then Apply to N: each undoes as one step, and redoes', async ({ page, api }) => {
  await openSamples(page, api, [noTaxid(1, { host_age: 'adult' }), noTaxid(2), noTaxid(3)]);
  await expect(notAdult(page)).toBeVisible();
  await expect(fills(page)).toBeVisible();
  await expect(undoButton(page)).toHaveCount(0);

  await typeInto(page, 'host_age', 0, '41');
  await changed(page, 1);
  await expect(notAdult(page)).toHaveCount(0);
  await findings(page).getByRole('button', { name: 'Apply to 3' }).click();
  await changed(page, 4);
  await expect(fills(page)).toHaveCount(0);
  await expect(redoButton(page)).toBeDisabled();

  // Back one: the three filled cells, all at once; their finding is back.
  await undoButton(page).click();
  await changed(page, 1);
  await expect(fills(page)).toBeVisible();
  await expect(await cell(page, 'host_age', 0)).toHaveText('41');

  // Back again: the edit; the cell is flagged as it was.
  await undoButton(page).click();
  await changed(page, 0);
  await expect(await cell(page, 'host_age', 0)).toHaveText('adult');
  await flagged(await cell(page, 'host_age', 0));
  await expect(notAdult(page)).toBeVisible();
  await expect(undoButton(page)).toBeDisabled();
  await expect(saveButton(page)).toBeDisabled();

  await redoButton(page).click();
  await changed(page, 1);
  await expect(await cell(page, 'host_age', 0)).toHaveText('41');
  await expect(notAdult(page)).toHaveCount(0);
  await redoButton(page).click();
  await changed(page, 4);
  await expect(await cell(page, 'host_taxid', 2)).toHaveText('9606');
  await expect(fills(page)).toHaveCount(0);
  await expect(redoButton(page)).toBeDisabled();
});

test('a new edit clears redo; Fill defaults is one step', async ({ page, api }) => {
  await openSamples(page, api, [noTaxid(1), noTaxid(2)]);
  await page.getByRole('button', { name: 'Fill 2 defaults' }).click();
  await changed(page, 2);
  await undoButton(page).click();
  await changed(page, 0);
  await expect(redoButton(page)).toBeEnabled();
  await typeInto(page, 'host_age', 1, '50');
  await changed(page, 1);
  await expect(redoButton(page)).toBeDisabled();
});

test('Ctrl/Cmd-Z undoes and Shift-Ctrl/Cmd-Z redoes, from the grid or after an Apply, but not in a text box', async ({ page, api }) => {
  await openSamples(page, api, [noTaxid(1), stored(2)]);
  await typeInto(page, 'host_age', 1, '50');
  await typeInto(page, 'latitude', 1, '10');
  await changed(page, 2);

  // From a cell: the grid leaves the keys to the sheet.
  await (await cell(page, 'longitude', 1)).click();
  await page.keyboard.press('ControlOrMeta+z');
  await changed(page, 1);
  await expect(await cell(page, 'latitude', 1)).toHaveText('32.88');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await changed(page, 2);
  await expect(await cell(page, 'latitude', 1)).toHaveText('10');

  // An Apply takes its line, and the focus, away; the keys still reach the sheet.
  await findings(page).getByRole('button', { name: 'Apply', exact: true }).click();
  await changed(page, 3);
  await page.keyboard.press('ControlOrMeta+z');
  await changed(page, 2);
  await expect(fills(page)).toBeVisible();

  // In the search box, the keys are the box's own.
  await page.getByRole('searchbox', { name: 'Search samples' }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await changed(page, 2);
});

test('Ctrl-Y redoes off a Mac', async ({ page, api }) => {
  test.skip(process.platform === 'darwin', 'Ctrl-Y is not redo on a Mac');
  await openSamples(page, api, [stored(1)]);
  await typeInto(page, 'host_age', 0, '50');
  await (await cell(page, 'latitude', 0)).click();
  await page.keyboard.press('Control+z');
  await changed(page, 0);
  await page.keyboard.press('Control+y');
  await changed(page, 1);
});

test('undo reaches past a revalidation, and its findings follow', async ({ page, api }) => {
  await openSamples(page, api, [stored(1, { host_age: 'adult' })]);
  await typeInto(page, 'host_age', 0, '41');
  await expect(notAdult(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Revalidate' }).click();
  await expect(page.getByRole('status').getByText('Nothing to fix')).toBeVisible();
  await undoButton(page).click();
  await changed(page, 0);
  await expect(notAdult(page)).toBeVisible();
  await flagged(await cell(page, 'host_age', 0));
});

test('Revert all drops every change as one step; past a few it asks first', async ({ page, api }) => {
  await openSamples(page, api, Array.from({ length: 6 }, (_, i) => stored(i + 1, { host_age: 'adult' })));
  await typeInto(page, 'host_age', 0, '41');
  await typeInto(page, 'host_age', 1, '42');
  await page.getByRole('button', { name: 'Revert all' }).click();
  await changed(page, 0);
  await expect(notAdult(page)).toBeVisible();
  await undoButton(page).click();
  await changed(page, 2);

  for (let r = 2; r < 6; r++) await typeInto(page, 'host_age', r, String(40 + r));
  await changed(page, 6);
  await page.getByRole('button', { name: 'Revert all' }).click();
  const dialog = page.getByRole('dialog', { name: 'Revert all 6 changes?' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await changed(page, 6);
  await page.getByRole('button', { name: 'Revert all' }).click();
  await dialog.getByRole('button', { name: 'Revert all' }).click();
  await changed(page, 0);
  await expect(await cell(page, 'host_age', 5)).toHaveText('adult');
  await page.keyboard.press('ControlOrMeta+z');
  await changed(page, 6);
});

test('a save starts history over; a partial save keeps what was not written undoable', async ({ page, api }) => {
  let refusing = true;
  await openSamples(page, api, [stored(1, { host_age: 'adult' }), stored(2, { host_age: 'adult' })], (n) => refusing && n === 2);
  await typeInto(page, 'host_age', 0, '30');
  await typeInto(page, 'host_age', 1, '31');
  await saveButton(page).click();
  await expect(page.getByText('1 not saved; still changed:')).toBeVisible();
  await changed(page, 1);

  // The written cell is history; the refused one can still be undone, and nothing more.
  await undoButton(page).click();
  await changed(page, 0);
  await expect(await cell(page, 'host_age', 1)).toHaveText('adult');
  await expect(await cell(page, 'host_age', 0)).toHaveText('30');
  await expect(undoButton(page)).toBeDisabled();
  await redoButton(page).click();
  await changed(page, 1);

  // Once everything is written, there is nothing to undo.
  refusing = false;
  await saveButton(page).click();
  await changed(page, 0);
  await expect(await cell(page, 'host_age', 1)).toHaveText('31');
  await expect(undoButton(page)).toHaveCount(0);
});
