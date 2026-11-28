import { expect } from '@playwright/test';
import { run, sequencingLab } from '../data/sequencing';
import { test } from '../fixtures';
import { smokePage } from '../smoke';

smokePage('sequencing run', {
  path: '/sequencing/run/1',
  loaded: {
    setup: sequencingLab,
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: '20261020_A01535_0123_BHXYZ' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Pool #2' })).toBeVisible();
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

test.describe('sequencing run: forbidden', () => {
  test('says who can read it', async ({ page, api }) => {
    sequencingLab(api);
    api.reply('get', '/api/v1/auth/whoami', { kind: 'human', principal_idx: 5, email: 'lab@example.org', system_role: 'user', scopes: [], profile_complete: true });
    api.on('get', '/api/v1/sequencing-run/{sequencing_run_idx}', () => ({ status: 403, detail: 'forbidden' }));
    await page.goto('/sequencing/run/1');
    await expect(page.getByText(/wet-lab admin, to view it/)).toBeVisible();
  });
});
