// Home's states and page checks; tests/e2e/dashboard.spec.ts covers its behaviour.

import { expect, type Page } from '@playwright/test';
import type { FakeApi } from '../api';
import { studyList, studySummary, workTicket } from '../data/studies';
import { smokePage } from '../smoke';

const loaded = {
  setup: (api: FakeApi) =>
    api
      .reply('get', '/api/v1/work-ticket', {
        tickets: [workTicket(1, { state: 'processing' }), workTicket(2, { state: 'failed', failure_step_name: 'align' }), workTicket(3)],
        count: 3,
        truncated: false
      })
      .reply(
        'get',
        '/api/v1/study',
        studyList([
          studySummary({
            study_idx: 30,
            export_entity_id: 'QS30',
            title: 'Soil shared with me',
            access_via: 'grant',
            caller_tier: 'viewer'
          }),
          studySummary()
        ])
      ),
  ready: async (page: Page) => {
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Your jobs' })).toContainText('failed at align');
    await expect(page.getByRole('list', { name: 'Shared with you' })).toContainText('Soil shared with me');
  }
};

smokePage('home', {
  path: '/',
  loaded,
  empty: {
    setup: (api) =>
      api
        .reply('get', '/api/v1/work-ticket', {
          tickets: [],
          count: 0,
          truncated: false
        })
        .reply('get', '/api/v1/study', studyList([])),
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Where to start' })).toBeVisible();
    }
  }
});
