// A wet-lab user adding samples from their metadata sheet (study page → Add samples): the
// sheet loads into the grid, metameq's findings mark its cells and list below it, the
// user fixes them in place, and Upload sends the sheet as fixed. metameq here is the
// stand-in worker (tests/e2e/metameq.ts), so each check answers at once.

import { expect, type Locator, type Page } from '@playwright/test';
import type { FakeApi } from '../api';
import { BLANK, HUMAN_STOOL, humans, tsv, type Row } from '../data/metadata';
import { idxs, stubStudy, studyBiosample } from '../data/studies';
import { biosampleField, bulkImported, globalField } from '../data/workflows';
import { cell, columnValues, test, typeInto } from '../fixtures';
import { fakeMetameq, runCheck, type FakeMetameqOptions } from '../metameq';

type Bulk = { rows: { owner_biosample_id_value: string; metadata: Record<string, string>; matrix_tube_id: string | null }[] };

/** The study already has a field for every column the clean sheet names. */
const KNOWN = ['host_common_name', 'sample_type', 'host_taxid', 'collection_timestamp', 'latitude', 'longitude', 'host_age', 'tube_id'];
const FIELDS = [
  biosampleField(),
  ...KNOWN.map((display_name, i) => biosampleField({ biosample_study_field_idx: i + 2, display_name, unique_in_study: false }))
];

