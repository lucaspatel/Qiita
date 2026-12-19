// Load a run (Workflows → Load): a legacy sample sheet is read and converted in the
// browser (kl-run-preflight in Pyodide), its project's study picked from the legacy id
// it names and written in, the sheet presubmitted at once, and then the run, pool and samples
// are registered from the file presubmit returned and the load ticket submitted — each
// POST checked here. The overlapping-pool guard must refuse before anything is written.
// Pyodide loads from its CDN, so these need the network and take a while.

import { expect, type Locator, type Page } from '@playwright/test';
import type { FakeApi } from '../api';
import { prepProtocol, sequenceRange, studyBiosample, studyList, studyRecord, studySummary } from '../data/studies';
import { completion, poolSummary, run } from '../data/sequencing';
import { reference } from '../data';
import { featureTableAnswer } from '../../../src/lib/featureTable.fixture';
import {
  accepted,
  ampliconSheet,
  held,
  legacySheet,
  naturalKeys,
  poolSampleItem,
  poolSamples,
  presubmit,
  rosterRow,
  rowsOf,
  runFolder,
  ticketAccepted,
  type AmpliconRow
} from '../data/workflows';
import { test } from '../fixtures';
import { ticketSummary } from '../data/tickets';
import { cachePyodide } from '../pyodide';

test.describe.configure({ timeout: 180_000 });

const RUN_ID = '250716_A01535_0099_BHMULTI';
// Above the legacy reserved range, so its legacy id comes from its record.
const STUDY = 25007;
const QS = `QS${STUDY}`;

/** What presubmit was sent and answered, on the last `stubStudy` page. */
let lastPresubmits: { sent: { preflight: string; check_legacy_sample_name: boolean }; answer: unknown }[] = [];

/** The study the sheet's project (legacy Qiita 99999) is; presubmit finds its two
 *  biosamples by the names the sheet gives them. */
function stubStudy(api: FakeApi) {
  api.reply('get', '/api/v1/auth/whoami', {
    kind: 'human',
    principal_idx: 1,
    email: 'tech@example.org',
    system_role: 'wet_lab_admin',
    scopes: ['study:read', 'biosample:read', 'prep_sample:read', 'prep_sample:write', 'reference:read'],
    profile_complete: true
  });
  const presubmits: typeof lastPresubmits = (lastPresubmits = []);
  api
    .reply('get', '/api/v1/prep-protocol', [prepProtocol({ prep_protocol_idx: 4, name: 'short_read_metagenomics' })])
    .reply('get', '/api/v1/study', studyList([studySummary({ study_idx: STUDY, export_entity_id: QS })]))
    .reply('get', '/api/v1/study/{study_idx}', studyRecord({ study_idx: STUDY, export_entity_id: QS, extra_metadata: { old_qiita_study_id: '99999' } }))
    .on('post', '/api/v1/biosample/presubmit-preflight', async ({ body }) => {
      const answer = await presubmit(body, { byName: { 'sample.1': 'QB1', 'sample.2': 'QB2' } });
      presubmits.push({ sent: body as (typeof presubmits)[number]['sent'], answer });
      return answer;
    })
    .reply('post', '/api/v1/run-folder/inspect', runFolder());
}

/** The roster requests of the last `prepared` page. */
let lastRosters: { rows: { item_id: string }[] }[] = [];

type Roster = { rows: { item_id: string; biosample: unknown; primary_project: unknown }[] };

/** Every roster row resolves, to biosamples 1, 2, … in STUDY. Returns the requests. */
function stubRoster(api: FakeApi): Roster[] {
  const rosters: Roster[] = (lastRosters = []);
  api.on('post', '/api/v1/biosample/resolve-roster', (ctx) => {
    const body = ctx.body as Roster;
    rosters.push(body);
    return { rows: body.rows.map((r, i) => rosterRow({ item_id: r.item_id, biosample_idx: i + 1, primary_study_idx: STUDY })) };
  });
  return rosters;
}

/** Open the dialog from Workflows and drop the legacy sheet; it is converted, its
 *  project's study picked from the legacy id the sheet names, and presubmitted. Returns
 *  once the sheet is read. */
