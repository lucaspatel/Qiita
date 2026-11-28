import { expect } from '@playwright/test';
import { expectAccessible, expectFitsViewport } from '../checks';
import { sequencingLab } from '../data/sequencing';
import { test } from '../fixtures';
import { smokePage } from '../smoke';

smokePage('sequencing', {
  path: '/sequencing',
  loaded: {
    setup: sequencingLab,
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Sequencing' })).toBeVisible();
      await expect(page.getByRole('link', { name: '20261020_A01535_0123_BHXYZ' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'PRJEB12345:illumina' })).toBeVisible();
    }
  },
  empty: {
    setup: (api) => api.reply('get', '/api/v1/study', { studies: [], next_after_study_idx: null }),
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Sequencing' })).toBeVisible();
      await expect(page.getByText('No runs.')).toBeVisible();
    }
  }
});

test('sequencing: the Passing QC chart fits, accessibly', async ({ page, api }) => {
  sequencingLab(api);
  await page.goto('/sequencing');
  await page.getByRole('navigation', { name: 'Charts' }).getByRole('button', { name: 'Passing QC' }).click();
  await expect(page.getByText('% of reads passing QC, by instrument')).toBeVisible();
  await expectFitsViewport(page);
  await expectAccessible(page);
});
