import { expect } from '@playwright/test';
import { expectAccessible, expectFitsViewport, expectTapTargets } from '../checks';
import { test } from '../fixtures';
import { smokePage } from '../smoke';

// An unlinked review page on fake in-page data: it reads nothing from the API and shows
// the same thing signed in or out.
smokePage('demo/grid', {
  path: '/demo/grid',
  failed: false,
  signedOut: async (page) => {
    await expect(page.getByRole('heading', { name: 'Grid demo' })).toBeVisible();
  },
  loaded: {
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Grid demo' })).toBeVisible();
      await expect(page.locator('tbody tr').first()).toBeVisible();
    }
  }
});

const CONFIGS = ['Plain', 'Paged', 'Large', 'Wide', 'Editable', 'Editable, large', 'Edge cases'];

test.describe('demo/grid configurations', () => {
  for (const tab of CONFIGS)
    test(`${tab}: fits the screen, accessibly`, async ({ page }, info) => {
      await page.goto('/demo/grid');
      await expect(page.locator('tbody tr').first()).toBeVisible();
      const button = page.getByRole('navigation', { name: 'Configurations' }).getByRole('button', { name: tab, exact: true });
      await button.click();
      await expect(button).toHaveAttribute('aria-current', 'page');
      await expect(page.locator('tbody tr').first()).toBeVisible();
      await expectFitsViewport(page);
      if (info.project.use.isMobile) await expectTapTargets(page);
      await expectAccessible(page);
    });
});