async function dropped(page: Page) {
  await page.goto('/workflows');
  await page.getByRole('button', { name: 'Load', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Load a run' });
  await expect(page).toHaveURL(/\/workflows\?load=run$/);
  await dialog.locator('input[type=file]').first().setInputFiles({ name: 'run1.csv', mimeType: 'text/csv', buffer: Buffer.from(legacySheet()) });
  await expect(dialog.getByLabel('Run ID')).toBeVisible({ timeout: 150_000 });
  return dialog;
}

/** One step of the dialog's checklist, by its title. */
const step = (dialog: Locator, title: string) => dialog.getByRole('listitem').filter({ has: dialog.page().getByText(title, { exact: true }) });

/** The Samples step's line once presubmit and the roster answered. */
const inStudy = (n: number, qs: string) => `${n} sample${n === 1 ? '' : 's'} in ${qs}`;

/** Open the dialog and drop the sheet, which is prepared (presubmit finds its samples
 *  by name in the study its legacy id names); the run is found. Returns the dialog and the
 *  roster requests. */
async function prepared(
  page: Page,
  api: FakeApi,
  { runKnownAs, protocols, ingest }: { runKnownAs?: number; protocols?: ReturnType<typeof prepProtocol>[]; ingest?: ReturnType<typeof completion> } = {}
) {
  stubStudy(api);
  if (protocols) api.reply('get', '/api/v1/prep-protocol', protocols);
  const rosters = stubRoster(api);
  api.reply('post', '/api/v1/sequencing-run/lookup-by-instrument-run-id', runKnownAs ? naturalKeys({ [RUN_ID]: runKnownAs }) : naturalKeys({}, [RUN_ID]));
  // How far an earlier load got, and what a Load then follows.
  api.reply('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/completion', ingest ?? fresh(2));

  const dialog = await dropped(page);
  await expect(dialog.getByText(inStudy(2, QS), { exact: true })).toBeVisible({ timeout: 60_000 });
  await dialog.getByLabel('Run ID').fill(RUN_ID);
  await expect(dialog.getByText(runKnownAs ? 'NovaSeq 6000 · in Qiita' : 'NovaSeq 6000', { exact: true })).toBeVisible();
  return { dialog, rosters };
}

/** A pool of `n` samples whose reads are loading. */
const fresh = (n: number) =>
  completion({ sample_count: n, ingest_completed: 0, ingest_no_data: 0, ingest_in_flight: n, ingest_complete: false, demux_state: 'in_flight', samples_processed: 0, samples_completed: 0, samples_in_flight: 0, samples_no_data: 0, samples_not_submitted: n });

/** A pool of `n` samples whose reads are all loaded. */
const loaded = (n: number, o: Parameters<typeof completion>[0] = {}) =>
  completion({ sample_count: n, ingest_completed: n, ingest_no_data: 0, ingest_in_flight: 0, ingest_complete: true, samples_processed: n, samples_completed: 0, samples_in_flight: 0, samples_no_data: 0, samples_not_submitted: n, ...o });
/** A pool of `n` registered samples, none of them loaded. */
const unloaded = (n: number) =>
  completion({ ...fresh(n), ingest_in_flight: 0, ingest_not_submitted: n, demux_state: 'not_submitted' });
/** A pool of `n` samples whose load failed. */
const failedLoad = (n: number) => completion({ ...fresh(n), ingest_in_flight: 0, ingest_failed: n, demux_state: 'failed' });

test.beforeEach(({ page }) => cachePyodide(page));

test('the sheet is registered as a new run, pool and samples, and one bcl-convert ticket loads it', async ({ page, api }) => {
  const posts: { what: string; params?: Record<string, string>; body: unknown }[] = [];
  const { dialog, rosters } = await prepared(page, api);
  await expect(dialog.getByText(/^2 samples · /)).toBeVisible();
  await dialog.getByRole('button', { name: 'Details' }).click();
  await expect(dialog.getByText('2 found by sample name')).toBeVisible();
  // The converted sheet, its study written in, is presubmitted with the legacy name lookup on.
  expect(lastPresubmits.map((p) => p.sent)).toEqual([{ preflight: expect.stringMatching(/^U1FMaXRl/), check_legacy_sample_name: true }]);
  expect(
    await rowsOf(Buffer.from(lastPresubmits[0].sent.preflight, 'base64'), 'SELECT study_export_entity_id AS qs FROM project')
  ).toEqual([{ qs: QS }]);
  // The study can't be changed once presubmit has written to Qiita.
  await expect(dialog.getByLabel('Study for MyProject_99999')).toHaveCount(0);
  expect(rosters).toEqual([
    {
      rows: [
        { item_id: expect.any(String), biosample: { export_entity_id: 'QB1' }, primary_project: { export_entity_id: QS }, secondary_projects: [] },
        { item_id: expect.any(String), biosample: { export_entity_id: 'QB2' }, primary_project: { export_entity_id: QS }, secondary_projects: [] }
      ]
    }
  ]);
  const items = rosters[0].rows.map((r) => r.item_id);

  api
    .on('post', '/api/v1/sequencing-run', (ctx) => (posts.push({ what: 'run', body: ctx.body }), { sequencing_run_idx: 3 }))
    .on('post', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool', (ctx) => {
      posts.push({ what: 'pool', params: ctx.params, body: ctx.body });
      return { sequenced_pool_idx: 11 };
    })
    .reply('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample/list', poolSamples([]))
    .on('post', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample', (ctx) => {
      posts.push({ what: 'sample', params: ctx.params, body: ctx.body });
      const n = posts.filter((p) => p.what === 'sample').length;
      return { prep_sample_idx: 500 + n, sequenced_sample_idx: 600 + n };
    });
  await accepted(page, 'POST', /^\/api\/v1\/work-ticket$/, (body) => (posts.push({ what: 'ticket', body }), ticketAccepted(901)));

  const load = dialog.getByRole('button', { name: 'Load 2 samples' });
  await expect(load).toBeEnabled();
  await load.click();
  await expect(page).toHaveURL(new RegExp(`/workflows\\?load=run&run=3&pool=11&study=${STUDY}$`)); // a reload follows the load
  await expect(dialog.getByRole('link', { name: 'Pool page' })).toHaveAttribute('href', '/sequencing/pool/3/11');
  await expect(dialog.getByRole('button', { name: /^Load/ })).toHaveCount(0); // nothing to load twice

  expect(posts.map((p) => p.what)).toEqual(['run', 'pool', 'sample', 'sample', 'ticket']);
  expect(posts[0].body).toEqual({ instrument_run_id: RUN_ID, platform: 'illumina', instrument_model: 'NovaSeq 6000' });
  expect(posts[1].params).toEqual({ sequencing_run_idx: '3' });
  // The pool is the file presubmit returned, not the one sent.
  const returned = (lastPresubmits[0].answer as { presubmitted_preflight: string }).presubmitted_preflight;
  expect(returned).not.toBe(lastPresubmits[0].sent.preflight);
  expect(posts[1].body).toEqual({ run_preflight_blob: returned, run_preflight_filename: 'run1.preflight.db' });
  expect(posts.slice(2, 4).map((p) => [p.params, p.body])).toEqual(
    items.map((item_id, i) => [
      { sequencing_run_idx: '3', sequenced_pool_idx: '11' },
      {
        biosample_idx: i + 1,
        owner_idx: 1,
        prep_protocol_idx: 4,
        sequenced_pool_item_id: item_id,
        primary_study_idx: STUDY,
        secondary_study_idxs: []
      }
    ])
  );
  expect(posts[4].body).toEqual({
    action_id: 'bcl-convert',
    action_version: '1.0.0',
    scope_target: { kind: 'sequenced_pool', sequenced_pool_idx: 11, sequencing_run_idx: 3 },
    action_context: {
      bcl_input_dir: runFolder().path,
      sample_map: items.map((pool_item_id, i) => ({ prep_sample_idx: 501 + i, pool_item_id }))
    }
  });
});

test('a run that already holds these samples in another pool is refused before anything is written', async ({ page, api }) => {
  const writes: string[] = [];
  api.on('post', '/api/v1/sequencing-run', () => (writes.push('run'), { sequencing_run_idx: 3 }));
  api.reply('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool', {
    sequencing_run_idx: 3,
    sequenced_pool: [poolSummary({ sequenced_pool_idx: 8, sequencing_run_idx: 3, run_preflight_filename: 'older_plate.preflight.db' })],
    count: 1
  });
  api.reply(
    'get',
    '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample/list',
    poolSamples([poolSampleItem({ biosample_idx: 2, sequenced_pool_item_id: 'X9' })])
  );
  const { dialog } = await prepared(page, api, { runKnownAs: 3 });

  await expect(dialog.getByText(/1 of these samples\s+is already on this run, from/)).toBeVisible();
  await expect(dialog.getByRole('link', { name: /^older_plate\.preflight\.db/ })).toBeVisible();
  await expect(dialog.getByText(/^Next:/)).toHaveCount(0); // the error already says why
  await expect(dialog.getByRole('button', { name: 'Load', exact: true })).toBeDisabled();
  expect(writes).toEqual([]);
});

