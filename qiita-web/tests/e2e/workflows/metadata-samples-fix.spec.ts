// A wet-lab user fixing a study's stored sample metadata on its Samples tab: metameq's
// findings mark the stored values, the user edits or fills them in, and Save writes each
// changed sample back and reads it again. metameq here is the stand-in worker
// (tests/e2e/metameq.ts).

import { expect, type Locator, type Page } from '@playwright/test';
import type { FakeApi } from '../api';
import { HUMAN_STOOL, type Row } from '../data/metadata';
import { idxs, stubStudy, studyBiosample } from '../data/studies';
import { biosampleField, globalField } from '../data/workflows';
import { cell, test, typeInto } from '../fixtures';
import { fakeMetameq, runCheck } from '../metameq';

type Bio = ReturnType<typeof studyBiosample>;
type Write = { sample: number; metadata: Record<string, string> };

/** The stand-in's fields as the study stores them: every one global, by internal name. */
const stored = (n: number, o: Row = {}): Bio => studyBiosample(n, { ...HUMAN_STOOL, ...o });

/** Open the study's Samples tab over `bios`. Writes are recorded, stored back into `bios`
 *  (so the read after a save sees them), and answered by `refuse` when it says so. */
async function openSamples(
  page: Page,
  api: FakeApi,
  bios: Bio[],
  { member = true, refuse = (_: Write): { status: number; detail: string } | null => null } = {}
) {
  await fakeMetameq(page);
  stubStudy(api);
  const writes: Write[] = [];
  api.on('get', '/api/v1/study/{study_idx}/biosample/{biosample_idx}', ({ params }) => bios[Number(params.biosample_idx) - 1]);
  api.reply('get', '/api/v1/study/{study_idx}/biosample/list-idxs', idxs(bios.map((_, i) => i + 1)));
  api.reply('get', '/api/v1/study/{study_idx}/biosample-field', Object.keys(HUMAN_STOOL).map((display_name, i) => biosampleField({ biosample_study_field_idx: i + 2, display_name, unique_in_study: false })));
  api.reply('get', '/api/v1/biosample-global-field', [globalField({ internal_name: 'host_taxid', display_name: 'host_taxid' })]);
  api.on('patch', '/api/v1/study/{study_idx}/biosample/{biosample_idx}/metadata', (ctx) => {
    const w = { sample: Number(ctx.params.biosample_idx), metadata: (ctx.body as { metadata: Record<string, string> }).metadata };
    writes.push(w);
    const no = refuse(w);
    if (no) return no;
    const b = bios[w.sample - 1];
    const global = Object.fromEntries(Object.entries(b.global_metadata).map(([k, f]) => [k, String(f.value)]));
    bios[w.sample - 1] = studyBiosample(w.sample, { ...global, ...w.metadata });
    return { results: {} };
  });
  if (!member) api.on('get', '/api/v1/study/{study_idx}/access', () => ({ status: 403, detail: 'member or higher required' }));
  await page.goto('/studies/QS7');
  await page.getByRole('button', { name: /^Samples/ }).click();
  await expect(page.locator('[role=grid] tbody tr[data-index]')).toHaveCount(bios.length);
  await runCheck(page);
  await expect(findings(page).or(page.getByRole('status').getByText('Nothing to fix'))).toBeVisible();
  return { writes };
}

const findings = (page: Page) => page.locator('section[aria-label="Things to fix"]');
const saveButton = (page: Page) => page.getByRole('button', { name: /^(Save( \d+)?|Saving…)$/ });
const flagged = (td: Locator) => expect(td).toHaveClass(/\bbg-red-50\b/);
const clear = (td: Locator) => expect(td).not.toHaveClass(/\bbg-red-50\b/);

