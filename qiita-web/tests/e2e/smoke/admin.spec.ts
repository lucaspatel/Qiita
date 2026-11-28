import { expect } from '@playwright/test';
import { expectAccessible, expectFitsViewport, expectTapTargets } from '../checks';
import { fanoutCohort, fanoutList, principalLookup, whoami } from '../data/admin';
import { test } from '../fixtures';
import { smokePage } from '../smoke';

const cohorts = fanoutList([
  fanoutCohort(),
  fanoutCohort({ kind: 'align_block', key: 202, label: 'Align block 202', failed: 3, fail_stopped: true, override: 4, max_inflight: 4 })
]);

smokePage('admin', {
  path: '/admin',
  loaded: {
    setup: (api) => api.reply('get', '/api/v1/work-ticket/fanout', cohorts),
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Admin' })).toBeVisible();
      await expect(page.getByText('Align block 202')).toBeVisible();
    }
  },
  empty: {
    setup: (api) => api.reply('get', '/api/v1/work-ticket/fanout', fanoutList([])),
    ready: async (page) => {
      await expect(page.getByText('No cohorts are holding work.')).toBeVisible();
    }
  }
});

test.describe('admin, other states', () => {
  test('a plain user is told the console is for system administrators', async ({ page, api }, info) => {
    api.reply('get', '/api/v1/auth/whoami', whoami('user'));
    await page.goto('/admin');
    await expect(page.getByText('This console is for system administrators.')).toBeVisible();
    await expect(page.getByText('Dispatch throttle', { exact: true })).toHaveCount(0);
    expect(api.calls.filter((c) => c.includes('fanout'))).toEqual([]);
    await expectFitsViewport(page);
    await expectAccessible(page);
    if (info.project.use.isMobile) await expectTapTargets(page);
  });

  test('a looked-up principal and the revoke dialog fit and are accessible', async ({ page, api }, info) => {
    api.reply('get', '/api/v1/work-ticket/fanout', cohorts);
    api.reply('post', '/api/v1/admin/principal/lookup-by-email', principalLookup());
    await page.goto('/admin');
    await page.getByRole('textbox', { name: 'Email' }).fill('someone@example.org');
    await page.getByRole('button', { name: 'Look up' }).click();
    await expect(page.getByText('principal #7')).toBeVisible();
    await expectFitsViewport(page);
    await expectAccessible(page);
    if (info.project.use.isMobile) await expectTapTargets(page);
    await page.getByRole('button', { name: 'Revoke all tokens' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectFitsViewport(page);
    await expectAccessible(page);
  });
});
