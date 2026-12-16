// Typed client over the control-plane REST API.
//
// Paths, parameters and bodies are checked against `api/schema.d.ts`, which
// `npm run gen:api` generates from the control plane in this checkout. A route
// renamed or reshaped upstream is a `svelte-check` error here, not a 404 at
// runtime. Every call answers an `ApiResult` so pages branch on `ok` instead
// of catching.
import createClient from 'openapi-fetch';
import { auth } from './auth.svelte';
import type { components, paths } from './api/schema';
import { apiRoot, cpOrigin as CP_ORIGIN } from './environment';
import { people } from './people.svelte';

/** Pass `r` through, telling `people` about each principal it names. */
function learning<T>(r: ApiResult<T>, pairs: (data: T) => [number, { email?: string | null; display_name?: string | null }][]): ApiResult<T> {
  if (r.ok) for (const [idx, seen] of pairs(r.data)) people.learn(idx, seen);
  return r;
}

export type Schemas = components['schemas'];

/**
 * Browser login via AuthRocket, reusing the CLI loopback flow: this SPA plays
 * the role of the CLI's local listener. Full-page nav to the CP's /auth/login
 * with cli=1&port=<our port>; after AuthRocket, /auth/handoff redirects the
 * browser back to http://127.0.0.1:<port>/?ot_code=<code>, which handleLoginReturn
 * redeems. Open the app at http://127.0.0.1:<port> so the origin matches the loopback.
 */
export function beginLogin(): void {
  const host = location.hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (isLocal) {
    // Seamless: the CP loops the one-time code back to 127.0.0.1:<port>, which
    // this SPA redeems on return.
    const port = location.port || '5173';
    location.href = `${CP_ORIGIN}/api/v1/auth/login?cli=1&port=${port}`;
  } else {
    // LAN/remote viewer: the CP's CLI loopback only ever targets 127.0.0.1, so it
    // can't return here. Use the browser login flow, which authenticates via
    // AuthRocket and then shows a PAT to copy into the "PAT" box.
    window.open(`${CP_ORIGIN}/api/v1/auth/login`, '_blank', 'noopener');
  }
}

/** True when the seamless loopback login can return to this origin. */
export function loginIsSeamless(): boolean {
  const h = location.hostname;
  return h === 'localhost' || h === '127.0.0.1' || h === '::1';
}

export type Ok<T> = { ok: true; status: number; data: T };
export type Err = { ok: false; status: number; detail: string };
export type ApiResult<T> = Ok<T> | Err;

// fetch has no default timeout; cap every request so a dead backend fails fast.
const REQUEST_TIMEOUT_MS = 10_000;
// A feature table is built per request on the server; give it room.
const TABLE_TIMEOUT_MS = 120_000;

/** One readable line from an error body's `detail`. The server sends a plain
 *  string, FastAPI's list of request-validation errors, or a structured refusal
 *  ({reason, errors?, ...context}); `String()` on the last two gives
 *  "[object Object]". */
export function errorDetail(body: unknown, fallback: string): string {
  const detail = body && typeof body === 'object' && 'detail' in body ? (body as { detail: unknown }).detail : undefined;
  if (detail === undefined || detail === null) return fallback;
  if (typeof detail === 'string') return detail;
  const scalar = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));
  // one validation error: FastAPI's {loc, msg} or a context-schema {path, message}
  const item = (e: unknown): string => {
    if (!e || typeof e !== 'object') return scalar(e);
    const o = e as Record<string, unknown>;
    const where = Array.isArray(o.loc) ? o.loc.join('.') : typeof o.path === 'string' ? o.path : '';
    const what = o.msg ?? o.message ?? o.reason;
    return what === undefined ? JSON.stringify(e) : where ? `${where}: ${scalar(what)}` : scalar(what);
  };
  if (Array.isArray(detail)) return detail.map(item).join('; ');
  if (typeof detail !== 'object') return scalar(detail);
  const { reason, errors, detail: said, ...context } = detail as Record<string, unknown>;
  const parts: string[] = [];
  // A refusal that words itself ({detail, reason}, e.g. an incomplete profile) is said in
  // its own words; its reason is the code for them.
  if (typeof said === 'string') parts.push(said);
  else if (reason !== undefined) parts.push(scalar(reason));
  if (Array.isArray(errors) && errors.length) parts.push(errors.map(item).join('; '));
  const rest = Object.entries(context).map(([k, v]) => `${k}: ${scalar(v)}`);
  if (rest.length) parts.push(rest.join(', '));
  return parts.length ? parts.join(' — ') : JSON.stringify(detail);
}

