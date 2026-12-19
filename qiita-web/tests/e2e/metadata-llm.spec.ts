// The LLM checks on a sheet being added (study page → Add samples), against a stand-in
// endpoint (tests/e2e/llm.ts) and the stand-in metameq (tests/e2e/metameq.ts): their
// suggestions join metameq's findings, tagged AI, applied and dismissed like any other;
// what each check sent can be read; and nothing naming a sample or a person is sent.

import { expect, type Locator, type Page } from '@playwright/test';
import type { FakeApi } from './api';
import { humans, tsv, type Row } from './data/metadata';
import { stubStudy } from './data/studies';
import { biosampleField, globalField } from './data/workflows';
import { columnValues, test } from './fixtures';
import { enableLlm, fakeLlm, type FakeLlmOptions } from './llm';
import { checks, fakeMetameq, runCheck } from './metameq';

const SHOTS = process.env.LLM_SHOTS;

async function open(page: Page, api: FakeApi, rows: Row[], { llm = true, endpoint = {} as FakeLlmOptions } = {}) {
  await fakeMetameq(page);
  const sent = await fakeLlm(page, endpoint);
  if (llm) await enableLlm(page);
  stubStudy(api);
  api.reply('get', '/api/v1/study/{study_idx}/biosample-field', [biosampleField()]);
  api.reply('get', '/api/v1/biosample-global-field', [globalField()]);
  await page.goto('/studies/QS7');
  await page.getByRole('button', { name: 'Add samples' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add samples' });
  await dialog.locator('input[type=file]').first().setInputFiles({ name: 'plate1.tsv', mimeType: 'text/tab-separated-values', buffer: Buffer.from(tsv(rows)) });
  await runCheck(dialog);
  const list = page.locator('section[aria-label="Things to fix"]');
  await expect(list).toBeVisible();
  return { dialog, list, sent };
}

/** The AI checks have answered: the band says how many they found. */
const aiDone = (list: Locator) => expect(list.getByText(/^AI · \d+$/)).toBeVisible();
/** A finding's group in the list, by the column it names and its message. */
const group = (list: Locator, column: string, message: string) =>
  list.locator('li', { has: list.page().locator('span.font-mono', { hasText: column }) }).filter({ hasText: message });
const tableGroup = (list: Locator, message: string) => list.locator('li').filter({ hasText: message });
/** An AI finding's group. */
const aiGroup = (list: Locator, column: string, message: string) =>
  group(list, column, message).filter({ has: list.page().getByRole('button', { name: 'AI', exact: true }) });

/** A wet lab's sheet: sex spelled four ways, ages with their units in the cells, two
 *  spellings of "missing", initials in a column named `who`, and a phone number. */
const MESSY: Row[] = humans(4).map((r, i) => ({
  ...r,
  host_age: ['34 yrs', '6 months', '41', '29'][i],
  sex: ['F', 'female', 'Female', 'F'][i],
  diet: ['vegan', 'n/a', 'unknwn', 'omnivore'][i],
  who: ['JD', 'AB', 'CK', 'JD'][i],
  contact: ['(858) 534-2230', '', '', ''][i]
}));
const PRIVATE = ['gut.1', 'gut.2', 'gut.3', 'gut.4', 'JD', 'AB', 'CK', '(858) 534-2230'];

test('with the LLM off, nothing is asked and no AI finding shows', async ({ page, api }) => {
  const { list, sent } = await open(page, api, MESSY, { llm: false });
  await expect(group(list, 'host_age', "'34 yrs' is not a number")).toBeVisible();
  // The plain checks run either way.
  await expect(group(list, 'contact', 'may identify a person (phone-like)')).toBeVisible();
  await expect(list.getByRole('button', { name: 'AI', exact: true })).toHaveCount(0);
  await expect(list.getByText(/^AI ·/)).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(sent).toEqual([]);
});

test('a messy sheet: each AI check suggests, tagged AI, beside metameq, and sends nothing private', async ({ page, api }) => {
  const { list, sent } = await open(page, api, MESSY);
  await aiDone(list);

  const sex = group(list, 'sex', 'same value, spelled differently?');
  await expect(sex.getByRole('button', { name: 'AI', exact: true })).toBeVisible();
  await expect(sex.getByRole('button', { name: 'Apply to 2' })).toBeVisible();
  await expect(group(list, 'diet', 'means missing?')).toBeVisible();
  await expect(group(list, 'host_age', 'mixed units; as years?')).toBeVisible();
  // A number with its unit is the units check's, not one to map to a number.
  await expect(aiGroup(list, 'host_age', 'not a number')).toHaveCount(0);
  await expect(tableGroup(list, 'who: may identify a person (name)')).toBeVisible();
  // metameq's own finding is still there, untagged.
  const metameq = group(list, 'host_age', "'34 yrs' is not a number");
  await expect(metameq).toBeVisible();
  await expect(metameq.getByRole('button', { name: 'AI', exact: true })).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/messy-findings.png` });

  // The PII check went first; its column's values were never sent, nor any sample name.
  expect(sent[0].fn).toBe('report_pii');
  for (const s of sent) for (const secret of PRIVATE) expect(s.raw, `${s.fn} sent ${secret}`).not.toContain(JSON.stringify(secret));
  expect(sent.find((s) => s.fn === 'report_pii')!.payload.columns!.find((c) => c.column === 'who')).toMatchObject({ shapes: ['aa'] });
});

test('Apply to N rewrites a run of one AI suggestion as one change, and the rest is asked again', async ({ page, api }) => {
  const { dialog, list, sent } = await open(page, api, MESSY);
  await aiDone(list);
  const sex = group(list, 'sex', 'same value, spelled differently?');
  const before = sent.length;
  await sex.getByRole('button', { name: 'Apply to 2' }).click();
  await expect(dialog.getByText('2 changed')).toBeVisible();
  expect(await columnValues(page, 'sex')).toEqual(['female', 'female', 'Female', 'female']);
  // Rechecked: only 'Female' is left to suggest, and only the sex column was asked about.
  await expect(sex.getByRole('button', { name: 'Apply', exact: true })).toHaveCount(1);
  await expect(sex.getByRole('button', { name: /^Apply to/ })).toHaveCount(0);
  const asked = sent.slice(before);
  expect(asked.flatMap((s) => (s.payload.columns ?? []).map((c) => `${s.fn}:${c.column}`))).toContain('report_synonyms:sex');
  expect(asked.some((s) => s.fn === 'report_synonyms' && s.payload.columns!.some((c) => c.column === 'diet'))).toBe(false);

  // One undo step takes the whole run back.
  await dialog.getByRole('button', { name: 'Undo' }).click();
  expect(await columnValues(page, 'sex')).toEqual(['F', 'female', 'Female', 'F']);
});

test('a dismissed AI finding stays dismissed, and Revalidate asks nothing it asked before', async ({ page, api }) => {
  const { dialog, list, sent } = await open(page, api, MESSY);
  await aiDone(list);
  const diet = group(list, 'diet', 'means missing?');
  await diet.getByRole('button', { name: 'Dismiss' }).click();
  await expect(diet).toHaveCount(0);

  const asked = sent.length;
  const ran = (await checks(page)).length;
  await dialog.getByRole('button', { name: 'Revalidate' }).click();
  await expect.poll(async () => (await checks(page)).length).toBeGreaterThan(ran);
  await aiDone(list);
  await expect(group(list, 'sex', 'same value, spelled differently?')).toBeVisible();
  await expect(diet).toHaveCount(0);
  expect(sent.length).toBe(asked);
});

test('"sent" shows exactly what each check sent', async ({ page, api }) => {
  const { list, sent } = await open(page, api, MESSY);
  await aiDone(list);
  await list.getByRole('button', { name: 'sent' }).click();
  const shown = page.getByRole('dialog', { name: 'Sent to your LLM' });
  await expect(shown).toBeVisible();
  await shown.getByText('One value, spelled several ways').click();
  const pre = shown.locator('details', { hasText: 'One value, spelled several ways' }).locator('pre');
  const synonyms = sent.filter((s) => s.fn === 'report_synonyms').flatMap((s) => s.payload.columns!);
  expect(JSON.parse((await pre.textContent())!)).toEqual(synonyms);
  await expect(shown).not.toContainText('gut.1');
  await expect(shown).not.toContainText('JD');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/sent.png` });
});

