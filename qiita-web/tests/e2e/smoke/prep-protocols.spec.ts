import { expect } from '@playwright/test';
import type { FakeApi } from '../api';
import { prepProtocol } from '../data/sequencing';
import { smokePage } from '../smoke';

const setup = (api: FakeApi) =>
  api.reply('get', '/api/v1/prep-protocol', [
    prepProtocol(),
    prepProtocol({ prep_protocol_idx: 2, name: 'long_read_amplicon', description: 'PacBio Kinnex full-length 16S.', retired: true })
  ]);

smokePage('prep protocols', {
  path: '/prep-protocols',
  loaded: {
    setup,
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Prep protocols' })).toBeVisible();
      await expect(page.getByText('long_read_amplicon')).toBeVisible();
    }
  },
  empty: {
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Prep protocols' })).toBeVisible();
      await expect(page.getByText('No prep protocols.')).toBeVisible();
    }
  }
});
