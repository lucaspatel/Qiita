import { expect, type Page } from '@playwright/test';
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

const DIALOGS = [{ button: 'Import', title: 'Import from ENA', shows: 'Study accessions' }];

test('workflows: Load opens the load-run page', async ({ page }) => {
  await page.goto('/workflows');
  await page.getByRole('button', { name: 'Load', exact: true }).click();
  await expect(page).toHaveURL(/\/workflows\/load-run$/);
  await expect(page.getByRole('heading', { name: 'Load a run' })).toBeVisible();
});

for (const d of DIALOGS) {
  test(`workflows: the ${d.title} dialog fits the screen`, async ({ page }) => {
    const dialog = await openDialog(page, d.button, d.title);
    await expect(dialog.getByText(d.shows)).toBeVisible();
    await expectFitsViewport(page);
  });

  test(`workflows: the ${d.title} dialog's controls are big enough to tap`, async ({ page }, info) => {
    test.skip(!info.project.use.isMobile, 'phones only');
    await openDialog(page, d.button, d.title);
    await expectTapTargets(page);
  });

  test(`workflows: the ${d.title} dialog is accessible`, async ({ page }) => {
    await openDialog(page, d.button, d.title);
    await expectAccessible(page);
  });
}

test('workflows: a user without an admin role sees the ingestion actions disabled', async ({ page, api }) => {
  api.reply('get', '/api/v1/auth/whoami', { kind: 'human', principal_idx: 2, email: 'user@example.org', system_role: 'user', scopes: [], profile_complete: true });
  await page.goto('/workflows');
  await expect(page.getByRole('button', { name: 'Import' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Load', exact: true })).toBeDisabled();
  await expect(page.getByText('Requires wet-lab admin.').first()).toBeVisible();
});