test('a stored value metameq rejects is fixed in its cell, saved, read back, and no longer flagged', async ({ page, api }) => {
  const bios = [stored(1), stored(2, { collection_timestamp: '12/01/2025' })];
  const { writes } = await openSamples(page, api, bios);
  await expect(findings(page).getByText("'12/01/2025' is not a date", { exact: false })).toBeVisible();
  await flagged(await cell(page, 'collection_timestamp', 1));
  await expect(saveButton(page)).toBeDisabled();

  await typeInto(page, 'collection_timestamp', 1, '2025-12-01');
  await expect(page.getByText('1 changed')).toBeVisible();
  await expect(page.getByRole('status').getByText('Nothing to fix')).toBeVisible();
  await expect(saveButton(page)).toHaveText('Save 1');
  await saveButton(page).click();

  await expect(page.getByText(/\d+ changed/)).toHaveCount(0);
  expect(writes).toEqual([{ sample: 2, metadata: { collection_timestamp: '2025-12-01' } }]);
  const td = await cell(page, 'collection_timestamp', 1);
  await expect(td).toHaveText('2025-12-01');
  await clear(td);
  await expect(page.getByRole('status').getByText('Nothing to fix')).toBeVisible();
  await expect(saveButton(page)).toBeDisabled();
});

test("filling metameq's defaults writes the added field on every sample, creating it first", async ({ page, api }) => {
  const created: unknown[] = [];
  api.on('post', '/api/v1/study/{study_idx}/biosample-field', (ctx) => {
    created.push(ctx.body);
    return biosampleField({ display_name: 'host_taxid' });
  });
  const bios = [1, 2, 3].map((n) => studyBiosample(n, Object.fromEntries(Object.entries(HUMAN_STOOL).filter(([k]) => k !== 'host_taxid'))));
  const { writes } = await openSamples(page, api, bios);
  // The study's field list doesn't have host_taxid, so the save must make it.
  api.reply('get', '/api/v1/study/{study_idx}/biosample-field', []);
  api.reply('get', '/api/v1/biosample-global-field', []);
  await page.getByRole('button', { name: 'Fill 3 defaults' }).click();
  await expect(page.getByText('3 changed')).toBeVisible();
  await saveButton(page).click();
  await expect(page.getByText(/\d+ changed/)).toHaveCount(0);
  expect(created).toEqual([{ display_name: 'host_taxid', data_type: 'numeric' }]);
  expect(writes.map((w) => w.metadata)).toEqual([{ host_taxid: '9606' }, { host_taxid: '9606' }, { host_taxid: '9606' }]);
});

test("a units field's only allowed value is offered for every bad cell, Apply to N fixing alike ones at once", async ({ page, api }) => {
  const bios = [
    stored(1, { host_height_units: 'not provided', host_weight_units: 'kg', host_life_stage: 'Adult' }),
    stored(2, { host_height_units: 'not provided', host_weight_units: 'KG ', host_life_stage: 'adult' }),
    stored(3, { host_height_units: 'cm', host_weight_units: 'not provided', host_life_stage: 'kid' }),
    stored(4, { host_height_units: 'inches', host_weight_units: 'kg', host_life_stage: 'adult' }),
    stored(5, { host_height_units: 'not provided', host_weight_units: 'not provided', host_life_stage: 'Adult' }),
    stored(6, { host_height_units: '', host_weight_units: 'kg', host_life_stage: 'not applicable', host_age: 'adult' })
  ];
  const { writes } = await openSamples(page, api, bios);
  const fields = [...Object.keys(HUMAN_STOOL), 'host_height_units', 'host_weight_units', 'host_life_stage'];
  api.reply('get', '/api/v1/study/{study_idx}/biosample-field', fields.map((display_name, i) => biosampleField({ biosample_study_field_idx: i + 2, display_name, unique_in_study: false })));

  const group = (text: string) => findings(page).locator('li', { hasText: text });
  const height = group("'not provided' is not an allowed value. Allowed: cm.");
  // Each bad cell shows its own change.
  await expect(height.getByText("'not provided' → 'cm'")).toHaveCount(3);
  await expect(height.getByRole('button', { name: 'Apply to 3' })).toBeVisible();
  // One bad cell is one Apply; a list of several allowed values proposes none of them.
  await expect(group("'inches' is not an allowed value").getByRole('button', { name: /^Apply/ })).toHaveCount(1);
  await expect(group("'kid' is not an allowed value").getByRole('button', { name: /^Apply/ })).toHaveCount(0);
  await expect(group("'Adult' is not an allowed value").getByRole('button', { name: /^Apply/ })).toHaveCount(0);
  await expect(group('Required, but empty').getByRole('button', { name: /^Apply/ })).toHaveCount(0);
  await expect(group("'KG ' is not an allowed value. Allowed: kg.").getByRole('button', { name: 'Apply' })).toBeVisible();

  await height.getByRole('button', { name: 'Apply to 3' }).click();
  await expect(page.getByText('3 changed')).toBeVisible();
  await expect(group("'not provided' is not an allowed value. Allowed: cm.")).toHaveCount(0);
  for (const r of [0, 1, 4]) await expect(await cell(page, 'host_height_units', r)).toHaveText('cm');
  // The weight's not-provided cells are their own group, still to fix.
  await expect(group("'not provided' is not an allowed value. Allowed: kg.").getByRole('button', { name: 'Apply to 2' })).toBeVisible();
  await flagged(await cell(page, 'host_height_units', 3));

  await saveButton(page).click();
  await expect(page.getByText(/\d+ changed/)).toHaveCount(0);
  expect(writes).toEqual([1, 2, 5].map((sample) => ({ sample, metadata: { host_height_units: 'cm' } })));
});

