import { expect } from '@playwright/test';
import { expectAccessible, expectFitsViewport, expectTapTargets } from '../checks';
import { prepProtocol } from '../data/admin';
import { demoPrep, test } from '../fixtures';
import { smokePage } from '../smoke';

// A desktop-only bench tool: below md it shows only a "bigger screen" notice, so on the
// phone projects only that notice is checked.
test.beforeEach(({}, info) => {
  const notice = info.title.startsWith('library-prep on a phone');
  test.skip(!!info.project.use.isMobile !== notice, notice ? 'phones only' : 'library prep is desktop-only');
});

const catalog = [
  prepProtocol(),
  prepProtocol({ prep_protocol_idx: 2, name: 'shotgun_metagenomics' }),
  prepProtocol({ prep_protocol_idx: 3, name: 'retired_protocol', retired: true })
];

// The page is a mockup that works without a session (drafts live in this browser), so a
// signed-out visitor sees the first step rather than a login prompt. It lists nothing from
// the server, so there is no empty state; the drafts list is browser-local.
smokePage('library-prep', {
  path: '/library-prep',
  signedOut: async (page) => {
    await expect(page.getByRole('heading', { name: 'Library prep' })).toBeVisible();
    await expect(page.locator('#protocol')).toBeVisible();
  },
  loaded: {
    setup: (api) => api.reply('get', '/api/v1/prep-protocol', catalog),
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Library prep' })).toBeVisible();
      await expect(page.locator('#protocol')).toContainText('Shotgun metagenomics — not in this flow yet');
      await expect(page.locator('#protocol')).not.toContainText('Retired protocol');
    }
  }
});

test('library-prep: the Plates step after the demo prep fits and is accessible', async ({ page, api }) => {
  void api;
  await demoPrep(page);
  await expect(page.getByText(/^All \d+ tubes placed/)).toBeVisible();
  await expectFitsViewport(page);
  await expectAccessible(page);
});

test('library-prep on a phone: says it needs a bigger screen', async ({ page }) => {
  await page.goto('/library-prep');
  await expect(page.getByRole('heading', { name: 'Library prep needs a bigger screen' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Go to Home' })).toBeVisible();
  await expectFitsViewport(page);
  await expectAccessible(page);
  await expectTapTargets(page);
});
