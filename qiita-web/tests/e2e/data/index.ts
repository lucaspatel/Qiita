// Typed builders for fake API bodies. Each returns a complete schema object, so a field
// the backend adds or renames fails `npm run check` here; override what a test cares about.

import type { components } from '../../../src/lib/api/schema';

type S = components['schemas'];
const at = '2026-11-20T12:00:00Z';

export const reference = (o: Partial<S['ReferenceResponse']> = {}): S['ReferenceResponse'] => ({
  reference_idx: 1,
  name: 'gg2',
  version: '2024.09',
  kind: 'sequence_reference',
  status: 'active',
  is_host: false,
  created_by_idx: 1,
  created_at: at,
  ...o
});
