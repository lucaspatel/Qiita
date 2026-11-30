// The papers feed reads Europe PMC from the browser, not the Qiita API, and needs no
// sign-in: the signed-out view is the feed itself, and a failed read is Europe PMC's.

import { expect, type Page } from '@playwright/test';
import { test } from '../fixtures';
import { smokePage } from '../smoke';

const recent = new Date().toISOString().slice(0, 10);
const RESULTS = [
  {
    id: '41000001',
    source: 'MED',
    pmid: '41000001',
    doi: '10.1000/gut.1',
    title: 'A <i>Bacteroides</i> atlas of the infant gut.',
    authorString: 'Smith A, Jones B, Lee C.',
    abstractText: 'Shotgun metagenomes are deposited under PRJEB12345.',
    journalInfo: { journal: { title: 'Microbiome' } },
    firstIndexDate: recent,
    isOpenAccess: 'Y',
    hasData: 'Y'
  },
  {
    id: 'PPR900',
    source: 'PPR',
    title: 'Soil viromes across a rainfall gradient',
    authorString: 'Garcia D.',
    abstractText: 'Reads at PRJNA987654.',
    firstIndexDate: recent,
    isOpenAccess: 'N',
    hasData: 'N'
  }
];
const CORS = { 'access-control-allow-origin': '*' };

async function stubEuropePmc(page: Page, status = 200) {
  await page.route('https://www.ebi.ac.uk/europepmc/webservices/rest/search**', (r) =>
    status === 200
      ? r.fulfill({
          headers: CORS,
          json: { resultList: { result: RESULTS } }
        })
      : r.fulfill({ status, headers: CORS, json: {} })
  );
  await page.route('https://www.ebi.ac.uk/europepmc/annotations_api/**', (r) => r.fulfill({ headers: CORS, json: [] }));
}

const ready = async (page: Page) => {
  await expect(page.getByRole('heading', { name: 'Papers' })).toBeVisible();
  await expect(page.getByText('Soil viromes across a rainfall gradient')).toBeVisible();
};

// smokePage's setup gets the fake Qiita API only, so the Europe PMC routes go in a
// beforeEach; the failed read is a test of its own below.
test.beforeEach(async ({ page }) => stubEuropePmc(page));

smokePage('papers', {
  path: '/papers',
  loaded: { ready },
  signedOut: ready,
  failed: false
});

test('papers: a failed Europe PMC read says so', async ({ page }) => {
  await stubEuropePmc(page, 503);
  await page.goto('/papers');
  await expect(page.getByRole('alert').first()).toContainText('Europe PMC HTTP 503');
});

test('papers: no papers in the window says so', async ({ page }) => {
  await page.route('https://www.ebi.ac.uk/europepmc/webservices/rest/search**', (r) =>
    r.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { resultList: { result: [] } }
    })
  );
  await page.goto('/papers');
  await expect(page.getByText(/No metagenomics papers indexed in the last 30 days/)).toBeVisible();
});

test('papers: a paper whose study is already loaded opens it instead of importing', async ({ page, api }) => {
  api.on('post', '/api/v1/study/lookup', (ctx) => {
    const { key, values } = ctx.body as { key: string; values: string[] };
    const hit: string[] = key === 'bioproject_accession' ? values.filter((v) => v === 'PRJEB12345') : [];
    return { resolved: Object.fromEntries(hit.map((v) => [v, 'QS7'])), missing: values.filter((v) => !hit.includes(v)) };
  });
  await page.goto('/papers');
  await expect(page.getByRole('link', { name: 'Open in Qiita' })).toHaveAttribute('href', '/studies/QS7');
  await expect(page.getByRole('button', { name: 'Import → ENA' })).toHaveCount(1);
});
