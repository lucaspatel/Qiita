// Typed builders for the admin, preflight, library-prep and demo smoke tests. Each returns
// a complete schema object; override what a test cares about.

import type { components } from '../../../src/lib/api/schema';

type S = components['schemas'];

export type WhoamiBody = { kind: 'human'; principal_idx: number; email: string; system_role: S['SystemRole']; scopes: string[]; profile_complete: boolean };

/** The signed-in person, at a given role. */
export const whoami = (system_role: S['SystemRole'] = 'system_admin', o: Partial<WhoamiBody> = {}): WhoamiBody => ({
  kind: 'human',
  principal_idx: 1,
  email: 'tech@example.org',
  system_role,
  scopes: [],
  profile_complete: true,
  ...o
});

export const fanoutCohort = (o: Partial<S['FanoutCohortStatus']> = {}): S['FanoutCohortStatus'] => ({
  kind: 'shard',
  key: 101,
  label: 'Shard run 101',
  total: 40,
  held: 12,
  running: 8,
  failed: 0,
  fail_stopped: false,
  max_inflight: 8,
  override: null,
  ...o
});

export const fanoutList = (cohorts: S['FanoutCohortStatus'][]): S['FanoutListResponse'] => ({ cohorts });

export const principalLookup = (o: Partial<S['PrincipalLookupResponse']> = {}): S['PrincipalLookupResponse'] => ({
  principal_idx: 7,
  system_role: 'user',
  disabled: false,
  retired: false,
  ...o
});

export const prepProtocol = (o: Partial<S['PrepProtocolResponse']> = {}): S['PrepProtocolResponse'] => ({
  prep_protocol_idx: 1,
  name: 'short_read_amplicon',
  description: null,
  retired: false,
  created_by_idx: 1,
  created_at: '2026-11-20T12:00:00Z',
  ...o
});
