// One run, several studies: tubes of three studies interleaved on one rack and a
// fourth study's rack beside it, a tube whose biosample is in two studies, blanks on
// the mixed rack. Each sample lands in its own study's sheet once, every choice the
// tech makes can be changed, and nothing exported names a study by its idx. The model
// is unit-tested in features/library-prep/amplicon/multiStudy.test.ts.

import type { Page } from '@playwright/test';
import { studyRecord } from './data/studies';
import { expect, studyTab, test } from './fixtures';
import type { FakeApi } from './api';
import { cachePyodide } from './pyodide';

const ROWS = 'ABCDEFGH'.split('');
// tube → [biosample idx, QB, study idxs]
const DB = new Map<string, [number, string, number[]]>();
// 11500 is a legacy study (its idx is its public Qiita id); the others are named by handle.
const STUDY: Record<number, { title: string; handle: string; alias: string | null }> = {
  25101: { title: 'Infant gut', handle: 'QSa1', alias: 'INF' },
  25102: { title: 'Soil warming', handle: 'QSb2', alias: 'SOIL' },
  11500: { title: 'Coral reef', handle: 'QSc3', alias: null },
  25104: { title: 'Ocean', handle: 'QSd4', alias: 'OCN' }
};

/** A rack scan; `studyOf` gives a well's studies, or null for a blank (a tube Qiita lacks). */
function rack(id: string, base: number, studyOf: (row: number, col: number) => number[] | null): string {
  const lines = [`Rack Barcode: ${id}`, '', 'Tube Position,Tube Barcode,Status'];
  ROWS.forEach((r, ri) => {
    for (let c = 1; c <= 12; c++) {
      const tube = String(base + (c - 1) * 8 + ri).padStart(10, '0');
      const s = studyOf(ri, c);
      if (s) DB.set(tube, [DB.size + 1, `QB${1000 + DB.size}`, s]);
      lines.push(`${r}${String(c).padStart(2, '0')},${tube},OK`);
    }
  });
  return lines.join('\r\n');
}
const blank = (row: number, col: number) => col === 12 && row >= 6;
/** Columns cycle Soil warming, Coral reef, Infant gut; A1 is in two studies. */
const MIXED = rack('RA-0001', 363800000, (r, c) => (blank(r, c) ? null : r === 0 && c === 1 ? [25101, 25102] : [[25101], [25102], [11500]][c % 3]));
const OCEAN = rack('RB-0002', 363900000, (r, c) => (blank(r, c) ? null : [25104]));
const MORE = [25101, 25102].map((s, i) => rack(`RC-000${i + 3}`, 364000000 + i * 1000, (r, c) => (blank(r, c) ? null : [s])));

function stub(api: FakeApi) {
  api
    .on('post', '/api/v1/biosample/lookup', ({ body }) => {
      const { values, return_key } = body as { values: string[]; return_key: string };
      const hit = values.filter((v) => DB.has(v));
      return { resolved: Object.fromEntries(hit.map((v) => [v, return_key === 'idx' ? DB.get(v)![0] : DB.get(v)![1]])), missing: values.filter((v) => !DB.has(v)) };
    })
    .on('get', '/api/v1/biosample/{biosample_idx}/study/list', ({ params }) => {
      const studies = [...DB.values()].find((d) => d[0] === Number(params.biosample_idx))![2];
      return { studies: studies.map((study_idx) => ({ study_idx, export_entity_id: `QS${study_idx}`, title: `Study ${study_idx}`, bioproject_accession: null, ena_study_accession: null, record_view: 'full' as const })), count: studies.length, truncated: false, caller_system_role: 'wet_lab_admin' as const };
    })
    .on('get', '/api/v1/study/{study_idx}', ({ params }) => {
      const s = STUDY[Number(params.study_idx)];
      return studyRecord({ study_idx: Number(params.study_idx), export_entity_id: s.handle, title: s.title, alias: s.alias });
    });
}

async function toPlates(page: Page) {
  await page.goto('/library-prep');
  await page.selectOption('#protocol', 'short_read_amplicon');
  await page.locator('#primers').selectOption({ index: 1 });
  await page.getByRole('button', { name: /^Next:/ }).click();
}
const drop = (page: Page, plate: number, name: string, text: string) =>
  page.getByLabel(`Rack scan for plate ${plate}`).setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
/** The settle-list entry for a well or rack, e.g. "RA-0001 A1". */
const row = (page: Page, where: string) => page.getByRole('listitem').filter({ hasText: new RegExp(`^\\s*${where}(?!\\d)`) });
const next = (page: Page) => page.getByRole('button', { name: /^Next:/ });

/** Drop both racks and mark the tubes Qiita lacks as blanks. */
async function scanned(page: Page, api: FakeApi) {
  stub(api);
  await toPlates(page);
  await drop(page, 1, 'RA-0001.csv', MIXED);
  await drop(page, 2, 'RB-0002.csv', OCEAN);
  await expect(page.getByText('5 to settle')).toBeVisible(); // A1 and four blank tubes
  while (await page.getByRole('button', { name: 'Blank', exact: true }).count()) await page.getByRole('button', { name: 'Blank', exact: true }).first().click();
}

