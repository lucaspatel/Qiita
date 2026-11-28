// The Grid, driven through /demo/grid: each configuration the app uses, on fake data. A test
// per behaviour, and one per bug found by hand, so it stays fixed.

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const open = async (page: Page, tab: string) => {
  await page.goto('/demo/grid');
  await page.getByRole('button', { name: tab, exact: true }).click();
  await expect(page.locator('tbody tr').first()).toBeVisible();
};
/** Row `r`, cell `c` as rendered (an editable grid's cell 0 is the row number). */
const cell = (page: Page, r: number, c: number) => page.locator('tbody tr').nth(r).locator('td').nth(c);
const text = async (page: Page, r: number, c: number) => (await cell(page, r, c).innerText()).trim();
const grid = (page: Page) => page.locator('[role=grid]');
const count = (page: Page) => page.locator('span.ml-auto').first();
const header = (page: Page, name: RegExp) => page.locator('thead th').filter({ has: page.getByRole('button', { name }) });

async function paste(page: Page, tsv: string) {
  await grid(page).evaluate((el, tsv) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', tsv);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, tsv);
}
async function copy(page: Page): Promise<string> {
  return grid(page).evaluate((el) => {
    const dt = new DataTransfer();
    el.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }));
    return dt.getData('text/plain');
  });
}
/** Drag the fill handle to the middle of row `r`, cell `c`. */
async function fillTo(page: Page, r: number, c: number) {
  const h = (await page.getByTitle('Drag to copy into more cells').boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  const t = (await cell(page, r, c).boundingBox())!;
  await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 8 });
  await page.mouse.up();
}
async function menu(page: Page, r: number, c: number, item: string | RegExp) {
  await cell(page, r, c).click({ button: 'right' });
  await page.getByRole('button', { name: item }).click();
}

test.describe('read-only', () => {
  test('sorts ascending first, numbers by value, and Shift-click adds a sort', async ({ page, errors }) => {
    void errors;
    await open(page, 'Plain');
    const samples = page.getByRole('button', { name: /^Samples/ });
    await samples.click();
    const first = parseInt(await text(page, 0, 4));
    await samples.click();
    expect(parseInt(await text(page, 0, 4))).toBeGreaterThan(first);
    await page.getByRole('button', { name: /^Platform/ }).click({ modifiers: ['Shift'] });
    // Two sorts: each shows its place.
    await expect(header(page, /^Samples/)).toContainText('1');
    await expect(header(page, /^Platform/)).toContainText('2');
  });

  test('every header is left-aligned, in its own case, with its icons after the name', async ({ page, errors }) => {
    void errors;
    await open(page, 'Plain');
    await page.getByRole('button', { name: /^Samples/ }).click();
    for (const th of await page.locator('thead th').all()) {
      expect(await th.evaluate((e) => getComputedStyle(e).textTransform)).toBe('none');
      expect(await th.evaluate((e) => getComputedStyle(e).textAlign)).toMatch(/left|start/);
    }
    const parts = await page.getByRole('button', { name: /^Samples/ }).evaluate((b) => [...b.children].map((c) => c.tagName));
    expect(parts[0]).toBe('SPAN'); // the name, then the sort icon
    await expect(page.getByRole('button', { name: /^Samples/ }).locator('svg')).toBeVisible();
  });

  test('dropdown and text filters narrow the rows', async ({ page, errors }) => {
    void errors;
    await open(page, 'Plain');
    await page.locator('select').first().selectOption('Failed');
    const statuses = await page.locator('tbody tr td:nth-child(3)').allInnerTexts();
    expect(statuses.length).toBeGreaterThan(0);
    expect(statuses.every((s) => s.trim() === 'Failed')).toBe(true);
    await page.getByPlaceholder('Filter runs…').fill('PacBio');
    await expect(count(page)).toContainText(/of 80 rows/);
  });

  test('pages', async ({ page, errors }) => {
    void errors;
    await open(page, 'Paged');
    await expect(page.getByText('Page 1 / 20')).toBeVisible();
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(cell(page, 0, 0)).toContainText('00026');
  });

  // Bug: the virtualizer never saw its scroll element, so a large table showed no rows.
  test('a large table renders only the rows in view, and scrolls to the last', async ({ page, errors }) => {
    void errors;
    await open(page, 'Large');
    expect(await page.locator('tbody tr').count()).toBeLessThan(80);
    await grid(page).evaluate((e) => (e.scrollTop = e.scrollHeight));
    await expect(page.getByText('QS7.20000', { exact: true })).toBeVisible();
  });

  test('a wide table renders only the columns in view, keeping the pinned one', async ({ page, errors }) => {
    void errors;
    await open(page, 'Wide');
    expect(await page.locator('thead th').count()).toBeLessThan(60);
    await grid(page).evaluate((e) => (e.scrollLeft = e.scrollWidth / 2));
    await expect(page.locator('thead th').first()).toContainText('sample');
    expect(await page.locator('thead th').count()).toBeLessThan(60);
  });

  test('copies a selected block as clipboard text', async ({ page, errors }) => {
    void errors;
    await open(page, 'Large');
    await cell(page, 0, 1).click();
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Shift+ArrowRight');
    const rows = (await copy(page)).split('\n').filter(Boolean);
    expect(rows).toHaveLength(2);
    expect(rows[0].split('\t')).toHaveLength(2);
  });
});