function networkErr(e: unknown, timeoutMs: number): Err {
  // Only the timeout signal ever aborts a request here, and Safari reports it as an
  // AbortError ("Fetch is aborted") rather than a TimeoutError.
  const timedOut = e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError');
  return {
    ok: false,
    status: 0,
    detail: timedOut
      ? `request timed out after ${timeoutMs / 1000}s — backend unreachable?`
      : `network error: ${String(e)}`
  };
}

const client = createClient<paths>({ baseUrl: apiRoot });
client.use({
  onRequest({ request }) {
    if (auth.isSet) request.headers.set('Authorization', `Bearer ${auth.token}`);
    return request;
  }
});

/** The per-request options every call shares: its timeout. */
const T = (ms = REQUEST_TIMEOUT_MS) => ({ signal: AbortSignal.timeout(ms) });

/** Fold an openapi-fetch answer into an `ApiResult`. */
async function call<D>(
  pending: Promise<{ data?: D; error?: unknown; response: Response }>,
  timeoutMs = REQUEST_TIMEOUT_MS
): Promise<ApiResult<D>> {
  try {
    const { data, error, response } = await pending;
    if (response.ok) return { ok: true, status: response.status, data: data as D };
    return { ok: false, status: response.status, detail: errorDetail(error, response.statusText) };
  } catch (e) {
    return networkErr(e, timeoutMs);
  }
}

/** `call`, with an all-or-nothing request's 422 kept whole as `refused`. */
async function allOrNothing<D>(
  pending: Promise<{ data?: D; error?: unknown; response: Response }>,
  timeoutMs = REQUEST_TIMEOUT_MS
): Promise<ApiResult<D> | { ok: false; status: 422; refused: AllOrNothingFailure }> {
  try {
    const { data, error, response } = await pending;
    if (response.ok) return { ok: true, status: response.status, data: data as D };
    const d = (error as { detail?: unknown } | undefined)?.detail;
    if (response.status === 422 && d && typeof d === 'object' && 'problems' in d)
      return { ok: false, status: 422, refused: d as AllOrNothingFailure };
    return { ok: false, status: response.status, detail: errorDetail(error, response.statusText) };
  } catch (e) {
    return networkErr(e, timeoutMs);
  }
}

// --- types the pages name (aliases of the generated schema) ----------------

/** The signed-in person. The UI signs in people only; `api.whoami` refuses the rest. */
export type Whoami = Schemas['WhoAmIHumanResponse'];
/** The 422 `detail` of an all-or-nothing request (not in the OpenAPI schema): every
 *  item refused, by its id in the request, and nothing done. */
export type AllOrNothingFailure = { message: string; problems: { item_id: string; message: string }[] };
export type Reference = Schemas['ReferenceResponse'];
export type ReferenceIndex = Schemas['ReferenceIndex'];
export type ReferenceExclusion = Schemas['ReferenceExclusionListItem'];
export type PrepProtocol = Schemas['PrepProtocolResponse'];
export type MetaField = Schemas['MetadataEntry'];
/** A biosample as one study sees it: global fields plus the study's own. */
export type Biosample = Schemas['StudyScopedBiosampleResponse'];
export type UserProfile = Schemas['UserResponse'];
export type UserUpdate = Schemas['UserUpdate'];
export type ApiToken = Schemas['ApiTokenSummary'];
export type WorkTicket = Schemas['WorkTicket'];
export type WorkTicketSummary = Schemas['WorkTicketSummary'];
export type WorkTicketState = WorkTicket['state'];
export type ScopeTarget = WorkTicket['scope_target'];
export type WorkTicketListResponse = Schemas['WorkTicketListResponse'];
export type WorkTicketStepLogs = Schemas['WorkTicketStepLogs'];
export type WorkTicketCreateRequest = Schemas['WorkTicketCreateRequest'];
export type Tier = Schemas['Tier'];
export type AccessTier = Tier;
/** One row of GET /study: a study the caller may read, and why. A row the caller
 *  reads only through the study's public tier is the `public` view, which carries
 *  the study's public handle and no idx. */
