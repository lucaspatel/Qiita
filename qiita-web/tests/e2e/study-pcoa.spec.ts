// The feature table's PCoA panel ends in a plot or an error, never an endless spinner:
// on an insecure page (plain http on a LAN address, where WebKit runs WebAssembly
// without its JIT) and when the Pyodide worker dies mid-computation.

import type { Page } from '@playwright/test';
import { featureTableAnswer } from '../../src/lib/featureTable.fixture';
import { stubStudy } from './data/studies';
import { expect, test } from './fixtures';

const RUN = {
  processing_idx: 1,
  workflow: 'amplicon',
  version: '1.1.0',
  params: { trim: 150, orient_primer: false, workflow: 'amplicon', version: '1.1.0' },
  created_at: '2026-11-20T12:00:00Z',
  status: 'active' as const,
  samples_completed: 2,
  samples_pending: 0,
  samples_no_data: 0,
  samples_invalidated: 0
};

async function stub(page: Page, api: Parameters<typeof stubStudy>[0]) {
  stubStudy(api);
  api.reply('get', '/api/v1/processing', { processing: [RUN], count: 1 });
  const answer = featureTableAnswer(
    {
      parameters: { trim: 150, orient_primer: false, version: '1.1.0' },
      samples: [
        { export_id: 'QM41', biosample: 'QB1' },
        { export_id: 'QM42', biosample: 'QB2' }
      ]
    },
    [
      { sample: 'QM41', feature: 'QF9', value: 12, sequence: 'ACGT', md5: null },
      { sample: 'QM42', feature: 'QF9', value: 3, sequence: 'ACGT', md5: null }
    ]
  );
  await page.route(/\/feature-table$/, (route) => route.fulfill({ body: Buffer.from(answer), contentType: 'application/vnd.apache.arrow.stream' }));
}

async function openTable(page: Page) {
  await page.goto('/studies/QS7');
  await page.getByText('Feature table', { exact: true }).first().click();
}

test('an insecure page says the PCoA needs https, and starts no worker', async ({ page, api }) => {
  await stub(page, api);
  await page.addInitScript(() => Object.defineProperty(window, 'isSecureContext', { value: false }));
  const workers: string[] = [];
  page.on('worker', (w) => workers.push(w.url()));
  await openTable(page);
  await expect(page.getByText(/PCoA: .*Python analyses need a secure page/)).toBeVisible();
  await expect(page.getByText('Computing PCoA…')).toHaveCount(0);
  expect(workers.filter((u) => u.includes('pyodide-worker'))).toEqual([]);
});

test('a worker that dies mid-PCoA ends in an error, not a spinner', async ({ page, api }) => {
  await stub(page, api);
  // Boots, then throws on the PCoA, as a worker killed for memory does.
  await page.context().route('**/pyodide-worker.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `self.onmessage = (e) => {
        if (e.data.type === 'init') return self.postMessage({ type: 'initialized', success: true });
        throw new Error('worker out of memory');
      };`
    })
  );
  await openTable(page);
  await expect(page.getByText(/PCoA: Error: Worker error: .*worker out of memory/)).toBeVisible();
  await expect(page.getByText('Computing PCoA…')).toHaveCount(0);
});
