import { expect, type Page } from '@playwright/test';
import { smokePage } from '../smoke';

const shows = async (page: Page) => {
  await expect(page.getByRole('heading', { name: 'Changelog' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Version 0.1.0' })).toBeVisible();
};

// The changelog ships with the client: no API reads, the same signed out.
smokePage('changelog', {
  path: '/changelog',
  failed: false,
  signedOut: shows,
  loaded: { ready: shows }
});
