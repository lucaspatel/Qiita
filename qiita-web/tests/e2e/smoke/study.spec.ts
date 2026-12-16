// One study, addressed by its public handle: Overview, Details, Access, the Samples tab
// (its behavior is in tests/e2e/study-samples.spec.ts) and the processing lineage.

import { expect, type Page } from '@playwright/test';
import { expectAccessible, expectFitsViewport, expectTapTargets } from '../checks';
import { stubStudy, studyPool, studyRecord } from '../data/studies';
import { test } from '../fixtures';
import { smokePage } from '../smoke';

const PATH = '/studies/QS7';

smokePage('study', {
  path: PATH,
  loaded: {
    setup: (api) => stubStudy(api),
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Gut microbiome over time' })).toBeVisible();
      await expect(page.getByText('We follow forty people')).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Processing lineage' })).toBeVisible();
      await expect(page.getByText('2 samples').first()).toBeVisible();
    }
  },
  empty: {
    setup: (api) =>
      stubStudy(api, {
        record: studyRecord({ description: null, abstract: null }),
        samples: [],
        pools: []
      }),
    ready: async (page) => {
      await expect(page.getByText('No description or abstract for this study.')).toBeVisible();
      await expect(page.getByText('No samples yet.')).toBeVisible();
      await expect(page.getByRole('main').getByRole('button', { name: 'Add samples' }).last()).toBeVisible();
    }
  }
});

async function openTab(page: Page, name: RegExp) {
  await page.goto(PATH);
  await expect(page.getByRole('heading', { name: 'Gut microbiome over time' })).toBeVisible();
  await page.getByRole('button', { name }).click();
}

async function checks(page: Page, mobile: boolean | undefined) {
  await expectFitsViewport(page);
  if (mobile) await expectTapTargets(page);
}

test.describe('study tabs', () => {
  test('Details lists the record fields and the pools', async ({ page, api }, info) => {
    stubStudy(api, {
      pools: [1, 2, 3, 4, 5, 6].map((i) => studyPool({ sequenced_pool_idx: 10 + i }))
    });
    await openTab(page, /^Details/);
    await expect(page.getByText('PRJNA123456')).toBeVisible();
    await expect(page.getByRole('link', { name: 'pool #11' })).toBeVisible();
    await page.getByRole('button', { name: 'Show all 6' }).click();
    await expect(page.getByRole('link', { name: 'pool #16' })).toBeVisible();
    await checks(page, info.project.use.isMobile);
  });

  test('Access lists who can see the study', async ({ page, api }, info) => {
    stubStudy(api);
    await openTab(page, /^Access/);
    await expect(page.getByRole('cell', { name: 'pi@example.org' })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'member' })).toBeVisible();
    await checks(page, info.project.use.isMobile);
  });

  test('every tab is accessible', async ({ page, api }) => {
    stubStudy(api);
    for (const name of [/^Overview/, /^Details/, /^Access/]) {
      await openTab(page, name);
      await expectAccessible(page);
    }
  });

  test('Samples opens its grid within the screen', async ({ page, api }) => {
    stubStudy(api);
    await openTab(page, /^Samples/);
    await expect(page.locator('[role=grid] tbody tr')).toHaveCount(2);
    await expectFitsViewport(page);
  });
});

test('a study with samples and no runs points to loading one', async ({ page, api }) => {
  stubStudy(api, { pools: [] });
  await page.goto(PATH);
  await expect(page.getByText('No sequenced samples yet.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Load a run' })).toHaveAttribute('href', '/workflows?load=run');
});