/** `stored`: the study's samples, each row as its study-local metadata. */
async function openUploader(page: Page, api: FakeApi, { metameq = {} as FakeMetameqOptions, fields = FIELDS, stored = [] as Row[] } = {}) {
  await fakeMetameq(page, metameq);
  stubStudy(api);
  if (stored.length)
    // Newest handler wins: list-idxs goes after the {idx} route it would otherwise match.
    api
      .on('get', '/api/v1/study/{study_idx}/biosample/{biosample_idx}', ({ params }) => studyBiosample(Number(params.biosample_idx), {}, stored[Number(params.biosample_idx) - 1]))
      .reply('get', '/api/v1/study/{study_idx}/biosample/list-idxs', idxs(stored.map((_, i) => i + 1)));
  api.reply('get', '/api/v1/study/{study_idx}/biosample-field', fields);
  api.reply('get', '/api/v1/biosample-global-field', [globalField()]);
  const sent: Bulk[] = [];
  api.on('post', '/api/v1/study/{study_idx}/biosample/bulk', (ctx) => {
    sent.push(ctx.body as Bulk);
    return bulkImported(10, (ctx.body as Bulk).rows.length);
  });
  await page.goto('/studies/QS7');
  await page.getByRole('button', { name: 'Add samples' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add samples' });
  await expect(dialog).toBeVisible();
  return { dialog, sent };
}

/** Load a sheet and click Validate: nothing is checked until then. */
async function load(page: Page, text: string | Buffer, name = 'plate1.tsv', check = true) {
  const buffer = typeof text === 'string' ? Buffer.from(text) : text;
  await page.getByRole('dialog').locator('input[type=file]').first().setInputFiles({ name, mimeType: 'text/tab-separated-values', buffer });
  if (check) await runCheck(page.getByRole('dialog'));
}

const uploadButton = (page: Page) => page.getByRole('dialog').getByRole('button', { name: /^(Upload \d+ samples?|Uploading…)$/ });
const findings = (page: Page) => page.getByRole('region', { name: 'Things to fix' }).or(page.locator('section[aria-label="Things to fix"]'));
/** The findings list, once the check has answered. */
async function checked(page: Page) {
  await expect(findings(page).or(page.getByRole('status').getByText('Nothing to fix'))).toBeVisible();
  return findings(page);
}
/** Whether a cell is marked as having a finding. */
const flagged = (td: Locator) => expect(td).toHaveClass(/\bbg-red-50\b/);
const clear = (td: Locator) => expect(td).not.toHaveClass(/\bbg-red-50\b/);
/** The selection outline drawn inside a selected cell. */
const selected = (td: Locator) => td.locator('div.border-teal-600');
const metadataOf = (b: Bulk, name: string) => b.rows.find((r) => r.owner_biosample_id_value === name)?.metadata;

test('a clean sheet passes every rule and uploads as it is', async ({ page, api }) => {
  const { dialog, sent } = await openUploader(page, api);
  const rows = humans(3);
  await load(page, tsv(rows));
  await expect(dialog.getByText('3 × 8', { exact: true })).toBeVisible();
  await checked(page);
  await expect(page.getByRole('status').getByText('Nothing to fix')).toBeVisible();
  await expect(page.locator('section[aria-label="Things to fix"]')).toHaveCount(0);
  await expect(dialog.getByText(/\d+ changed/)).toHaveCount(0);

  await uploadButton(page).click();
  await expect(dialog.getByText('✓ Created 3 biosamples (QB10–QB12).')).toBeVisible();
  expect(sent).toHaveLength(1);
  const { sample_name, ...metadata } = rows[0];
  expect(sent[0].rows[0]).toMatchObject({ owner_biosample_id_value: sample_name, metadata });
});

test("values that don't fit their field are marked on their cells and listed, each a click from its cell", async ({ page, api }) => {
  await openUploader(page, api);
  await load(
    page,
    tsv([
      ...humans(1),
      { sample_name: 'gut.2', ...HUMAN_STOOL, collection_timestamp: 'yesterday' },
      { sample_name: 'gut.3', ...HUMAN_STOOL, collection_timestamp: '3/14/2026', latitude: '32.88 N' },
      { sample_name: 'gut.4', ...HUMAN_STOOL, latitude: '132.5', host_age: '3 months' }
    ])
  );
  const list = await checked(page);
  await expect(list.getByText('5 things to fix')).toBeVisible();
  await expect(list.getByText("'yesterday' is not a date", { exact: false })).toBeVisible();
  await expect(list.getByText("'3/14/2026' is not a date", { exact: false })).toBeVisible();
  await expect(list.getByText("'32.88 N' is not a number", { exact: false })).toBeVisible();
  await expect(list.getByText('max value is 90.0')).toBeVisible();
  await expect(list.getByText("'3 months' is not a number", { exact: false })).toBeVisible();

  // Each finding marks its own cell, with the message as the cell's tooltip.
  const ts = await cell(page, 'collection_timestamp', 1);
  await flagged(ts);
  await expect(ts).toHaveAttribute('title', /'yesterday' is not a date/);
  await expect(await cell(page, 'latitude', 3)).toHaveAttribute('title', 'max value is 90.0');
  await clear(await cell(page, 'latitude', 0));

  // A finding's chip selects its cell.
  await list.locator('li', { hasText: "'3 months' is not a number" }).getByRole('button', { name: 'gut.4' }).click();
  await expect(selected(await cell(page, 'host_age', 3))).toBeAttached();
  await expect(selected(await cell(page, 'latitude', 3))).toHaveCount(0);
});

test('a must-fix finding holds Upload until its cell is fixed', async ({ page, api }) => {
  await openUploader(page, api);
  await load(page, tsv([{ sample_name: 'gut.1', ...HUMAN_STOOL, host_age: '3 months' }]));
  const list = await checked(page);
  await expect(uploadButton(page)).toBeDisabled();
  await expect(uploadButton(page)).toHaveAttribute('title', 'Fix the 1 must-fix finding first');
  await list.getByRole('button', { name: 'gut.1' }).click();
  await page.keyboard.type('3');
  await page.keyboard.press('Enter');
  await expect(uploadButton(page)).toBeEnabled();
});

test("after picking a finding the user can type the fix straight into its cell", async ({ page, api }) => {
  await openUploader(page, api);
  await load(page, tsv([{ sample_name: 'gut.1', ...HUMAN_STOOL, host_age: '3 months' }]));
  const list = await checked(page);
  await list.getByRole('button', { name: 'gut.1' }).click();
  await page.keyboard.type('3');
  await page.keyboard.press('Enter');
  await expect(await cell(page, 'host_age', 0)).toHaveText('3', { timeout: 2_000 });
});

test('editing a flagged cell clears its finding, counts as a change, and is what uploads', async ({ page, api }) => {
  const { dialog, sent } = await openUploader(page, api);
  await load(page, tsv([...humans(1), { sample_name: 'gut.2', ...HUMAN_STOOL, collection_timestamp: 'yesterday' }]));
  const list = await checked(page);
  await expect(list.getByText('1 thing to fix')).toBeVisible();

  await typeInto(page, 'collection_timestamp', 1, '2026-01-04');
  await expect(dialog.getByText('1 changed')).toBeVisible();
  await expect(page.getByRole('status').getByText('Nothing to fix')).toBeVisible();
  const td = await cell(page, 'collection_timestamp', 1);
  await expect(td).toHaveText('2026-01-04');
  await clear(td);
  await expect(td).toHaveClass(/\bbg-teal-50\b/);

  await uploadButton(page).click();
  await expect(dialog.getByText(/✓ Created 2 biosamples/)).toBeVisible();
  expect(metadataOf(sent[0], 'gut.2')?.collection_timestamp).toBe('2026-01-04');
});

test("an edited cell's tooltip names the value it replaced, once", async ({ page, api }) => {
  await openUploader(page, api);
  await load(page, tsv([{ sample_name: 'gut.1', ...HUMAN_STOOL, collection_timestamp: 'yesterday' }]));
  await checked(page);
  await typeInto(page, 'collection_timestamp', 0, '2026-01-04');
  await expect(await cell(page, 'collection_timestamp', 0)).toHaveAttribute('title', "Was 'yesterday'", { timeout: 2_000 });
});

test('a fix that is still wrong keeps the cell flagged with the new value', async ({ page, api }) => {
  await openUploader(page, api);
  await load(page, tsv([{ sample_name: 'gut.1', ...HUMAN_STOOL, collection_timestamp: 'yesterday' }]));
  const list = await checked(page);
  await typeInto(page, 'collection_timestamp', 0, '14/03/2026');
  await expect(list.getByText("'14/03/2026' is not a date", { exact: false })).toBeVisible();
  await expect(list.getByText("'yesterday' is not a date", { exact: false })).toHaveCount(0);
});

test('Ctrl/Cmd-Z undoes one edit; Revert all puts back the sheet as loaded, findings and all', async ({ page, api }) => {
  const { dialog } = await openUploader(page, api);
  await load(page, tsv([{ sample_name: 'gut.1', ...HUMAN_STOOL, collection_timestamp: 'yesterday', host_age: 'old' }]));
  const list = await checked(page);
  await expect(list.getByText('2 things to fix')).toBeVisible();

  await typeInto(page, 'collection_timestamp', 0, '2026-01-04');
  await typeInto(page, 'host_age', 0, '71');
  await expect(dialog.getByText('2 changed')).toBeVisible();
  await expect(page.getByRole('status').getByText('Nothing to fix')).toBeVisible();

  // One step back: the last edit only.
  await (await cell(page, 'latitude', 0)).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(dialog.getByText('1 changed')).toBeVisible();
  await expect(await cell(page, 'host_age', 0)).toHaveText('old');
  await expect(list.getByText("'old' is not a number", { exact: false })).toBeVisible();

  // Revert all: everything back as it was loaded.
  await dialog.getByRole('button', { name: 'Revert all' }).click();
  await expect(dialog.getByText(/\d+ changed/)).toHaveCount(0);
  await expect(await cell(page, 'collection_timestamp', 0)).toHaveText('yesterday');
  await expect(list.getByText('2 things to fix')).toBeVisible();
});

test('a required field the sheet lacks is one line naming how many samples miss it', async ({ page, api }) => {
  await openUploader(page, api);
  const rows = humans(4).map(({ collection_timestamp: _, ...r }) => r);
  rows[1].host_age = '';
  await load(page, tsv(rows));
  const list = await checked(page);
  await expect(list.getByText('collection_timestamp: required, missing from every sample')).toBeVisible();
  await expect(list.getByText('Required, but empty.')).toBeVisible();
  const empty = await cell(page, 'host_age', 1);
  await flagged(empty);
  await expect(empty).toHaveAttribute('title', 'Required, but empty.');
});

test("metameq's defaults fill in as changes, add their column, and upload with the sheet", async ({ page, api }) => {
  const { dialog, sent } = await openUploader(page, api);
  await load(page, tsv(humans(3).map(({ host_taxid: _, ...r }) => r)));
  const list = await checked(page);
  await expect(list.getByText("missing; metameq adds '9606'")).toBeVisible();

  await dialog.getByRole('button', { name: 'Fill 3 defaults' }).click();
  await expect(dialog.getByText('3 changed')).toBeVisible();
  await expect(page.getByRole('status').getByText('Nothing to fix')).toBeVisible();
  expect(await columnValues(page, 'host_taxid')).toEqual(['9606', '9606', '9606']);
  await expect(dialog.getByRole('button', { name: /^Fill \d+ defaults$/ })).toHaveCount(0);

  await uploadButton(page).click();
  await expect(dialog.getByText(/✓ Created 3 biosamples/)).toBeVisible();
  expect(sent[0].rows.map((r) => r.metadata.host_taxid)).toEqual(['9606', '9606', '9606']);
});

test('a missing-value term is accepted where a value is missing; "NA" and "n/a" are not', async ({ page, api }) => {
  await openUploader(page, api);
  await load(
    page,
    tsv([
      { sample_name: 'gut.1', ...HUMAN_STOOL, host_age: 'not collected' },
      { sample_name: 'gut.2', ...HUMAN_STOOL, host_age: 'not applicable' },
      { sample_name: 'gut.3', ...HUMAN_STOOL, host_age: 'NA' },
      { sample_name: 'gut.4', ...HUMAN_STOOL, host_age: 'n/a' }
    ])
  );
  const list = await checked(page);
  await expect(list.getByText('2 things to fix')).toBeVisible();
  // The message names the terms that would be accepted.
  await expect(list.getByText(/'NA' is not a number\. Or one of: not collected, not provided/)).toBeVisible();
  await clear(await cell(page, 'host_age', 0));
  await flagged(await cell(page, 'host_age', 2));
});

test.describe('Excel artifacts', () => {
  test('a BOM, Windows line ends and a blank last line read as a clean sheet', async ({ page, api }) => {
    const { dialog, sent } = await openUploader(page, api);
    await load(page, Buffer.from('﻿' + tsv(humans(2), { eol: '\r\n' }) + '\r\n'));
    await expect(dialog.getByText('2 × 8', { exact: true })).toBeVisible();
    await expect(page.getByRole('status').getByText('Nothing to fix')).toBeVisible();
    await uploadButton(page).click();
    await expect(dialog.getByText(/✓ Created 2 biosamples/)).toBeVisible();
    expect(sent[0].rows[1].owner_biosample_id_value).toBe('gut.2');
    expect(sent[0].rows[1].metadata.host_age).toBe('34');
  });

  test('a trailing tab on every line adds no column', async ({ page, api }) => {
    const { dialog } = await openUploader(page, api);
    await load(page, tsv(humans(2)).replace(/\n/g, '\t\n'));
    await expect(dialog.getByText('2 × 8', { exact: true })).toBeVisible({ timeout: 2_000 });
  });

  test('values padded with spaces are read without them', async ({ page, api }) => {
    const { dialog, sent } = await openUploader(page, api);
    await load(page, tsv([{ ...humans(1)[0], host_common_name: ' human ', host_age: '34 ' }]));
    await expect(page.getByRole('status').getByText('Nothing to fix')).toBeVisible();
    await uploadButton(page).click();
    await expect(dialog.getByText(/✓ Created 1 biosample/)).toBeVisible();
    expect(sent[0].rows[0].metadata).toMatchObject({ host_common_name: 'human', host_age: '34' });
  });

  test('a number Excel turned into a date is flagged on its cell', async ({ page, api }) => {
    await openUploader(page, api);
    await load(page, tsv([{ ...humans(1)[0], host_age: '3-Jan' }, { ...humans(2)[1], latitude: '32-88' }]));
    const list = await checked(page);
    await expect(list.getByText("'3-Jan' is not a number", { exact: false })).toBeVisible();
    await expect(list.getByText("'32-88' is not a number", { exact: false })).toBeVisible();
  });

  test("smart quotes around a host leave the row untyped and say it wasn't checked", async ({ page, api }) => {
    await openUploader(page, api);
    // No host_taxid column, whose 9606s would otherwise type every row as human.
    const rows = humans(4).map(({ host_taxid: _, ...r }) => r);
    rows[3].host_common_name = '“human”';
    await load(page, tsv(rows));
    const list = await checked(page);
    await expect(list.getByText('1 row has no host type, so it was not checked')).toBeVisible();
  });

  test('a quoted CSV value holding a comma stays in its own column', async ({ page, api }) => {
    const { dialog, sent } = await openUploader(page, api, {
      fields: [...FIELDS, biosampleField({ biosample_study_field_idx: 20, display_name: 'collector', unique_in_study: false })]
    });
    const csv = 'sample_name,collector,host_common_name,sample_type\ngut.1,"Smith, J",human,feces\n';
    await load(page, csv, 'plate1.csv', false);
    await expect(dialog.getByText('1 × 4', { exact: true })).toBeVisible();
    await uploadButton(page).click();
    await expect(dialog.getByText(/✓ Created 1 biosample/)).toBeVisible({ timeout: 3_000 });
    expect(sent[0].rows[0].metadata).toEqual({ collector: 'Smith, J', host_common_name: 'human', sample_type: 'feces' });
  });
});

test('human stool with sterile water blanks: each row is checked by its own rules', async ({ page, api }) => {
  await openUploader(page, api);
  const blanks: Row[] = [
    { sample_name: 'BLANK.1', ...BLANK },
    { sample_name: 'BLANK.2', ...BLANK, collection_timestamp: 'TBD' }
  ];
  await load(page, tsv([...humans(3), ...blanks]));
  const list = await checked(page);
  // A blank has no host age or coordinates to give; only its bad timestamp is a finding.
  await expect(list.getByText('1 thing to fix')).toBeVisible();
  await expect(list.getByText("'TBD' is not a date", { exact: false })).toBeVisible();
  await expect(list.getByText(/no host type|no sample type/)).toHaveCount(0);
  await clear(await cell(page, 'collection_timestamp', 3));
  await flagged(await cell(page, 'collection_timestamp', 4));
});

test('environmental rows with no host the standard knows are named as not checked, the rest are', async ({ page, api }) => {
  await openUploader(page, api);
  await load(
    page,
    tsv([...humans(4, { host_age: 'adult' }), { sample_name: 'soil.1', host_common_name: 'soil', sample_type: 'bulk soil', collection_timestamp: 'spring' }])
  );
  const list = await checked(page);
  await expect(list.getByText('1 row has no host type, so it was not checked')).toBeVisible();
  // The human rows are still checked: their bad ages are listed, the soil row's date is not.
  await expect(list.getByText("'adult' is not a number", { exact: false })).toBeVisible();
  await expect(list.getByText("'spring' is not a date", { exact: false })).toHaveCount(0);
});

test('a checker that cannot run says so, and the sheet still uploads', async ({ page, api }) => {
  const { dialog } = await openUploader(page, api, { metameq: { fail: 'metameq config failed to load (503)' } });
  await load(page, tsv(humans(2)));
  const list = await checked(page);
  await expect(list.getByText("Couldn't validate: metameq config failed to load (503)")).toBeVisible();
  await uploadButton(page).click();
  await expect(dialog.getByText(/✓ Created 2 biosamples/)).toBeVisible();
});

test('a repeated sample name is flagged before upload, on both rows', async ({ page, api }) => {
  const { dialog } = await openUploader(page, api);
  await load(page, tsv([...humans(2), { ...humans(1)[0], host_age: '35' }]));
  await checked(page);
  await expect(dialog.getByText(/gut\.1.*(more than once|repeated|duplicate)/i)).toBeVisible({ timeout: 3_000 });
  await expect(uploadButton(page)).toBeDisabled();
});

test('blanks and controls named the same way on every plate are told apart before upload', async ({ page, api }) => {
  const { dialog } = await openUploader(page, api);
  await load(page, tsv([...humans(2), { sample_name: 'BLANK', ...BLANK }, { sample_name: 'BLANK', ...BLANK }]));
  await checked(page);
  await expect(dialog.getByText(/BLANK.*(more than once|repeated|duplicate)/i)).toBeVisible({ timeout: 3_000 });
});

test('the tube column is recognised and sent apart from the metadata', async ({ page, api }) => {
  const { dialog, sent } = await openUploader(page, api);
  await load(page, tsv(humans(2).map((r, i) => ({ sample_name: r.sample_name, matrix_tube_id: i ? '' : '0363132553', ...r }))));
  await expect(dialog.getByText('matrix_tube_id · tube')).toBeVisible();
  await uploadButton(page).click();
  await expect(dialog.getByText(/✓ Created 2 biosamples/)).toBeVisible();
  expect(sent[0].rows.map((r) => r.matrix_tube_id)).toEqual(['0363132553', null]);
  expect(sent[0].rows[0].metadata).not.toHaveProperty('matrix_tube_id');
});

test('re-uploading a sheet the study already has says there is nothing to add', async ({ page, api }) => {
  const { dialog, sent } = await openUploader(page, api, { stored: humans(2) });
  await load(page, tsv(humans(2)));
  await expect(dialog.getByText(/nothing new to add/i)).toBeVisible({ timeout: 3_000 });
  await expect(uploadButton(page)).toBeDisabled();
  expect(sent).toHaveLength(0);
});

test('a sheet adding to what the study has uploads only the new rows, and names the rest', async ({ page, api }) => {
  const stored = humans(2);
  const { dialog, sent } = await openUploader(page, api, { stored });
  await load(page, tsv([stored[0], { ...stored[1], host_age: '35' }, ...humans(3).slice(2)]));
  await expect(dialog.getByText('1 already in this study as it is (gut.1), left out.')).toBeVisible();
  await expect(dialog.getByText(/1 already in this study with other values \(gut\.2\).*Samples tab/)).toBeVisible();
  await uploadButton(page).click();
  await expect(dialog.getByText(/✓ Created 1 biosample/)).toBeVisible();
  expect(sent[0].rows.map((r) => r.owner_biosample_id_value)).toEqual(['gut.3']);
});

test('a refusal because a sample is already in the study does not ask for a fix to the sheet', async ({ page, api }) => {
  const { dialog } = await openUploader(page, api);
  api.on('post', '/api/v1/study/{study_idx}/biosample/bulk', () => ({ status: 409, detail: 'row 1: sample_name gut.1 already exists in this study' }));
  await load(page, tsv(humans(2)));
  await uploadButton(page).click();
  await expect(dialog.getByText('changed on the Samples tab, not added again', { exact: false })).toBeVisible();
  await expect(dialog.getByText('fix the named row', { exact: false })).toHaveCount(0);
});

test('a sheet whose names are not ids metameq can key by still loads and checks', async ({ page, api }) => {
  await openUploader(page, api);
  // Names a lab really uses: spaces, a leading zero, punctuation.
  await load(page, tsv([{ ...humans(1)[0], sample_name: 'Patient 01 – week 2' }, { ...humans(2)[1], sample_name: '007' }]));
  await expect(page.getByRole('status').getByText('Nothing to fix')).toBeVisible();
  expect(await columnValues(page, '__sample')).toEqual(['Patient 01 – week 2', '007']);
});

test("the server's refusal of rows is listed and marked on their cells, not dumped in the banner", async ({ page, api }) => {
  const { dialog } = await openUploader(page, api);
  const tube = "String should match pattern '^[0-9]{10}$'";
  api.on('post', '/api/v1/study/{study_idx}/biosample/bulk', () => ({
    status: 422,
    detail: [0, 1].map((i) => ({ loc: ['body', 'rows', i, 'matrix_tube_id'], msg: tube, type: 'string_pattern_mismatch' }))
  }));
  await load(page, tsv(humans(3).map((r, i) => ({ ...r, tube_id: i < 2 ? `36438970${i}` : '0364389709' }))));
  await uploadButton(page).click();
  const item = findings(page).locator('li', { hasText: 'tube ID missing its leading zero' });
  await expect(item).toBeVisible();
  // Listed on the sheet, not repeated in a banner or as the server's pattern.
  await expect(dialog.getByText('No samples were created')).toHaveCount(0);
  await expect(dialog.getByText(tube)).toHaveCount(0);
  await expect(item.getByRole('button', { name: 'gut.1' })).toBeVisible();
  await expect(item.getByRole('button', { name: 'gut.2' })).toBeVisible();
  await flagged(await cell(page, 'tube_id', 0));
  await clear(await cell(page, 'tube_id', 2));
  // An edit clears the refusal: the server has not seen the new value.
  await typeInto(page, 'tube_id', 0, '0364389700');
  await clear(await cell(page, 'tube_id', 0));
});

test('refused tube IDs, a lost leading zero or a note in place of a tube, are fixed in one click', async ({ page, api }) => {
  const { dialog, sent } = await openUploader(page, api);
  let n = 0;
  api.on('post', '/api/v1/study/{study_idx}/biosample/bulk', (ctx) => {
    if (n++ === 0)
      return { status: 422, detail: [0, 1, 2].map((i) => ({ loc: ['body', 'rows', i, 'matrix_tube_id'], msg: 'pattern', type: 'string_pattern_mismatch' })) };
    sent.push(ctx.body as Bulk);
    return bulkImported(10, 3);
  });
  // A blank's tube cell holds a note, not a tube.
  await load(page, tsv(humans(3).map((r, i) => ({ ...r, tube_id: i < 2 ? `36438970${i}` : 'control sample' }))));
  await uploadButton(page).click();
  // Two kinds, each line showing its own change.
  await expect(findings(page).locator('li', { hasText: 'tube ID missing its leading zero' }).getByText("'364389701' → '0364389701'")).toBeVisible();
  await expect(findings(page).locator('li', { hasText: 'not a tube ID' }).getByText("'control sample' →")).toBeVisible();
  await findings(page).getByRole('button', { name: 'Apply to 2' }).click();
  await findings(page).getByRole('button', { name: 'Apply' }).click();
  expect(await columnValues(page, 'tube_id')).toEqual(['0364389700', '0364389701', '']);
  await uploadButton(page).click();
  await expect(dialog.getByText(/✓ Created 3 biosamples/)).toBeVisible();
  expect(sent[0].rows.map((r) => r.matrix_tube_id)).toEqual(['0364389700', '0364389701', null]);
});

test("a field's refused value is marked on every row holding it, with the missing-value term that means it", async ({ page, api }) => {
  api.reply('get', '/api/v1/missing-value-reason', [
    { name: 'missing: control sample', description: 'a negative control', is_obsolete: false },
    { name: 'not applicable', description: '', is_obsolete: false }
  ]);
  const { dialog, sent } = await openUploader(page, api);
  let n = 0;
  api.on('post', '/api/v1/study/{study_idx}/biosample/bulk', (ctx) => {
    if (n++ === 0)
      return {
        status: 422,
        detail:
          "row 1 (counting from 0; owner_biosample_id_value='gut.2'): could not parse metadata field 'host_taxid' value 'control sample' as terminology: no matching terminology term"
      };
    sent.push(ctx.body as Bulk);
    return bulkImported(10, 3);
  });
  await load(page, tsv(humans(3).map((r, i) => ({ ...r, host_taxid: i === 0 ? '9606' : 'control sample' }))));
  await uploadButton(page).click();
  const item = findings(page).locator('li', { hasText: 'not a host_taxid' });
  await expect(item.getByRole('button', { name: 'gut.2' })).toBeVisible();
  await expect(item.getByRole('button', { name: 'gut.3' })).toBeVisible();
  await flagged(await cell(page, 'host_taxid', 2));
  await clear(await cell(page, 'host_taxid', 0));
  await item.getByRole('button', { name: 'Apply to 2' }).click();
  expect(await columnValues(page, 'host_taxid')).toEqual(['9606', 'missing: control sample', 'missing: control sample']);
  await uploadButton(page).click();
  await expect(dialog.getByText(/✓ Created 3 biosamples/)).toBeVisible();
});
