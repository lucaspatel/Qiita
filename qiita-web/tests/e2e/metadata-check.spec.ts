// The Samples tab checked by the real metameq (in Pyodide, from the on-disk cache): its
// findings are listed, and what its extension fills in is offered as fixes.

import { expect } from '@playwright/test';
import { idxs, stubStudy, studyBiosample } from './data/studies';
import { test } from './fixtures';
import { runCheck } from './metameq';
import { cachePyodide } from './pyodide';

test.setTimeout(240_000);

test("metameq's findings are listed, and its defaults fill in as changes", async ({ page, api }) => {
  await cachePyodide(page);
  stubStudy(api);
  const bios = [
    studyBiosample(1, { host_common_name: 'human', sample_type: 'feces', collection_timestamp: 'yesterday' }),
    studyBiosample(2, { host_common_name: 'human', sample_type: 'feces', collection_timestamp: '2026-01-12' })
  ];
  api.on('get', '/api/v1/study/{study_idx}/biosample/{biosample_idx}', ({ params }) => bios[Number(params.biosample_idx) - 1]);
  // Newest handler wins: list-idxs again, over the {biosample_idx} route.
  api.reply('get', '/api/v1/study/{study_idx}/biosample/list-idxs', idxs([1, 2]));
  await page.goto('/studies/QS7');
  await page.getByRole('button', { name: /^Samples/ }).click();
  await runCheck(page);

  await expect(page.getByText("'yesterday' is not a date", { exact: false })).toBeVisible({ timeout: 200_000 });
  const taxid = page.getByText("missing; metameq adds '9606'");
  await expect(taxid).toBeVisible();

  const fill = page.getByRole('button', { name: /^Fill \d+ defaults$/ });
  const n = Number((await fill.textContent())!.match(/\d+/)![0]);
  await fill.click();
  await expect(page.getByText(`${n} changed`)).toBeVisible();
  // Filled values are checked again: the taxid is no longer missing.
  await expect(taxid).toHaveCount(0, { timeout: 60_000 });
});

test('a field metameq allows one value in offers it for each bad cell, Apply to N for alike ones', async ({ page, api }) => {
  await cachePyodide(page);
  stubStudy(api);
  const human = { host_common_name: 'human', sample_type: 'feces', collection_timestamp: '2026-01-12' };
  const bios = [
    studyBiosample(1, { ...human, host_height_units: 'not provided', host_life_stage: 'grown-up' }),
    studyBiosample(2, { ...human, host_height_units: 'not provided', host_life_stage: 'adult' }),
    studyBiosample(3, { ...human, host_height_units: 'cm', host_life_stage: 'adult' })
  ];
  api.on('get', '/api/v1/study/{study_idx}/biosample/{biosample_idx}', ({ params }) => bios[Number(params.biosample_idx) - 1]);
  api.reply('get', '/api/v1/study/{study_idx}/biosample/list-idxs', idxs([1, 2, 3]));
  await page.goto('/studies/QS7');
  await page.getByRole('button', { name: /^Samples/ }).click();
  await runCheck(page);

  const findings = page.locator('section[aria-label="Things to fix"]');
  const units = findings.locator('li', { hasText: "'not provided' is not an allowed value. Allowed: cm." });
  await expect(units.getByRole('button', { name: 'Apply to 2' })).toBeVisible({ timeout: 200_000 });
  // host_life_stage allows several values: none is proposed.
  const stage = findings.locator('li', { hasText: "'grown-up' is not an allowed value" });
  await expect(stage).toBeVisible();
  await expect(stage.getByRole('button', { name: /^Apply/ })).toHaveCount(0);

  await units.getByRole('button', { name: 'Apply to 2' }).click();
  await expect(page.getByText('2 changed')).toBeVisible();
  await expect(units).toHaveCount(0, { timeout: 60_000 });
});
