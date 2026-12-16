import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// openapi-fetch captures `globalThis.fetch` when the client is created (at import),
// so the stub must be in place before then; each test swaps what it answers.
const h = vi.hoisted(() => {
  const store = new Map<string, string>();
  const fakeStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear()
  };
  const state = { answer: (_req: Request): Promise<Response> => Promise.reject(new Error('no answer set')) };
  const requests: Request[] = [];
  (globalThis as { localStorage?: unknown }).localStorage = fakeStorage;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(input, init);
    requests.push(req);
    return state.answer(req);
  };
  return { state, requests };
});

// A browser resolves the client's base against its own origin; node has none, so
// the environment's root is given one here. What is under test is that every
// request hangs off it.
vi.mock('./environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./environment')>()),
  apiRoot: 'http://cp.test/_env/dev'
}));

const { api, cliExchange, errorDetail, rowErrors } = await import('./api');
const { auth } = await import('./auth.svelte');

const json = (status: number, body: unknown, statusText = '') =>
  new Response(JSON.stringify(body), { status, statusText, headers: { 'Content-Type': 'application/json' } });

function answer(f: (req: Request) => Response | Promise<Response>) {
  h.state.answer = async (req) => f(req);
}

const last = () => {
  const r = h.requests.at(-1);
  if (!r) throw new Error('no request was made');
  return r;
};
const pathOf = (r: Request) => new URL(r.url).pathname;
const queryOf = (r: Request) => Object.fromEntries(new URL(r.url).searchParams);

beforeEach(() => {
  h.requests.length = 0;
  auth.clear();
});
afterEach(() => {
  h.state.answer = () => Promise.reject(new Error('no answer set'));
});

describe('the result every call answers', () => {
  it('is ok with the status and parsed body on a 2xx', async () => {
    answer(() => json(200, { studies: [], next_after_study_idx: null }));
    expect(await api.studies()).toEqual({ ok: true, status: 200, data: { studies: [], next_after_study_idx: null } });
  });

  it('carries a non-200 success status through', async () => {
    answer(() => json(202, { ena_import_batch_idx: 1 }));
    const r = await api.submitEnaImport(['PRJEB1']);
    expect(r.ok && r.status).toBe(202);
  });

  it('is the status and the server detail on an HTTP error', async () => {
    answer(() => json(404, { detail: 'no such study' }, 'Not Found'));
    expect(await api.studyRecord(9)).toEqual({ ok: false, status: 404, detail: 'no such study' });
  });

  it('flattens a FastAPI 422 validation list into one readable line', async () => {
    answer(() =>
      json(422, {
        detail: [
          { loc: ['body', 'accessions', 0], msg: 'bad accession', type: 'value_error' },
          { loc: ['body', 'accessions', 2], msg: 'too long', type: 'value_error' }
        ]
      })
    );
    expect(await api.submitEnaImport(['x', 'y', 'z'])).toEqual({
      ok: false,
      status: 422,
      detail: 'body.accessions.0: bad accession; body.accessions.2: too long'
    });
  });

  it('falls back to the status text when the error body is not JSON', async () => {
    answer(() => new Response('<html>Bad Gateway</html>', { status: 502, statusText: 'Bad Gateway' }));
    expect(await api.references()).toEqual({ ok: false, status: 502, detail: 'Bad Gateway' });
  });

  it('falls back to the status text when the JSON error body has no detail', async () => {
    answer(() => json(500, { message: 'oops' }, 'Internal Server Error'));
    expect(await api.references()).toEqual({ ok: false, status: 500, detail: 'Internal Server Error' });
  });

  it('is status 0 with a network error when the request never reaches a server', async () => {
    h.state.answer = () => Promise.reject(new TypeError('fetch failed'));
    expect(await api.references()).toEqual({ ok: false, status: 0, detail: 'network error: TypeError: fetch failed' });
  });

  it('says a timed-out request timed out, with the limit that request had', async () => {
    h.state.answer = () => Promise.reject(new DOMException('signal timed out', 'TimeoutError'));
    expect(await api.references()).toMatchObject({ status: 0, detail: 'request timed out after 10s — backend unreachable?' });
    expect(await api.featureTable({} as never)).toMatchObject({ status: 0, detail: 'request timed out after 120s — backend unreachable?' });
  });
});

