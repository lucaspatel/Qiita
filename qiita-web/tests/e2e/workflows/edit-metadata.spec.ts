// Editing a study's sample metadata on its Samples tab: each changed sample is one
// PATCH /study/{idx}/biosample/{idx}/metadata, keyed by field display name, and what was
// saved is read back. The metadata check (metameq, in Pyodide) is advisory; its CDN is
// blocked here, so these never wait on it.

import { expect, type Page } from '@playwright/test';
import type { FakeApi } from '../api';
import { idxs, stubStudy, studyBiosample } from '../data/studies';
import { test } from '../fixtures';

async function openSamples(page: Page, api: FakeApi, { member = true } = {}) {
  await page.context().route('**/cdn.jsdelivr.net/pyodide/**', (r) => r.abort());
  stubStudy(api);
  const bios = [
    studyBiosample(1, { host_common_name: 'human' }, { diet: 'vegan' }),
    studyBiosample(2, { host_common_name: 'human' }, { diet: 'omnivore' })
  ];
  const reads: number[] = [];
  api.on('get', '/api/v1/study/{study_idx}/biosample/{biosample_idx}', ({ params }) => {
    reads.push(Number(params.biosample_idx));
    return bios[Number(params.biosample_idx) - 1];
  });
  api.reply('get', '/api/v1/study/{study_idx}/biosample/list-idxs', idxs([1, 2]));
  if (!member) api.on('get', '/api/v1/study/{study_idx}/access', () => ({ status: 403, detail: 'member or higher required' }));
  await page.goto('/studies/QS7');
  await page.getByRole('button', { name: /^Samples/ }).click();
  await expect(page.locator('[role=grid] tbody tr')).toHaveCount(2);
  return { bios, reads };
}

/** Type `value` into the cell of row `r` under the header `name`. */
async function typeInto(page: Page, r: number, name: string, value: string) {
  const headers = await page.locator('[role=grid] thead th').evaluateAll((ths) => ths.map((t) => t.textContent?.trim() ?? ''));
  await page.locator('[role=grid] tbody tr').nth(r).locator('td').nth(headers.findIndex((h) => h.startsWith(name))).click();
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
}

const saveButton = (page: Page) => page.getByRole('button', { name: /^(Save( \d+)?|Saving…)$/ });

test('an edited value is written by its field name and read back', async ({ page, api }) => {
  const writes: { sample: string; body: unknown }[] = [];
  const { bios, reads } = await openSamples(page, api);
  api.on('patch', '/api/v1/study/{study_idx}/biosample/{biosample_idx}/metadata', (ctx) => {
    writes.push({ sample: ctx.params.biosample_idx, body: ctx.body });
    bios[0] = studyBiosample(1, { host_common_name: 'human' }, { diet: 'keto' });
    return { results: {} };
  });
  await expect(saveButton(page)).toBeDisabled();
  await typeInto(page, 0, 'diet', 'keto');
  await expect(page.getByText('1 changed')).toBeVisible();
  reads.length = 0;
  await saveButton(page).click();

  await expect(page.getByText('1 changed')).toHaveCount(0);
  expect(writes).toEqual([{ sample: '1', body: { metadata: { diet: 'keto' } } }]);
  expect(reads).toEqual([1]);
  await expect(page.locator('[role=grid] tbody tr').first()).toContainText('keto');
  await expect(saveButton(page)).toBeDisabled();
});

test('a refused write keeps that sample changed and says why; the rest are saved', async ({ page, api }) => {
  await openSamples(page, api);
  api.on('patch', '/api/v1/study/{study_idx}/biosample/{biosample_idx}/metadata', (ctx) =>
    ctx.params.biosample_idx === '2' ? { status: 422, detail: 'diet: not an allowed value' } : { results: {} }
  );
  await typeInto(page, 0, 'diet', 'keto');
  await typeInto(page, 1, 'diet', 'paleo');
  await expect(page.getByText('2 changed')).toBeVisible();
  await saveButton(page).click();

  await expect(page.getByText('1 not saved; still changed:')).toBeVisible();
  await expect(page.getByText('QB2 · diet: not an allowed value')).toBeVisible();
  await expect(page.getByText('1 changed')).toBeVisible();
});

test('a value cannot be cleared: it stays changed, with the term to use', async ({ page, api }) => {
  let writes = 0;
  await openSamples(page, api);
  api.on('patch', '/api/v1/study/{study_idx}/biosample/{biosample_idx}/metadata', () => (writes++, { results: {} }));
  await typeInto(page, 0, 'diet', ' ');
  await saveButton(page).click();
  await expect(page.getByText(/QB1 · diet: a value can't be cleared/)).toBeVisible();
  expect(writes).toBe(0);
});

test('without member access the sheet is read-only and has no Save', async ({ page, api }) => {
  await openSamples(page, api, { member: false });
  await expect(page.getByRole('button', { name: /^(Validate|Revalidate)$/ })).toBeVisible();
  await expect(saveButton(page)).toHaveCount(0);
});
