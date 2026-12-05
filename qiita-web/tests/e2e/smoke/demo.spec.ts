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

test('demo, Ideas tab: every mockup renders within the screen', async ({ page }, info) => {
  await page.goto('/demo');
  await page.getByRole('navigation', { name: 'Demos' }).getByRole('button', { name: 'Ideas' }).click();
  // A list on a wide screen, a select on a phone.
  const select = page.getByRole('combobox', { name: 'Idea' });
  // Read from the DOM: the select is hidden on a wide screen.
  const names = await page.locator('select[aria-label="Idea"] option').allTextContents();
  expect(names).toHaveLength(10);
  for (const [i, name] of names.entries()) {
    if (info.project.use.isMobile) await select.selectOption({ index: i });
    else await page.getByRole('navigation', { name: 'Ideas' }).getByRole('button', { name: name.replace(/^\d+\. /, '') }).click();
    await expect(page.getByText(/Feeds:/)).toBeVisible();
    await expectFitsViewport(page);
  }
});

test('demo, Ideas tab: the FastQC mockup opens a sample report within the screen', async ({ page }, info) => {
  await page.goto('/demo');
  await page.getByRole('navigation', { name: 'Demos' }).getByRole('button', { name: 'Ideas' }).click();
  if (info.project.use.isMobile) await page.getByRole('combobox', { name: 'Idea' }).selectOption({ label: '5. FastQC' });
  else await page.getByRole('navigation', { name: 'Ideas' }).getByRole('button', { name: 'FastQC' }).click();
  await page.getByRole('button', { name: '11788.S01741', exact: true }).click();
  // It opens on the worst call that isn't expected for amplicons: R2's 3' quality drop.
  await expect(page.getByRole('heading', { name: /Per base sequence quality/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'R2', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expectFitsViewport(page);
  await page.getByRole('button', { name: '← All samples' }).click();
  await expect(page.getByRole('button', { name: 'R1+R2', exact: true })).toBeVisible();
});
