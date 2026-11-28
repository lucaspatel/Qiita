import { expect, type Page } from '@playwright/test';
import { expectAccessible, expectFitsViewport, expectTapTargets } from '../checks';
import { test } from '../fixtures';
import { smokePage } from '../smoke';

// An unlinked review page: it reads nothing and shows the same thing signed in or out.
smokePage('demo', {
  path: '/demo',
  failed: false,
  signedOut: async (page) => {
    await expect(page.getByRole('heading', { name: 'Demos' })).toBeVisible();
  },
  loaded: {
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Demos' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Wordmark' })).toBeVisible();
    }
  }
});

const components = async (page: Page) => {
  await page.goto('/demo');
  const tab = page.getByRole('navigation', { name: 'Demos' }).getByRole('button', { name: 'Components' });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Panel messages' })).toBeVisible();
};

test.describe('demo, Components tab (the shared-component gallery)', () => {
  test('fits the screen, with big-enough tap targets on phones', async ({ page }, info) => {
    await components(page);
    await expectFitsViewport(page);
    if (info.project.use.isMobile) await expectTapTargets(page);
  });

  test('is accessible', async ({ page }) => {
    await components(page);
    await expectAccessible(page);
  });

  test('the open confirm dialog fits the screen, accessibly', async ({ page }, info) => {
    await components(page);
    await page.getByRole('button', { name: 'Revoke all tokens…' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectFitsViewport(page);
    if (info.project.use.isMobile) await expectTapTargets(page);
    await expectAccessible(page);
  });

  test('the open menu fits the screen, accessibly', async ({ page }, info) => {
    await components(page);
    await page.locator('summary', { hasText: 'Download' }).click();
    await expect(page.getByRole('button', { name: 'Preflight (.db)' })).toBeVisible();
    await expectFitsViewport(page);
    if (info.project.use.isMobile) await expectTapTargets(page);
    await expectAccessible(page);
  });
});