export type StudySummary = Schemas['StudySummaryListResponse']['studies'][number];
export type StudySummaryList = Schemas['StudySummaryListResponse'];
export type StudyRecord = Schemas['StudyResponse'] | Schemas['StudyRecordSummary'] | Schemas['StudyRecordPublic'];
export type StudyLookupKey = Schemas['StudyLookupRequest']['key'];
export type BiosampleLookupKey = Schemas['BiosampleLookupRequest']['key'];
export type StudyAccessRow = Schemas['StudyAccessResponse'];
export type StudyCreate = Schemas['StudyCreate'];
export type BiosampleRow = Schemas['BiosampleImportRequest'];
export type BiosampleStudyField = Schemas['BiosampleStudyFieldResponse'];
export type BulkImportResult = Schemas['BiosampleBulkImportResponse'];
type BlankCells = { column: string; blank_count: number; row_count: number };
type NewField = { column: string; near_matches: { name: string; source: 'global' | 'study'; name_kind: 'display_name' | 'internal_name' }[] };
/** A bulk request's refusal of one row: its index in the request, the field (`metadata.<name>`
 *  for a metadata value; none when the server names only the row), and why. */
export type RowError = { row: number; field: string | null; message: string };
/** The row errors in a bulk refusal: FastAPI's validation list (`loc` body.rows.<i>.<field>…),
 *  or a single error the server prefixes with its row ("row <i> (counting from 0; …): …"). */
export function rowErrors(detail: unknown): RowError[] {
  if (typeof detail === 'string') {
    const m = /^row (\d+) \(counting from 0[^)]*\): ([\s\S]*)$/.exec(detail);
    return m ? [{ row: Number(m[1]), field: null, message: m[2] }] : [];
  }
  if (!Array.isArray(detail)) return [];
  return detail.flatMap((e) => {
    const loc = (e as { loc?: unknown }).loc;
    const msg = (e as { msg?: unknown }).msg;
    if (!Array.isArray(loc) || loc[0] !== 'body' || loc[1] !== 'rows' || typeof loc[2] !== 'number' || typeof msg !== 'string') return [];
    return [{ row: loc[2], field: loc.length > 3 ? loc.slice(3).join('.') : null, message: msg }];
  });
}
/** The 409 `detail` of a bulk import that needs approval (not in the OpenAPI schema):
 *  how it would use each column, and the code that approves that report. */
export type BulkImportPreview = {
  message: string;
  approval_code: string;
  report: {
    global_field_columns: { column: string; matched_on: 'display_name' | 'internal_name'; internal_name: string; display_name: string; data_type: string }[];
    study_field_columns: { column: string; data_type: string; linked_global_internal_name: string | null }[];
    new_study_local_field_columns: NewField[];
    blank_cells: BlankCells[];
    blank_attribute_cells: BlankCells[];
    empty_columns: string[];
    new_owner_biosample_id_field: NewField | null;
  };
};
export type StudySequencedPool = Schemas['StudySequencedPoolSummary'];
export type StudySequencedPoolList = Schemas['StudySequencedPoolListResponse'];
export type PoolCompletion = Schemas['PoolCompletionStatus'];
export type PoolDemuxState = PoolCompletion['demux_state'];
export type SequencingRun = Schemas['SequencingRunResponse'];
export type SequencedPoolSummary = Schemas['SequencedPoolSummary'];
export type SequencedPool = Schemas['SequencedPoolResponse'];
export type PoolReadMetrics = Schemas['PoolReadMetrics'];
export type PoolQcReport = Schemas['PoolQCReport'];
export type Processing = Schemas['Processing'];
export type ProcessingList = Schemas['ProcessingListResponse'];
export type ProcessingPrepSampleList = Schemas['ProcessingPrepSampleListResponse'];
export type MaskDefinition = Schemas['MaskDefinition'];
export type AssemblyMembership = Schemas['AssemblyMembershipResponse'];
export type QcCheck = Schemas['PrepSampleQcCheckResponse'];
export type EnaImportBatch = Schemas['BatchImportStatus'];
export type EnaImportBatchList = Schemas['BatchImportListResponse'];
export type EnaRunOutcome = Schemas['EnaRunImportOutcome'];
export type SystemRole = Schemas['PrincipalLookupResponse']['system_role'];
export const SYSTEM_ROLES: SystemRole[] = ['user', 'wet_lab_admin', 'system_admin'];
export type PrincipalLookup = Schemas['PrincipalLookupResponse'];
export type FanoutCohort = Schemas['FanoutCohortStatus'];
export type FanoutCohortKind = FanoutCohort['kind'];
export type FeatureTableRequest = Schemas['FeatureTableRequest'];

/** Redeem the one-time ot_code from the loopback for the PAT plaintext. */
export function cliExchange(otCode: string) {
  return call(client.POST('/api/v1/auth/cli-exchange', { body: { ot_code: otCode }, ...T() }));
}

