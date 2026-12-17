// Running a workflow from a lineage node: Denoise ASVs off an amplicon pool's loaded
// reads (QS8588: run 232, pool 25230, 96 samples demuxed by golay-demux, no ASVs yet).

import type { Page } from '@playwright/test';
import type { components } from '../../../src/lib/api/schema';
import type { Fail, FakeApi } from '../api';
import { reference } from '../data';
import { idxs, poolCompletion, prepProtocol, sequencedSample, stubStudy, studyBiosample, studyPool, studyRecord } from '../data/studies';
import { ticketSummary } from '../data/tickets';
import { ticketAccepted } from '../data/workflows';
import { expect, test } from '../fixtures';

type S = components['schemas'];
const POOL = { kind: 'sequenced_pool' as const, sequencing_run_idx: 232, sequenced_pool_idx: 25230 };
const GG2 = reference({ reference_idx: 19, name: 'greengenes2', version: '2024.09' });
const OLD_GG2 = reference({ reference_idx: 7, name: 'greengenes2', version: '2022.10' });
const SILVA = reference({ reference_idx: 4, name: 'silva', version: '138' });
const HOST = reference({ reference_idx: 2, name: 'GRCh38', version: 'p14', is_host: true });

/** The amplicon study; returns the tickets the lineage lists and the bodies posted, for
 *  a test to change and read. */
function stubAmplicon(
  api: FakeApi,
  { refs = [OLD_GG2, GG2, SILVA, HOST], submit }: { refs?: S['ReferenceResponse'][]; submit?: (n: number) => S['WorkTicketResponse'] | Fail } = {}
) {
  const samples = Array.from({ length: 96 }, (_, i) => i + 1);
  stubStudy(api, {
    record: studyRecord({ study_idx: 8588, export_entity_id: 'QS8588', title: 'Rapid 16S pilot' }),
    samples,
    pools: [studyPool({ ...POOL, instrument_model: 'MiSeq i100', sample_count: 96 })]
  });
  const tickets = [ticketSummary({ work_ticket_idx: 4100, action_id: 'golay-demux', scope_target: POOL, action_context: {} })];
  const posted: unknown[] = [];
  api
    .on('post', '/api/v1/study/lookup', ({ body }) => {
      const values = (body as { values: string[] }).values;
      return { resolved: Object.fromEntries(values.filter((v) => v === 'QS8588').map((v) => [v, 8588])), missing: values.filter((v) => v !== 'QS8588') };
    })
    .on('get', '/api/v1/study/{study_idx}/biosample/{biosample_idx}', ({ params }) => studyBiosample(Number(params.biosample_idx)))
    .on('get', '/api/v1/study/{study_idx}/sequenced-sample/{sequenced_sample_idx}', ({ params }) =>
      sequencedSample(Number(params.sequenced_sample_idx), { sequenced_pool_idx: 25230, prep_protocol_idx: 2 })
    )
    // The {idx} routes above would answer the list-idxs ones, so those go after.
    .reply('get', '/api/v1/study/{study_idx}/biosample/list-idxs', idxs(samples))
    .reply('get', '/api/v1/study/{study_idx}/sequenced-sample/list-idxs', idxs(samples))
    .reply('get', '/api/v1/prep-protocol', [prepProtocol({ prep_protocol_idx: 2, name: 'short_read_amplicon' })])
    .reply('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/completion', poolCompletion({ ...POOL, sample_count: 96, ingest_completed: 96, samples_not_submitted: 96 }))
    .on('get', '/api/v1/work-ticket', () => ({ tickets, count: tickets.length, truncated: false }))
    .reply('get', '/api/v1/reference', refs)
    .on('post', '/api/v1/work-ticket', ({ body }) => {
      posted.push(body);
      const out = submit?.(posted.length) ?? ticketAccepted(5001);
      if (!('status' in out && 'detail' in out))
        tickets.push(ticketSummary({ work_ticket_idx: out.work_ticket_idx, action_id: 'amplicon', action_version: '1.1.0', scope_target: POOL, state: 'pending', action_context: {} }));
      return out;
    });
  return { tickets, posted };
}

const launcher = (page: Page) => page.getByRole('button', { name: 'Run workflow' });

async function openLauncher(page: Page) {
  await page.goto('/studies/QS8588');
  await launcher(page).click();
  await expect(page.getByLabel('Workflow')).toHaveValue('denoise-asvs');
}

test('a metagenomic pool’s reads get no launcher', async ({ page, api }) => {
  stubStudy(api);
  await page.goto('/studies/QS7');
  await expect(page.getByText('Reads', { exact: true }).first()).toBeVisible();
  await expect(launcher(page)).toHaveCount(0);
});

test('denoising a pool presets the newest greengenes2 and submits the pool-scoped ticket', async ({ page, api }) => {
  const { posted } = stubAmplicon(api);
  await openLauncher(page);
  await expect(page.getByText('Pool 25230 · 96 samples')).toBeVisible();
  const ref = page.getByLabel('16S reference');
  await expect(ref).toHaveValue('19');
  // Only active, non-host sequence references are offered.
  await expect(ref.locator('option:not([disabled])')).toHaveText(['greengenes2 2022.10', 'greengenes2 2024.09', 'silva 138']);
  const trim = page.getByLabel('Trim');
  await expect(trim).toHaveValue('150');
  await trim.fill('5');
  await expect(page.getByText('Trim is a whole number, 6 or more.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run', exact: true })).toBeDisabled();
  await trim.fill('120');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect.poll(() => posted).toEqual([
    { action_id: 'amplicon', action_version: '1.1.0', scope_target: POOL, action_context: { sortmerna_reference_idx: 19, trim: 120 } }
  ]);
  // The reload draws the run's ASVs, waiting, and the pool has nothing left to launch.
  await expect(page.getByText('ASVs', { exact: true }).first()).toBeVisible();
  await expect(launcher(page)).toHaveCount(0);
});

test('a pool that already has a run says so', async ({ page, api }) => {
  stubAmplicon(api, { submit: () => ({ status: 409, detail: 'a completed ticket already exists; pass force to resubmit' }) });
  await openLauncher(page);
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Pool 25230 already has a Denoise ASVs run.');
  await expect(page.getByText(/force/)).toHaveCount(0);
});

test('with no greengenes2 loaded, nothing is preset and an admin is asked for it', async ({ page, api }) => {
  stubAmplicon(api, { refs: [SILVA, HOST] });
  await openLauncher(page);
  await expect(page.getByText('No greengenes2 reference is loaded. Ask a Qiita admin to load it.')).toBeVisible();
  await expect(page.getByLabel('16S reference')).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Run', exact: true })).toBeDisabled();
});

test('a refused submit shows why and stays open to try again', async ({ page, api }) => {
  const { posted } = stubAmplicon(api, { submit: (n) => (n === 1 ? { status: 500, detail: 'slurmrestd unreachable' } : ticketAccepted(5002)) });
  await openLauncher(page);
  const run = page.getByRole('button', { name: 'Run', exact: true });
  await run.click();
  await expect(page.getByRole('alert')).toHaveText('Pool 25230 can’t be started: slurmrestd unreachable');
  await expect(run).toBeEnabled();
  await run.click();
  await expect.poll(() => posted.length).toBe(2);
  await expect(launcher(page)).toHaveCount(0);
});
