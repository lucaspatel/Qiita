import { expect } from '@playwright/test';
import { reference } from '../data';
import { exclusion, referenceIndex } from '../data/sequencing';
import { smokePage } from '../smoke';

smokePage('reference', {
  path: '/references/1',
  loaded: {
    setup: (api) =>
      api
        .reply('get', '/api/v1/reference/{reference_idx}', reference())
        .reply('get', '/api/v1/reference/{reference_idx}/index', [
          referenceIndex(),
          referenceIndex({ reference_index_idx: 2, index_type: 'bowtie2', shard_id: 0 }),
          referenceIndex({ reference_index_idx: 3, index_type: 'bowtie2', shard_id: 1 }),
          referenceIndex({
            reference_index_idx: 4,
            index_type: 'sylph',
            fs_path: '/scratch/derived/references/1/sylph/9.syl2db',
            params: { k: 31, c: 200, work_ticket_idx: 9 }
          })
        ])
        .reply('get', '/api/v1/reference/{reference_idx}/exclusion', [exclusion(), exclusion({ feature_idx: 2 })])
        .reply('get', '/api/v1/reference/{reference_idx}/genome-map', { reference_idx: 1, entries: [], count: 0 }),
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'gg2 · v2024.09' })).toBeVisible();
      await expect(page.getByText('2 excluded features.')).toBeVisible();
    }
  }
});