/** Each study sheet's row count, by tab. */
async function sheetSizes(page: Page): Promise<Record<string, number>> {
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: /^Sample sheet/ }).click();
  const out: Record<string, number> = {};
  for (const title of ['Infant gut', 'Soil warming', 'Coral reef', 'Ocean']) {
    await studyTab(page, title).click();
    out[title] = Number((await page.getByText(/^\d+ × \d+$/).textContent())!.split(' ')[0]);
  }
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Steps' }).click();
  return out;
}

test('studies interleaved on a rack: each sample in its own study\'s sheet once, the mixed rack\'s blanks where the tech sends them', async ({ page, api }) => {
  await scanned(page, api);
  const legend = page.getByRole('list', { name: 'Studies on the plates' });
  await expect(legend).toContainText('Infant gut 30');
  await expect(legend).toContainText('Soil warming 31');
  await expect(legend).toContainText('Coral reef 32');
  await expect(legend).toContainText('Ocean 94');

  // the shared tube and the mixed rack's blanks wait; the one-study rack's blanks don't
  await expect(page.getByText('2 to settle')).toBeVisible();
  await expect(row(page, 'RA-0001 A1')).toContainText('in 2 studies');
  await expect(page.getByRole('listitem').filter({ hasText: 'blanks go to' })).toContainText('RA-0001');
  await expect(page.getByRole('listitem').filter({ hasText: 'RB-0002' })).toHaveCount(0);
  await expect(next(page)).toBeDisabled();

  await row(page, 'RA-0001 A1').getByRole('button', { name: 'Soil warming' }).click();
  await page.getByLabel('Blanks of RA-0001 go to').selectOption('each');
  await expect(next(page)).toBeEnabled();
  expect(await sheetSizes(page)).toEqual({ 'Infant gut': 32, 'Soil warming': 34, 'Coral reef': 34, Ocean: 96 });

  // one study for the blanks instead: only its sheet has them
  await page.getByText(/study choices made/).click();
  await page.getByLabel('Blanks of RA-0001 go to').selectOption({ label: 'Coral reef' });
  expect(await sheetSizes(page)).toEqual({ 'Infant gut': 30, 'Soil warming': 32, 'Coral reef': 34, Ocean: 96 });
});

test('a pick survives a reload and can be changed after the sheets exist', async ({ page, api }) => {
  await scanned(page, api);
  await row(page, 'RA-0001 A1').getByRole('button', { name: 'Infant gut' }).click();
  await page.getByLabel('Blanks of RA-0001 go to').selectOption('each');
  expect((await sheetSizes(page))['Infant gut']).toBe(33);

  await page.reload();
  await page.getByRole('button', { name: 'Resume' }).first().click();
  await expect(page.getByText(/to settle/)).toHaveCount(0);
  await page.getByText('2 study choices made').click();
  const choice = row(page, 'RA-0001 A1');
  await expect(choice.getByRole('button', { name: 'Infant gut' })).toHaveAttribute('aria-pressed', 'true');
  await choice.getByRole('button', { name: 'Soil warming' }).click();
  await expect(choice.getByRole('button', { name: 'Soil warming' })).toHaveAttribute('aria-pressed', 'true');
  const sizes = await sheetSizes(page);
  expect([sizes['Infant gut'], sizes['Soil warming']]).toEqual([32, 34]);
});

test('clearing a rack drops its picks; scanning it again asks for them, remembering where its blanks went', async ({ page, api }) => {
  await scanned(page, api);
  await row(page, 'RA-0001 A1').getByRole('button', { name: 'Infant gut' }).click();
  await page.getByLabel('Blanks of RA-0001 go to').selectOption({ label: 'Coral reef' });
  await page.getByRole('button', { name: 'Clear plate 1' }).click();
  await expect(page.getByText(/study choices? made/)).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Studies on the plates' })).toHaveText(/^\s*Ocean 94\s*$/);
  await drop(page, 1, 'RA-0001.csv', MIXED);
  // A1 and the two blank tubes again: what was decided for a well went with the rack
  await expect(page.getByText('3 to settle')).toBeVisible();
  await expect(row(page, 'RA-0001 A1')).toContainText('in 2 studies');
  while (await page.getByRole('button', { name: 'Blank', exact: true }).count()) await page.getByRole('button', { name: 'Blank', exact: true }).first().click();
  await expect(page.getByText('1 to settle')).toBeVisible();
  await page.getByText('1 study choice made').click();
  await expect(page.getByLabel('Blanks of RA-0001 go to').locator('option:checked')).toHaveText('Coral reef');
});

