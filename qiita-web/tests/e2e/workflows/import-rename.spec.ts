// Add samples: renaming a column to a field the bulk import's report suggests. The
// report and its near matches are the server's; here a fake import answers them from a
// fixed catalog, and the page only applies the pick to the names it sends.

import { expect, type Locator, type Page } from '@playwright/test';
import type { Fail, FakeApi } from '../api';
import { stubStudy } from '../data/studies';
import { biosampleField, bulkImported, globalField } from '../data/workflows';
import { test } from '../fixtures';

/** A column the report lists as a new text field. */
const newField = (dialog: Locator, name: string) =>
  dialog.locator('li', { hasText: 'New text fields' }).locator('code', { hasText: new RegExp(`^${name}$`) });

// The head of scripts/seed_messy_studies.py's messy-headers sheet, its id column named
// sample_name so the uploader can key the rows.
const MESSY = [
  'sample_name\tSample Type\tHost\tCollection Date\tLat.\tLong.\tWeight (kg)\tTemp °C\tUnnamed: 8\tsex\tGender\tNotes',
  'JUNK-01\tstool\thuman\t1/1/2024\t32.701\t-117.101\t53\t-70\t\tF\tfemale\tredo extraction',
  'JUNK-02\tstool\tHomo sapiens\t1/2/2024\t32.702\t-117.102\t75\t-79\t\tF\tfemale\t',
  'JUNK-03\tStool\thuman\t2024-01-03\t32.703\t-117.103\t160 lbs\t-77\t\tM\tfemale\t'
].join('\n');

type NearMatch = { name: string; source: 'global' | 'study'; name_kind: 'display_name' | 'internal_name' };
type Body = { columns: string[]; approval_code?: string; rows: { metadata: Record<string, string> }[] };

// The fields the fake study answers to, and the names it offers as near matches.
const FIELDS = new Set(['sample type', 'collection date', 'sex']);
const CATALOG: NearMatch[] = [
  { name: 'sample type', source: 'global', name_kind: 'display_name' },
  { name: 'sample_type', source: 'global', name_kind: 'internal_name' },
  { name: 'collection date', source: 'global', name_kind: 'display_name' },
  { name: 'sex', source: 'study', name_kind: 'display_name' },
  { name: 'sample_name', source: 'study', name_kind: 'display_name' },
  { name: 'owner sample name', source: 'study', name_kind: 'display_name' }
];
const fold = (s: string) => s.replace(/_/g, ' ').toLowerCase().split(/\s+/).filter(Boolean).join(' ');

/** The import's report on `body`, with a code naming it. */
function preview(body: Body) {
  const filled = body.columns.filter((c) => body.rows.some((r) => r.metadata[c]));
  const report = {
    global_field_columns: [],
    study_field_columns: filled.filter((c) => FIELDS.has(c)).map((column) => ({ column, data_type: 'text', linked_global_internal_name: null })),
    new_study_local_field_columns: filled
      .filter((c) => !FIELDS.has(c) && c !== 'matrix_tube_id')
      .map((column) => ({ column, near_matches: CATALOG.filter((m) => fold(m.name) === fold(column)) })),
    blank_cells: [],
    blank_attribute_cells: [],
    empty_columns: body.columns.filter((c) => !filled.includes(c)),
    new_owner_biosample_id_field: null
  };
  return { message: 'Review the report.', approval_code: JSON.stringify(report.study_field_columns.map((c) => c.column)), report };
}

/** A fake import: a report until its code comes back, then the samples. `fail` answers
 *  the nth request instead. */
function fakeImport(api: FakeApi, fail: Record<number, Fail> = {}) {
  const sent: Body[] = [];
  api.on('post', '/api/v1/study/{study_idx}/biosample/bulk', (ctx) => {
    const body = ctx.body as Body;
    sent.push(body);
    if (fail[sent.length]) return fail[sent.length];
    const p = preview(body);
    return body.approval_code === p.approval_code ? bulkImported(10, body.rows.length) : { status: 409, detail: p };
  });
  return sent;
}

