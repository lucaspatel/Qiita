import { expect, type Page } from '@playwright/test';
import type { FakeApi } from '../api';
import { expectAccessible, expectFitsViewport, expectTapTargets } from '../checks';
import { test } from '../fixtures';
import { smokePage } from '../smoke';

// The page reads only whoami (the admin gate); the failed-read state blanks every
// call but whoami, so it has nothing to report: `failed: false`. No list, so no empty.
smokePage('workflows', {
  path: '/workflows',
  failed: false,
  loaded: {
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Workflows' })).toBeVisible();
      await expect(page.getByText('Import from ENA')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Import' })).toBeEnabled();
    }
  }
});

async function openDialog(page: Page, button: string, title: string) {
  await page.goto('/workflows');
  await page.getByRole('button', { name: button, exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(title).first()).toBeVisible();
  return dialog;
}

const wetLabAdmin = (api: FakeApi) =>
  api.reply('get', '/api/v1/auth/whoami', { kind: 'human', principal_idx: 1, email: 'tech@example.org', system_role: 'wet_lab_admin', scopes: ['study:read', 'biosample:read', 'prep_sample:read', 'prep_sample:write', 'reference:read'], profile_complete: true });

const DIALOGS: { button: string; title: string; shows: string; as?: (api: FakeApi) => void }[] = [
  { button: 'Import', title: 'Import from ENA', shows: 'Study accessions' },
  { button: 'Load', title: 'Load a run', shows: 'Drop the pre-prep sheet or preflight file', as: wetLabAdmin }
];

for (const d of DIALOGS) {
  test(`workflows: the ${d.title} dialog fits the screen`, async ({ page, api }) => {
    d.as?.(api);
    const dialog = await openDialog(page, d.button, d.title);
    await expect(dialog.getByText(d.shows)).toBeVisible();
    await expectFitsViewport(page);
  });

  test(`workflows: the ${d.title} dialog's controls are big enough to tap`, async ({ page, api }, info) => {
    test.skip(!info.project.use.isMobile, 'phones only');
    d.as?.(api);
    const dialog = await openDialog(page, d.button, d.title);
    await expect(dialog.getByText(d.shows)).toBeVisible();
    await expectTapTargets(page);
  });

  test(`workflows: the ${d.title} dialog is accessible`, async ({ page, api }) => {
    d.as?.(api);
    const dialog = await openDialog(page, d.button, d.title);
    await expect(dialog.getByText(d.shows)).toBeVisible();
    await expectAccessible(page);
  });
}

test('workflows: Load opens in the URL, so a reload reopens it; closing clears it', async ({ page, api }) => {
  wetLabAdmin(api);
  const dialog = await openDialog(page, 'Load', 'Load a run');
  await expect(page).toHaveURL(/\/workflows\?load=run$/);
  await page.reload();
  await expect(dialog.getByText('Drop the pre-prep sheet or preflight file')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/workflows$/);
});

test('workflows: a user without an admin role sees the ingestion actions disabled', async ({ page, api }) => {
  api.reply('get', '/api/v1/auth/whoami', { kind: 'human', principal_idx: 2, email: 'user@example.org', system_role: 'user', scopes: [], profile_complete: true });
  await page.goto('/workflows');
  await expect(page.getByRole('button', { name: 'Import' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Load', exact: true })).toBeDisabled();
  await expect(page.getByText('Requires wet-lab admin.').first()).toBeVisible();
});
