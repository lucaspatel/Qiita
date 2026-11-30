// Shared setup for the browser tests: a signed-in session with every API call
// answered here, and helpers that drive the library-prep flow the way a tech does.

import { test as base, expect, type Locator, type Page } from '@playwright/test';
import { FakeApi } from './api';

export const test = base.extend<{ signedIn: boolean; api: FakeApi; errors: string[] }>({
  /** Whether the page has a token. `test.use({ signedIn: false })` for the signed-out view. */
  signedIn: [true, { option: true }],
  /** The fake control plane; add handlers before the page reads them. */
  api: [async ({ page, signedIn }, use) => {
    const api = new FakeApi()
      .reply('get', '/api/v1/auth/whoami', { kind: 'human', principal_idx: 1, email: 'tech@example.org', system_role: 'system_admin', scopes: [], profile_complete: true })
      .reply('get', '/api/v1/prep-protocol', []);
    if (signedIn)
      await page.addInitScript(() => {
        for (const k of ['qiita_token', 'qiita_token:custom']) localStorage.setItem(k, 'test-token');
      });
    await api.install(page);
    await use(api);
  }, { auto: true }],
  errors: [async ({ page, api }, use) => {
    void api;
    const errors: string[] = [];
    page.on('pageerror', (e) => {
      // WebKit reports a ResizeObserver callback that resized something as an error; it is a
      // notice that layout settled a frame later, not an exception in our code.
      if (!/ResizeObserver loop/.test(e.message)) errors.push(e.message);
    });
    await use(errors);
    // Every test fails on an uncaught page error, whatever else it checks.
    expect(errors, 'uncaught page errors').toEqual([]);
  }, { auto: true }]
});
export { expect };

/** Start an amplicon prep from the demo box and settle it, ending on the Plates step
 *  with every rack placed and nothing left to fix. */
export async function demoPrep(page: Page) {
  await page.goto('/library-prep');
  await page.selectOption('#protocol', 'short_read_amplicon');
  await page.locator('#primers').selectOption({ index: 1 });
  await page.getByRole('button', { name: /^Next:/ }).click();
  for (let i = 0; i < 4; i++) {
    await page.getByRole('button', { name: 'demo', exact: true }).first().click();
  }
  while (await page.getByRole('button', { name: 'Sample sheet only' }).count())
    await page.getByRole('button', { name: 'Sample sheet only' }).first().click();
  for (const sel of await page.locator('select[aria-label^="Blanks of"]').all()) await sel.selectOption('each');
  await expect(page.getByRole('button', { name: /^Next:/ })).toBeEnabled();
}

/** The card's view switch: the steps, or the sample sheet they build. */
const viewSwitch = (page: Page, name: string | RegExp) => page.getByRole('group', { name: 'View' }).getByRole('button', { name });
export const showSheet = (page: Page) => viewSwitch(page, /^Sample sheet/).click();
export const showSteps = (page: Page) => viewSwitch(page, 'Steps').click();

/** Turn the sheet's "Edit sheet" switch on or off. */
export async function setEditing(page: Page, on: boolean) {
  const toggle = page.getByRole('switch', { name: 'Edit sheet' });
  if ((await toggle.getAttribute('aria-checked')) !== String(on)) await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', String(on));
}

/** Open the raw sample sheet, turning on editing unless told not to. */
export async function openSheet(page: Page, { unlock = true } = {}) {
  await showSheet(page);
  await expect(sheetRows(page).first()).toBeVisible();
  if (unlock) {
    await setEditing(page, true);
    await expect(sheetRows(page).first()).toBeVisible();
  }
}

/** The sheet the tech is looking at (other study tabs' sheets are hidden). */
export const sheet = (page: Page): Locator => page.locator('[role=grid]:visible').first();
/** Its rendered rows: only those in view are in the page. */
export const sheetRows = (page: Page): Locator => sheet(page).locator('tbody tr[data-index]');

/** The sheet's columns, every one (rendered or not): name → name, so a test reads
 *  `col.runid` as it always has. */
export async function columnsOf(page: Page): Promise<Record<string, string>> {
  const names = await sheet(page).evaluate((el) => (el as unknown as { qiitaGrid: { columns: () => string[] } }).qiitaGrid.columns());
  return Object.fromEntries(names.map((n) => [n, n]));
}

/** The cell at a column and a shown row, scrolled into view first: the grid renders
 *  only the rows and columns in view. */
export async function cell(page: Page, column: string, y: number): Promise<Locator> {
  await sheet(page).evaluate(
    (el, [c, i]) => (el as unknown as { qiitaGrid: { reveal: (i: number, c: string) => Promise<void> } }).qiitaGrid.reveal(i as number, c as string),
    [column, y] as const
  );
  const td = sheet(page).locator(`tbody tr[data-index="${y}"] td[data-col="${column}"]`);
  await td.waitFor({ state: 'attached' });
  return td;
}
export const text = async (l: Locator) => ((await l.textContent()) ?? '').trim();

/** A column's values down every shown row, rendered or not. */
export const columnValues = (page: Page, column: string): Promise<string[]> =>
  sheet(page).evaluate((el, c) => (el as unknown as { qiitaGrid: { values: (c: string) => string[] } }).qiitaGrid.values(c), column);

/** Type a value into a cell, replacing what is there. */
export async function typeInto(page: Page, column: string, y: number, value: string) {
  const td = await cell(page, column, y);
  await td.click();
  await page.keyboard.press('F2');
  await expect(td.locator('input')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
}

/** Paste text at the selected cell, as the clipboard would: the event goes to the
 *  focused element, the grid. */
export async function paste(page: Page, value: string) {
  await page.evaluate((t) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', t);
    (document.activeElement ?? document).dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, value);
}

/** The study tab of the sheet view, by label. */
export const studyTab = (page: Page, label: string) => page.locator('nav[aria-label="Study sheets"] button', { hasText: label });
