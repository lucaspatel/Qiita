import { expect } from '@playwright/test';
import { expectAccessible, expectFitsViewport } from '../checks';
import { sequencingLab } from '../data/sequencing';
import { test } from '../fixtures';
import { smokePage } from '../smoke';

smokePage('sequencing pool', {
  path: '/sequencing/pool/1/1',
  loaded: {
    setup: sequencingLab,
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Pool #1' })).toBeVisible();
      await expect(page.getByText('plate_1_preflight.tsv')).toBeVisible();
      await expect(page.getByText('SAMEA1000011')).toBeVisible();
      await expect(page.getByText('ERR9000001')).toBeVisible();
    }
  }
});

test('sequencing pool: listing the accession-only samples fits, accessibly', async ({ page, api }) => {
  sequencingLab(api);
  await page.goto('/sequencing/pool/1/1');
  await page.getByRole('button', { name: /List the 1 samples with only these/ }).click();
  await expect(page.getByText('SAMEA1000012').first()).toBeVisible();
  await expectFitsViewport(page);
  await expectAccessible(page);
});

test('sequencing pool: without per-sample access it keeps the totals', async ({ page, api }) => {
  sequencingLab(api);
  api.reply('get', '/api/v1/auth/whoami', { kind: 'human', principal_idx: 5, email: 'lab@example.org', system_role: 'user', scopes: [], profile_complete: true });
  for (const p of ['/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample/list', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample/exceptions', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/qc-report'] as const)
    api.on('get', p, () => ({ status: 403, detail: 'forbidden' }));
  await page.goto('/sequencing/pool/1/1');
  await expect(page.getByText('Per-sample detail is for wet-lab admins.')).toBeVisible();
  await expect(page.getByText('plate_1_preflight.tsv')).toBeVisible();
});
