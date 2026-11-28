// The library-prep flow in a browser: the steps and the raw sample sheet are two views
// of one prep, so every edit in one must show in the other, every problem must show in
// both, and nothing the tech does in the sheet — typing, pasting, sorting, undoing,
// loading a file — may lose or misplace a value. The pure logic is unit-tested beside
// it (src/lib/features/library-prep); these tests check the wiring a tech touches.

import { readFileSync } from 'node:fs';
import { cell, columnValues, columnsOf, demoPrep, expect, openSheet, paste, setEditing, sheet, showSheet, showSteps, studyTab, test, text, typeInto } from './fixtures';

test.beforeEach(async ({ page, errors }) => {
  void errors; // installs the API stubs and the page-error check
  await demoPrep(page);
});

test('the sheet is read-only until unlocked, and loading a file needs it unlocked', async ({ page }) => {
  await openSheet(page, { unlock: false });
  const col = await columnsOf(page);
  const before = await text(await cell(page, col.runid, 0));
  await (await cell(page, col.runid, 0)).dblclick();
  await page.keyboard.type('X');
  await page.keyboard.press('Enter');
  await expect(await cell(page, col.runid, 0)).toHaveText(before);
  await expect(page.locator('input[type=file][disabled]')).toHaveCount(1);
});

test('a plate fact typed in the sheet is that plate\'s: every row of it, and the Details step', async ({ page }) => {
  await openSheet(page);
  const col = await columnsOf(page);
  await typeInto(page, col.extractionkit_lot, 0, 'LOT-FROM-SHEET');
  // rows 0..95 are the first plate in the IBD sheet; the second plate is untouched
  await expect(await cell(page, col.extractionkit_lot, 95)).toHaveText('LOT-FROM-SHEET');
  await expect(await cell(page, col.extractionkit_lot, 96)).not.toHaveText('LOT-FROM-SHEET');
  await showSteps(page);
  await page.getByRole('button', { name: 'Next: Details' }).click();
  const values = await page.locator('input').evaluateAll((ins) => ins.map((i) => (i as HTMLInputElement).value));
  expect(values).toContain('LOT-FROM-SHEET');
});

test('a run fact set on the Details step shows on every row of every sheet', async ({ page }) => {
  await page.getByRole('button', { name: 'Next: Details' }).click();
  await page.locator('#run-date').fill('2026-12-01');
  await openSheet(page, { unlock: false });
  const col = await columnsOf(page);
  await expect(await cell(page, col.run_date, 0)).toHaveText('2026-12-01');
  await expect(await cell(page, col.run_date, 191)).toHaveText('2026-12-01');
  await studyTab(page, 'Infant gut').click();
  await expect(await cell(page, col.run_date, 0)).toHaveText('2026-12-01');
});

test('what names a sample is locked: the scan sets TubeCode, sample_name and barcode', async ({ page }) => {
  await openSheet(page);
  const col = await columnsOf(page);
  for (const column of [col.TubeCode, col.sample_name, col.barcode]) {
    const td = await cell(page, column, 1);
    const before = await text(td);
    await td.click();
    await page.keyboard.press('F2');
    await expect(td.locator('input')).toHaveCount(0);
    await page.keyboard.type('1234567890');
    await page.keyboard.press('Enter');
    await expect(td).toHaveText(before);
    await expect(sheet(page).locator(`thead th[data-col="${column}"] svg[aria-label="locked"]`)).toHaveCount(1);
  }
});

test('undo reverses a sheet edit, including one that changed a whole plate', async ({ page }) => {
  await openSheet(page);
  const col = await columnsOf(page);
  const before = await text(await cell(page, col.extractionkit_lot, 50));
  await typeInto(page, col.extractionkit_lot, 0, 'LOT-X');
  await expect(await cell(page, col.extractionkit_lot, 50)).toHaveText('LOT-X');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(await cell(page, col.extractionkit_lot, 50)).toHaveText(before);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(await cell(page, col.extractionkit_lot, 50)).toHaveText('LOT-X');
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('Control+y');
  await expect(await cell(page, col.extractionkit_lot, 50)).toHaveText('LOT-X');
});

