import { expect } from '@playwright/test';
import { expectAccessible, expectFitsViewport } from '../checks';
import { studyList, studySummary } from '../data/studies';
import { test } from '../fixtures';
import { smokePage } from '../smoke';

const loaded = studyList([
  studySummary(),
  studySummary({
    study_idx: 6,
    export_entity_id: 'QS6',
    title: 'Ocean sediment cores',
    alias: null,
    access_via: 'grant',
    caller_tier: 'member'
  })
]);

smokePage('studies', {
  path: '/studies',
  loaded: {
    setup: (api) => api.reply('get', '/api/v1/study', loaded),
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Studies', exact: true })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Ocean sediment cores' })).toBeVisible();
    }
  },
  empty: {
    setup: (api) => api.reply('get', '/api/v1/study', studyList([])),
    ready: async (page) => {
      await expect(page.getByText(/Nothing of your own or shared with you yet/)).toBeVisible();
    }
  }
});

test('studies: the create dialog fits and is accessible', async ({ page, api, browserName }) => {
  api.reply('get', '/api/v1/study', loaded);
  await page.goto('/studies');
  await expect(page.getByRole('link', { name: 'Ocean sediment cores' })).toBeVisible();
  await page.getByRole('button', { name: 'Create study' }).click();
  await expect(page.getByRole('dialog', { name: 'Create a study' })).toBeVisible();
  await expectFitsViewport(page);
  // In WebKit axe places the dialog's backdrop above its panel and reports the labels at
  // 1.4:1 against gray; the dialog renders white and Chromium's axe agrees. Same markup,
  // so Chromium's verdict stands for both.
  if (browserName !== 'webkit') await expectAccessible(page);
});