describe('errorDetail', () => {
  it('passes a plain string detail through', () => {
    expect(errorDetail({ detail: 'nope' }, 'fb')).toBe('nope');
  });

  it('uses the fallback when there is no detail, or no body at all', () => {
    expect(errorDetail({}, 'fb')).toBe('fb');
    expect(errorDetail({ detail: null }, 'fb')).toBe('fb');
    expect(errorDetail(undefined, 'fb')).toBe('fb');
    expect(errorDetail('a string body', 'fb')).toBe('fb');
  });

  it('reads a structured refusal as its reason, its errors, then its context', () => {
    const body = {
      detail: { reason: 'roster invalid', errors: [{ path: 'rows[1].well', message: 'duplicate' }], pool: 'P1', count: 2 }
    };
    expect(errorDetail(body, 'fb')).toBe('roster invalid — rows[1].well: duplicate — pool: P1, count: 2');
  });

  it('says a refusal that words itself in its own words', () => {
    expect(errorDetail({ detail: { detail: 'profile incomplete', reason: 'profile_incomplete' } }, 'fb')).toBe('profile incomplete');
  });

  it('never shows "[object Object]" for an item it cannot name', () => {
    expect(errorDetail({ detail: [{ weird: true }, 7] }, 'fb')).toBe('{"weird":true}; 7');
    expect(errorDetail({ detail: {} }, 'fb')).toBe('{}');
  });
});

describe('the request each call sends', () => {
  it('hangs every path off the environment root', async () => {
    answer(() => json(200, []));
    await api.references();
    expect(last().url).toBe('http://cp.test/_env/dev/api/v1/reference');
  });

  it('sends the stored token as a bearer header', async () => {
    auth.set('  pat-123 ');
    answer(() => json(200, []));
    await api.references();
    expect(last().headers.get('Authorization')).toBe('Bearer pat-123');
  });

  it('sends no Authorization header when no token is stored', async () => {
    answer(() => json(200, []));
    await api.references();
    expect(last().headers.has('Authorization')).toBe(false);
  });

  it('looks studies up by key with the values and return key as the JSON body', async () => {
    answer(() => json(200, {}));
    await api.lookupStudies('ena_study_accession' as never, ['PRJEB1', 'ERP2'], 'export_entity_id');
    const r = last();
    expect(r.method).toBe('POST');
    expect(pathOf(r)).toBe('/_env/dev/api/v1/study/lookup');
    expect(await r.json()).toEqual({ key: 'ena_study_accession', values: ['PRJEB1', 'ERP2'], return_key: 'export_entity_id' });
  });

  it('defaults a study lookup to answering idxs', async () => {
    answer(() => json(200, {}));
    await api.lookupStudies('export_entity_id' as never, ['QS1']);
    expect((await last().json()).return_key).toBe('idx');
  });

  it('puts ticket list filters in the query string', async () => {
    answer(() => json(200, { tickets: [] }));
    await api.tickets({ all: true, state: 'failed', limit: 50 } as never);
    const r = last();
    expect(r.method).toBe('GET');
    expect(pathOf(r)).toBe('/_env/dev/api/v1/work-ticket');
    expect(queryOf(r)).toEqual({ all: 'true', state: 'failed', limit: '50' });
  });

  it('sends a bare ticket list with no query string', async () => {
    answer(() => json(200, { tickets: [] }));
    await api.tickets();
    expect(new URL(last().url).search).toBe('');
  });

  it('fills step-log path segments and maps tailLines to tail_lines', async () => {
    answer(() => json(200, {}));
    await api.ticketLogs(12, 3, { attempt: 2, tailLines: 200 });
    const r = last();
    expect(pathOf(r)).toBe('/_env/dev/api/v1/work-ticket/12/step/3/logs');
    expect(queryOf(r)).toEqual({ attempt: '2', tail_lines: '200' });
  });

  it('submits an ENA batch as its accessions', async () => {
    answer(() => json(202, {}));
    await api.submitEnaImport(['PRJEB1', 'ERP2']);
    const r = last();
    expect([r.method, pathOf(r)]).toEqual(['POST', '/_env/dev/api/v1/ena-import-batch']);
    expect(await r.json()).toEqual({ accessions: ['PRJEB1', 'ERP2'] });
  });

  it('narrows the ENA batch list to your own with submitted_by=me', async () => {
    answer(() => json(200, { batches: [] }));
    await api.enaImportBatches({ submitted_by: 'me', limit: 10 });
    expect(queryOf(last())).toEqual({ submitted_by: 'me', limit: '10' });
  });

  it('registers a run by posting the run body as is', async () => {
    answer(() => json(201, {}));
    const body = { instrument_run_id: '250101_A01535_0001_AXXX', platform: 'illumina' };
    await api.createRun(body as never);
    const r = last();
    expect([r.method, pathOf(r)]).toEqual(['POST', '/_env/dev/api/v1/sequencing-run']);
    expect(await r.json()).toEqual(body);
  });

  it('creates a pool under its run', async () => {
    answer(() => json(201, {}));
    await api.createPool(5, { name: 'pool' } as never);
    expect(pathOf(last())).toBe('/_env/dev/api/v1/sequencing-run/5/sequenced-pool');
  });

  it('asks for a feature table by POST and hands back the zip bytes', async () => {
    const bytes = new Uint8Array([0x50, 0x4b, 3, 4]);
    answer(() => new Response(bytes, { status: 200, headers: { 'Content-Type': 'application/zip' } }));
    const req = { method: 'amplicon', parameters: { trim: 150 }, study: { key: 'export_entity_id', value: 'QS1' }, taxonomy: null };
    const res = await api.featureTable(req as never);
    const r = last();
    expect([r.method, pathOf(r)]).toEqual(['POST', '/_env/dev/api/v1/feature-table']);
    expect(await r.json()).toEqual(req);
    expect(res.ok && new Uint8Array(res.data)).toEqual(bytes);
  });

  it('sends a blank role-change reason as null', async () => {
    answer(() => new Response(null, { status: 204 }));
    await api.setPrincipalSystemRole(4, 'wet_lab_admin', '   ');
    const r = last();
    expect([r.method, pathOf(r)]).toEqual(['PATCH', '/_env/dev/api/v1/admin/principal/4/system-role']);
    expect(await r.json()).toEqual({ system_role: 'wet_lab_admin', reason: null });
  });

  it('redeems a login code for a token', async () => {
    answer(() => json(200, { token: 't' }));
    await cliExchange('ot-1');
    expect(await last().json()).toEqual({ ot_code: 'ot-1' });
  });
});

