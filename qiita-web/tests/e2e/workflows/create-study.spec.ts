// Creating a study from the Studies page: the exact POST /study the dialog sends, what
// stops it being sent, and what the user sees when the server refuses it.

import { expect, type Page } from '@playwright/test';
import type { FakeApi } from '../api';
import { principalLookup, whoami } from '../data/admin';
import { studyList, studyRecord } from '../data/studies';
import { held } from '../data/workflows';
import { test } from '../fixtures';

async function openCreate(page: Page, api: FakeApi) {
  api.reply('get', '/api/v1/study', studyList([]));
  await page.goto('/studies');
  await page.getByRole('button', { name: 'Create study' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create a study' });
  await expect(dialog).toBeVisible();
  return dialog;
}

const createButton = (page: Page) => page.getByRole('dialog').getByRole('button', { name: /^(Create & open|Creating…)$/ });

test('a study is created with exactly the filled fields, blanks left out, and opens', async ({ page, api }) => {
  const bodies: unknown[] = [];
  api.on('post', '/api/v1/study', (ctx) => {
    bodies.push(ctx.body);
    return studyRecord({ study_idx: 9, export_entity_id: 'QS9', title: 'Soil cores' });
  });
  const dialog = await openCreate(page, api);
  await dialog.getByLabel('Title').fill('  Soil cores  ');
  await dialog.getByLabel('Alias').fill('soil');
  await dialog.getByLabel('Visibility').selectOption('public');
  await dialog.getByLabel('Abstract').fill('Cores from three sites.');
  await createButton(page).click();

  await expect(page).toHaveURL(/\/studies\/QS9$/);
  expect(bodies).toEqual([
    { title: 'Soil cores', alias: 'soil', abstract: 'Cores from three sites.', default_tier: 'public' }
  ]);
});

test('a named PI is looked up by email and sent as their principal, with the legacy id', async ({ page, api }) => {
  const lookups: unknown[] = [];
  const bodies: unknown[] = [];
  api.on('post', '/api/v1/admin/principal/lookup-by-email', (ctx) => {
    lookups.push(ctx.body);
    return principalLookup({ principal_idx: 42 });
  });
  api.on('post', '/api/v1/study', (ctx) => {
    bodies.push(ctx.body);
    return studyRecord({ study_idx: 16541, export_entity_id: 'QS16541' });
  });
  const dialog = await openCreate(page, api);
  await dialog.getByLabel('Title').fill('Legacy gut');
  await dialog.getByLabel('Principal investigator').fill('pi@example.org');
  await dialog.getByLabel('Qiita ID').fill('16541');
  await dialog.getByRole('checkbox', { name: /Also use it as the study’s internal id/ }).check();
  await createButton(page).click();

  await expect(page).toHaveURL(/\/studies\/QS16541$/);
  expect(lookups).toEqual([{ email: 'pi@example.org' }]);
  expect(bodies).toEqual([
    {
      title: 'Legacy gut',
      default_tier: 'member',
      principal_investigator_idx: 42,
      extra_metadata: { old_qiita_study_id: '16541' },
      study_idx: 16541
    }
  ]);
});

test('without a title nothing can be created', async ({ page, api }) => {
  const dialog = await openCreate(page, api);
  await expect(createButton(page)).toBeDisabled();
  await dialog.getByLabel('Title').fill('   ');
  await expect(createButton(page)).toBeDisabled();
});

test('a Qiita ID that is not a number is named before submit and blocks it', async ({ page, api }) => {
  const dialog = await openCreate(page, api);
  await dialog.getByLabel('Title').fill('Soil cores');
  await dialog.getByLabel('Qiita ID').fill('16a');
  await expect(dialog.getByText('Needs a Qiita ID that is a number')).toBeVisible();
  await expect(createButton(page)).toBeDisabled();
  await dialog.getByLabel('Qiita ID').fill('16');
  await expect(dialog.getByText(/^Needs /)).toHaveCount(0);
  await expect(createButton(page)).toBeEnabled();
});

test('creating at a legacy id at or above the reserved ceiling is refused before submit', async ({ page, api }) => {
  const dialog = await openCreate(page, api);
  await dialog.getByLabel('Title').fill('Soil cores');
  await dialog.getByLabel('Qiita ID').fill('25000');
  await dialog.getByRole('checkbox', { name: /Also use it as the study’s internal id/ }).check();
  await expect(dialog.getByText('Needs a Qiita ID below 25000 to create the study at')).toBeVisible();
  await expect(createButton(page)).toBeDisabled();
});

test('a non-admin cannot name a PI or create at a legacy id', async ({ page, api }) => {
  api.reply('get', '/api/v1/auth/whoami', whoami('user'));
  const dialog = await openCreate(page, api);
  await expect(dialog.getByLabel('Principal investigator')).toBeDisabled();
  await expect(dialog.getByRole('checkbox', { name: /Also use it as the study’s internal id/ })).toBeDisabled();
});

for (const status of [409, 422]) {
  test(`a ${status} refusal shows the server's reason and the dialog keeps what was typed`, async ({ page, api }) => {
    api.on('post', '/api/v1/study', () => ({ status, detail: 'a study with alias "soil" already exists' }));
    const dialog = await openCreate(page, api);
    await dialog.getByLabel('Title').fill('Soil cores');
    await dialog.getByLabel('Alias').fill('soil');
    await createButton(page).click();

    await expect(dialog.getByText(`HTTP ${status} — a study with alias "soil" already exists`)).toBeVisible();
    await expect(page).toHaveURL(/\/studies$/);
    await expect(dialog.getByLabel('Title')).toHaveValue('Soil cores');
    await expect(createButton(page)).toBeEnabled();
  });
}

test('a server error is shown and the study can be submitted again', async ({ page, api }) => {
  let n = 0;
  api.on('post', '/api/v1/study', () =>
    ++n === 1 ? { status: 500, detail: 'Internal Server Error' } : studyRecord({ study_idx: 9, export_entity_id: 'QS9' })
  );
  const dialog = await openCreate(page, api);
  await dialog.getByLabel('Title').fill('Soil cores');
  await createButton(page).click();
  await expect(dialog.getByText('HTTP 500 — Internal Server Error')).toBeVisible();
  await createButton(page).click();
  await expect(page).toHaveURL(/\/studies\/QS9$/);
  expect(n).toBe(2);
});

test('an unknown PI email stops the create before any study is sent', async ({ page, api }) => {
  let created = 0;
  api.on('post', '/api/v1/admin/principal/lookup-by-email', () => ({ status: 404, detail: 'not found' }));
  api.on('post', '/api/v1/study', () => {
    created++;
    return studyRecord();
  });
  const dialog = await openCreate(page, api);
  await dialog.getByLabel('Title').fill('Soil cores');
  await dialog.getByLabel('Principal investigator').fill('nobody@example.org');
  await createButton(page).click();
  await expect(dialog.getByText('No one with that email has signed in yet.')).toBeVisible();
  expect(created).toBe(0);
});

test('the create button is disabled while the request is in flight, so one click makes one study', async ({ page, api }) => {
  const { gate, release } = held();
  let created = 0;
  api.on('post', '/api/v1/study', async () => {
    created++;
    await gate;
    return studyRecord({ study_idx: 9, export_entity_id: 'QS9' });
  });
  const dialog = await openCreate(page, api);
  await dialog.getByLabel('Title').fill('Soil cores');
  await createButton(page).click();
  await expect(createButton(page)).toHaveText('Creating…');
  await expect(createButton(page)).toBeDisabled();
  await createButton(page).click({ force: true });
  release();
  await expect(page).toHaveURL(/\/studies\/QS9$/);
  expect(created).toBe(1);
});