test('a paste giving a shared fact two values is held back, and says so', async ({ page }) => {
  await openSheet(page);
  const col = await columnsOf(page);
  const before = await text(await cell(page, col.runid, 3));
  await (await cell(page, col.runid, 3)).click();
  await paste(page, 'R-A\nR-B');
  await expect(page.getByText('Not applied: runid is shared across rows but the paste gives it 2 values')).toBeVisible();
  await expect(await cell(page, col.runid, 3)).toHaveText(before);
  // one value is the run's, on every row
  await (await cell(page, col.runid, 3)).click();
  await paste(page, 'R-ONE');
  expect(new Set(await columnValues(page, col.runid))).toEqual(new Set(['R-ONE']));
});

test('a plate fact typed after sorting lands on the plate it was typed against', async ({ page }) => {
  await openSheet(page);
  const col = await columnsOf(page);
  // sort by sample name, descending (a header click sorts; a second reverses it)
  const header = sheet(page).locator(`thead th[data-col="${col.sample_name}"] button`).first();
  await header.click();
  await header.click();
  const plate = await text(await cell(page, col.sample_plate, 0));
  await typeInto(page, col.extractionkit_lot, 0, 'LOT-AFTER-SORT');
  const plates = await columnValues(page, col.sample_plate);
  const lots = await columnValues(page, col.extractionkit_lot);
  plates.forEach((p, i) => expect(lots[i] === 'LOT-AFTER-SORT', `row ${i} (${p})`).toBe(p === plate));
});

test('one value pasted onto a selected range fills it, as in a spreadsheet', async ({ page }) => {
  await openSheet(page);
  const col = await columnsOf(page);
  await (await cell(page, col.extractionkit_lot, 0)).click();
  for (let i = 0; i < 9; i++) await page.keyboard.press('Shift+ArrowDown');
  await paste(page, 'P');
  // a plate fact: every row of the plate follows
  for (const y of [0, 4, 9, 95]) await expect(await cell(page, col.extractionkit_lot, y)).toHaveText('P');
});

test('a write over ten cells waits for Apply', async ({ page }) => {
  await openSheet(page);
  const col = await columnsOf(page);
  const before = await text(await cell(page, col.water_lot, 0));
  await (await cell(page, col.water_lot, 0)).click();
  for (let i = 0; i < 19; i++) await page.keyboard.press('Shift+ArrowDown');
  await paste(page, 'W');
  const bar = page.getByRole('alert');
  await expect(bar).toContainText('Change 20 cells in 1 column?');
  await bar.getByRole('button', { name: 'Cancel' }).click();
  await expect(await cell(page, col.water_lot, 0)).toHaveText(before);
  await (await cell(page, col.water_lot, 0)).click();
  for (let i = 0; i < 19; i++) await page.keyboard.press('Shift+ArrowDown');
  await paste(page, 'W');
  await page.getByRole('alert').getByRole('button', { name: 'Apply' }).click();
  await expect(await cell(page, col.water_lot, 0)).toHaveText('W');
});

test('select-all, then typing or pasting, cannot touch what names a sample', async ({ page }) => {
  await openSheet(page);
  const col = await columnsOf(page);
  const wells = () => columnValues(page, col.well_id_384);
  const before = await wells();
  await (await cell(page, col.runid, 0)).click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Z');
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+a');
  await paste(page, 'P');
  // a paste that big waits for Apply; it changes only the shared facts
  await page.getByRole('alert').getByRole('button', { name: 'Apply' }).click();
  // the rows are still the same wells, in order: no key was rewritten, so an edit
  // still reaches the row it is typed in
  expect(await wells()).toEqual(before);
  await typeInto(page, col.runid, 5, 'STILL-ROUTED');
  await expect(await cell(page, col.runid, 5)).toHaveText('STILL-ROUTED');
});