describe('whoami', () => {
  it('answers a signed-in person', async () => {
    answer(() => json(200, { kind: 'human', principal_idx: 3, email: 'a@b.c' }));
    expect(await api.whoami()).toMatchObject({ ok: true, data: { kind: 'human', principal_idx: 3 } });
  });

  it('refuses a service-account token with a 403 the page can show', async () => {
    answer(() => json(200, { kind: 'service', principal_idx: 9 }));
    expect(await api.whoami()).toEqual({
      ok: false,
      status: 403,
      detail: 'this token belongs to a service account; the web UI signs in people'
    });
  });

  it('passes an HTTP error through unchanged', async () => {
    answer(() => json(401, { detail: 'bad token' }));
    expect(await api.whoami()).toEqual({ ok: false, status: 401, detail: 'bad token' });
  });
});

describe('resolveRoster', () => {
  it('returns the roster verdict on a 422 that lists problems', async () => {
    const refused = { message: '2 rows do not resolve', problems: [{ item_id: 'A1', message: 'unknown' }] };
    answer(() => json(422, { detail: refused }));
    expect(await api.resolveRoster([])).toEqual({ ok: false, status: 422, refused });
  });

  it('bulkLinkBiosamples keeps its refusal the same way', async () => {
    const refused = { message: '1 of 2 values could not be linked', problems: [{ item_id: 'QB9', message: 'there is no biosample QB9' }] };
    answer(() => json(422, { detail: refused }));
    expect(await api.bulkLinkBiosamples(7, 'export_entity_id', ['QB1', 'QB9'])).toEqual({ ok: false, status: 422, refused });
  });

  it('presubmitPreflight keeps its refusal the same way, and an incomplete profile is its own words', async () => {
    const refused = { message: '2 items have problems', problems: [{ item_id: 'MyProject', message: 'has no study identifier' }] };
    answer(() => json(422, { detail: refused }));
    expect(await api.presubmitPreflight('U1E=', true)).toEqual({ ok: false, status: 422, refused });
    answer(() => json(422, { detail: { detail: 'profile incomplete', reason: 'profile_incomplete' } }));
    expect(await api.presubmitPreflight('U1E=', true)).toEqual({ ok: false, status: 422, detail: 'profile incomplete' });
  });

  it('reads any other 422 as an ordinary detail', async () => {
    answer(() => json(422, { detail: [{ loc: ['body', 'rows'], msg: 'field required' }] }));
    expect(await api.resolveRoster([])).toEqual({ ok: false, status: 422, detail: 'body.rows: field required' });
  });

  it('reports a network failure with its own 60s limit', async () => {
    h.state.answer = () => Promise.reject(new DOMException('t', 'TimeoutError'));
    expect(await api.resolveRoster([])).toMatchObject({ status: 0, detail: 'request timed out after 60s — backend unreachable?' });
  });
});

