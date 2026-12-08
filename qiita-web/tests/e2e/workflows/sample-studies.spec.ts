// A sample and its studies: ⌘K finds a sample and opens its page; the page lists the
// studies it is in, each opening that study's Samples tab on the sample's row; "Add to
// study" links it into one more; a study's "Link samples" links many at once.

import { expect, type Page } from '@playwright/test';
import type { FakeApi } from '../api';
import { stubSamples } from '../data/studies';
import { test } from '../fixtures';

const SHOTS = process.env.SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/sample-${name}.png`, fullPage: true });
};

async function searchFor(page: Page, q: string) {
  await page.goto('/studies');
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('combobox', { name: 'Search' }).fill(q);
}

test.beforeEach(async ({ page }) => {
  // The Samples tab's metadata check loads Pyodide from a CDN; nothing here waits on it.
  await page.context().route('**/cdn.jsdelivr.net/pyodide/**', (r) => r.abort());
});

test.describe('⌘K → sample page', () => {
  test('a sample in two studies: one hit, then its page lists both', async ({ page, api }) => {
    stubSamples(api);
    await searchFor(page, 'SAMEA3604232');
    const hit = page.getByRole('option', { name: /QB2/ });
    await expect(hit).toHaveCount(1);
    await expect(hit).toContainText('SAMEA3604232 · in QS7, QSa1');
    await shot(page, 'search');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/samples\/QB2$/);
    await expect(page.getByRole('heading', { name: 'QB2' })).toBeVisible();
    await expect(page.getByText('0363132553')).toBeVisible();
    await expect(page.getByRole('link', { name: 'QS7' })).toHaveAttribute('href', '/studies/QS7?sample=QB2');
    await expect(page.getByRole('link', { name: 'QSa1' })).toBeVisible();
    await expect(page.getByText('Soil cores')).toBeVisible();
    await shot(page, 'page');
  });

  test('a sample in no study still opens, to be added', async ({ page, api }) => {
    stubSamples(api);
    await searchFor(page, 'QB6');
    await expect(page.getByRole('option', { name: /QB6/ })).toContainText('in no study');
    await page.getByRole('option', { name: /QB6/ }).click();
    await expect(page).toHaveURL(/\/samples\/QB6$/);
    await expect(page.getByText('In no study.')).toBeVisible();
    await expect(page.getByText('No accession or tube id.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add to study' })).toBeVisible();
  });

  test('an unknown handle says so', async ({ page, api }) => {
    stubSamples(api);
    await page.goto('/samples/QB404');
    await expect(page.getByRole('alert')).toContainText('no sample QB404');
  });

  test("the studies a caller may not list say why, and the rest of the page stays", async ({ page, api }) => {
    stubSamples(api);
    api.on('get', '/api/v1/biosample/{biosample_idx}/study/list', () => ({ status: 403, detail: 'requires wet_lab_admin' }));
    await page.goto('/samples/QB2');
    await expect(page.getByRole('alert')).toContainText('HTTP 403 — requires wet_lab_admin');
    await expect(page.getByText('SAMEA3604232')).toBeVisible();
  });
});

test('a study from the sample page opens its Samples tab on the sample, highlighted', async ({ page, api }) => {
  stubSamples(api);
  await page.goto('/samples/QB2');
  await page.getByRole('link', { name: 'QS7' }).click();
  await expect(page).toHaveURL(/\/studies\/QS7\?sample=QB2$/);
  await expect(page.getByRole('button', { name: /^Samples/ })).toHaveAttribute('aria-current', 'page');
  const name = page.locator('[role=grid] tbody td[data-col="__sample"]', { hasText: 'QB2' });
  await expect(name).toHaveClass(/bg-amber-50/);
  await expect(name).toBeInViewport();
  await expect(page.locator('[role=grid] tbody tr', { hasText: 'QB1' }).locator('td.bg-amber-50')).toHaveCount(0);
  await shot(page, 'focus');
});

test.describe('Add to study', () => {
  test('links it, then lists the study', async ({ page, api }) => {
    const links = stubSamples(api);
    api.reply('get', '/api/v1/auth/whoami', { kind: 'human', principal_idx: 1, email: 'tech@example.org', system_role: 'user', scopes: [], profile_complete: true });
    await page.route('**/study/20/biosample/6/link', (r) => {
      links[6] = [20];
      return r.fulfill({ status: 201, json: { biosample_idx: 6, study_idx: 20, created_by_idx: 1, created_at: '2026-12-08T00:00:00Z' } });
    });
    await page.goto('/samples/QB6');
    await expect(page.getByText('In no study.')).toBeVisible();
    await page.getByRole('button', { name: 'Add to study' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add QB6 to a study' });
    // The study the caller only views isn't offered.
    await expect(dialog.getByRole('option', { name: /QS30/ })).toHaveCount(0);
    await dialog.getByRole('combobox', { name: 'Study' }).selectOption({ label: 'QS20 · Infant cohort' });
    await shot(page, 'add');
    await dialog.getByRole('button', { name: 'Add' }).click();
    await expect(dialog.getByText('Added to QS20.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('link', { name: 'QS20' })).toHaveAttribute('href', '/studies/QS20?sample=QB6');
  });

  test('says when it is already there', async ({ page, api }) => {
    stubSamples(api);
    api.on('post', '/api/v1/study/{study_idx}/biosample/{biosample_idx}/link', ({ params }) => ({
      biosample_idx: Number(params.biosample_idx),
      study_idx: Number(params.study_idx),
      created_by_idx: 1,
      created_at: '2026-12-08T00:00:00Z'
    }));
    await page.goto('/samples/QB6');
    await page.getByRole('button', { name: 'Add to study' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add QB6 to a study' });
    await dialog.getByRole('combobox', { name: 'Study' }).selectOption({ label: 'QS7 · Gut microbiome over time' });
    await dialog.getByRole('button', { name: 'Add' }).click();
    await expect(dialog.getByText('Already in QS7.')).toBeVisible();
  });

  test("shows the server's refusal", async ({ page, api }) => {
    stubSamples(api);
    api.on('post', '/api/v1/study/{study_idx}/biosample/{biosample_idx}/link', () => ({ status: 403, detail: 'caller does not own the biosample' }));
    await page.goto('/samples/QB6');
    await page.getByRole('button', { name: 'Add to study' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add QB6 to a study' });
    await dialog.getByRole('combobox', { name: 'Study' }).selectOption({ label: 'QS7 · Gut microbiome over time' });
    await dialog.getByRole('button', { name: 'Add' }).click();
    await expect(dialog.getByText('HTTP 403 — caller does not own the biosample')).toBeVisible();
    await expect(page.getByText('In no study.')).toBeVisible();
  });

  test('the wet lab is offered every study; anyone else, the ones they administer', async ({ page, api }) => {
    stubSamples(api);
    api.reply('get', '/api/v1/auth/whoami', { kind: 'human', principal_idx: 1, email: 'tech@example.org', system_role: 'wet_lab_admin', scopes: [], profile_complete: true });
    await page.goto('/samples/QB6');
    await page.getByRole('button', { name: 'Add to study' }).click();
    await expect(page.getByRole('dialog').getByRole('option', { name: /QS30/ })).toHaveCount(1);
  });
});

test.describe('Link samples', () => {
  async function open(page: Page, api: FakeApi) {
    stubSamples(api);
    await page.goto('/studies/QS7');
    await page.getByRole('button', { name: 'Link samples' }).click();
    const dialog = page.getByRole('dialog', { name: 'Link existing samples' });
    await expect(dialog).toBeVisible();
    return dialog;
  }

  test('links pasted handles, the kind detected', async ({ page, api }) => {
    const sent: unknown[] = [];
    const dialog = await open(page, api);
    api.on('post', '/api/v1/study/{study_idx}/biosample/bulk-link', ({ body }) => {
      sent.push(body);
      return { linked: ['QB6'], already_linked: ['QB2'] };
    });
    await dialog.getByRole('textbox', { name: 'Samples, one per line' }).fill('QB6\nqb2\n\nQB6\n');
    await expect(dialog.getByRole('combobox', { name: 'Identifier kind' })).toContainText('Detect: Handle (QB)');
    await shot(page, 'link');
    await dialog.getByRole('button', { name: 'Link 2' }).click();
    await expect(dialog.getByText('Linked 1 · 1 already linked.')).toBeVisible();
    expect(sent).toEqual([{ key: 'export_entity_id', values: ['QB6', 'qb2'] }]);
  });

  test("mixed kinds ask for one; the server's 422 is listed as sent", async ({ page, api }) => {
    const dialog = await open(page, api);
    const box = dialog.getByRole('textbox', { name: 'Samples, one per line' });
    await box.fill('QB6\nSAMEA3604232');
    await expect(dialog.getByText('Mixed kinds: link one kind at a time, or pick one.')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Link 2' })).toBeDisabled();

    await page.route('**/study/7/biosample/bulk-link', (r) =>
      r.fulfill({
        status: 422,
        json: {
          detail: {
            message: '2 of 3 values could not be linked',
            problems: [
              { item_id: 'SAMEA0000001', message: 'there is no biosample with biosample_accession SAMEA0000001' },
              { item_id: 'SAMEA0000002', message: 'caller does not own the biosample with biosample_accession SAMEA0000002' }
            ]
          }
        }
      })
    );
    await box.fill('SAMEA3604232\nSAMEA0000001\nSAMEA0000002');
    await dialog.getByRole('button', { name: 'Link 3' }).click();
    await expect(dialog.getByText('2 of 3 values could not be linked; nothing was linked.')).toBeVisible();
    await expect(dialog.getByText('there is no biosample with biosample_accession SAMEA0000001')).toBeVisible();
    await expect(dialog.getByText('caller does not own the biosample with biosample_accession SAMEA0000002')).toBeVisible();
    await shot(page, 'link-422');
  });
});