test('loading the downloaded file changes nothing; a corrected one updates the steps; a self-contradicting one is held back', async ({ page }) => {
  await openSheet(page);
  const col = await columnsOf(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download', exact: true }).click()]);
  const original = readFileSync((await download.path())!, 'utf8');
  const load = async (name: string, body: string) => {
    await page.locator('input[type=file]').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(body) });
  };

  await load('same.txt', original);
  await expect(page.getByText('Loaded same.txt: 0 cells changed.')).toBeVisible();

  const lines = original.split('\n');
  const header = lines[0].split('\t');
  const at = (name: string) => header.indexOf(name);
  const edited = lines.map((line, i) => {
    if (i === 0) return line;
    const cells = line.split('\t');
    cells[at('runid')] = 'R-LOADED'; // the run's: every row
    if (i <= 96) cells[at('water_lot')] = 'WATER-LOADED'; // the whole first plate
    return cells.join('\t');
  });
  await load('fixed.txt', edited.join('\n'));
  await expect(page.getByText(`Loaded fixed.txt: ${lines.length - 1 + 96} cells changed.`)).toBeVisible();
  await expect(await cell(page, col.runid, 0)).toHaveText('R-LOADED');
  await expect(await cell(page, col.water_lot, 95)).toHaveText('WATER-LOADED');

  const contradicting = edited.map((line, i) => (i === 2 ? line.replace('WATER-LOADED', 'WATER-OTHER') : line));
  await load('mixed.txt', contradicting.join('\n'));
  await expect(page.getByText(/Not applied: water_lot is shared across rows but the file gives it 2 values/)).toBeVisible();
  await expect(await cell(page, col.water_lot, 1)).toHaveText('WATER-LOADED');

  await showSteps(page);
  await page.getByRole('button', { name: 'Next: Details' }).click();
  const values = await page.locator('input').evaluateAll((ins) => ins.map((i) => (i as HTMLInputElement).value));
  expect(values).toContain('WATER-LOADED');
});

test('a resumed draft brings back the layout and the sheet\'s edits', async ({ page }) => {
  await page.getByLabel('Primer plate for plate 4').selectOption('5');
  await openSheet(page);
  const col = await columnsOf(page);
  await typeInto(page, col.runid, 2, 'R-SAVED');
  await page.reload();
  await page.getByRole('button', { name: 'Resume' }).first().click();
  await expect(page.getByLabel('Primer plate for plate 4')).toHaveValue('5');
  await openSheet(page, { unlock: false });
  await expect(await cell(page, col.runid, 2)).toHaveText('R-SAVED');
});

test('undo survives locking, switching study tabs, and going back to the steps', async ({ page }) => {
  await openSheet(page);
  const col = await columnsOf(page);
  const original = await text(await cell(page, col.runid, 0));
  const undoOnIbd = async () => {
    await (await cell(page, col.sample_name, 0)).click(); // focus the IBD grid
    await page.keyboard.press('ControlOrMeta+z');
    await expect(await cell(page, col.runid, 0)).toHaveText(original);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(await cell(page, col.runid, 0)).toHaveText('R-1');
  };
  await typeInto(page, col.runid, 0, 'R-1');

  await setEditing(page, false);
  await setEditing(page, true);
  await undoOnIbd();

  await studyTab(page, 'Infant gut').click();
  await studyTab(page, 'IBD').click();
  await undoOnIbd();

  await showSteps(page);
  await showSheet(page);
  await setEditing(page, true);
  await undoOnIbd();
});

test('a value starting with "=" is text, never a formula: a loaded file cannot run code', async ({ page }) => {
  await openSheet(page);
  const col = await columnsOf(page);
  // A spreadsheet's formula engine would hand a formula to `new Function`, so a cell
  // could run any script in the app's origin (with the signed-in user's token).
  const payload = '=[]["filter"]["constructor"]("window.__pwned=1")()';
  await typeInto(page, col.runid, 0, payload);
  await expect(await cell(page, col.runid, 0)).toHaveText(payload);
  await typeInto(page, col.water_lot, 0, '=1+1');
  await expect(await cell(page, col.water_lot, 0)).toHaveText('=1+1');
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
});