export const api = {
  whoami: async (): Promise<ApiResult<Whoami>> => {
    const r = await call(client.GET('/api/v1/auth/whoami', T()));
    if (!r.ok || r.data.kind === 'human')
      return learning(r as ApiResult<Whoami>, (w) => [[w.principal_idx, { email: w.email }]]);
    const detail =
      r.data.kind === 'service'
        ? 'this token belongs to a service account; the web UI signs in people'
        : 'not signed in';
    return { ok: false, status: 403, detail };
  },
  getProfile: async () =>
    learning(await call(client.GET('/api/v1/user/me', T())), (u) => [
      [u.principal_idx, { email: u.email, display_name: u.display_name }]
    ]),
  updateProfile: (body: UserUpdate) => call(client.PATCH('/api/v1/user/me', { body, ...T() })),
  listTokens: () => call(client.GET('/api/v1/auth/token', T())),
  revokeToken: (token_idx: number) =>
    call(client.DELETE('/api/v1/auth/token/{token_idx}', { params: { path: { token_idx } }, ...T() })),

  /** Loaded reference databases and sequence sets. */
  references: () => call(client.GET('/api/v1/reference', T())),
  reference: (reference_idx: number) =>
    call(client.GET('/api/v1/reference/{reference_idx}', { params: { path: { reference_idx } }, ...T() })),
  referenceIndices: (reference_idx: number) =>
    call(client.GET('/api/v1/reference/{reference_idx}/index', { params: { path: { reference_idx } }, ...T() })),
  referenceExclusions: (reference_idx: number) =>
    call(client.GET('/api/v1/reference/{reference_idx}/exclusion', { params: { path: { reference_idx } }, ...T() })),
  referenceGenomeMap: (reference_idx: number) =>
    call(client.GET('/api/v1/reference/{reference_idx}/genome-map', { params: { path: { reference_idx } }, ...T() })),
  /** Library-prep protocols (config catalog). */
  prepProtocols: () => call(client.GET('/api/v1/prep-protocol', T())),
  /** The terms a value may take to say why it is missing (`missing: control sample`, …). */
  missingValueReasons: () => call(client.GET('/api/v1/missing-value-reason', T())),

  /** Studies the caller may read, newest first. */
  studies: (query: { q?: string; min_tier?: Tier; after_study_idx?: number; limit?: number } = {}) =>
    call(client.GET('/api/v1/study', { params: { query }, ...T() })),
  /** The study record, in the view the caller's tier earns (`full`, `summary`, `public`). */
  studyRecord: (study_idx: number) =>
    call(client.GET('/api/v1/study/{study_idx}', { params: { path: { study_idx } }, ...T() })),
  /** The studies a prep_sample's biosample belongs to. */
  prepSampleStudies: (prep_sample_idx: number) =>
    call(client.GET('/api/v1/prep-sample/{prep_sample_idx}/study/list', { params: { path: { prep_sample_idx } }, ...T() })),
  /** Create a study. Needs study:write + a complete profile. */
  createStudy: (body: StudyCreate) => call(client.POST('/api/v1/study', { body, ...T() })),
  /** Resolve study natural keys (accessions, QS) to idxs or public handles. */
  lookupStudies: (key: StudyLookupKey, values: string[], return_key: 'idx' | 'export_entity_id' = 'idx') =>
    call(client.POST('/api/v1/study/lookup', { body: { key, values, return_key }, ...T() })),
  /** Resolve biosample natural keys (accessions, tube ids, QB) to idxs or public handles. */
  lookupBiosamples: (key: BiosampleLookupKey, values: string[], return_key: 'idx' | 'export_entity_id' = 'idx') =>
    call(client.POST('/api/v1/biosample/lookup', { body: { key, values, return_key }, ...T() })),
  /** Resolve a study's biosamples by any key, its idx included, to idxs or QBs. */
  lookupStudyBiosamples: (
    study_idx: number,
    key: Schemas['BiosampleStudyLookupRequest']['key'],
    values: string[],
    return_key: 'idx' | 'export_entity_id' = 'export_entity_id'
  ) =>
    call(
      client.POST('/api/v1/study/{study_idx}/biosample/lookup', {
        params: { path: { study_idx } },
        body: { key, values, return_key },
        ...T()
      })
    ),
  /** One biosample with its global metadata. wet_lab_admin+, or a read path to it. */
  biosample: (biosample_idx: number) =>
    call(client.GET('/api/v1/biosample/{biosample_idx}', { params: { path: { biosample_idx } }, ...T() })),
  /** The studies a biosample is linked to. */
  biosampleStudies: (biosample_idx: number) =>
    call(client.GET('/api/v1/biosample/{biosample_idx}/study/list', { params: { path: { biosample_idx } }, ...T() })),
  /** Who can see a study, at what tier. Needs member+ on the study. */
  studyAccess: async (study_idx: number) =>
    learning(
      await call(client.GET('/api/v1/study/{study_idx}/access', { params: { path: { study_idx } }, ...T() })),
      (rows) => rows.map((a) => [a.principal_idx, { email: a.email }])
    ),
  /** The distinct sequenced pools a study's samples sit in. Viewer+. */
  studyPools: (study_idx: number) =>
    call(client.GET('/api/v1/study/{study_idx}/sequenced-pool', { params: { path: { study_idx } }, ...T() })),
  /** The study's biosample fields, global-linked and local. */
  biosampleFields: (study_idx: number) =>
    call(client.GET('/api/v1/study/{study_idx}/biosample-field', { params: { path: { study_idx } }, ...T() })),
  /** The biosample fields every study shares. */
  biosampleGlobalFields: () => call(client.GET('/api/v1/biosample-global-field', T())),
  /** Create a study field: local, or a link to a global field. Member on the study. */
  createBiosampleField: (study_idx: number, body: Schemas['BiosampleStudyFieldCreateRequest']) =>
    call(client.POST('/api/v1/study/{study_idx}/biosample-field', { params: { path: { study_idx } }, body, ...T() })),
  /** Upsert some of one biosample's metadata in a study, keyed by field display name.
   *  Member on the study. */
  patchBiosampleMetadata: (study_idx: number, biosample_idx: number, metadata: Record<string, string>) =>
    call(
      client.PATCH('/api/v1/study/{study_idx}/biosample/{biosample_idx}/metadata', {
        params: { path: { study_idx, biosample_idx } },
        body: { metadata },
        ...T()
      })
    ),
  /** Bulk-import a plate's biosamples in one all-or-nothing call. Admin on the study.
   *  `columns` names every metadata and attribute column, in sheet order. Without an
   *  `approval_code` matching the file's report, a 409 is the report to approve, and
   *  nothing was created. */
  bulkImportBiosamples: async (
    study_idx: number,
    rows: BiosampleRow[],
    columns: string[],
    approval_code?: string
  ): Promise<ApiResult<BulkImportResult> | { ok: false; status: 409; preview: BulkImportPreview } | (Err & { refused: RowError[] })> => {
    try {
      const r = await client.POST('/api/v1/study/{study_idx}/biosample/bulk', {
        params: { path: { study_idx } },
        // Cast until the regenerated API types carry `columns` and `approval_code`.
        body: { rows, columns, approval_code } as Schemas['BiosampleBulkImportRequest'],
        ...T()
      });
      if (r.response.ok && r.data) return { ok: true, status: r.response.status, data: r.data };
      const d = (r.error as { detail?: unknown } | undefined)?.detail;
      if (r.response.status === 409 && d && typeof d === 'object' && 'approval_code' in d)
        return { ok: false, status: 409, preview: d as BulkImportPreview };
      const detail = errorDetail(r.error, r.response.statusText);
      const refused = rowErrors(d);
      return refused.length ? { ok: false, status: r.response.status, detail, refused } : { ok: false, status: r.response.status, detail };
    } catch (e) {
      return networkErr(e, REQUEST_TIMEOUT_MS);
    }
  },
  /** Link one existing biosample into a study: 201 linked, 200 already linked. Admin on
   *  the study and owner of the biosample, or wet_lab_admin+. */
  linkBiosample: (study_idx: number, biosample_idx: number) =>
    call(
      client.POST('/api/v1/study/{study_idx}/biosample/{biosample_idx}/link', { params: { path: { study_idx, biosample_idx } }, ...T() })
    ),
  /** Link existing biosamples, named by one identifier kind, into a study, all or
   *  nothing. A 422 is the server's list of the values it refused. */
  bulkLinkBiosamples: (study_idx: number, key: Schemas['BiosampleBulkLinkRequest']['key'], values: string[]) =>
    allOrNothing(
      client.POST('/api/v1/study/{study_idx}/biosample/bulk-link', { params: { path: { study_idx } }, body: { key, values }, ...T(60_000) }),
      60_000
    ),
  biosampleIdxs: (study_idx: number) =>
    call(client.GET('/api/v1/study/{study_idx}/biosample/list-idxs', { params: { path: { study_idx } }, ...T() })),
  /** A biosample as one study sees it: global fields plus the study's own. */
  studyBiosample: (study_idx: number, biosample_idx: number) =>
    call(
      client.GET('/api/v1/study/{study_idx}/biosample/{biosample_idx}', {
        params: { path: { study_idx, biosample_idx } },
        ...T()
      })
    ),

  /** Your work tickets (own by default; wet_lab_admin+ sees all with all=true). */
  tickets: (query: NonNullable<paths['/api/v1/work-ticket']['get']['parameters']['query']> = {}) =>
    call(client.GET('/api/v1/work-ticket', { params: { query }, ...T() })),
  ticket: (work_ticket_idx: number) =>
    call(client.GET('/api/v1/work-ticket/{work_ticket_idx}', { params: { path: { work_ticket_idx } }, ...T() })),
  ticketLogs: (work_ticket_idx: number, step_index: number, opts: { attempt?: number; tailLines?: number } = {}) =>
    call(
      client.GET('/api/v1/work-ticket/{work_ticket_idx}/step/{step_index}/logs', {
        params: {
          path: { work_ticket_idx, step_index },
          query: { attempt: opts.attempt, tail_lines: opts.tailLines }
        },
        ...T()
      })
    ),
  /** Restart a FAILED ticket in place (202); 409 when it isn't redrivable. */
  runWorkTicket: (work_ticket_idx: number) =>
    call(client.POST('/api/v1/work-ticket/{work_ticket_idx}/run', { params: { path: { work_ticket_idx } }, ...T() })),
  /** Submit a single workflow: mints a work ticket (202) or refuses (4xx) at once. */
  submitWorkTicket: (body: WorkTicketCreateRequest) => call(client.POST('/api/v1/work-ticket', { body, ...T() })),

  /** A pool's processing rollup (demux state + per-sample buckets). Run creator or wet_lab_admin+. */
  poolCompletion: (sequencing_run_idx: number, sequenced_pool_idx: number) =>
    call(
      client.GET('/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/completion', {
        params: { path: { sequencing_run_idx, sequenced_pool_idx } },
        ...T()
      })
    ),
  // --- registering a run (the CLI ingest gestures' run → pool → roster chain) ---
  /** Resolve each pre-flight row to its biosample and studies. A 422 is the
   *  roster's verdict: every row that does not resolve, with why. */
  resolveRoster: (rows: Schemas['RosterResolveRow'][]) =>
    allOrNothing(client.POST('/api/v1/biosample/resolve-roster', { body: { rows }, ...T(60_000) }), 60_000),
  /** Ready a pre-flight for registration, all or nothing: link its controls' biosamples
   *  to their studies, create one for each extraction blank named by nothing, and check
   *  every sample names a biosample (with `check_legacy_sample_name`, by its name in its
   *  study). The answer is the pre-flight with the export ids it found or made written
   *  in, to register from; a 422 is every problem, with nothing written.
   *  wet_lab_admin with a complete profile, `biosample:write`, `study:read`, `study:write`. */
  presubmitPreflight: (preflight: string, check_legacy_sample_name: boolean) =>
    allOrNothing(
      client.POST('/api/v1/biosample/presubmit-preflight', { body: { preflight, check_legacy_sample_name }, ...T(120_000) }),
      120_000
    ),
  /** Runs by instrument run id; `missing` lists the ids with none. */
  lookupRuns: (instrument_run_ids: string[]) =>
    call(client.POST('/api/v1/sequencing-run/lookup-by-instrument-run-id', { body: { instrument_run_ids }, ...T() })),
  /** A run folder's identity (Illumina's RunInfo.xml) or BAM index (PacBio), by path or run id. wet_lab_admin+. */
  inspectRunFolder: (body: Schemas['RunFolderInspectRequest']) =>
    call(client.POST('/api/v1/run-folder/inspect', { body, ...T(60_000) })),
  /** Create or reuse a run by instrument run id (201 / 200; 409 on a conflicting field). */
  createRun: (body: Schemas['SequencingRunCreateRequest']) =>
    call(client.POST('/api/v1/sequencing-run', { body, ...T() })),
  /** Create or reuse a pool by its pre-flight's content (201 / 200). */
  createPool: (sequencing_run_idx: number, body: Schemas['SequencedPoolCreateRequest']) =>
    call(
      client.POST('/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool', {
        params: { path: { sequencing_run_idx } },
        body,
        ...T(60_000)
      })
    ),
  /** Create one sequenced sample (and its prep_sample, linked to its studies). */
  createSequencedSample: (
    sequencing_run_idx: number,
    sequenced_pool_idx: number,
    body: Schemas['SequencedSampleCreateRequest']
  ) =>
    call(
      client.POST('/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample', {
        params: { path: { sequencing_run_idx, sequenced_pool_idx } },
        body,
        ...T()
      })
    ),

  /** A run and its summed read metrics. Run creator or wet_lab_admin+. */
  sequencingRun: (sequencing_run_idx: number) =>
    call(client.GET('/api/v1/sequencing-run/{sequencing_run_idx}', { params: { path: { sequencing_run_idx } }, ...T() })),
  /** A run's pools, no metrics. Run creator or wet_lab_admin+. */
  runPools: (sequencing_run_idx: number) =>
    call(
      client.GET('/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool', {
        params: { path: { sequencing_run_idx } },
        ...T()
      })
    ),
  /** A pool and its summed read metrics. Run creator or wet_lab_admin+. */
  pool: (sequencing_run_idx: number, sequenced_pool_idx: number) =>
    call(
      client.GET('/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}', {
        params: { path: { sequencing_run_idx, sequenced_pool_idx } },
        ...T()
      })
    ),
  /** A pool's merged QC report. wet_lab_admin+. */
  poolQcReport: (sequencing_run_idx: number, sequenced_pool_idx: number) =>
    call(
      client.GET('/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/qc-report', {
        params: { path: { sequencing_run_idx, sequenced_pool_idx } },
        ...T()
      })
    ),
  /** Every sample in a pool with its read counts and accessions. wet_lab_admin+. */
  poolSamples: (sequencing_run_idx: number, sequenced_pool_idx: number) =>
    call(
      client.GET('/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample/list', {
        params: { path: { sequencing_run_idx, sequenced_pool_idx } },
        ...T()
      })
    ),
  /** Processing runs, by pool or prep_sample. */
  processing: (query: { sequenced_pool_idx?: number; prep_sample_idx?: number }) =>
    call(client.GET('/api/v1/processing', { params: { query }, ...T() })),
  /** Each sample's state under one processing run, optionally narrowed to a pool. */
  processingSamples: (processing_idx: number, sequenced_pool_idx?: number) =>
    call(
      client.GET('/api/v1/processing/{processing_idx}/prep-sample', {
        params: { path: { processing_idx }, query: { sequenced_pool_idx } },
        ...T()
      })
    ),
  /** The study's sequenced samples, by idx. Viewer+. */
  sequencedSampleIdxs: (study_idx: number) =>
    call(client.GET('/api/v1/study/{study_idx}/sequenced-sample/list-idxs', { params: { path: { study_idx } }, ...T() })),
  /** One sequenced sample as the study sees it: its prep_sample, pool, protocol and read counts. */
  studySequencedSample: (study_idx: number, sequenced_sample_idx: number) =>
    call(
      client.GET('/api/v1/study/{study_idx}/sequenced-sample/{sequenced_sample_idx}', {
        params: { path: { study_idx, sequenced_sample_idx } },
        ...T()
      })
    ),
  /** One sequenced sample: its prep_sample, protocol and read counts. wet_lab_admin+. */
  sequencedSample: (sequenced_sample_idx: number) =>
    call(client.GET('/api/v1/sequenced-sample/{sequenced_sample_idx}', { params: { path: { sequenced_sample_idx } }, ...T() })),
  /** Read masks over a pool, with per-state sample counts. */
  masks: (sequenced_pool_idx: number) =>
    call(client.GET('/api/v1/mask-definition', { params: { query: { sequenced_pool_idx } }, ...T() })),
  /** Each sample's state under one read mask, optionally narrowed to a pool. */
  maskSamples: (mask_idx: number, sequenced_pool_idx?: number) =>
    call(
      client.GET('/api/v1/mask-definition/{mask_idx}/prep-sample', {
        params: { path: { mask_idx }, query: { sequenced_pool_idx } },
        ...T()
      })
    ),
  /** The alignments run over a pool, with completion counts. */
  poolAlignments: (sequencing_run_idx: number, sequenced_pool_idx: number) =>
    call(
      client.GET('/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/alignment', {
        params: { path: { sequencing_run_idx, sequenced_pool_idx } },
        ...T()
      })
    ),
  /** The pool's prep_samples an alignment has completed, among those the caller may read. */
  alignmentCohort: (sequencing_run_idx: number, sequenced_pool_idx: number, alignment_idx: number) =>
    call(
      client.GET(
        '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/alignment/{alignment_idx}/cohort',
        { params: { path: { sequencing_run_idx, sequenced_pool_idx, alignment_idx } }, ...T() }
      )
    ),
  /** The read range a prep_sample's ingest minted: its landed read count and the
   *  ticket that minted it. 404 before its reads land. */
  sequenceRange: (prep_sample_idx: number) =>
    call(client.GET('/api/v1/sequence-range/{prep_sample_idx}', { params: { path: { prep_sample_idx } }, ...T() })),
  /** A read-mask identity by idx. */
  /** Reads per SynDNA insert for each selected sample, across the mask's group. Study reader. */
  syndnaReadCounts: (mask_idx: number, query: { study_idx?: number; sequenced_pool_idx?: number }) =>
    call(
      client.GET('/api/v1/mask-definition/{mask_idx}/syndna-read-count', {
        params: { path: { mask_idx }, query },
        ...T()
      })
    ),
  maskDefinition: (mask_idx: number) =>
    call(client.GET('/api/v1/mask-definition/{mask_idx}', { params: { path: { mask_idx } }, ...T() })),
  /** An assembly run's contigs (by kind/bin) for a prep_sample. */
  assemblyMembership: (prep_sample_idx: number, processing_idx: number) =>
    call(
      client.GET('/api/v1/assembly/{prep_sample_idx}/{processing_idx}/membership', {
        params: { path: { prep_sample_idx, processing_idx } },
        ...T()
      })
    ),
  /** A prep_sample's QC verdict and checks. */
  qcCheck: (prep_sample_idx: number) =>
    call(client.GET('/api/v1/qc-check/{prep_sample_idx}', { params: { path: { prep_sample_idx } }, ...T() })),

  /** A feature table, as the zip of its parts (samples.json, values/features/taxonomy .arrows). */
  featureTable: (body: FeatureTableRequest) =>
    call(client.POST('/api/v1/feature-table', { body, parseAs: 'arrayBuffer', ...T(TABLE_TIMEOUT_MS) }), TABLE_TIMEOUT_MS) as Promise<
      ApiResult<ArrayBuffer>
    >,

  /** Submit a batch INSDC/ENA study import (wet_lab_admin+): 202, one pending item per accession. */
  submitEnaImport: (accessions: string[]) =>
    call(client.POST('/api/v1/ena-import-batch', { body: { accessions }, ...T() })),
  /** Import batches, newest first; `submitted_by=me` narrows to your own. */
  enaImportBatches: (query: { submitted_by?: 'me'; since?: string; limit?: number } = {}) =>
    call(client.GET('/api/v1/ena-import-batch', { params: { query }, ...T() })),
  /** A batch's current per-item state. */
  enaImportStatus: (ena_import_batch_idx: number) =>
    call(
      client.GET('/api/v1/ena-import-batch/{ena_import_batch_idx}', {
        params: { path: { ena_import_batch_idx } },
        ...T()
      })
    ),

  // --- admin (system_admin; server enforces the role/scope) ----------------
  /** Resolve an email to a principal (idx, role, disabled/retired). 404 if unknown. */
  lookupPrincipalByEmail: async (email: string) =>
    learning(
      await call(client.POST('/api/v1/admin/principal/lookup-by-email', { body: { email }, ...T() })),
      (p) => [[p.principal_idx, { email }]]
    ),
  /** Change a principal's system role (204). `reason` is recorded in the audit event. */
  setPrincipalSystemRole: (principal_idx: number, system_role: SystemRole, reason?: string) =>
    call(
      client.PATCH('/api/v1/admin/principal/{principal_idx}/system-role', {
        params: { path: { principal_idx } },
        body: { system_role, reason: reason?.trim() || null },
        ...T()
      })
    ),
  /** Revoke every token a principal holds. */
  revokeAllPrincipalTokens: (principal_idx: number) =>
    call(
      client.POST('/api/v1/admin/principal/{principal_idx}/revoke-all-tokens', {
        params: { path: { principal_idx } },
        ...T()
      })
    ),
  /** Dispatch-throttle cohorts: every one with held/in-flight work or an override. */
  fanoutCohorts: () => call(client.GET('/api/v1/work-ticket/fanout', T())),
  /** Set (int) or clear (null) a cohort's in-flight cap, then pump. */
  setFanoutOverride: (kind: FanoutCohortKind, key: number, max_inflight: number | null) =>
    call(
      client.PATCH('/api/v1/work-ticket/fanout/{kind}/{key}', {
        params: { path: { kind, key } },
        body: { max_inflight },
        ...T()
      })
    ),
  /** Re-trigger a cohort's pump without changing its cap. */
  pumpFanout: (kind: FanoutCohortKind, key: number) =>
    call(client.POST('/api/v1/work-ticket/fanout/{kind}/{key}/pump', { params: { path: { kind, key } }, ...T() }))
};
