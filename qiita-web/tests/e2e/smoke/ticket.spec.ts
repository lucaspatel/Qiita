import { expect, type Page } from '@playwright/test';
import type { components } from '../../../src/lib/api/schema';
import type { FakeApi } from '../api';
import { expectAccessible, expectFitsViewport, expectTapTargets } from '../checks';
import { stepLogs, ticket } from '../data/tickets';
import { test } from '../fixtures';
import { smokePage } from '../smoke';

type S = components['schemas'];

/** Answer the ticket and its step logs: one entry per step that has run; the step after the last 404s. */
function answer(api: FakeApi, t: S['WorkTicket'], steps: S['WorkTicketStepLogs'][]) {
  api
    .reply('get', '/api/v1/work-ticket/{work_ticket_idx}', t)
    .on('get', '/api/v1/work-ticket/{work_ticket_idx}/step/{step_index}/logs', ({ params }) => {
      const s = steps[Number(params.step_index)];
      return s ?? { status: 404, detail: 'no such step' };
    })
    .reply('get', '/api/v1/reference/{reference_idx}', {
      reference_idx: 5,
      name: 'gg2',
      version: '2024.09',
      kind: 'sequence_reference',
      status: 'active',
      is_host: false,
      created_by_idx: 1,
      created_at: '2026-11-20T12:00:00Z'
    });
}

const failed = ticket({
  work_ticket_idx: 102,
  action_id: 'taxonomic-profile',
  action_context: { sylph_index_idx: 4, sortmerna_reference_idx: 5, min_ani: 95 },
  state: 'failed',
  retry_count: 3,
  failure_type: 'permanent',
  failure_stage: 'step_run',
  failure_step_name: 'profile',
  failure_reason: 'sylph exited 1: Traceback (most recent call last):\n  File "profile.py", line 42, in run\nValueError: database index 4 is missing its k-mer sketch file /scratch/persistent-local/sylph/index-4/database.syldb'
});
const failedSteps = [
  stepLogs({ work_ticket_idx: 102, step_index: 0, step_name: 'prepare' }),
  stepLogs({
    work_ticket_idx: 102,
    step_index: 1,
    attempt: 2,
    step_name: 'profile',
    stdout: '',
    stderr: 'INFO loading database\nWARNING sketch cache cold\nERROR sylph exited 1\nTraceback (most recent call last):\nValueError: database index 4 is missing its k-mer sketch file'
  })
];

const completed = ticket();
const completedSteps = [stepLogs(), stepLogs({ step_index: 1, step_name: 'ingest' })];

const processing = ticket({ work_ticket_idx: 103, action_id: 'read-mask', action_context: {}, state: 'processing' });
const processingSteps = [stepLogs({ work_ticket_idx: 103, step_name: 'mask', stdout: '', stderr: 'INFO masking reads' })];

smokePage('ticket (failed)', {
  path: '/tickets/102',
  loaded: {
    setup: (api) => answer(api, failed, failedSteps),
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Ticket #102 · Profile taxonomy' })).toBeVisible();
      await expect(page.getByText('Failure', { exact: true })).toBeVisible();
      await expect(page.getByText(/missing its k-mer sketch file \/scratch/)).toBeVisible();
      // The failing step's log opens first.
      await expect(page.getByText('ERROR sylph exited 1')).toBeVisible();
    }
  }
});

async function checkAll(page: Page, mobile: boolean | undefined) {
  await expectFitsViewport(page);
  await expectAccessible(page);
  if (mobile) await expectTapTargets(page);
}

test('ticket (completed): shows the receipt and logs, accessibly, within the screen', async ({ page, api }, info) => {
  answer(api, completed, completedSteps);
  await page.goto('/tickets/101');
  await expect(page.getByRole('heading', { name: 'Ticket #101 · Download from ENA' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'PRJEB11419' })).toBeVisible();
  await expect(page.getByText('runs downloaded').first()).toBeVisible();
  await checkAll(page, info.project.use.isMobile);
});

test('ticket (processing): follows a live ticket, accessibly, within the screen', async ({ page, api }, info) => {
  answer(api, processing, processingSteps);
  await page.goto('/tickets/103');
  await expect(page.getByRole('heading', { name: 'Ticket #103 · Mask reads' })).toBeVisible();
  await expect(page.getByText('refreshing every 15s')).toBeVisible();
  await expect(page.getByText('INFO masking reads')).toBeVisible();
  await checkAll(page, info.project.use.isMobile);
});