test('a refused sample stops the load: the error names it and no ticket is submitted', async ({ page, api }) => {
  let tickets = 0;
  const { dialog } = await prepared(page, api);
  api
    .reply('post', '/api/v1/sequencing-run', { sequencing_run_idx: 3 })
    .reply('post', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool', { sequenced_pool_idx: 11 })
    .reply('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample/list', poolSamples([]))
    .on('post', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample', () => ({
      status: 409,
      detail: 'biosample 1 is already in this run'
    }));
  // What the run holds once the load stops: the pool, none of it loaded.
  api
    .reply('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool', {
      sequencing_run_idx: 3,
      sequenced_pool: [poolSummary({ sequenced_pool_idx: 11, sequencing_run_idx: 3, run_preflight_filename: 'run1.preflight.db' })],
      count: 1
    })
    .reply('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/completion', unloaded(0));
  await accepted(page, 'POST', /^\/api\/v1\/work-ticket$/, () => (tickets++, ticketAccepted(901)));
  await dialog.getByRole('button', { name: 'Load 2 samples' }).click();
  await expect(dialog.getByText(/^Sample sample\.1 can’t be registered: biosample 1 is already in this run\.$/)).toBeVisible();
  expect(tickets).toBe(0);
  await expect(dialog.getByRole('button', { name: 'Load 2 samples' })).toBeEnabled(); // a retry converges
});

test('a refused run is shown and nothing past it is written', async ({ page, api }) => {
  const writes: string[] = [];
  const { dialog } = await prepared(page, api);
  api
    .on('post', '/api/v1/sequencing-run', () => ({ status: 422, detail: 'instrument_model: unknown model' }))
    .on('post', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool', () => (writes.push('pool'), { sequenced_pool_idx: 11 }));
  await dialog.getByRole('button', { name: 'Load 2 samples' }).click();
  await expect(dialog.getByText(/^The run can’t be registered: instrument_model: unknown model\./)).toBeVisible();
  expect(writes).toEqual([]);
});

test('the load button is disabled while the load is in flight, and closing asks first', async ({ page, api }) => {
  const { gate, release } = held();
  let runs = 0;
  const { dialog } = await prepared(page, api);
  api
    .on('post', '/api/v1/sequencing-run', async () => {
      runs++;
      await gate;
      return { sequencing_run_idx: 3 };
    })
    .reply('post', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool', { sequenced_pool_idx: 11 })
    .reply('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample/list', poolSamples([]))
    .reply('post', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample', {
      prep_sample_idx: 501,
      sequenced_sample_idx: 601
    });
  await accepted(page, 'POST', /^\/api\/v1\/work-ticket$/, () => ticketAccepted(901));
  const load = dialog.getByRole('button', { name: 'Load 2 samples' });
  await load.click();
  // The form gives way to the load's own steps: nothing to click twice.
  await expect(dialog.getByText('Register the run')).toBeVisible();
  await expect(load).toHaveCount(0);
  // Closing mid-registration asks; staying keeps the dialog and the load.
  const asked: string[] = [];
  page.on('dialog', (d) => (asked.push(d.message()), d.dismiss()));
  await page.keyboard.press('Escape');
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  expect(asked).toEqual([expect.stringMatching(/^The load is still registering samples/), expect.stringMatching(/^The load is still registering/)]);
  await expect(dialog).toBeVisible();
  release();
  await expect(page).toHaveURL(/\?load=run&run=3&pool=11/);
  expect(runs).toBe(1);
});

test('a sheet whose samples the run already holds, loaded, says so and loads nothing', async ({ page, api }) => {
  const writes: string[] = [];
  api.on('post', '/api/v1/sequencing-run', () => (writes.push('run'), { sequencing_run_idx: 3 }));
  api.reply('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool', {
    sequencing_run_idx: 3,
    sequenced_pool: [poolSummary({ sequenced_pool_idx: 8, sequencing_run_idx: 3, run_preflight_filename: 'from_the_cli.preflight.db' })],
    count: 1
  });
  // The pool holds exactly this sheet's samples, registered from another file.
  api.on('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample/list', () =>
    poolSamples(lastRosters[0].rows.map((r, i) => poolSampleItem({ biosample_idx: i + 1, sequenced_pool_item_id: r.item_id })))
  );
  const { dialog } = await prepared(page, api, { runKnownAs: 3, ingest: loaded(2) });
  await expect(dialog.getByText('Already loaded.')).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'See results' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Load/ })).toHaveCount(0);
  expect(writes).toEqual([]);
});

/** Run 3 holds this sheet's pool (11), all of its samples registered. */
function stubSamePool(api: FakeApi) {
  api.reply('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool', {
    sequencing_run_idx: 3,
    sequenced_pool: [poolSummary({ sequenced_pool_idx: 11, sequencing_run_idx: 3, run_preflight_filename: 'run1.preflight.db' })],
    count: 1
  });
  api.on('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample/list', () =>
    poolSamples(lastRosters[0].rows.map((r, i) => poolSampleItem({ biosample_idx: i + 1, prep_sample_idx: 501 + i, sequenced_pool_item_id: r.item_id })))
  );
}

test('a sheet loading now says so, links to its progress, and loads nothing', async ({ page, api }) => {
  stubSamePool(api);
  const { dialog } = await prepared(page, api, { runKnownAs: 3, ingest: completion({ ...fresh(2), ingest_completed: 1, ingest_in_flight: 1 }) });
  await expect(dialog.getByText('Loading now: 1 of 2.')).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'See progress' })).toHaveAttribute('href', `?load=run&run=3&pool=11&study=${STUDY}`);
  await expect(dialog.getByRole('button', { name: /^Load/ })).toHaveCount(0);
});

