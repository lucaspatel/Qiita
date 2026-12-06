import { expect } from '@playwright/test';
import { poolSample, run, sequencingLab } from '../data/sequencing';
import { test } from '../fixtures';
import { smokePage } from '../smoke';

smokePage('sequencing run', {
  path: '/sequencing/run/1',
  loaded: {
    setup: sequencingLab,
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: '20261020_A01535_0123_BHXYZ' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Pool #2' })).toBeVisible();
      // Each pool's reads per sample, and its depth problems in a line.
      await expect(page.getByRole('img', { name: /^Pool #1: reads per sample/ })).toBeVisible();
      await expect(page.getByTestId('pool-qc').first()).toHaveText('1 no reads · 30 low');
      // The study walk fills in which studies each pool holds.
      await expect(page.getByRole('link', { name: 'Soil carbon' })).toBeVisible();
    }
  }
});

test('sequencing run: a retired ENA import says both', async ({ page, api }) => {
  sequencingLab(api);
  api.reply('get', '/api/v1/sequencing-run/{sequencing_run_idx}', run({ sequencing_run_idx: 2, instrument_run_id: 'PRJEB12345:illumina', retired: true, retired_at: '2026-11-01T00:00:00Z', retire_reason: 'duplicate import' }));
  await page.goto('/sequencing/run/2');
  await expect(page.getByText(/ENA import's stand-in run/)).toBeVisible();
  await expect(page.getByText(/duplicate import/)).toBeVisible();
});

test('sequencing run: a pool line names its depth problems', async ({ page, api }) => {
  sequencingLab(api);
  api.on('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample/list', () => {
    const samples = [
      ...Array.from({ length: 6 }, (_, i) => poolSample({ sequenced_sample_idx: i + 1, sequenced_pool_item_id: `S${i + 1}` })),
      poolSample({ sequenced_sample_idx: 7, sequenced_pool_item_id: 'S7', raw_read_count_r1r2: 0, quality_filtered_read_count_r1r2: 0 }),
      poolSample({ sequenced_sample_idx: 8, sequenced_pool_item_id: 'BLANK.1', raw_read_count_r1r2: 200_000 }),
      poolSample({ sequenced_sample_idx: 9, sequenced_pool_item_id: 'BLANK.2', raw_read_count_r1r2: 300_000 })
    ];
    return { samples, count: samples.length, truncated: false, caller_system_role: 'system_admin' as const };
  });
  await page.goto('/sequencing/run/1');
  await expect(page.getByTestId('pool-qc').first()).toHaveText('1 no reads · 2 high blanks');
});

test.describe('sequencing run: forbidden', () => {
  test('says who can read it', async ({ page, api }) => {
    sequencingLab(api);
    api.reply('get', '/api/v1/auth/whoami', { kind: 'human', principal_idx: 5, email: 'lab@example.org', system_role: 'user', scopes: [], profile_complete: true });
    api.on('get', '/api/v1/sequencing-run/{sequencing_run_idx}', () => ({ status: 403, detail: 'forbidden' }));
    await page.goto('/sequencing/run/1');
    await expect(page.getByText(/wet-lab admin, to view it/)).toBeVisible();
  });
});