test("a field stored under Qiita's name is checked as metameq's, and its finding lands on that column", async ({ page, api }) => {
  const qiita = (n: number, lat: string): Bio => {
    const { latitude: _lat, longitude: _lon, ...rest } = HUMAN_STOOL;
    return studyBiosample(n, { ...rest, geographic_location_latitude: lat, geographic_location_longitude: '-117.24' });
  };
  await openSamples(page, api, [qiita(1, '32.88'), qiita(2, '95'), qiita(3, 'not provided')]);
  await expect(findings(page).getByText('max value is 90.0')).toBeVisible();
  await flagged(await cell(page, 'geographic_location_latitude', 1));
  await clear(await cell(page, 'geographic_location_latitude', 0));
  // metameq's own names are neither missing nor added as columns.
  await expect(findings(page).getByText(/^(latitude|longitude)/)).toHaveCount(0);
  await expect(page.locator('[role=grid] th', { hasText: /^latitude$/ })).toHaveCount(0);

  await typeInto(page, 'geographic_location_latitude', 1, '32.9');
  await expect(page.getByRole('status').getByText('Nothing to fix')).toBeVisible();
});

test('a refused field stops the save before any sample is written, and says nothing was saved', async ({ page, api }) => {
  api.on('post', '/api/v1/study/{study_idx}/biosample-field', () => ({ status: 403, detail: 'member access required' }));
  const bios = [1, 2].map((n) => studyBiosample(n, Object.fromEntries(Object.entries(HUMAN_STOOL).filter(([k]) => k !== 'host_taxid'))));
  const { writes } = await openSamples(page, api, bios);
  api.reply('get', '/api/v1/study/{study_idx}/biosample-field', []);
  api.reply('get', '/api/v1/biosample-global-field', []);
  await page.getByRole('button', { name: 'Fill 2 defaults' }).click();
  await saveButton(page).click();
  await expect(page.getByText('HTTP 403 — creating field host_taxid: member access required')).toBeVisible();
  await expect(page.getByText('Nothing was saved.')).toBeVisible();
  await expect(page.getByText('2 changed')).toBeVisible();
  expect(writes).toEqual([]);
});

test('a partial save keeps what failed as changes, lists the first five and counts the rest', async ({ page, api }) => {
  const bios = Array.from({ length: 8 }, (_, i) => stored(i + 1, { host_age: 'adult' }));
  await openSamples(page, api, bios, { refuse: (w) => (w.sample > 1 ? { status: 422, detail: 'host_age: below the minimum' } : null) });
  await expect(findings(page).getByText("'adult' is not a number", { exact: false })).toBeVisible();
  for (let r = 0; r < 8; r++) await typeInto(page, 'host_age', r, String(30 + r));
  await expect(page.getByText('8 changed')).toBeVisible();
  await saveButton(page).click();

  await expect(page.getByText('7 not saved; still changed:')).toBeVisible();
  await expect(page.getByText('QB2 · host_age: below the minimum')).toBeVisible();
  await expect(page.getByText('and 2 more')).toBeVisible();
  await expect(page.getByText('7 changed')).toBeVisible();
  // The one that saved is read back and no longer a change.
  const saved = await cell(page, 'host_age', 0);
  await expect(saved).toHaveText('30');
  await expect(saved).not.toHaveClass(/\bbg-teal-50\b/);
  await expect(await cell(page, 'host_age', 1)).toHaveClass(/\bbg-teal-50\b/);
});

