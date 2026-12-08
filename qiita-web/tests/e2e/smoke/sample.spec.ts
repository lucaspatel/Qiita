// One sample, addressed by its public handle: its identifiers and the studies it is in
// (behavior in tests/e2e/workflows/sample-studies.spec.ts).

import { expect } from '@playwright/test';
import { expectFitsViewport, expectTapTargets } from '../checks';
import { stubSamples } from '../data/studies';
import { test } from '../fixtures';
import { smokePage } from '../smoke';

smokePage('sample', {
  path: '/samples/QB2',
  loaded: {
    setup: (api) => stubSamples(api),
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'QB2' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'QSa1' })).toBeVisible();
    }
  },
  empty: {
    setup: (api) => stubSamples(api, { 2: [] }),
    ready: async (page) => {
      await expect(page.getByText('In no study.')).toBeVisible();
    }
  }
});

test('Add to study fits the screen', async ({ page, api }, info) => {
  stubSamples(api);
  await page.goto('/samples/QB2');
  await page.getByRole('button', { name: 'Add to study' }).click();
  await expect(page.getByRole('dialog').getByRole('combobox', { name: 'Study' })).toBeVisible();
  await expectFitsViewport(page);
  if (info.project.use.isMobile) await expectTapTargets(page);
  if (process.env.SHOTS_DIR && info.project.name === 'phone-webkit') await page.screenshot({ path: `${process.env.SHOTS_DIR}/sample-phone-add.png` });
});

test('Link samples fits the screen', async ({ page, api }, info) => {
  stubSamples(api);
  await page.goto('/studies/QS7');
  await page.getByRole('button', { name: 'Link samples' }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('QB6\nSAMEA3604232');
  await expect(page.getByText('Mixed kinds')).toBeVisible();
  await expectFitsViewport(page);
  if (info.project.use.isMobile) await expectTapTargets(page);
});