test('a failed load is tried again, and a 409 from a load already started counts as started', async ({ page, api }) => {
  stubSamePool(api);
  const posts: string[] = [];
  const { dialog } = await prepared(page, api, { runKnownAs: 3, ingest: failedLoad(2) });
  await expect(dialog.getByText('The last load didn’t finish. Load runs it again.')).toBeVisible();
  api
    .on('post', '/api/v1/sequencing-run', () => (posts.push('run'), { sequencing_run_idx: 3 }))
    .on('post', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample', () => (posts.push('sample'), { prep_sample_idx: 1, sequenced_sample_idx: 1 }));
  await accepted(page, 'POST', /^\/api\/v1\/work-ticket$/, () => (posts.push('ticket'), { status: 409, detail: 'a ticket for this pool is already in flight' }));
  await dialog.getByRole('button', { name: 'Load 2 samples' }).click();
  await expect(page).toHaveURL(new RegExp(`\\?load=run&run=3&pool=11&study=${STUDY}$`));
  await expect(dialog.getByText(/can’t be started/)).toHaveCount(0);
  expect(posts).toEqual(['run', 'ticket']); // the samples were registered already
});

test('a study on a later page of the study list is found by its legacy id', async ({ page, api }) => {
  stubStudy(api);
  stubRoster(api);
  // A full first page of other studies; the sheet's study comes after it.
  const others = [25010, 25009, 25008].map((idx) => studySummary({ study_idx: idx, export_entity_id: `QS${idx}` }));
  api
    .on('get', '/api/v1/study', ({ query }) =>
      query.get('after_study_idx') === '25008' ? studyList([studySummary({ study_idx: STUDY, export_entity_id: QS })]) : studyList(others, 25008)
    )
    .on('get', '/api/v1/study/{study_idx}', ({ params }) =>
      Number(params.study_idx) === STUDY
        ? studyRecord({ study_idx: STUDY, export_entity_id: QS, extra_metadata: { old_qiita_study_id: '99999' } })
        : studyRecord({ study_idx: Number(params.study_idx), export_entity_id: `QS${params.study_idx}` })
    );
  const dialog = await dropped(page);
  await expect(dialog.getByText(inStudy(2, QS), { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(dialog.getByLabel('Study for MyProject_99999')).toHaveCount(0);
});

test('a run ID with no run folder is named, and Load waits for a good one', async ({ page, api }) => {
  const { dialog } = await prepared(page, api);
  api.on('post', '/api/v1/run-folder/inspect', ({ body }) =>
    (body as { run_id: string }).run_id === RUN_ID ? runFolder() : { status: 404, detail: 'no run folder matches nope_run' }
  );
  await dialog.getByLabel('Run ID').fill('nope_run');
  await expect(dialog.getByText(/^No run folder named “nope_run”/)).toBeVisible();
  await expect(dialog.getByText('Next: fix the run ID')).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Load/ })).toBeDisabled();
  await dialog.getByLabel('Run ID').fill(RUN_ID);
  await expect(dialog.getByRole('button', { name: 'Load 2 samples' })).toBeEnabled();
});

test('a sheet whose prep protocol isn’t set up says so, and nothing can load', async ({ page, api }) => {
  const { dialog } = await prepared(page, api, {
    protocols: [prepProtocol({ prep_protocol_idx: 4, name: 'short_read_metagenomics', retired: true }), prepProtocol({ prep_protocol_idx: 6, name: 'short_read_amplicon' })]
  });
  await expect(dialog.getByText('The short_read_metagenomics prep protocol isn’t set up. Ask a Qiita admin.')).toBeVisible();
  await expect(dialog.getByRole('combobox', { name: /protocol/i })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: /^Load/ })).toBeDisabled();
});

test('samples Qiita doesn’t know are listed by name, and nothing can load', async ({ page, api }) => {
  stubStudy(api);
  await accepted(
    page,
    'POST',
    /\/biosample\/resolve-roster$/,
    (body) => {
      const rows = (body as Roster).rows;
      return { status: 422, detail: { message: 'unresolved', problems: [{ item_id: rows[1].item_id, message: 'no biosample QB2' }] } };
    }
  );
  const dialog = await dropped(page);
  await expect(dialog.getByText(/^1 of 2 samples aren’t in Qiita/)).toBeVisible({ timeout: 60_000 });
  await expect(dialog.getByText('sample.2: no biosample QB2')).toBeVisible();
  await dialog.getByLabel('Run ID').fill(RUN_ID);
  await expect(dialog.getByText('Next: fix the samples')).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Load/ })).toBeDisabled();
});

test('an interrupted load of this sheet is finished: only the missing sample is registered', async ({ page, api }) => {
  const posts: string[] = [];
  api.reply('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool', {
    sequencing_run_idx: 3,
    sequenced_pool: [poolSummary({ sequenced_pool_idx: 11, sequencing_run_idx: 3, run_preflight_filename: 'run1.preflight.db' })],
    count: 1
  });
  // The pool holds the sheet's first sample only.
  api.on('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample/list', () =>
    poolSamples([poolSampleItem({ biosample_idx: 1, prep_sample_idx: 501, sequenced_pool_item_id: lastRosters[0].rows[0].item_id })])
  );
  api.reply('get', '/api/v1/work-ticket', { tickets: [], count: 0, truncated: false });
  const { dialog } = await prepared(page, api, { runKnownAs: 3, ingest: unloaded(1) });
  await expect(dialog.getByText('An earlier load stopped after 1 sample. Load finishes it.')).toBeVisible();
  await expect(dialog.getByText(/^Will register 1 sample, convert/)).toBeVisible(); // only what's left

  api
    .on('post', '/api/v1/sequencing-run', () => (posts.push('run'), { sequencing_run_idx: 3 }))
    .on('post', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool', () => (posts.push('pool'), { sequenced_pool_idx: 11 }))
    .on('post', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample', () => (
      posts.push('sample'), { prep_sample_idx: 502, sequenced_sample_idx: 602 }
    ));
  await accepted(page, 'POST', /^\/api\/v1\/work-ticket$/, () => (posts.push('ticket'), ticketAccepted(901)));
  await dialog.getByRole('button', { name: 'Load 1 sample' }).click();
  await expect(page).toHaveURL(new RegExp(`\\?load=run&run=3&pool=11&study=${STUDY}$`));
  await expect(dialog.getByRole('button', { name: /^Load/ })).toHaveCount(0);
  expect(posts).toEqual(['run', 'sample', 'ticket']);
});

test('a reload reopens the dialog at the load it follows, a failed job says why, and Close clears the URL', async ({ page, api }) => {
  stubStudy(api);
  api
    .reply('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/completion', failedLoad(2))
    .reply('get', '/api/v1/sequencing-run/{sequencing_run_idx}', run({ sequencing_run_idx: 3, instrument_run_id: RUN_ID }))
    .reply('get', '/api/v1/work-ticket', {
      tickets: [
        ticketSummary({
          work_ticket_idx: 901,
          action_id: 'bcl-convert',
          state: 'failed',
          failure_reason: 'BCL Convert exited 1. See the log.',
          scope_target: { kind: 'sequenced_pool', sequenced_pool_idx: 11, sequencing_run_idx: 3 }
        })
      ],
      count: 1,
      truncated: false
    });
  await page.goto(`/workflows?load=run&run=3&pool=11&study=${STUDY}`);
  const dialog = page.getByRole('dialog', { name: 'Load a run' });
  await expect(dialog.getByText(RUN_ID, { exact: true })).toBeVisible();
  const reads = step(dialog, 'Reads');
  await expect(reads).toContainText('Failed');
  await expect(dialog.getByText('BCL Convert exited 1. Ask a Qiita admin, with the job link.')).toBeVisible();
  await expect(reads.getByRole('link', { name: 'Job' })).toHaveAttribute('href', '/tickets/901');
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/workflows$/);
});

test('on a phone the filled dialog fits the screen and scrolls only up and down', async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { dialog } = await prepared(page, api);
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(box.y + box.height).toBeLessThanOrEqual(844);
  const body = dialog.locator('> div.overflow-auto');
  const [scrollW, clientW] = await body.evaluate((el) => [el.scrollWidth, el.clientWidth]);
  expect(scrollW).toBeLessThanOrEqual(clientW);
  // However long the form, the footer stays on screen.
  await expect(dialog.getByRole('button', { name: 'Load 2 samples' })).toBeInViewport();
});