test('duplicate columns, and a required field under another name filled from it', async ({ page, api }) => {
  const rows = humans(3).map((r) => {
    const { collection_timestamp: date, ...rest } = r;
    return { ...rest, collection_date: date, sex: ['female', 'male', 'female'][Number(r.sample_name.slice(-1)) - 1], gender: ['female', 'male', 'female'][Number(r.sample_name.slice(-1)) - 1] };
  });
  const { dialog, list } = await open(page, api, rows);
  await expect(tableGroup(list, 'sex, gender: identical columns')).toBeVisible();
  const required = tableGroup(list, 'collection_timestamp: required, missing from every sample');
  await expect(required).toBeVisible();
  await aiDone(list);
  // Said once: the plain check already found these identical.
  await expect(tableGroup(list, 'sex, gender: same field twice?')).toHaveCount(0);
  const renamed = group(list, 'collection_timestamp', "required; in 'collection_date'?");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/duplicates-renamed.png` });
  await renamed.getByRole('button', { name: 'Apply to 3' }).click();
  await expect(dialog.getByText('3 changed')).toBeVisible();
  await expect(required).toHaveCount(0);
  expect(await columnValues(page, 'collection_timestamp')).toEqual(['2026-01-05', '2026-01-05', '2026-01-05']);
});

test('an endpoint without function calling is asked in JSON mode, with the same results', async ({ page, api }) => {
  const { list, sent } = await open(page, api, MESSY, { endpoint: { noTools: true } });
  await aiDone(list);
  await expect(group(list, 'sex', 'same value, spelled differently?')).toBeVisible();
  expect(sent.length).toBeGreaterThan(0);
  expect(new Set(sent.map((s) => s.mode))).toEqual(new Set(['json']));
});

test("an endpoint that fails leaves metameq's findings, and says so", async ({ page, api }) => {
  const { list } = await open(page, api, MESSY, { endpoint: { status: 500 } });
  await expect(list.getByText(/failed$/)).toBeVisible();
  await expect(group(list, 'host_age', "'34 yrs' is not a number")).toBeVisible();
  await expect(list.getByRole('button', { name: 'AI', exact: true })).toHaveCount(0);
});

test('malformed answers are dropped, never guessed at, and counted', async ({ page, api }) => {
  const { list } = await open(page, api, MESSY, {
    endpoint: {
      override: {
        report_synonyms: () => ({ columns: [{ column: 'sex', groups: 'female' }] }),
        report_missing: () => ({ columns: [{ column: 'diet', missing: [{ value: 'n/a', term: 'nothing', confidence: 0.9, reason: 'x' }] }] })
      }
    }
  });
  await aiDone(list);
  await expect(group(list, 'sex', 'same value')).toHaveCount(0);
  await expect(group(list, 'diet', 'means missing?')).toHaveCount(0);
  await expect(group(list, 'host_age', 'mixed units')).toBeVisible();
  await list.getByRole('button', { name: 'sent' }).click();
  const shown = page.getByRole('dialog', { name: 'Sent to your LLM' });
  await expect(shown.getByText('One value, spelled several ways')).toBeVisible();
  await expect(shown.locator('summary', { hasText: 'One value, spelled several ways' })).toContainText('0 found · 1 dropped');
  await expect(shown.locator('summary', { hasText: 'Missing-value spellings' })).toContainText('0 found · 1 dropped');
});