async function open(page: Page, api: FakeApi, sheet = MESSY, idField = true) {
  await page.context().route('**/cdn.jsdelivr.net/pyodide/**', (r) => r.abort());
  stubStudy(api);
  api.reply('get', '/api/v1/study/{study_idx}/biosample-field', [
    ...(idField ? [biosampleField()] : []),
    biosampleField({ biosample_study_field_idx: 2, display_name: 'sex', unique_in_study: false, description: 'Biological sex' })
  ]);
  api.reply('get', '/api/v1/biosample-global-field', [
    globalField({ biosample_global_field_idx: 4, internal_name: 'sample_type', display_name: 'sample type', description: 'What was sampled, in your words' }),
    globalField({ biosample_global_field_idx: 5, internal_name: 'collection_date', display_name: 'collection date', description: null, terminology_idx: null })
  ]);
  await page.goto('/studies/QS7');
  await page.getByRole('button', { name: 'Add samples' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add samples' });
  await dialog.locator('input[type=file]').first().setInputFiles({ name: 'messy-headers.tsv', mimeType: 'text/tab-separated-values', buffer: Buffer.from(sheet) });
  return dialog;
}

const upload = (page: Page) => page.getByRole('dialog').getByRole('button', { name: /^((Approve and )?[Uu]pload \d+ samples?|Uploading…|Checking…)$/ });

test('a column like no field is listed as new, with nothing to rename it to', async ({ page, api }) => {
  fakeImport(api);
  const dialog = await open(page, api, 'sample_name\tHost\tNotes\nA.1\thuman\tok\nA.2\tmouse\t');
  await upload(page).click();
  await expect(newField(dialog, 'Host')).toBeVisible();
  await expect(newField(dialog, 'Notes')).toBeVisible();
  await expect(dialog.getByText('Similar names can be different fields.', { exact: false })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: /^Rename to / })).toHaveCount(0);
});

test('a near match renames the column, refreshes the report, and is undone', async ({ page, api }) => {
  const sent = fakeImport(api);
  const dialog = await open(page, api);
  await upload(page).click();
  await expect(dialog.getByText('Similar names can be different fields.', { exact: false })).toBeVisible();
  // Each suggestion says what the field is, or that nothing does.
  await expect(dialog.getByText('global field, text: What was sampled, in your words')).toBeVisible();
  await expect(dialog.getByText('global field, text: no description')).toBeVisible();
  // A global's internal name would still name no field, so only display names are offered.
  await expect(dialog.getByRole('button', { name: 'Rename to sample type' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Rename to sample_type' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Rename to collection date' })).toBeVisible();
  await expect(newField(dialog, 'Host')).toBeVisible();
  // Approving without the rename still creates it, so the report still names it.
  await expect(newField(dialog, 'Sample Type')).toBeVisible();

  await dialog.getByRole('button', { name: 'Rename to sample type' }).click();
  await expect(dialog.getByText('Renamed Sample Type → sample type')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Rename to sample type' })).toHaveCount(0);
  await expect(dialog.getByRole('columnheader', { name: /sample type \(was Sample Type\)/ })).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[1].approval_code).toBeUndefined();
  expect(sent[1].columns).toContain('sample type');
  expect(sent[1].columns).not.toContain('Sample Type');
  expect(sent[1].rows[0].metadata['sample type']).toBe('stool');

  await dialog.getByRole('button', { name: 'Undo' }).click();
  await expect(dialog.getByRole('button', { name: 'Rename to sample type' })).toBeVisible();
  await expect(dialog.getByText(/^Renamed/)).toHaveCount(0);
  expect(sent[2].columns).toContain('Sample Type');

  await dialog.getByRole('button', { name: 'Rename to sample type' }).click();
  await dialog.getByRole('button', { name: 'Rename to collection date' }).click();
  await expect(dialog.getByText('Renamed Collection Date → collection date')).toBeVisible();
  await expect(dialog.getByText('Similar names can be different fields.', { exact: false })).toHaveCount(0);
  await upload(page).click();
  await expect(dialog.getByText('✓ Created 3 biosamples (QB10–QB12).')).toBeVisible();
  const approved = sent.at(-1)!;
  expect(approved.approval_code).toBe(JSON.stringify(['sample type', 'collection date', 'sex']));
  expect(Object.keys(approved.rows[0].metadata)).toEqual(expect.arrayContaining(['sample type', 'collection date']));
});