describe('bulkImportBiosamples', () => {
  it('returns the report to approve on a 409 that carries an approval code', async () => {
    const preview = { message: 'approve', approval_code: '0123456789ab', report: { empty_columns: ['x'] } };
    answer(() => json(409, { detail: preview }));
    expect(await api.bulkImportBiosamples(3, [], ['x'])).toEqual({ ok: false, status: 409, preview });
  });

  it('reads any other 409 as an ordinary detail', async () => {
    answer(() => json(409, { detail: 'biosample already in study' }));
    expect(await api.bulkImportBiosamples(3, [], [])).toEqual({ ok: false, status: 409, detail: 'biosample already in study' });
  });
});

describe('each helper fills its path from its arguments', () => {
  const cases: [string, () => Promise<unknown>, string, string][] = [
    ['getProfile', () => api.getProfile(), 'GET', '/user/me'],
    ['updateProfile', () => api.updateProfile({} as never), 'PATCH', '/user/me'],
    ['listTokens', () => api.listTokens(), 'GET', '/auth/token'],
    ['revokeToken', () => api.revokeToken(8), 'DELETE', '/auth/token/8'],
    ['reference', () => api.reference(2), 'GET', '/reference/2'],
    ['referenceIndices', () => api.referenceIndices(2), 'GET', '/reference/2/index'],
    ['referenceExclusions', () => api.referenceExclusions(2), 'GET', '/reference/2/exclusion'],
    ['referenceGenomeMap', () => api.referenceGenomeMap(2), 'GET', '/reference/2/genome-map'],
    ['prepProtocols', () => api.prepProtocols(), 'GET', '/prep-protocol'],
    ['createStudy', () => api.createStudy({} as never), 'POST', '/study'],
    ['studyAccess', () => api.studyAccess(3), 'GET', '/study/3/access'],
    ['studyPools', () => api.studyPools(3), 'GET', '/study/3/sequenced-pool'],
    ['biosampleFields', () => api.biosampleFields(3), 'GET', '/study/3/biosample-field'],
    ['biosampleGlobalFields', () => api.biosampleGlobalFields(), 'GET', '/biosample-global-field'],
    ['createBiosampleField', () => api.createBiosampleField(3, {} as never), 'POST', '/study/3/biosample-field'],
    ['patchBiosampleMetadata', () => api.patchBiosampleMetadata(3, 44, {}), 'PATCH', '/study/3/biosample/44/metadata'],
    ['bulkImportBiosamples', () => api.bulkImportBiosamples(3, [], []), 'POST', '/study/3/biosample/bulk'],
    ['biosampleIdxs', () => api.biosampleIdxs(3), 'GET', '/study/3/biosample/list-idxs'],
    ['studyBiosample', () => api.studyBiosample(3, 44), 'GET', '/study/3/biosample/44'],
    ['biosample', () => api.biosample(44), 'GET', '/biosample/44'],
    ['ticket', () => api.ticket(12), 'GET', '/work-ticket/12'],
    ['runWorkTicket', () => api.runWorkTicket(12), 'POST', '/work-ticket/12/run'],
    ['submitWorkTicket', () => api.submitWorkTicket({} as never), 'POST', '/work-ticket'],
    ['poolCompletion', () => api.poolCompletion(5, 6), 'GET', '/sequencing-run/5/sequenced-pool/6/completion'],
    ['lookupRuns', () => api.lookupRuns(['r']), 'POST', '/sequencing-run/lookup-by-instrument-run-id'],
    ['presubmitPreflight', () => api.presubmitPreflight('U1E=', false), 'POST', '/biosample/presubmit-preflight'],
    ['inspectRunFolder', () => api.inspectRunFolder({} as never), 'POST', '/run-folder/inspect'],
    ['createSequencedSample', () => api.createSequencedSample(5, 6, {} as never), 'POST', '/sequencing-run/5/sequenced-pool/6/sequenced-sample'],
    ['sequencingRun', () => api.sequencingRun(5), 'GET', '/sequencing-run/5'],
    ['runPools', () => api.runPools(5), 'GET', '/sequencing-run/5/sequenced-pool'],
    ['pool', () => api.pool(5, 6), 'GET', '/sequencing-run/5/sequenced-pool/6'],
    ['poolQcReport', () => api.poolQcReport(5, 6), 'GET', '/sequencing-run/5/sequenced-pool/6/qc-report'],
    ['poolSamples', () => api.poolSamples(5, 6), 'GET', '/sequencing-run/5/sequenced-pool/6/sequenced-sample/list'],
    ['processing', () => api.processing({ sequenced_pool_idx: 6 }), 'GET', '/processing?sequenced_pool_idx=6'],
    ['processingSamples', () => api.processingSamples(9, 6), 'GET', '/processing/9/prep-sample?sequenced_pool_idx=6'],
    ['sequencedSampleIdxs', () => api.sequencedSampleIdxs(3), 'GET', '/study/3/sequenced-sample/list-idxs'],
    ['studySequencedSample', () => api.studySequencedSample(3, 77), 'GET', '/study/3/sequenced-sample/77'],
    ['masks', () => api.masks(6), 'GET', '/mask-definition?sequenced_pool_idx=6'],
    ['maskSamples', () => api.maskSamples(4, 6), 'GET', '/mask-definition/4/prep-sample?sequenced_pool_idx=6'],
    ['poolAlignments', () => api.poolAlignments(5, 6), 'GET', '/sequencing-run/5/sequenced-pool/6/alignment'],
    ['alignmentCohort', () => api.alignmentCohort(5, 6, 7), 'GET', '/sequencing-run/5/sequenced-pool/6/alignment/7/cohort'],
    ['sequenceRange', () => api.sequenceRange(50), 'GET', '/sequence-range/50'],
    ['syndnaReadCounts', () => api.syndnaReadCounts(4, { study_idx: 3 }), 'GET', '/mask-definition/4/syndna-read-count?study_idx=3'],
    ['maskDefinition', () => api.maskDefinition(4), 'GET', '/mask-definition/4'],
    ['assemblyMembership', () => api.assemblyMembership(50, 9), 'GET', '/assembly/50/9/membership'],
    ['qcCheck', () => api.qcCheck(50), 'GET', '/qc-check/50'],
    ['enaImportStatus', () => api.enaImportStatus(11), 'GET', '/ena-import-batch/11'],
    ['lookupPrincipalByEmail', () => api.lookupPrincipalByEmail('a@b.c'), 'POST', '/admin/principal/lookup-by-email'],
    ['revokeAllPrincipalTokens', () => api.revokeAllPrincipalTokens(4), 'POST', '/admin/principal/4/revoke-all-tokens'],
    ['fanoutCohorts', () => api.fanoutCohorts(), 'GET', '/work-ticket/fanout'],
    ['setFanoutOverride', () => api.setFanoutOverride('pool' as never, 6, 3), 'PATCH', '/work-ticket/fanout/pool/6'],
    ['pumpFanout', () => api.pumpFanout('pool' as never, 6), 'POST', '/work-ticket/fanout/pool/6/pump']
  ];

  it.each(cases)('%s', async (name, send, method, path) => {
    answer(() => json(200, name === 'studyAccess' ? [] : {}));
    await send();
    const r = last();
    const u = new URL(r.url);
    expect([r.method, u.pathname.replace('/_env/dev/api/v1', '') + u.search]).toEqual([method, path]);
  });

  it('leaves an absent optional pool filter out of the query string', async () => {
    answer(() => json(200, {}));
    await api.maskSamples(4);
    expect(new URL(last().url).search).toBe('');
  });
});

describe('rowErrors', () => {
  it('reads FastAPI validation errors by row and field', () => {
    const detail = [
      { loc: ['body', 'rows', 0, 'matrix_tube_id'], msg: "String should match pattern '^[0-9]{10}$'", type: 'string_pattern_mismatch' },
      { loc: ['body', 'rows', 3, 'metadata', 'collection date'], msg: 'bad date', type: 'value_error' },
      { loc: ['body', 'columns'], msg: 'not a row', type: 'value_error' }
    ];
    expect(rowErrors(detail)).toEqual([
      { row: 0, field: 'matrix_tube_id', message: "String should match pattern '^[0-9]{10}$'" },
      { row: 3, field: 'metadata.collection date', message: 'bad date' }
    ]);
  });
  it('reads the row the server names in a single refusal', () => {
    expect(rowErrors("row 7 (counting from 0; owner_biosample_id_value='a.1'): taxon id: unknown term")).toEqual([
      { row: 7, field: null, message: 'taxon id: unknown term' }
    ]);
    expect(rowErrors('study not found')).toEqual([]);
  });
});