test('files are named by each study\'s public id, never its idx', async ({ page, api }) => {
  await scanned(page, api);
  await row(page, 'RA-0001 A1').getByRole('button', { name: 'Soil warming' }).click();
  await page.getByLabel('Blanks of RA-0001 go to').selectOption('each');
  const files: { name: string; text: string }[] = [];
  page.on('download', async (d) => files.push({ name: d.suggestedFilename(), text: await (await d.createReadStream()).toArray().then((b) => Buffer.concat(b).toString()) }));
  await page.getByRole('button', { name: 'Download checkpoint' }).click();
  await expect.poll(() => files.length).toBe(4);
  expect(files.map((f) => f.name).sort()).toEqual([
    'YYYYMMDD_IL515fBC_806_Coral_reef_11500_Plates_.txt',
    'YYYYMMDD_IL515fBC_806_Infant_gut_QSa1_Plates_.txt',
    'YYYYMMDD_IL515fBC_806_Ocean_QSd4_Plates_.txt',
    'YYYYMMDD_IL515fBC_806_Soil_warming_QSb2_Plates_.txt'
  ]);
  for (const f of files) expect(f.text).not.toMatch(/\b2510[124]\b/);
});

test('the pre-flight is built from every study\'s sheet and names each study by its handle', async ({ page, api }) => {
  test.setTimeout(240_000);
  await cachePyodide(page);
  await scanned(page, api);
  await row(page, 'RA-0001 A1').getByRole('button', { name: 'Soil warming' }).click();
  await page.getByLabel('Blanks of RA-0001 go to').selectOption({ label: 'Infant gut' });
  await next(page).click();

  for (const input of await page.getByLabel(/ for every plate$/).all()) {
    const label = (await input.getAttribute('aria-label'))!;
    await input.fill(/date/i.test(label) ? '2026-11-01' : /Elution/.test(label) ? '70' : 'not_applicable');
  }
  await page.getByRole('row', { name: /Sample plate/ }).getByText('differs by plate').click();
  await page.getByLabel('Sample plate for RA-0001').fill('Plate_1');
  await page.getByLabel('Sample plate for RB-0002').fill('Plate_2');
  await page.locator('#run-date').fill('2026-12-01');
  await page.locator('#instrument').selectOption('Illumina MiSeq');
  await page.locator('#runid').fill('RUN1');
  await page.locator('#run-prefix').fill('RUN1');
  // the legacy study has no alias to name its blanks by: the tech gives one
  await expect(page.getByText('Coral reef: Abbreviation is empty').filter({ visible: true })).toBeVisible();
  await expect(next(page)).toBeDisabled();
  await page.getByRole('textbox', { name: 'Abbreviation' }).nth(0).fill('INF');
  await expect(page.getByText('Coral reef and Infant gut share the abbreviation "INF"; give each its own').filter({ visible: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Abbreviation' }).nth(0).fill('CORAL');
  await next(page).click();

  await expect(page.getByRole('button', { name: 'Download pre-flight' })).toBeVisible({ timeout: 200_000 });
  await expect(page.getByText('20261201_IL515fBC_806_CORAL_INF_SOIL_OCN.preflight.db')).toBeVisible();
  const projects = page.locator('dt', { hasText: 'Projects' }).locator('xpath=following-sibling::dd[1]');
  await expect(projects).toHaveText('Coral_reef_11500 (QSc3), Infant_gut_QSa1 (QSa1), Ocean_QSd4 (QSd4), Soil_warming_QSb2 (QSb2)');
});

test('a tech without the wet-lab role is told so, not shown a server error', async ({ page, api }) => {
  stub(api);
  api.on('get', '/api/v1/biosample/{biosample_idx}/study/list', () => ({ status: 403, detail: 'requires system_role wet_lab_admin or higher' }));
  await toPlates(page);
  await drop(page, 1, 'RA-0001.csv', MIXED);
  await expect(page.getByRole('alert').filter({ hasText: "Couldn't look up tubes" })).toContainText('Looking up tubes needs the wet-lab role. Ask a Qiita admin to grant it.');
});

test('a full 384-well run of four studies settles and lays out', async ({ page, api }) => {
  await scanned(page, api);
  await drop(page, 3, 'RC-0003.csv', MORE[0]);
  await drop(page, 4, 'RC-0004.csv', MORE[1]);
  await expect(page.getByText('6 to settle')).toBeVisible({ timeout: 10_000 });
  while (await page.getByRole('button', { name: 'Blank', exact: true }).count()) await page.getByRole('button', { name: 'Blank', exact: true }).first().click();
  await row(page, 'RA-0001 A1').getByRole('button', { name: 'Infant gut' }).click();
  const t0 = Date.now();
  await page.getByLabel('Blanks of RA-0001 go to').selectOption('each');
  await expect(next(page)).toBeEnabled();
  expect(Date.now() - t0).toBeLessThan(2000);
  await expect(page.getByText('All 384 tubes placed across 4 quadrants.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Studies on the plates' })).toContainText('Infant gut 125');
});