test.describe('editable', () => {
  test.beforeEach(async ({ page }) => open(page, 'Editable'));

  test('types, moves, edits in place and cancels', async ({ page, errors }) => {
    void errors;
    await cell(page, 0, 2).click();
    await page.keyboard.type('soil');
    await page.keyboard.press('Enter');
    await page.keyboard.type('skin');
    await page.keyboard.press('Tab');
    expect([await text(page, 0, 2), await text(page, 1, 2)]).toEqual(['soil', 'skin']);
    await cell(page, 2, 4).click();
    await page.keyboard.press('F2');
    await page.keyboard.press('End');
    await page.keyboard.type('X');
    await page.keyboard.press('Enter');
    expect(await text(page, 2, 4)).toMatch(/X$/);
    const before = await text(page, 3, 3);
    await cell(page, 3, 3).click();
    await page.keyboard.type('zzz');
    await page.keyboard.press('Escape');
    expect(await text(page, 3, 3)).toBe(before);
  });

  // Bug: a $state-bound parent hands rows back as proxies, so an edited row lost its id
  // and the next keystroke landed somewhere else.
  test('an edited row keeps its place for the next edit', async ({ page, errors }) => {
    void errors;
    await cell(page, 4, 2).click();
    await page.keyboard.type('soil');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.type('Homo sapiens');
    await page.keyboard.press('Enter');
    expect([await text(page, 4, 2), await text(page, 4, 3)]).toEqual(['soil', 'Homo sapiens']);
  });

  test('pastes a quoted Excel block, and one value fills a selection', async ({ page, errors }) => {
    void errors;
    await cell(page, 5, 3).click();
    await paste(page, 'Homo sapiens\t2020-01-01\r\n"Mus\tmusculus"\t2020-01-02\r\n');
    expect(await text(page, 5, 3)).toBe('Homo sapiens');
    expect(await text(page, 6, 4)).toBe('2020-01-02');
    expect(await text(page, 6, 3)).toContain('Mus');
    await cell(page, 8, 2).click();
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Shift+ArrowDown');
    await paste(page, 'blank');
    expect([await text(page, 8, 2), await text(page, 9, 2), await text(page, 10, 2)]).toEqual(['blank', 'blank', 'blank']);
  });

  test('a paste past the last row adds rows', async ({ page, errors }) => {
    void errors;
    await cell(page, 55, 2).click();
    await paste(page, Array.from({ length: 10 }, (_, i) => `t${i}`).join('\n'));
    await expect(count(page)).toContainText('65 rows');
    expect(await text(page, 64, 2)).toBe('t9');
  });

  // Bug: the fill handle was half-clipped by its cell, and too small to grab.
  test('the fill handle is large enough to grab', async ({ page, errors }) => {
    void errors;
    await cell(page, 3, 3).click();
    const h = (await page.getByTitle('Drag to copy into more cells').boundingBox())!;
    expect(h.width).toBeGreaterThanOrEqual(12);
    const top = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.getAttribute('title'), { x: h.x + h.width / 2, y: h.y + h.height / 2 });
    expect(top).toBe('Drag to copy into more cells');
  });

  test('the fill handle copies down', async ({ page, errors }) => {
    void errors;
    await cell(page, 12, 5).click();
    const v = await text(page, 12, 5);
    await fillTo(page, 16, 5);
    for (let r = 13; r <= 16; r++) expect(await text(page, r, 5)).toBe(v);
  });

  // Bug: the fill only stretched along one axis.
  test('the fill handle stretches both ways, repeating the source', async ({ page, errors }) => {
    void errors;
    await cell(page, 2, 2).click();
    await page.keyboard.press('Shift+ArrowRight');
    const a = await text(page, 2, 2);
    const b = await text(page, 2, 3);
    await fillTo(page, 5, 5);
    for (let r = 2; r <= 5; r++) expect([await text(page, r, 2), await text(page, r, 3), await text(page, r, 4), await text(page, r, 5)]).toEqual([a, b, a, b]);
    await cell(page, 9, 4).click();
    const v = await text(page, 9, 4);
    await fillTo(page, 7, 2);
    for (let r = 7; r <= 9; r++) for (let c = 2; c <= 4; c++) expect(await text(page, r, c)).toBe(v);
  });

  test('undoes and redoes', async ({ page, errors }) => {
    void errors;
    const before = await text(page, 0, 5);
    await cell(page, 0, 5).click();
    await page.keyboard.type('Peru');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Meta+z');
    expect(await text(page, 0, 5)).toBe(before);
    await page.keyboard.press('Meta+Shift+z');
    expect(await text(page, 0, 5)).toBe('Peru');
  });

  test('Delete clears, and a locked column refuses typing', async ({ page, errors }) => {
    void errors;
    await cell(page, 20, 6).click();
    await page.keyboard.press('Delete');
    expect(await text(page, 20, 6)).toBe('');
    await page.getByLabel('Lock first column').check();
    const id = await text(page, 1, 1);
    await cell(page, 1, 1).click();
    await page.keyboard.type('nope');
    expect(await text(page, 1, 1)).toBe(id);
  });

  test('inserts and deletes rows', async ({ page, errors }) => {
    void errors;
    await menu(page, 3, 2, 'Insert 1 row above');
    await expect(count(page)).toContainText('61 rows');
    expect(await text(page, 3, 2)).toBe('');
    await menu(page, 3, 0, 'Delete 1 row');
    await expect(count(page)).toContainText('60 rows');
    expect(await text(page, 3, 2)).not.toBe('');
  });

  // Bug: under a sort the new row sorted to the bottom, and under a filter it was
  // hidden, so the row at the click still showed data.
  test('an insert lands where asked under a sort', async ({ page, errors }) => {
    void errors;
    await page.getByRole('button', { name: /^sample_type/ }).click();
    const below = await text(page, 5, 1);
    await menu(page, 5, 2, 'Insert 1 row above');
    expect(await text(page, 5, 1)).toBe('');
    expect(await text(page, 6, 1)).toBe(below);
  });

  test('an insert lands where asked under a filter', async ({ page, errors }) => {
    void errors;
    await page.getByPlaceholder('Filter…').fill('Kenya');
    const shown = await page.locator('tbody tr').count();
    await menu(page, 1, 2, 'Insert 1 row above');
    expect(await page.locator('tbody tr').count()).toBe(shown + 1);
    expect(await text(page, 1, 1)).toBe('');
  });

  // Bug: the new column's name box didn't take focus, so typing went into the grid.
  test('inserts, renames and deletes a column', async ({ page, errors }) => {
    void errors;
    await menu(page, 0, 2, 'Insert column right');
    await page.keyboard.type('notes');
    await page.keyboard.press('Enter');
    await expect(header(page, /^notes/)).toBeVisible();
    await header(page, /^notes/).click({ button: 'right' });
    await page.getByRole('button', { name: 'Rename column' }).click();
    await page.keyboard.press('Meta+a');
    await page.keyboard.type('country');
    await page.keyboard.press('Enter');
    await expect(page.locator('thead input')).toHaveAttribute('title', /already/);
    await page.keyboard.press('Escape');
    await header(page, /^notes/).click({ button: 'right' });
    await page.getByRole('button', { name: 'Delete 1 column' }).click();
    await expect(header(page, /^notes/)).toHaveCount(0);
  });

  // Bug: the selection outline sat inside each cell, so gridlines showed through it.
  test('the selection outline sits on the gridlines', async ({ page, errors }) => {
    void errors;
    await cell(page, 2, 2).click();
    const box = (await cell(page, 2, 2).boundingBox())!;
    const outline = (await cell(page, 2, 2).locator('div.border-teal-600').boundingBox())!;
    expect(outline.x).toBeLessThan(box.x);
    expect(outline.y).toBeLessThan(box.y);
  });
});
