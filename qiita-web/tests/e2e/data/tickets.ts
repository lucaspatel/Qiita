// Typed builders for the jobs, workflows, profile and settings smoke tests: complete
// schema objects, overridden where a test cares.

import type { components } from '../../../src/lib/api/schema';

type S = components['schemas'];
const at = '2026-11-20T12:00:00Z';
const later = '2026-11-20T12:14:32Z';

export const ticketSummary = (o: Partial<S['WorkTicketSummary']> = {}): S['WorkTicketSummary'] => ({
  work_ticket_idx: 101,
  action_id: 'download-ena-study',
  action_version: '1.0.0',
  originator_principal_idx: 1,
  scope_target: { kind: 'sequenced_pool', sequenced_pool_idx: 7, sequencing_run_idx: 3 },
  shard_id: null,
  mask_idx: null,
  action_context: { ena_study_accession: 'PRJEB11419' },
  state: 'completed',
  retry_count: 0,
  max_retries: 3,
  failure_type: null,
  failure_stage: null,
  failure_step_name: null,
  failure_reason: null,
  transient_reason: null,
  transient_since: null,
  reap_pending_since: null,
  reap_note: null,
  on_success: null,
  follow_on_work_ticket_idx: null,
  follow_on_error: null,
  created_at: at,
  updated_at: later,
  current_step_index: 1,
  current_step_name: 'ingest',
  compute_target: 'slurm',
  slurm_job_id: 48213,
  step_state: 'completed',
  read_outcome: null,
  ...o
});

export const ticket = (o: Partial<S['WorkTicket']> = {}): S['WorkTicket'] => ({
  work_ticket_idx: 101,
  action_id: 'download-ena-study',
  action_version: '1.0.0',
  originator_principal_idx: 1,
  scope_target: { kind: 'sequenced_pool', sequenced_pool_idx: 7, sequencing_run_idx: 3 },
  shard_id: null,
  mask_idx: null,
  action_context: { ena_study_accession: 'PRJEB11419', min_read_length: 50 },
  state: 'completed',
  retry_count: 0,
  max_retries: 3,
  failure_type: null,
  failure_stage: null,
  failure_step_name: null,
  failure_reason: null,
  transient_reason: null,
  transient_since: null,
  reap_pending_since: null,
  reap_note: null,
  on_success: null,
  follow_on_work_ticket_idx: null,
  follow_on_error: null,
  created_at: at,
  updated_at: later,
  ...o
});

export const stepLogs = (o: Partial<S['WorkTicketStepLogs']> = {}): S['WorkTicketStepLogs'] => ({
  work_ticket_idx: 101,
  step_index: 0,
  attempt: 0,
  step_name: 'download',
  stdout: '{"kind": "completed", "step_name": "download", "summary": {"runs_downloaded": 12}}',
  stderr: 'INFO starting download\nINFO fetched 12 runs',
  stdout_truncated: false,
  stderr_truncated: false,
  ...o
});

export const userProfile = (o: Partial<S['UserResponse']> = {}): S['UserResponse'] => ({
  principal_idx: 1,
  display_name: 'Tech Example',
  email: 'tech@example.org',
  affiliation: 'UC San Diego',
  address: '9500 Gilman Dr',
  phone: '555-0100',
  orcid: null,
  receive_processing_emails: true,
  profile_complete: true,
  created_at: at,
  updated_at: at,
  ...o
});

export const apiToken = (o: Partial<S['ApiTokenSummary']> = {}): S['ApiTokenSummary'] => ({
  token_idx: 1,
  label: 'laptop-cli',
  scopes: ['study:read', 'study:write'],
  expires_at: null,
  revoked_at: null,
  last_used_at: later,
  created_at: at,
  ...o
});
