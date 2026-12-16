// A rack scan dropped on a plate: its tubes are looked up in Qiita-miint, drawn by
// study, and every tube that can't go on the plate as scanned is listed to settle
// before the plates are laid out. The parsing and lookup are unit-tested beside them
// (features/library-prep/amplicon/rackScan.ts, tubeLookup.ts).

import type { Page } from '@playwright/test';
import { studyRecord } from './data/studies';
import { expect, test } from './fixtures';
import type { FakeApi } from './api';

const ROWS = 'ABCDEFGH'.split('');
const tubeAt = (row: number, col: number) => `03638${String(29000 + (col - 1) * 8 + row).padStart(5, '0')}`;
const TYPED = '0363899999';

// tube → [biosample idx, QB, studies]
const DB = new Map<string, [number, string, number[]]>();
const lines = ['Rack Barcode: RS-0412', 'Scan Time,2026-12-04 14:02', '', 'Tube Position,Tube Barcode,Status'];
ROWS.forEach((r, ri) => {
  for (let c = 1; c <= 12; c++) {
    const pos = `${r}${String(c).padStart(2, '0')}`;
    let tube = tubeAt(ri, c);
    if (c === 12) tube = 'No Tube';
    else if (pos === 'C11') tube = 'NO READ';
    else if (pos === 'G02') tube = tubeAt(5, 2); // F02's tube, scanned twice
    else if (['A07', 'G11', 'H11'].includes(pos)) void 0; // not in Qiita
    else DB.set(tube, [DB.size + 1, `QB${100 + DB.size}`, pos === 'D09' ? [] : pos === 'E03' ? [7, 8] : [c <= 7 ? 7 : 8]]);
    if (pos === 'B05') tube = tube.replace(/^0+/, ''); // a spreadsheet ate the zeroes
    lines.push(`${pos},${tube},${tube === 'NO READ' ? 'Error' : 'OK'}`);
  }
});
DB.set(TYPED, [500, 'QB500', [8]]);
const SCAN = lines.join('\r\n');

function stubLookups(api: FakeApi) {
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
    .on('get', '/api/v1/study/{study_idx}', ({ params }) =>
      Number(params.study_idx) === 7
        ? studyRecord({ study_idx: 7, export_entity_id: 'QS7', title: 'Infant gut' })
        : studyRecord({ study_idx: 8, export_entity_id: 'QS8', title: 'Soil warming' })
    );
}

async function toPlates(page: Page) {
  await page.goto('/library-prep');
  await page.selectOption('#protocol', 'short_read_amplicon');
  await page.locator('#primers').selectOption({ index: 1 });
  await page.getByRole('button', { name: /^Next:/ }).click();
}

const drop = (page: Page, plate: number, name: string, text: string) =>
  page.getByLabel(`Rack scan for plate ${plate}`).setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });

/** The settle-list entry for a well, e.g. "RS-0412 A7". */
const row = (page: Page, where: string) => page.getByRole('listitem').filter({ hasText: new RegExp(`^\\s*${where}(?!\\d)`) });

test('a messy rack scan: looked up, drawn by study, every problem settled, then laid out', async ({ page, api }) => {
  stubLookups(api);
  await toPlates(page);
  await drop(page, 1, 'RS-0412_20261204.csv', SCAN);

  await expect(page.getByText('8 to settle')).toBeVisible();
  const studies = page.getByRole('list', { name: 'Studies on the plates' });
  await expect(studies).toContainText('Infant gut');
  await expect(studies).toContainText('Soil warming');
  await expect(row(page, 'RS-0412 C11')).toContainText('no read');
  await expect(row(page, 'RS-0412 A7')).toContainText('not in Qiita-miint');
  await expect(row(page, 'RS-0412 D9')).toContainText('in no study');
  await expect(row(page, 'RS-0412 E3')).toContainText('in 2 studies');
  await expect(row(page, 'RS-0412 F2')).toContainText('also at RS-0412 G2');
  await expect(row(page, 'RS-0412 B5')).toHaveCount(0); // its zeroes were put back
  if (process.env.RACK_SHOTS) await page.screenshot({ path: `${process.env.RACK_SHOTS}/desktop-1440.png`, fullPage: true });

  // The code printed on the unread tube, typed in, is looked up like the rest.
  await page.getByLabel('Tube code at RS-0412 C11').fill(TYPED.replace(/^0+/, ''));
  await page.getByLabel('Tube code at RS-0412 C11').press('Enter');
  await expect(row(page, 'RS-0412 C11')).toHaveCount(0);
  for (const well of ['A7', 'G11', 'H11']) await row(page, `RS-0412 ${well}`).getByRole('button', { name: 'Blank' }).click();
  await row(page, 'RS-0412 D9').getByRole('button', { name: 'Leave out' }).click();
  await row(page, 'RS-0412 E3').getByRole('button', { name: 'Infant gut' }).click();
  await row(page, 'RS-0412 G2').getByRole('button', { name: 'Leave this one out' }).click();
  await page.getByLabel('Blanks of RS-0412 go to').selectOption('each');

  await expect(page.getByText(/to settle/)).toHaveCount(0);
  await expect(page.getByText(/^All \d+ tubes placed across 1 quadrant\.$/)).toBeVisible();
  await expect(page.getByRole('button', { name: /^Next:/ })).toBeEnabled();
});

test('a scan that cannot be trusted is refused on its plate, saying why', async ({ page, api }) => {
  stubLookups(api);
  await toPlates(page);
  await drop(page, 2, 'bad.csv', 'Well,Barcode\nA1,3.63829E+08\nI13,0363829000');
  const alert = page.getByRole('region', { name: 'Drop rack for plate 2' }).getByRole('alert');
  await expect(alert).toContainText('bad.csv refused');
  await expect(alert).toContainText('384-well positions (I13)');
  await expect(alert).toContainText('A1: "3.63829E+08" was rounded by a spreadsheet');
  await expect(page.getByRole('button', { name: /^Next:/ })).toBeDisabled();
});

test('a failed lookup says so and retries, rather than calling every tube unknown', async ({ page, api }) => {
  stubLookups(api);
  api.failAll(503, 'control plane down', /\/biosample\/lookup$/);
  await toPlates(page);
  await drop(page, 1, 'RS-0412.csv', SCAN);
  await expect(page.getByRole('alert').filter({ hasText: "Couldn't look up tubes" })).toContainText('control plane down');
  await expect(page.getByText(/to settle/)).toHaveCount(0);
  stubLookups(api); // the control plane is back
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('8 to settle')).toBeVisible();
});
