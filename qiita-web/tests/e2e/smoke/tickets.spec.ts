import { expect } from '@playwright/test';
import { ticketSummary } from '../data/tickets';
import { test } from '../fixtures';
import { smokePage } from '../smoke';

const rows = () => [
  ticketSummary(),
  ticketSummary({
    work_ticket_idx: 102,
    action_id: 'sylph-profile',
    action_context: { sylph_mask_idx: 4, sylph_reference_idx: 5 },
    state: 'failed',
    failure_type: 'permanent',
    failure_stage: 'step_run',
    failure_step_name: 'sylph_profile',
    failure_reason: 'sylph exited 1',
    current_step_name: 'sylph_profile',
    step_state: 'failed'
  }),
  ticketSummary({
    work_ticket_idx: 103,
    action_id: 'read-mask',
    action_context: {},
    scope_target: { kind: 'study_prep', study_idx: 25001, prep_idx: 2 },
    state: 'processing',
    current_step_name: 'mask',
    step_state: 'running'
  })
];

smokePage('tickets', {
  path: '/tickets',
  loaded: {
    setup: (api) =>
      api
        .reply('get', '/api/v1/work-ticket', { tickets: rows(), count: 3, truncated: false })
        .reply('get', '/api/v1/reference', []),
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Jobs' })).toBeVisible();
      await expect(page.getByText('PRJEB11419')).toBeVisible();
      await expect(page.getByRole('group', { name: 'Whose jobs' })).toBeVisible();
    }
  },
  empty: {
    setup: (api) =>
      api
        .reply('get', '/api/v1/work-ticket', { tickets: [], count: 0, truncated: false })
        .reply('get', '/api/v1/reference', []),
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Jobs' })).toBeVisible();
      await expect(page.getByText(/^No jobs yet/)).toBeVisible();
    }
  }
});

test('tickets: a user without an admin role sees only their own jobs', async ({ page, api }) => {
  api
    .reply('get', '/api/v1/auth/whoami', { kind: 'human', principal_idx: 1, email: 'tech@example.org', system_role: 'user', scopes: [], profile_complete: true })
    .reply('get', '/api/v1/work-ticket', { tickets: rows(), count: 3, truncated: false })
    .reply('get', '/api/v1/reference', []);
  await page.goto('/tickets');
  await expect(page.getByText('PRJEB11419')).toBeVisible();
  await expect(page.getByRole('group', { name: 'Whose jobs' })).toHaveCount(0);
});
