import { expect } from '@playwright/test';
import { reference } from '../data';
import { smokePage } from '../smoke';

smokePage('references', {
  path: '/references',
  loaded: {
    setup: (api) =>
      api.reply('get', '/api/v1/reference', [
        reference(),
        reference({ reference_idx: 2, name: 'human-t2t', is_host: true }),
        reference({ reference_idx: 3, name: 'silva', status: 'loading' })
      ]),
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'References' })).toBeVisible();
      await expect(page.getByText('human-t2t')).toBeVisible();
    }
  },
  empty: {
    setup: (api) => api.reply('get', '/api/v1/reference', []),
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'References' })).toBeVisible();
    }
  }
});
