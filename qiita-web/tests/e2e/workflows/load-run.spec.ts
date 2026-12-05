// Load a run (/workflows/load-run): a legacy sample sheet is read and converted in the
// browser (kl-run-preflight in Pyodide), its samples matched to the study its legacy id
// names, and then the run, pool and samples are registered and the load ticket
// submitted — each POST checked here. The overlapping-pool guard must refuse before
// anything is written. Pyodide loads from its CDN, so these need the network and take
// a while.

import { expect, type Page } from '@playwright/test';
import type { FakeApi } from '../api';
import { prepProtocol, studyBiosample, studyList, studyRecord, studySummary, idxs } from '../data/studies';
import { poolSummary } from '../data/sequencing';
import {
  accepted,
  held,
  legacySheet,
  naturalKeys,
  poolSampleItem,
  poolSamples,
  rosterRow,
  runFolder,
  ticketAccepted
} from '../data/workflows';
import { test } from '../fixtures';
import { ticketSummary } from '../data/tickets';
import { cachePyodide } from '../pyodide';

test.describe.configure({ timeout: 180_000 });

const RUN_ID = '250716_A01535_0099_BHMULTI';
// Above the legacy reserved range, so its legacy id comes from its record.
const STUDY = 25007;
const QS = `QS${STUDY}`;

/** The study the sheet's project (legacy Qiita 99999) is, with its two biosamples
 *  named as the sheet names them. */
function stubStudy(api: FakeApi) {
  api.reply('get', '/api/v1/auth/whoami', {
    kind: 'human',
    principal_idx: 1,
    email: 'tech@example.org',
    system_role: 'wet_lab_admin',
    scopes: ['study:read', 'biosample:read', 'prep_sample:read', 'prep_sample:write', 'reference:read'],
    profile_complete: true
  });
  const named = (n: number) => ({ ...studyBiosample(n), local_metadata: { sample_name: { display_name: 'sample_name', description: null, data_type: 'text' as const, value: `sample.${n}` } } });
  api
    .reply('get', '/api/v1/prep-protocol', [prepProtocol({ prep_protocol_idx: 4, name: 'short_read_metagenomics' })])
    .reply('get', '/api/v1/study', studyList([studySummary({ study_idx: STUDY, export_entity_id: QS })]))
    .reply('get', '/api/v1/study/{study_idx}', studyRecord({ study_idx: STUDY, export_entity_id: QS, extra_metadata: { old_qiita_study_id: '99999' } }))
    // Newest handler wins, so list-idxs goes after the {biosample_idx} route it would match.
    .on('get', '/api/v1/study/{study_idx}/biosample/{biosample_idx}', ({ params }) => named(Number(params.biosample_idx)))
    .reply('get', '/api/v1/study/{study_idx}/biosample/list-idxs', idxs([1, 2]))
    .reply('post', '/api/v1/run-folder/inspect', runFolder());
}

/** The roster requests of the last `prepared` page. */
let lastRosters: { rows: { item_id: string }[] }[] = [];

type Roster = { rows: { item_id: string; biosample: unknown; primary_project: unknown }[] };

/** Open the page and load the sheet; its samples are matched to the study its legacy
 *  id names, the run is found. Returns the page's main region and the roster requests. */
async function prepared(page: Page, api: FakeApi, { runKnownAs }: { runKnownAs?: number } = {}) {
  stubStudy(api);
  const rosters: Roster[] = (lastRosters = []);
  api.on('post', '/api/v1/biosample/resolve-roster', (ctx) => {
    const body = ctx.body as Roster;
    rosters.push(body);
    return { rows: body.rows.map((r, i) => rosterRow({ item_id: r.item_id, biosample_idx: i + 1, primary_study_idx: STUDY })) };
  });
  api.reply('post', '/api/v1/sequencing-run/lookup-by-instrument-run-id', runKnownAs ? naturalKeys({ [RUN_ID]: runKnownAs }) : naturalKeys({}, [RUN_ID]));

  await page.goto('/workflows/load-run');
  const dialog = page.getByRole('main');
  await dialog.locator('input[type=file]').setInputFiles({ name: 'run1.csv', mimeType: 'text/csv', buffer: Buffer.from(legacySheet()) });
  await expect(dialog.getByText('Legacy sheet: converted to a pre-flight')).toBeVisible({ timeout: 150_000 });
  await expect(dialog.getByLabel('Study for MyProject_99999')).toHaveValue(String(STUDY)); // the study whose legacy id the sheet names
  await expect(dialog.getByText(`✓ 2 samples found in ${QS}`)).toBeVisible({ timeout: 60_000 });
  await dialog.getByLabel('Run ID').fill(RUN_ID);
  await expect(dialog.getByText(runKnownAs ? '✓ Found: NovaSeq 6000 · already registered in Qiita' : '✓ Found: NovaSeq 6000')).toBeVisible();
  return { dialog, rosters };
}

test.beforeEach(({ page }) => cachePyodide(page));

test('the sheet is registered as a new run, pool and samples, and one bcl-convert ticket loads it', async ({ page, api }) => {
  const posts: { what: string; params?: Record<string, string>; body: unknown }[] = [];
  const { dialog, rosters } = await prepared(page, api);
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
  await expect(page).toHaveURL(new RegExp(`\\?run=3&pool=11&study=${STUDY}$`)); // a reload follows the load
  await expect(dialog.getByRole('link', { name: 'Pool', exact: true })).toHaveAttribute('href', '/sequencing/pool/3/11');

  expect(posts.map((p) => p.what)).toEqual(['run', 'pool', 'sample', 'sample', 'ticket']);
  expect(posts[0].body).toEqual({ instrument_run_id: RUN_ID, platform: 'illumina', instrument_model: 'NovaSeq 6000' });
  expect(posts[1].params).toEqual({ sequencing_run_idx: '3' });
  expect(posts[1].body).toEqual({ run_preflight_blob: expect.stringMatching(/^U1FMaXRl/), run_preflight_filename: 'run1.preflight.db' });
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
  await expect(dialog.getByRole('button', { name: /^(Load( \d+ samples?)?|Loaded|Already loaded)$/ })).toBeDisabled(); // nothing to load twice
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

  await expect(dialog.getByText('This run already holds 1 of these samples, loaded from older_plate.preflight.db')).toBeVisible();
  await expect(dialog.getByText(/To load: .*the run already holds these samples/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Load/ })).toBeDisabled();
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
  await accepted(page, 'POST', /^\/api\/v1\/work-ticket$/, () => (tickets++, ticketAccepted(901)));
  await dialog.getByRole('button', { name: 'Load 2 samples' }).click();
  await expect(dialog.getByText(/^Sample sample\.1 can’t be registered: biosample 1 is already in this run\. Samples registered so far are kept; Load again to continue\.$/)).toBeVisible();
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

test('the load button is disabled while the load is in flight', async ({ page, api }) => {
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
  await expect(load).toBeDisabled();
  await load.click({ force: true });
  release();
  await expect(page).toHaveURL(/\?run=3&pool=11/);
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
  api.on('get', '/api/v1/work-ticket', () => ({
    tickets: [ticketSummary({ work_ticket_idx: 40, action_id: 'bcl-convert', state: 'completed', scope_target: { kind: 'sequenced_pool', sequenced_pool_idx: 8, sequencing_run_idx: 3 } })],
    count: 1,
    truncated: false
  }));
  const { dialog } = await prepared(page, api, { runKnownAs: 3 });
  await expect(dialog.getByText(/^Already loaded from from_the_cli\.preflight\.db/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Already loaded' })).toBeDisabled();
  expect(writes).toEqual([]);
});
