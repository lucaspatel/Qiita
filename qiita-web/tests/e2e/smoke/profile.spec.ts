import { expect } from '@playwright/test';
import { apiToken, userProfile } from '../data/tickets';
import { smokePage } from '../smoke';

smokePage('profile', {
  path: '/profile',
  loaded: {
    setup: (api) =>
      api
        .reply('get', '/api/v1/user/me', userProfile())
        .reply('get', '/api/v1/auth/token', [
          apiToken(),
          apiToken({ token_idx: 2, label: 'old-notebook', revoked_at: '2026-11-21T09:00:00Z', expires_at: '2027-01-01T00:00:00Z' })
        ]),
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Profile', level: 1 })).toBeVisible();
      await expect(page.getByRole('main').getByText('tech@example.org')).toBeVisible();
      await expect(page.getByLabel('Affiliation')).toHaveValue('UC San Diego');
      await expect(page.getByText('laptop-cli')).toBeVisible();
    }
  },
  empty: {
    setup: (api) =>
      api
        .reply('get', '/api/v1/user/me', userProfile({ affiliation: '', address: '', phone: '', profile_complete: false }))
        .reply('get', '/api/v1/auth/token', []),
    ready: async (page) => {
      await expect(page.getByText('profile incomplete')).toBeVisible();
      await expect(page.getByText('No tokens.')).toBeVisible();
    }
  }
});