test('a sample changed by someone else since it loaded (412) stays changed and says why', async ({ page, api }) => {
  const bios = [stored(1, { host_age: 'adult' })];
  await openSamples(page, api, bios, { refuse: () => ({ status: 412, detail: 'the biosample changed since it was read' }) });
  await typeInto(page, 'host_age', 0, '41');
  await saveButton(page).click();
  await expect(page.getByText('1 not saved; still changed:')).toBeVisible();
  await expect(page.getByText('QB1 · the biosample changed since it was read')).toBeVisible();
  await expect(page.getByText('1 changed')).toBeVisible();
});

test("saving over another person's newer value warns instead of overwriting it", async ({ page, api }) => {
  test.fail(true, "the metadata write takes no If-Match and the page doesn't compare before writing: the other edit is overwritten silently");
  const bios = [stored(1, { host_age: 'adult' })];
  const { writes } = await openSamples(page, api, bios);
  await typeInto(page, 'host_age', 0, '41');
  // Meanwhile a colleague corrects the same cell.
  bios[0] = stored(1, { host_age: '42' });
  await saveButton(page).click();
  await expect(page.getByText(/changed (since|by someone)|newer value|was 42/i)).toBeVisible({ timeout: 3_000 });
  expect(writes).toEqual([]);
});

test('Revert all drops every change, leaving nothing to save', async ({ page, api }) => {
  await openSamples(page, api, [stored(1, { host_age: 'adult' }), stored(2)]);
  await typeInto(page, 'host_age', 0, '41');
  await typeInto(page, 'latitude', 1, '33.1');
  await expect(saveButton(page)).toHaveText('Save 2');
  await page.getByRole('button', { name: 'Revert all' }).click();
  await expect(saveButton(page)).toBeDisabled();
  await expect(await cell(page, 'host_age', 0)).toHaveText('adult');
  await flagged(await cell(page, 'host_age', 0));
});

test('typing a value back to what is stored is no change', async ({ page, api }) => {
  await openSamples(page, api, [stored(1)]);
  await typeInto(page, 'host_age', 0, '40');
  await expect(page.getByText('1 changed')).toBeVisible();
  await typeInto(page, 'host_age', 0, '34');
  await expect(page.getByText(/\d+ changed/)).toHaveCount(0);
  await expect(saveButton(page)).toBeDisabled();
});

test.describe('a reader without write access', () => {
  test("sees the findings but can't type, paste or save", async ({ page, api }) => {
    await openSamples(page, api, [stored(1, { host_age: 'adult' })], { member: false });
    await expect(findings(page).getByText("'adult' is not a number", { exact: false })).toBeVisible();
    await expect(saveButton(page)).toHaveCount(0);
    const td = await cell(page, 'host_age', 0);
    await td.click();
    await page.keyboard.type('41');
    await page.keyboard.press('Enter');
    await expect(td).toHaveText('adult');
    await expect(page.getByText(/\d+ changed/)).toHaveCount(0);
  });

  test('is not offered fixes they cannot save', async ({ page, api }) => {
    const bios = [studyBiosample(1, Object.fromEntries(Object.entries(HUMAN_STOOL).filter(([k]) => k !== 'host_taxid')))];
    await openSamples(page, api, bios, { member: false });
    await expect(findings(page).getByText("missing; metameq adds '9606'")).toBeVisible();
    await expect(page.getByRole('button', { name: /^Fill \d+ defaults?$/ })).toHaveCount(0, { timeout: 2_000 });
    await expect(findings(page).getByRole('button', { name: /^Apply/ })).toHaveCount(0);
  });
});
