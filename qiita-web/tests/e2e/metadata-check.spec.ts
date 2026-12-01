// The Samples tab checked by the real metameq (in Pyodide, from the on-disk cache): its
// findings are listed, and what its extension fills in is offered as fixes.

import { expect } from '@playwright/test';
import { idxs, stubStudy, studyBiosample } from './data/studies';
import { test } from './fixtures';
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
