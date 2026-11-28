// Adding samples to a study (study page → Add samples): a metadata sheet becomes one
// all-or-nothing POST /study/{idx}/biosample/bulk. The metadata check (metameq, in
// Pyodide) is advisory; its CDN is blocked here, so these never wait on it and the
// upload must still go through.

import { expect, type Page } from '@playwright/test';
import type { FakeApi } from '../api';
import { stubStudy } from '../data/studies';
import { biosampleField, bulkImported, held } from '../data/workflows';
import { test } from '../fixtures';

const SHEET = ['sample_name\ttube_id\thost_common_name\tph\tnotes', 'gut.1\t0363132553\thuman\t7.1\t', 'gut.2\t\tmouse\t6.8\tlow volume'].join('\n');

async function openUploader(page: Page, api: FakeApi, fields = [biosampleField()]) {
  await page.context().route('**/cdn.jsdelivr.net/pyodide/**', (r) => r.abort());
  stubStudy(api);
  api.reply('get', '/api/v1/study/{study_idx}/biosample-field', fields);
  await page.goto('/studies/QS7');
  await page.getByRole('button', { name: 'Add samples' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add samples' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function load(page: Page, text = SHEET, name = 'plate1.tsv') {
  await page.getByRole('dialog').locator('input[type=file]').first().setInputFiles({ name, mimeType: 'text/tab-separated-values', buffer: Buffer.from(text) });
}

const uploadButton = (page: Page) => page.getByRole('dialog').getByRole('button', { name: /^(Upload \d+ samples?|Uploading…)$/ });

test('the picker offers the sheet types it reads', async ({ page, api }) => {
  const dialog = await openUploader(page, api);
  const accept = (await dialog.locator('input[type=file]').first().getAttribute('accept'))?.split(',') ?? [];
  expect(accept).toEqual(expect.arrayContaining(['.tsv', '.csv']));
});

test('each row is sent by its sample_name, its tube apart, and only non-empty fields', async ({ page, api }) => {
  const bodies: unknown[] = [];
  const studies: string[] = [];
  api.on('post', '/api/v1/study/{study_idx}/biosample/bulk', (ctx) => {
    studies.push(ctx.params.study_idx);
    bodies.push(ctx.body);
    return bulkImported(10, 2);
  });
  const dialog = await openUploader(page, api);
  await load(page);
  await expect(dialog.getByText('2 rows × 5 columns')).toBeVisible();
  await uploadButton(page).click();

  await expect(dialog.getByText('✓ Created 2 biosamples (QB10–QB11).')).toBeVisible();
  expect(studies).toEqual(['7']);
  expect(bodies).toEqual([
    {
      rows: [
        {
          owner_idx: 1,
          owner_biosample_id_field_name: 'sample_name',
          owner_biosample_id_value: 'gut.1',
          metadata: { host_common_name: 'human', ph: '7.1' },
          matrix_tube_id: '0363132553'
        },
        {
          owner_idx: 1,
          owner_biosample_id_field_name: 'sample_name',
          owner_biosample_id_value: 'gut.2',
          metadata: { host_common_name: 'mouse', ph: '6.8', notes: 'low volume' },
          matrix_tube_id: null
        }
      ]
    }
  ]);
});

test('a study with no sample id field yet stores the ids under a new one', async ({ page, api }) => {
  const names: string[] = [];
  api.on('post', '/api/v1/study/{study_idx}/biosample/bulk', (ctx) => {
    names.push(...(ctx.body as { rows: { owner_biosample_id_field_name: string }[] }).rows.map((r) => r.owner_biosample_id_field_name));
    return bulkImported(10, 2);
  });
  const dialog = await openUploader(page, api, []);
  await load(page);
  await expect(dialog.getByText('(new)')).toBeVisible();
  await uploadButton(page).click();
  await expect(dialog.getByText(/✓ Created 2 biosamples/)).toBeVisible();
  expect(names).toEqual(['owner sample name', 'owner sample name']);
});

test('a sheet without a sample_name column cannot be uploaded', async ({ page, api }) => {
  const dialog = await openUploader(page, api);
  await load(page, 'name\tph\ngut.1\t7');
  await expect(dialog.getByText(/The sheet has no\s+sample_name\s+column/)).toBeVisible();
  await expect(uploadButton(page)).toBeDisabled();
});

for (const status of [409, 422]) {
  test(`a ${status} refusal names the row, says nothing was created, and keeps the sheet`, async ({ page, api }) => {
    api.on('post', '/api/v1/study/{study_idx}/biosample/bulk', () => ({ status, detail: 'row 2: sample_name gut.2 already exists in this study' }));
    const dialog = await openUploader(page, api);
    await load(page);
    await uploadButton(page).click();
    await expect(dialog.getByText(`HTTP ${status} — row 2: sample_name gut.2 already exists in this study`)).toBeVisible();
    await expect(dialog.getByText('Nothing was created: fix the named row and upload again.')).toBeVisible();
    await expect(dialog.getByText('2 rows × 5 columns')).toBeVisible();
    await expect(dialog.getByText(/✓ Created/)).toHaveCount(0);
    await expect(uploadButton(page)).toBeEnabled();
  });
}

test('a server error is shown and the same sheet can be sent again', async ({ page, api }) => {
  let n = 0;
  api.on('post', '/api/v1/study/{study_idx}/biosample/bulk', () =>
    ++n === 1 ? { status: 500, detail: 'Internal Server Error' } : bulkImported(10, 2)
  );
  const dialog = await openUploader(page, api);
  await load(page);
  await uploadButton(page).click();
  await expect(dialog.getByText('HTTP 500 — Internal Server Error')).toBeVisible();
  await uploadButton(page).click();
  await expect(dialog.getByText('✓ Created 2 biosamples (QB10–QB11).')).toBeVisible();
  expect(n).toBe(2);
});

test('the upload button is disabled while the upload is in flight', async ({ page, api }) => {
  const { gate, release } = held();
  let sent = 0;
  api.on('post', '/api/v1/study/{study_idx}/biosample/bulk', async () => {
    sent++;
    await gate;
    return bulkImported(10, 2);
  });
  const dialog = await openUploader(page, api);
  await load(page);
  await uploadButton(page).click();
  await expect(uploadButton(page)).toHaveText('Uploading…');
  await expect(uploadButton(page)).toBeDisabled();
  await uploadButton(page).click({ force: true });
  release();
  await expect(dialog.getByText(/✓ Created 2 biosamples/)).toBeVisible();
  expect(sent).toBe(1);
});