// --- amplicon (legacy EMP 16S prep templates) ---

/** The IBD study (legacy Qiita 15663, held at its legacy idx), its biosamples named
 *  and tubed as given; a wet-lab admin; the ASV reference loaded; presubmit as the
 *  server answers it. */
const IBD = 15663;
function stubIbd(api: FakeApi, biosamples: { n: number; name: string; tube: string | null }[]) {
  api.reply('get', '/api/v1/auth/whoami', {
    kind: 'human',
    principal_idx: 1,
    email: 'tech@example.org',
    system_role: 'wet_lab_admin',
    scopes: ['study:read', 'biosample:read', 'prep_sample:read', 'prep_sample:write', 'reference:read'],
    profile_complete: true
  });
  const by = new Map(biosamples.map((b) => [b.n, b]));
  api
    .reply('get', '/api/v1/prep-protocol', [prepProtocol({ prep_protocol_idx: 6, name: 'short_read_amplicon' })])
    .reply('get', '/api/v1/reference', [reference({ reference_idx: 1, name: 'silva-88-otus', version: '1' })])
    .reply('get', '/api/v1/reference/{reference_idx}', reference({ reference_idx: 1, name: 'silva-88-otus', version: '1' }))
    .reply('get', '/api/v1/study', studyList([studySummary({ study_idx: IBD, export_entity_id: 'QS1083' })]))
    .reply('get', '/api/v1/study/{study_idx}', studyRecord({ study_idx: IBD, export_entity_id: 'QS1083' }))
    .on('get', '/api/v1/study/{study_idx}/biosample/{biosample_idx}', ({ params }) => {
      const b = by.get(Number(params.biosample_idx))!;
      return { ...studyBiosample(b.n, {}, { sample_name: b.name }), matrix_tube_id: b.tube };
    })
    .on('post', '/api/v1/biosample/presubmit-preflight', ({ body }) => presubmit(body))
    .reply('post', '/api/v1/run-folder/inspect', runFolder({ illumina: { instrument_run_id: 'AMP_RUN', instrument_model: 'MiSeq i100' } }))
    .reply('post', '/api/v1/sequencing-run/lookup-by-instrument-run-id', naturalKeys({}, ['AMP_RUN']))
    .on('post', '/api/v1/biosample/resolve-roster', (ctx) => ({
      rows: (ctx.body as Roster).rows.map((r, i) => rosterRow({ item_id: r.item_id, biosample_idx: i + 1, primary_study_idx: IBD }))
    }));
}