test('a rename to a name another column has is refused, and nothing is sent', async ({ page, api }) => {
  const sent = fakeImport(api);
  // A lab sheet with both spellings: `Sex` is new and like the study's `sex`.
  const dialog = await open(page, api, MESSY.replace('\tGender\t', '\tSex\t'));
  await upload(page).click();
  await dialog.getByRole('button', { name: 'Rename to sex' }).click();
  await expect(dialog.getByText('Another column is already named sex')).toBeVisible();
  await expect(dialog.getByText(/^Renamed/)).toHaveCount(0);
  expect(sent).toHaveLength(1);
});

test('a refresh the server fails says so, and the rename can still be undone', async ({ page, api }) => {
  const sent = fakeImport(api, { 2: { status: 500, detail: 'Internal Server Error' } });
  const dialog = await open(page, api);
  await upload(page).click();
  await dialog.getByRole('button', { name: 'Rename to sample type' }).click();
  await expect(dialog.getByText("Couldn't refresh the report: HTTP 500 — Internal Server Error")).toBeVisible();
  await expect(dialog.getByText('Check before uploading', { exact: false })).toHaveCount(0);
  await expect(upload(page)).toHaveText('Upload 3 samples');
  await dialog.getByRole('button', { name: 'Undo' }).click();
  await expect(dialog.getByRole('button', { name: 'Rename to sample type' })).toBeVisible();
  await expect(dialog.getByText("Couldn't refresh the report", { exact: false })).toHaveCount(0);
  expect(sent).toHaveLength(3);
});

test("a rename to the sample id field's name is refused", async ({ page, api }) => {
  const sent = fakeImport(api);
  const dialog = await open(page, api, 'sample_name\tSample_Name\nA.1\tx\nA.2\ty');
  await upload(page).click();
  await dialog.getByRole('button', { name: 'Rename to sample_name' }).click();
  await expect(dialog.getByText('Another column is already named sample_name')).toBeVisible();
  expect(sent).toHaveLength(1);
});

test('two columns sent under one name block the upload', async ({ page, api }) => {
  fakeImport(api);
  // The first tube column is sent as matrix_tube_id; the second keeps that name.
  const dialog = await open(page, api, 'sample_name\ttube_id\tmatrix_tube_id\nA.1\t1\t2\nA.2\t3\t4');
  await expect(dialog.getByText('Two columns are named matrix_tube_id.')).toBeVisible();
  await expect(upload(page)).toBeDisabled();
});

test('a refresh refused for a sample already in the study says so as an upload does', async ({ page, api }) => {
  fakeImport(api, { 2: { status: 409, detail: 'row 0: sample_name JUNK-01 already exists in this study' } });
  const dialog = await open(page, api);
  await upload(page).click();
  await dialog.getByRole('button', { name: 'Rename to sample type' }).click();
  await expect(dialog.getByText('changed on the Samples tab, not added again', { exact: false })).toBeVisible();
  await expect(dialog.getByText("Couldn't refresh the report", { exact: false })).toHaveCount(0);
});

test('a suggestion whose field list could not be read says so, not that it has no description', async ({ page, api }) => {
  fakeImport(api);
  const dialog = await open(page, api);
  api.on('get', '/api/v1/biosample-global-field', () => ({ status: 503, detail: 'Service Unavailable' }));
  await page.reload();
  await page.getByRole('button', { name: 'Add samples' }).click();
  await dialog.locator('input[type=file]').first().setInputFiles({ name: 'messy-headers.tsv', mimeType: 'text/tab-separated-values', buffer: Buffer.from(MESSY) });
  await upload(page).click();
  await expect(dialog.getByText("global field: details couldn't be loaded").first()).toBeVisible();
  await expect(dialog.getByText('no description')).toHaveCount(0);
});

test("a rename to a new sample id field's name is refused by naming that field", async ({ page, api }) => {
  const sent = fakeImport(api);
  // A study with no id field yet stores the ids under a new one, `owner sample name`.
  const dialog = await open(page, api, 'sample_name\tOwner Sample Name\nA.1\tx\nA.2\ty', false);
  await upload(page).click();
  await dialog.getByRole('button', { name: 'Rename to owner sample name' }).click();
  await expect(dialog.getByText('Sample ids are stored as owner sample name')).toBeVisible();
  await expect(dialog.getByText(/^Renamed/)).toHaveCount(0);
  expect(sent).toHaveLength(1);
});
