// Adding samples to a study (study page → Add samples): a metadata sheet becomes one
// all-or-nothing POST /study/{idx}/biosample/bulk. The metadata check (metameq, in
// Pyodide) is advisory; its CDN is blocked here, so these never wait on it and the
// upload must still go through.

import { expect, type Page } from '@playwright/test';
import type { FakeApi } from '../api';
import { stubStudy } from '../data/studies';
import { biosampleField, bulkImported, globalField, held } from '../data/workflows';
import { test } from '../fixtures';

const SHEET = ['sample_name\ttube_id\thost_common_name\tph\tnotes', 'gut.1\t0363132553\thuman\t7.1\t', 'gut.2\t\tmouse\t6.8\tlow volume'].join('\n');

// The study already has every field the default sheet names, so only the samples are sent.
const SHEET_FIELDS = [biosampleField(), ...['host_common_name', 'ph', 'notes'].map((display_name, i) => biosampleField({ biosample_study_field_idx: i + 2, display_name, unique_in_study: false }))];

async function openUploader(page: Page, api: FakeApi, fields = SHEET_FIELDS) {
  await page.context().route('**/cdn.jsdelivr.net/pyodide/**', (r) => r.abort());
  stubStudy(api);
  api.reply('get', '/api/v1/study/{study_idx}/biosample-field', fields);
  api.reply('get', '/api/v1/biosample-global-field', [globalField()]);
  await page.goto('/studies/QS7');
  await page.getByRole('button', { name: 'Add samples' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add samples' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function load(page: Page, text = SHEET, name = 'plate1.tsv') {
  await page.getByRole('dialog').locator('input[type=file]').first().setInputFiles({ name, mimeType: 'text/tab-separated-values', buffer: Buffer.from(text) });
}

const uploadButton = (page: Page) => page.getByRole('dialog').getByRole('button', { name: /^((Approve and )?[Uu]pload \d+ samples?|Uploading…)$/ });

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
      ],
      columns: ['host_common_name', 'ph', 'notes', 'matrix_tube_id']
    }
  ]);
});

test('a report to approve is shown, and approving sends its code', async ({ page, api }) => {
  const codes: unknown[] = [];
  api.on('post', '/api/v1/study/{study_idx}/biosample/bulk', (ctx) => {
    const code = (ctx.body as { approval_code?: string }).approval_code;
    codes.push(code);
    if (code === '0123456789ab') return bulkImported(10, 2);
    return {
      status: 409,
      detail: {
        message: 'Review the report, then send it again with its approval code.',
        approval_code: '0123456789ab',
        report: {
          global_field_columns: [],
          study_field_columns: [],
          new_study_local_field_columns: [{ column: 'notes', near_matches: [{ name: 'note', source: 'study', name_kind: 'display_name' }] }],
          blank_cells: [{ column: 'notes', blank_count: 1, row_count: 2 }],
          blank_attribute_cells: [{ column: 'matrix_tube_id', blank_count: 1, row_count: 2 }],
          empty_columns: [],
          new_owner_biosample_id_field: null
        }
      }
    };
  });
  const dialog = await openUploader(page, api);
  await load(page);
  await uploadButton(page).click();
  await expect(dialog.getByText('Nothing is created until you approve.', { exact: false })).toBeVisible();
  await expect(dialog.getByText('like note')).toBeVisible();
  await expect(dialog.getByText('notes (1 of 2), matrix_tube_id (1 of 2)', { exact: false })).toBeVisible();
  await dialog.getByRole('button', { name: 'Approve and upload 2 samples' }).click();
  await expect(dialog.getByText('✓ Created 2 biosamples (QB10–QB11).')).toBeVisible();
  expect(codes).toEqual([undefined, '0123456789ab']);
});

test('a study with no sample id field yet stores the ids under a new one', async ({ page, api }) => {
  const names: string[] = [];
  api.on('post', '/api/v1/study/{study_idx}/biosample/bulk', (ctx) => {
    names.push(...(ctx.body as { rows: { owner_biosample_id_field_name: string }[] }).rows.map((r) => r.owner_biosample_id_field_name));
    return bulkImported(10, 2);
  });
  api.on('post', '/api/v1/study/{study_idx}/biosample-field', (ctx) => biosampleField({ display_name: (ctx.body as { display_name: string }).display_name }));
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
    // A 409 is a sample already in the study: not a value to fix in the sheet.
    await expect(
      dialog.getByText(
        status === 409
          ? 'No samples were created: a sample already in this study is changed on the Samples tab, not added again.'
          : 'No samples were created: fix the named row and upload again.'
      )
    ).toBeVisible();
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

test('the columns the study lacks become its fields before the samples are sent', async ({ page, api }) => {
  const calls: unknown[] = [];
  api.on('post', '/api/v1/study/{study_idx}/biosample-field', (ctx) => {
    calls.push(ctx.body);
    return biosampleField({ display_name: (ctx.body as { display_name: string }).display_name });
  });
  api.on('post', '/api/v1/study/{study_idx}/biosample/bulk', () => {
    calls.push('bulk');
    return bulkImported(10, 2);
  });
  const dialog = await openUploader(page, api, [biosampleField()]);
  await load(page);
  await expect(dialog.getByText('3 new fields')).toBeVisible();
  await uploadButton(page).click();
  await expect(dialog.getByText(/✓ Created 2 biosamples/)).toBeVisible();
  expect(calls).toEqual([
    { display_name: 'host_common_name', biosample_global_field_idx: 4 },
    { display_name: 'ph', data_type: 'numeric' },
    { display_name: 'notes', data_type: 'text' },
    'bulk'
  ]);
});

test('a refused field stops the upload before any sample is sent', async ({ page, api }) => {
  let bulk = 0;
  api.on('post', '/api/v1/study/{study_idx}/biosample-field', () => ({ status: 403, detail: 'member access required' }));
  api.on('post', '/api/v1/study/{study_idx}/biosample/bulk', () => (bulk++, bulkImported(10, 2)));
  const dialog = await openUploader(page, api, [biosampleField()]);
  await load(page);
  await uploadButton(page).click();
  await expect(dialog.getByText('HTTP 403 — creating field host_common_name: member access required')).toBeVisible();
  expect(bulk).toBe(0);
});
