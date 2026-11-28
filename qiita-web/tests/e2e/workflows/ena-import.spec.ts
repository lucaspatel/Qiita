// Import from ENA (Workflows → Import): the batch POST the dialog sends for pasted
// accessions, the per-item states a Refresh shows, and the refusals it reports.

import { expect, type Page } from '@playwright/test';
import { accepted, enaBatch, enaItem, enaRun, held } from '../data/workflows';
import { test } from '../fixtures';

const BATCH = /^\/api\/v1\/ena-import-batch$/;

async function openImport(page: Page) {
  await page.goto('/workflows');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Import from ENA (INSDC)' });
  await expect(dialog).toBeVisible();
  return dialog;
}

const submitButton = (page: Page) => page.getByRole('dialog').getByRole('button', { name: /^(Import|Submitting…)/ });

test('pasted accessions are sent once each, without comments or blanks', async ({ page }) => {
  const bodies: unknown[] = [];
  await accepted(page, 'POST', BATCH, (body) => {
    bodies.push(body);
    return enaBatch([enaItem(), enaItem({ idx: 2, ena_study_accession: 'PRJNA000001' })]);
  });
  const dialog = await openImport(page);
  await dialog.getByLabel('Study accessions').fill('# from the paper\nPRJEB11419\n\nPRJNA000001\nPRJEB11419\n');
  await expect(dialog.getByText(/2\s+valid accessions/)).toBeVisible();
  await submitButton(page).click();

  await expect(dialog.getByText('Batch #12')).toBeVisible();
  expect(bodies).toEqual([{ accessions: ['PRJEB11419', 'PRJNA000001'] }]);
  await expect(dialog.getByRole('row', { name: /^PRJNA000001 pending/ })).toBeVisible();
});

test('a malformed line is named before submit and nothing is sent', async ({ page }) => {
  let sent = 0;
  await accepted(page, 'POST', BATCH, () => {
    sent++;
    return enaBatch([]);
  });
  const dialog = await openImport(page);
  await dialog.getByLabel('Study accessions').fill('PRJEB11419\nPRJEB1, PRJEB2');
  await expect(dialog.getByText('1 rejected')).toBeVisible();
  await expect(dialog.getByText(/^line 2: one accession per line/)).toBeVisible();
  await expect(submitButton(page)).toBeDisabled();
  expect(sent).toBe(0);
});

test('Refresh shows each item advancing to its own state', async ({ page, api }) => {
  await accepted(page, 'POST', BATCH, () =>
    enaBatch([enaItem(), enaItem({ idx: 2, ena_study_accession: 'PRJNA000001' })])
  );
  const statusReads: string[] = [];
  api.on('get', '/api/v1/ena-import-batch/{ena_import_batch_idx}', ({ params }) => {
    statusReads.push(params.ena_import_batch_idx);
    return enaBatch([
      enaItem({ state: 'done', study_idx: 31, download_work_ticket_idxs: [501], ena_runs: [enaRun(), enaRun({ run_accession: 'ERR1160847' })] }),
      enaItem({ idx: 2, ena_study_accession: 'PRJNA000001', state: 'failed', failure_reason: 'study is not public' })
    ]);
  });
  const dialog = await openImport(page);
  await dialog.getByLabel('Study accessions').fill('PRJEB11419\nPRJNA000001');
  await submitButton(page).click();
  await expect(dialog.getByText('· working…')).toBeVisible();
  await expect(dialog.getByText('pending')).toHaveCount(2);

  await dialog.getByRole('button', { name: 'Refresh' }).click();
  await expect(dialog.getByText('· all items terminal')).toBeVisible();
  expect(statusReads).toEqual(['12']);
  const done = dialog.getByRole('row', { name: /^PRJEB11419 / });
  await expect(done.getByRole('cell').nth(1)).toHaveText('done');
  await expect(done.getByRole('link', { name: '#31' })).toHaveAttribute('href', '/studies/31');
  await expect(done.getByRole('link', { name: '#501' })).toHaveAttribute('href', '/tickets/501');
  await expect(done).toContainText('2 runs');
  const failed = dialog.getByRole('row', { name: /^PRJNA000001 / });
  await expect(failed.getByRole('cell').nth(1)).toContainText('failed');
  await expect(failed.getByRole('cell').nth(1)).toContainText('study is not public');
});

test('a failed item with no reason says so rather than showing nothing', async ({ page, api }) => {
  await accepted(page, 'POST', BATCH, () => enaBatch([enaItem()]));
  api.reply('get', '/api/v1/ena-import-batch/{ena_import_batch_idx}', enaBatch([enaItem({ state: 'failed' })]));
  const dialog = await openImport(page);
  await dialog.getByLabel('Study accessions').fill('PRJEB11419');
  await submitButton(page).click();
  await dialog.getByRole('button', { name: 'Refresh' }).click();
  await expect(dialog.getByText('No reason recorded.')).toBeVisible();
});

test('a batch whose items ended completed_partial reads as finished, not working', async ({ page, api }) => {
  await accepted(page, 'POST', BATCH, () => enaBatch([enaItem()]));
  api.reply('get', '/api/v1/ena-import-batch/{ena_import_batch_idx}', enaBatch([enaItem({ state: 'completed_partial' })]));
  const dialog = await openImport(page);
  await dialog.getByLabel('Study accessions').fill('PRJEB11419');
  await submitButton(page).click();
  await dialog.getByRole('button', { name: 'Refresh' }).click();
  await expect(dialog.getByText('· all items terminal')).toBeVisible();
});

for (const status of [409, 422]) {
  test(`a ${status} refusal is shown and the accessions stay to fix`, async ({ page }) => {
    await accepted(page, 'POST', BATCH, () => ({ status, detail: 'accessions: PRJEB11419 is already being imported' }));
    const dialog = await openImport(page);
    await dialog.getByLabel('Study accessions').fill('PRJEB11419');
    await submitButton(page).click();
    await expect(dialog.getByText(`HTTP ${status} — accessions: PRJEB11419 is already being imported`)).toBeVisible();
    await expect(dialog.getByLabel('Study accessions')).toHaveValue('PRJEB11419');
    await expect(dialog.getByText(/^Batch #/)).toHaveCount(0);
    await expect(submitButton(page)).toBeEnabled();
  });
}

test('a server error on Refresh is shown', async ({ page, api }) => {
  await accepted(page, 'POST', BATCH, () => enaBatch([enaItem()]));
  api.on('get', '/api/v1/ena-import-batch/{ena_import_batch_idx}', () => ({ status: 500, detail: 'Internal Server Error' }));
  const dialog = await openImport(page);
  await dialog.getByLabel('Study accessions').fill('PRJEB11419');
  await submitButton(page).click();
  await dialog.getByRole('button', { name: 'Refresh' }).click();
  await expect(dialog.getByText('HTTP 500 — Internal Server Error')).toBeVisible();
});

test('the import button is disabled while the batch is being submitted', async ({ page }) => {
  const { gate, release } = held();
  let sent = 0;
  await accepted(page, 'POST', BATCH, async () => {
    sent++;
    await gate;
    return enaBatch([enaItem()]);
  });
  const dialog = await openImport(page);
  await dialog.getByLabel('Study accessions').fill('PRJEB11419');
  await submitButton(page).click();
  await expect(submitButton(page)).toHaveText('Submitting…');
  await expect(submitButton(page)).toBeDisabled();
  await submitButton(page).click({ force: true });
  release();
  await expect(dialog.getByText('Batch #12')).toBeVisible();
  expect(sent).toBe(1);
});