async function dropAmplicon(page: Page, rows: AmpliconRow[], opts: { drop?: string[] } = {}) {
  await page.goto('/workflows');
  await page.getByRole('button', { name: 'Load', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Load a run' });
  await dialog
    .locator('input[type=file]')
    .first()
    .setInputFiles({ name: 'plate5.txt', mimeType: 'text/plain', buffer: Buffer.from(ampliconSheet(rows, opts)) });
  return dialog;
}

const IBD_SAMPLES = [
  { n: 1, name: 'BLANK.IBD.5.A1', tube: '0364353076' },
  { n: 2, name: '363157924', tube: '0363157924' },
  { n: 3, name: '363155982', tube: '0363155982' }
];

test('samples sharing a barcode, or with a blank or N barcode, are refused before Load', async ({ page, api }) => {
  stubIbd(api, IBD_SAMPLES);
  const dialog = await dropAmplicon(page, [
    { name: 'BLANK.IBD.5.A1', barcode: 'AGCCTTCGTCGC', tube: '364353076' },
    { name: '363157924', barcode: 'AATAACTAGGGT', tube: '363157924' },
    { name: '363155982', barcode: 'AATAACTAGGGT', tube: '363155982' },
    { name: '363160085', barcode: 'ACGTNACGTACG', tube: '363160085' }
  ]);
  await expect(dialog.getByText('Demultiplexing can’t tell these apart:')).toBeVisible({ timeout: 150_000 });
  await expect(dialog.getByText('363157924, 363155982 share barcode AATAACTAGGGT')).toBeVisible();
  await expect(dialog.getByText('363160085: barcode ACGTNACGTACG isn’t A/C/G/T')).toBeVisible();
  await dialog.getByLabel('Run ID').fill('AMP_RUN');
  await expect(dialog.getByText('Next: fix the barcodes')).toBeVisible({ timeout: 60_000 });
  await expect(dialog.getByRole('button', { name: /^Load/ })).toBeDisabled();
});

test("kl-metapool's narrow prep (no tube or plate-detail columns, the 384 well as well_id_384) is read as amplicon v2, and says so", async ({ page, api }) => {
  stubIbd(api, IBD_SAMPLES);
  const dialog = await dropAmplicon(
    page,
    IBD_SAMPLES.map((b, i) => ({ name: b.name, barcode: ['AGCCTTCGTCGC', 'TCCATACCGGAA', 'AGCCCTGCTACA'][i], tube: b.tube })),
    { drop: ['TubeCode', 'control_description', 'platemap_generation_date', 'vol_extracted_elution_ul'] }
  );
  await expect(dialog.getByText('3 samples · amplicon v2 · read well_id_384 as well_id')).toBeVisible({ timeout: 150_000 });
  // A read sheet stands where the drop zone was: its name and Replace.
  await expect(dialog.getByText('Drop the pre-prep sheet', { exact: false })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Replace', exact: true })).toBeVisible();
  await expect(dialog.getByText(/has no .* column/)).toHaveCount(0);
});

test('a sheet no layout takes names what the closest one lacks', async ({ page, api }) => {
  stubIbd(api, IBD_SAMPLES);
  const dialog = await dropAmplicon(
    page,
    IBD_SAMPLES.map((b) => ({ name: b.name, barcode: 'AGCCTTCGTCGC', tube: b.tube })),
    { drop: ['barcode', 'TubeCode', 'control_description', 'platemap_generation_date', 'vol_extracted_elution_ul'] }
  );
  await expect(dialog.getByText('The sheet has no barcode column (the closest pre-prep layout, amplicon v2, needs it). Add it and drop the sheet again.')).toBeVisible({
    timeout: 150_000
  });
});

test('a library-prep sheet naming its study by handle (no legacy id) has that study picked', async ({ page, api }) => {
  stubIbd(api, IBD_SAMPLES);
  api
    .reply('get', '/api/v1/study', studyList([studySummary({ study_idx: 25083, export_entity_id: 'QS1083' })]))
    .reply('get', '/api/v1/study/{study_idx}', studyRecord({ study_idx: 25083, export_entity_id: 'QS1083' }));
  await page.goto('/workflows');
  await page.getByRole('button', { name: 'Load', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Load a run' });
  const sheet = ampliconSheet(IBD_SAMPLES.map((b, i) => ({ name: b.name, barcode: ['AGCCTTCGTCGC', 'TCCATACCGGAA', 'AGCCCTGCTACA'][i], tube: b.tube.replace(/^0+/, '') }))).replaceAll('IBD_15663', 'Gut_QS1083');
  await dialog.locator('input[type=file]').first().setInputFiles({ name: 'prep.txt', mimeType: 'text/plain', buffer: Buffer.from(sheet) });
  await expect(dialog.getByText(inStudy(3, 'QS1083'), { exact: true })).toBeVisible({ timeout: 150_000 });
  expect(api.calls.filter((c) => /^GET \/api\/v1\/study\/\d+$/.test(c))).toEqual([]); // the list names it; no record is read
});

test('an extraction blank named by nothing gets a biosample, a retired one is warned of, and the run registers them', async ({ page, api }) => {
  stubIbd(api, IBD_SAMPLES);
  const sent: { preflight: string }[] = [];
  const rosters: Roster[] = [];
  api
    .on('post', '/api/v1/biosample/presubmit-preflight', ({ body }) => (sent.push(body as { preflight: string }), presubmit(body, { retired: ['BLANK.IBD.5.A1'] })))
    .on('post', '/api/v1/biosample/resolve-roster', (ctx) => {
      rosters.push(ctx.body as Roster);
      return { rows: (ctx.body as Roster).rows.map((r, i) => rosterRow({ item_id: r.item_id, biosample_idx: i + 1, primary_study_idx: IBD })) };
    });
  const dialog = await dropAmplicon(page, [
    { name: 'BLANK.IBD.5.A1', barcode: 'AGCCTTCGTCGC', tube: '364353076' },
    { name: 'BLANK.IBD.5.A3', barcode: 'ACTTGGTGTAAG', tube: '' },
    { name: '363157924', barcode: 'TCCATACCGGAA', tube: '363157924' }
  ]);
  await expect(dialog.getByText(inStudy(3, 'QS1083'), { exact: true })).toBeVisible({ timeout: 150_000 });
  await dialog.getByRole('button', { name: '1 note' }).click();
  await expect(dialog.getByText('New biosamples for 1 blank: BLANK.IBD.5.A3')).toBeVisible();
  await expect(
    dialog.getByText("BLANK.IBD.5.A1: the biosample with matrix_tube_id '364353076' is retired, so it is not linked to the study with export_entity_id 'QS'")
  ).toBeVisible();
  expect(sent).toHaveLength(1);
  // The roster is read from the file presubmit returned: the new blank by its new QB.
  expect(rosters[0].rows.map((r) => r.biosample)).toEqual([{ matrix_tube_id: '364353076' }, { export_entity_id: 'QBnew1' }, { matrix_tube_id: '363157924' }]);
});

test('a sheet without a required column names it; a blank without control_description says so', async ({ page, api }) => {
  stubIbd(api, IBD_SAMPLES);
  const rows = IBD_SAMPLES.map((b, i) => ({ name: b.name, barcode: ['AGCCTTCGTCGC', 'TCCATACCGGAA', 'AGCCCTGCTACA'][i], tube: b.tube.slice(1) }));
  const dialog = await dropAmplicon(page, rows, { drop: ['barcode'] });
  await expect(dialog.getByText(/^The sheet has no barcode column \(the closest pre-prep layout, amplicon v[0-9], needs it\)\. Add it and drop the sheet again\.$/)).toBeVisible({ timeout: 150_000 });
  await expect(dialog.getByText(/Tab delimited/)).toHaveCount(0); // it already is
  await dialog
    .locator('input[type=file]')
    .first()
    .setInputFiles({ name: 'plate5.txt', mimeType: 'text/plain', buffer: Buffer.from(ampliconSheet([...rows.slice(1), { ...rows[0], control: '' }])) });
  await expect(
    dialog.getByText('BLANK.IBD.5.A1 is named as a negative control but its control_description is blank. Fix the sheet and drop it again.')
  ).toBeVisible();
});

/** A followed amplicon load: run 16, pool 25018, its four samples (prep 501-504,
 *  biosamples 1-4). */
function stubFollowed(api: FakeApi, tickets: ReturnType<typeof ticketSummary>[], ingest = loaded(4, { ingest_completed: 3, ingest_no_data: 1 })) {
  stubIbd(api, [
    { n: 1, name: 'BLANK.IBD.A1', tube: '0364353076' },
    { n: 2, name: 'BLANK.IBD.A1', tube: '0364353077' },
    { n: 3, name: '363158753', tube: '0363158753' },
    { n: 4, name: '363144045', tube: '0363144045' }
  ]);
  api
    .reply('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/completion', ingest)
    .reply('get', '/api/v1/sequencing-run/{sequencing_run_idx}', run({ sequencing_run_idx: 16, instrument_run_id: 'AMP_RUN' }))
    .reply('get', '/api/v1/work-ticket', { tickets, count: tickets.length, truncated: false })
    .reply(
      'get',
      '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample/list',
      poolSamples([1, 2, 3, 4].map((n) => poolSampleItem({ biosample_idx: n, prep_sample_idx: 500 + n, sequenced_pool_item_id: String(n) })))
    );
}
const AT = { kind: 'sequenced_pool' as const, sequenced_pool_idx: 25018, sequencing_run_idx: 16 };
const FOLLOW = `/workflows?load=run&run=16&pool=25018&study=${IBD}`;

test('per-sample results are this pool’s own: a sample with no reads in it says so, same-named blanks are told apart', async ({ page, api }) => {
  stubFollowed(api, [
    ticketSummary({ work_ticket_idx: 29, action_id: 'golay-demux', state: 'completed', scope_target: AT, on_success: { action_id: 'amplicon', action_version: '1.1.0', action_context: {} }, follow_on_work_ticket_idx: 30 }),
    ticketSummary({ work_ticket_idx: 30, action_id: 'amplicon', state: 'completed', scope_target: AT, action_context: { sortmerna_reference_idx: 1, trim: 150 } }),
    // Another run's pool of the same samples: not this load's.
    ticketSummary({ work_ticket_idx: 12, action_id: 'golay-demux', state: 'failed', failure_reason: 'other run', scope_target: { ...AT, sequencing_run_idx: 9 } })
  ]);
  api
    .reply('post', '/api/v1/study/{study_idx}/biosample/lookup', { resolved: { 1: 'QB1', 2: 'QB2', 3: 'QB3', 4: 'QB4' }, missing: [] })
    // 503 landed no reads in this run.
    .on('get', '/api/v1/sequence-range/{prep_sample_idx}', ({ params }) => {
      if (params.prep_sample_idx === '503') return { status: 404, detail: 'no sequence_range for prep_sample_idx 503' };
      return { ...sequenceRange(Number(params.prep_sample_idx)), sequence_idx_stop: 300 };
    });
  // The study's table: QB3's column is an earlier run's.
  const answer = featureTableAnswer(
    { method: 'amplicon', samples: [1, 2, 3, 4].map((n) => ({ export_id: `QM${n}`, biosample: `QB${n}` })) },
    [
      { sample: 'QM1', feature: 'QF1', value: 30, sequence: 'ACGT', md5: null },
      { sample: 'QM2', feature: 'QF1', value: 25, sequence: 'ACGT', md5: null },
      { sample: 'QM3', feature: 'QF1', value: 280, sequence: 'ACGT', md5: null },
      { sample: 'QM4', feature: 'QF1', value: 200, sequence: 'ACGT', md5: null },
      { sample: 'QM4', feature: 'QF2', value: 70, sequence: 'GGCC', md5: null }
    ]
  );
  await page.route(/\/feature-table$/, (route) => route.fulfill({ body: Buffer.from(answer), contentType: 'application/vnd.apache.arrow.stream' }));
  await page.goto(FOLLOW);
  const dialog = page.getByRole('dialog', { name: 'Load a run' });
  await expect(dialog.getByText('3 samples with ASVs · 1 no reads')).toBeVisible();
  // The other run's failed ticket isn't this load's.
  await expect(step(dialog, 'Reads').getByRole('link', { name: 'Job' })).toHaveAttribute('href', '/tickets/29');
  await dialog.getByRole('button', { name: 'Show each sample' }).click();
  await expect(dialog.getByRole('row').filter({ hasText: '363158753' })).toContainText('no reads');
  await expect(dialog.getByRole('row').filter({ hasText: '363144045' })).toContainText('270');
  await expect(dialog.getByRole('row').filter({ hasText: 'BLANK.IBD.A1 (tube 0364353076)' })).toContainText('30');
  await expect(dialog.getByRole('row').filter({ hasText: 'BLANK.IBD.A1 (tube 0364353077)' })).toContainText('25');
});

test('a failed demultiplex shows its error line, and the ASVs as not run', async ({ page, api }) => {
  stubFollowed(api, [
    ticketSummary({
      work_ticket_idx: 25,
      action_id: 'golay-demux',
      state: 'failed',
      scope_target: AT,
      on_success: { action_id: 'amplicon', action_version: '1.1.0', action_context: {} },
      failure_reason:
        "container exited 1; stderr tail:\nSample Sheet Warning: 'Sample_Project' is not a column.\nWARNING: No per-sample subdirectories will be created.\nERROR: Could not detect input BCL file format based upon files present"
    })
  ], failedLoad(4));
  await page.goto(FOLLOW);
  const dialog = page.getByRole('dialog', { name: 'Load a run' });
  await expect(dialog.getByText('Could not detect input BCL file format based upon files present. Ask a Qiita admin, with the job link.')).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Job' })).toHaveAttribute('href', '/tickets/25');
  // The reads' row says why; no ASVs row waits on them.
  await expect(step(dialog, 'ASVs')).toHaveCount(0);
});

test('a link whose pool isn’t on its run says so, and Close leaves', async ({ page, api }) => {
  stubIbd(api, IBD_SAMPLES);
  api
    .on('get', '/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/completion', () => ({
      status: 422,
      detail: 'sequenced_pool 25012 does not belong to sequencing_run 10'
    }))
    .reply('get', '/api/v1/sequencing-run/{sequencing_run_idx}', run({ sequencing_run_idx: 10, instrument_run_id: 'AMP_RUN' }))
    .reply('get', '/api/v1/work-ticket', { tickets: [], count: 0, truncated: false });
  await page.goto(`/workflows?load=run&run=10&pool=25012&study=${IBD}`);
  const dialog = page.getByRole('dialog', { name: 'Load a run' });
  await expect(dialog.getByText('This link doesn’t match a load: pool 25012 isn’t on run 10.')).toBeVisible();
  await expect(step(dialog, 'Reads')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/workflows$/);
});

test('the dialog opens at its size while who is loading is read; only Load waits for it', async ({ page, api }) => {
  stubStudy(api);
  const { gate, release } = held();
  api.on('get', '/api/v1/auth/whoami', async () => {
    await gate;
    return { kind: 'human' as const, principal_idx: 1, email: 't@example.org', system_role: 'wet_lab_admin', scopes: [], profile_complete: true };
  });
  await page.goto('/workflows?load=run');
  const dialog = page.getByRole('dialog', { name: 'Load a run' });
  await expect(dialog.getByText('Drop the pre-prep sheet or preflight file')).toBeVisible();
  release();
  // Role and scopes are the server's to refuse: the form stays.
  await expect(dialog.getByText('Drop the pre-prep sheet or preflight file')).toBeVisible();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
});

// --- presubmit ---

test('a sheet presubmit refuses lists every problem, writes nothing, and nothing can load', async ({ page, api }) => {
  stubStudy(api);
  let rosters = 0;
  api
    .on('post', '/api/v1/biosample/presubmit-preflight', async ({ body }) => presubmit(body)) // no name is found
    .on('post', '/api/v1/biosample/resolve-roster', () => (rosters++, { rows: [] }))
    .reply('post', '/api/v1/sequencing-run/lookup-by-instrument-run-id', naturalKeys({}, [RUN_ID]));
  const dialog = await dropped(page);
  await expect(dialog.getByText('2 problems on the sheet. Nothing was changed; fix them and drop it again.')).toBeVisible({ timeout: 60_000 });
  for (const name of ['sample.1', 'sample.2'])
    await expect(dialog.getByText(new RegExp(`^${name.replace('.', '\\.')}: `))).toContainText(`no biosample in the study with export_entity_id 'QS' has sample_name '${name}'`);
  await dialog.getByLabel('Run ID').fill(RUN_ID);
  await expect(dialog.getByText('Next: fix the samples')).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Load/ })).toBeDisabled();
  expect(rosters).toBe(0);
});

for (const [why, status, detail, said] of [
  ['the role', 403, "requires system_role at least 'wet_lab_admin'", "Qiita refused: requires system_role at least 'wet_lab_admin'."],
  ['a scope', 403, "missing required scope 'study:write'", "Qiita refused: missing required scope 'study:write'."],
  ['a complete profile', 422, { detail: 'profile incomplete', reason: 'profile_incomplete' }, 'Qiita refused: profile incomplete.']
] as const)
  test(`a caller without ${why} is refused in Qiita’s words, and nothing can load`, async ({ page, api }) => {
    stubStudy(api);
    api.on('post', '/api/v1/biosample/presubmit-preflight', () => ({ status, detail }));
    const dialog = await dropped(page);
    await expect(dialog.getByText(said, { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(dialog.getByRole('button', { name: 'Try again' })).toHaveCount(0); // retrying can't fix it
    await dialog.getByLabel('Run ID').fill(RUN_ID);
    await expect(dialog.getByRole('button', { name: /^Load/ })).toBeDisabled();
  });

test('a busy Qiita changed nothing: Try again prepares the sheet', async ({ page, api }) => {
  stubStudy(api);
  let busy = true;
  api.on('post', '/api/v1/biosample/presubmit-preflight', async ({ body }) =>
    busy ? ((busy = false), { status: 503, detail: 'deadlock detected' }) : presubmit(body, { byName: { 'sample.1': 'QB1', 'sample.2': 'QB2' } })
  );
  stubRoster(api);
  const dialog = await dropped(page);
  await expect(dialog.getByText('Qiita was busy and changed nothing (deadlock detected). Try again.')).toBeVisible({ timeout: 60_000 });
  await dialog.getByRole('button', { name: 'Try again' }).click();
  await expect(dialog.getByText(inStudy(2, QS), { exact: true })).toBeVisible({ timeout: 60_000 });
});

test('a study picked by hand is prepared only on Prepare', async ({ page, api }) => {
  stubStudy(api);
  stubRoster(api);
  // No study holds the sheet's legacy id.
  api.reply('get', '/api/v1/study/{study_idx}', studyRecord({ study_idx: STUDY, export_entity_id: QS, extra_metadata: null }));
  await page.goto('/workflows?load=run');
  const dialog = page.getByRole('dialog', { name: 'Load a run' });
  await dialog.locator('input[type=file]').first().setInputFiles({ name: 'run1.csv', mimeType: 'text/csv', buffer: Buffer.from(legacySheet()) });
  await expect(dialog.getByText(/^No study you can see has id 99999\./)).toBeVisible({ timeout: 150_000 });
  expect(lastPresubmits).toHaveLength(0);
  await dialog.getByLabel('Study for MyProject_99999').selectOption(String(STUDY));
  await dialog.getByRole('button', { name: 'Check the samples' }).click();
  await expect(dialog.getByText(inStudy(2, QS), { exact: true })).toBeVisible({ timeout: 60_000 });
  expect(lastPresubmits).toHaveLength(1);
});

test('the same sheet dropped again is not presubmitted twice', async ({ page, api }) => {
  const { dialog } = await prepared(page, api);
  await dialog.locator('input[type=file]').first().setInputFiles({ name: 'run1.csv', mimeType: 'text/csv', buffer: Buffer.from(legacySheet()) });
  await expect(dialog.getByText(inStudy(2, QS), { exact: true })).toBeVisible({ timeout: 60_000 });
  expect(lastPresubmits).toHaveLength(1);
});

test('a do-not-use sample is left out with a warning, and the rest load from a pre-flight that names them', async ({ page, api }) => {
  const { dialog } = await prepared(page, api);
  // The pre-flight as sent, with sample.1 named by its QB and sample.2 flagged do-not-use.
  const sent = Buffer.from(lastPresubmits[0].sent.preflight, 'base64');
  const SQL = await (await import('sql.js')).default();
  const db = new SQL.Database(sent);
  db.run("UPDATE input_sample SET biosample_export_entity_id = 'QB1' WHERE sample_name = 'sample.1'");
  db.run("UPDATE input_sample SET do_not_use = 1 WHERE sample_name = 'sample.2'");
  const edited = Buffer.from(db.export());
  db.close();
  await dialog.locator('input[type=file]').first().setInputFiles({ name: 'run1.preflight.db', mimeType: 'application/vnd.sqlite3', buffer: edited });
  await expect(dialog.getByText('1 sample · preflight file')).toBeVisible({ timeout: 60_000 });
  await expect(dialog.getByLabel('Study for MyProject_99999')).toHaveCount(0); // the file names its study
  await expect(dialog.getByText(inStudy(1, QS), { exact: true })).toBeVisible({ timeout: 60_000 });
  await dialog.getByRole('button', { name: '1 note' }).click();
  await expect(dialog.getByText('sample.2: is flagged do-not-use, so presubmit leaves it out')).toBeVisible();
  expect(lastPresubmits[1].sent.check_legacy_sample_name).toBe(false); // not a converted sheet
  await expect(dialog.getByRole('button', { name: 'Load 1 sample' })).toBeEnabled();
});


test('a sheet of two studies: each study’s samples are read from its own table', async ({ page, api }) => {
  const OTHER = 25084;
  stubFollowed(api, [
    ticketSummary({ work_ticket_idx: 29, action_id: 'golay-demux', state: 'completed', scope_target: AT, on_success: { action_id: 'amplicon', action_version: '1.1.0', action_context: {} }, follow_on_work_ticket_idx: 30 }),
    ticketSummary({ work_ticket_idx: 30, action_id: 'amplicon', state: 'completed', scope_target: AT, action_context: { sortmerna_reference_idx: 1, trim: 150 } })
  ], loaded(4));
  // Biosamples 1-2 are IBD's (QS1083), 3-4 the other study's (QS1084).
  const ownBy: Record<number, number[]> = { [IBD]: [1, 2], [OTHER]: [3, 4] };
  api
    .on('get', '/api/v1/study/{study_idx}', ({ params }) => {
      const idx = Number(params.study_idx);
      return studyRecord({ study_idx: idx, export_entity_id: idx === IBD ? 'QS1083' : 'QS1084' });
    })
    .on('post', '/api/v1/study/{study_idx}/biosample/lookup', ({ params }) => {
      const own = ownBy[Number(params.study_idx)];
      return { resolved: Object.fromEntries(own.map((n) => [n, `QB${n}`])), missing: [1, 2, 3, 4].filter((n) => !own.includes(n)).map(String) };
    })
    .on('get', '/api/v1/sequence-range/{prep_sample_idx}', ({ params }) => ({ ...sequenceRange(Number(params.prep_sample_idx)), sequence_idx_stop: 300 }));
  const tableOf = (ns: number[]) =>
    Buffer.from(
      featureTableAnswer(
        { method: 'amplicon', samples: ns.map((n) => ({ export_id: `QM${n}`, biosample: `QB${n}` })) },
        ns.map((n) => ({ sample: `QM${n}`, feature: 'QF1', value: 100, sequence: 'ACGT', md5: null }))
      )
    );
  await page.route(/\/feature-table$/, (route) => {
    const own = JSON.stringify(route.request().postDataJSON()).includes('QS1084') ? [3, 4] : [1, 2];
    return route.fulfill({ body: tableOf(own), contentType: 'application/vnd.apache.arrow.stream' });
  });
  await page.goto(`/workflows?load=run&run=16&pool=25018&study=${IBD},${OTHER}`);
  const dialog = page.getByRole('dialog', { name: 'Load a run' });
  await expect(dialog.getByText('4 samples with ASVs', { exact: true })).toBeVisible();
  await expect(dialog.getByText(/no ASVs/)).toHaveCount(0);
});
