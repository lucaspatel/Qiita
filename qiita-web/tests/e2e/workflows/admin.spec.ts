// The admin console's writes: a principal's role (PATCH system-role), revoking all their
// tokens (behind a confirm), and a fan-out cohort's in-flight cap (PATCH fanout, set and
// clear) and pump.

import { expect, type Page } from '@playwright/test';
import type { FakeApi } from '../api';
import { fanoutCohort, fanoutList, principalLookup } from '../data/admin';
import { fanoutResult, held, revokedAll } from '../data/workflows';
import { test } from '../fixtures';

const shard = fanoutCohort();
const block = fanoutCohort({ kind: 'align_block', key: 202, label: 'Align block 202', override: 4, max_inflight: 4 });

async function lookUp(page: Page, api: FakeApi, found = principalLookup()) {
  api.reply('get', '/api/v1/work-ticket/fanout', fanoutList([shard, block]));
  const lookups: unknown[] = [];
  api.on('post', '/api/v1/admin/principal/lookup-by-email', (ctx) => {
    lookups.push(ctx.body);
    return found;
  });
  await page.goto('/admin');
  await page.getByRole('textbox', { name: 'Email' }).fill(' someone@example.org ');
  await page.getByRole('button', { name: 'Look up' }).click();
  await expect(page.getByText('principal #7')).toBeVisible();
  expect(lookups).toEqual([{ email: 'someone@example.org' }]);
}

const roleButton = (page: Page) => page.getByRole('button', { name: /^(Change role|Saving…)$/ });

test.describe('principals', () => {
  test('an unknown email says they may not have logged in yet', async ({ page, api }) => {
    api.reply('get', '/api/v1/work-ticket/fanout', fanoutList([]));
    api.on('post', '/api/v1/admin/principal/lookup-by-email', () => ({ status: 404, detail: 'Not Found' }));
    await page.goto('/admin');
    await page.getByRole('textbox', { name: 'Email' }).fill('nobody@example.org');
    await page.getByRole('button', { name: 'Look up' }).click();
    await expect(page.getByText('No principal with that email (they may not have logged in yet).')).toBeVisible();
  });

  test('changing the role sends the new role and the trimmed reason', async ({ page, api }) => {
    const bodies: unknown[] = [];
    const who: string[] = [];
    await lookUp(page, api);
    await expect(roleButton(page)).toBeDisabled(); // the role it already has
    api.on('patch', '/api/v1/admin/principal/{principal_idx}/system-role', (ctx) => {
      who.push(ctx.params.principal_idx);
      bodies.push(ctx.body);
      return undefined;
    });
    await page.getByRole('combobox', { name: 'System role' }).selectOption('wet_lab_admin');
    await page.getByRole('textbox', { name: 'Reason' }).fill('  runs the sequencer  ');
    await roleButton(page).click();

    await expect(page.getByText('Role set to wet_lab_admin.')).toBeVisible();
    expect(who).toEqual(['7']);
    expect(bodies).toEqual([{ system_role: 'wet_lab_admin', reason: 'runs the sequencer' }]);
    await expect(page.getByRole('textbox', { name: 'Reason' })).toHaveValue('');
    await expect(roleButton(page)).toBeDisabled();
  });

  test('a blank reason is sent as null', async ({ page, api }) => {
    const bodies: unknown[] = [];
    await lookUp(page, api);
    api.on('patch', '/api/v1/admin/principal/{principal_idx}/system-role', (ctx) => {
      bodies.push(ctx.body);
      return undefined;
    });
    await page.getByRole('combobox', { name: 'System role' }).selectOption('system_admin');
    await roleButton(page).click();
    await expect(page.getByText('Role set to system_admin.')).toBeVisible();
    expect(bodies).toEqual([{ system_role: 'system_admin', reason: null }]);
  });

  test('a refused role change shows why and leaves the role as it was', async ({ page, api }) => {
    await lookUp(page, api);
    api.on('patch', '/api/v1/admin/principal/{principal_idx}/system-role', () => ({
      status: 409,
      detail: 'cannot demote the last system_admin'
    }));
    await page.getByRole('combobox', { name: 'System role' }).selectOption('wet_lab_admin');
    await roleButton(page).click();
    await expect(page.getByText('HTTP 409 — cannot demote the last system_admin')).toBeVisible();
    await expect(page.getByText('Role set to')).toHaveCount(0);
    await expect(page.getByText('user', { exact: true }).first()).toBeVisible();
    await expect(roleButton(page)).toBeEnabled();
  });

  test('the role button is disabled while the change is in flight', async ({ page, api }) => {
    const { gate, release } = held();
    let sent = 0;
    await lookUp(page, api);
    api.on('patch', '/api/v1/admin/principal/{principal_idx}/system-role', async () => {
      sent++;
      await gate;
      return undefined;
    });
    await page.getByRole('combobox', { name: 'System role' }).selectOption('wet_lab_admin');
    await roleButton(page).click();
    await expect(roleButton(page)).toHaveText('Saving…');
    await expect(roleButton(page)).toBeDisabled();
    await roleButton(page).click({ force: true });
    release();
    await expect(page.getByText('Role set to wet_lab_admin.')).toBeVisible();
    expect(sent).toBe(1);
  });

  test('revoking all tokens asks first, then revokes that principal’s and reports the count', async ({ page, api }) => {
    const who: string[] = [];
    await lookUp(page, api);
    api.on('post', '/api/v1/admin/principal/{principal_idx}/revoke-all-tokens', (ctx) => {
      who.push(ctx.params.principal_idx);
      return revokedAll({ revoked_token_idxs: [3, 4], already_revoked_count: 1 });
    });
    await page.getByRole('button', { name: 'Revoke all tokens' }).click();
    const confirm = page.getByRole('dialog', { name: 'Revoke all tokens?' });
    await expect(confirm).toContainText('someone@example.org');
    expect(who).toEqual([]);
    await confirm.getByRole('button', { name: 'Revoke all' }).click();

    await expect(confirm).toBeHidden();
    await expect(page.getByText('Revoked 2 token(s) (1 already revoked).')).toBeVisible();
    expect(who).toEqual(['7']);
  });

  test('cancelling the confirm revokes nothing', async ({ page, api }) => {
    let sent = 0;
    await lookUp(page, api);
    api.on('post', '/api/v1/admin/principal/{principal_idx}/revoke-all-tokens', () => {
      sent++;
      return revokedAll();
    });
    await page.getByRole('button', { name: 'Revoke all tokens' }).click();
    await page.getByRole('dialog', { name: 'Revoke all tokens?' }).getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    expect(sent).toBe(0);
  });

  test('a failed revoke is reported', async ({ page, api }) => {
    await lookUp(page, api);
    api.on('post', '/api/v1/admin/principal/{principal_idx}/revoke-all-tokens', () => ({ status: 500, detail: 'Internal Server Error' }));
    await page.getByRole('button', { name: 'Revoke all tokens' }).click();
    await page.getByRole('dialog', { name: 'Revoke all tokens?' }).getByRole('button', { name: 'Revoke all' }).click();
    await expect(page.getByText('Revoke failed: HTTP 500 — Internal Server Error')).toBeVisible();
    await expect(page.getByText(/^Revoked /)).toHaveCount(0);
  });

  test('the confirm button is disabled while the revoke is in flight', async ({ page, api }) => {
    const { gate, release } = held();
    let sent = 0;
    await lookUp(page, api);
    api.on('post', '/api/v1/admin/principal/{principal_idx}/revoke-all-tokens', async () => {
      sent++;
      await gate;
      return revokedAll();
    });
    await page.getByRole('button', { name: 'Revoke all tokens' }).click();
    const confirm = page.getByRole('dialog', { name: 'Revoke all tokens?' });
    await confirm.getByRole('button', { name: 'Revoke all' }).click();
    const busy = confirm.getByRole('button', { name: /Revoking…/ });
    await expect(busy).toBeDisabled();
    await busy.click({ force: true });
    release();
    await expect(page.getByText('Revoked 2 token(s).')).toBeVisible();
    expect(sent).toBe(1);
  });
});

test.describe('dispatch throttle', () => {
  async function openThrottle(page: Page, api: FakeApi) {
    api.reply('get', '/api/v1/work-ticket/fanout', fanoutList([shard, block]));
    await page.goto('/admin');
    await expect(page.getByText('Align block 202')).toBeVisible();
  }
  const row = (page: Page, label: string) => page.getByRole('row', { name: new RegExp(label) });

  test('setting a cap patches that cohort with the number and reloads the list', async ({ page, api }) => {
    const calls: unknown[] = [];
    await openThrottle(page, api);
    api.on('patch', '/api/v1/work-ticket/fanout/{kind}/{key}', (ctx) => {
      calls.push({ ...ctx.params, body: ctx.body });
      return fanoutResult({ ...shard, override: 20, max_inflight: 20 }, [9001, 9002]);
    });
    api.reply('get', '/api/v1/work-ticket/fanout', fanoutList([{ ...shard, override: 20, max_inflight: 20 }, block]));
    await row(page, 'Shard run 101').getByRole('spinbutton').fill('20');
    await row(page, 'Shard run 101').getByRole('button', { name: 'Set' }).click();

    await expect(page.getByText('Shard run 101: cap 20, released 2 ticket(s).')).toBeVisible();
    expect(calls).toEqual([{ kind: 'shard', key: '101', body: { max_inflight: 20 } }]);
    await expect(row(page, 'Shard run 101')).toContainText('override');
    await expect(row(page, 'Shard run 101').getByRole('spinbutton')).toHaveValue('');
  });

  test('clearing an override patches the cap to null', async ({ page, api }) => {
    const calls: unknown[] = [];
    await openThrottle(page, api);
    api.on('patch', '/api/v1/work-ticket/fanout/{kind}/{key}', (ctx) => {
      calls.push({ ...ctx.params, body: ctx.body });
      return fanoutResult({ ...block, override: null, max_inflight: 8 });
    });
    await expect(row(page, 'Shard run 101').getByRole('button', { name: 'Clear' })).toHaveCount(0);
    await row(page, 'Align block 202').getByRole('button', { name: 'Clear' }).click();
    await expect(page.getByText('Align block 202: override cleared, released 0 ticket(s).')).toBeVisible();
    expect(calls).toEqual([{ kind: 'align_block', key: '202', body: { max_inflight: null } }]);
  });

  test('a cap of 0 cannot be set', async ({ page, api }) => {
    await openThrottle(page, api);
    await row(page, 'Shard run 101').getByRole('spinbutton').fill('0');
    await expect(row(page, 'Shard run 101').getByRole('button', { name: 'Set' })).toBeDisabled();
  });

  for (const bad of ['101', '2.5']) {
    test(`a cap of ${bad} is refused before anything is sent`, async ({ page, api }) => {
      let sent = 0;
      await openThrottle(page, api);
      api.on('patch', '/api/v1/work-ticket/fanout/{kind}/{key}', () => {
        sent++;
        return fanoutResult(shard);
      });
      await row(page, 'Shard run 101').getByRole('spinbutton').fill(bad);
      await row(page, 'Shard run 101').getByRole('button', { name: 'Set' }).click();
      await expect(page.getByText('Cap must be a whole number from 1 to 100.')).toBeVisible();
      expect(sent).toBe(0);
    });
  }

  test('a refused cap shows the server’s reason', async ({ page, api }) => {
    await openThrottle(page, api);
    api.on('patch', '/api/v1/work-ticket/fanout/{kind}/{key}', () => ({ status: 422, detail: 'max_inflight: must be at most 64' }));
    await row(page, 'Shard run 101').getByRole('spinbutton').fill('80');
    await row(page, 'Shard run 101').getByRole('button', { name: 'Set' }).click();
    await expect(page.getByText('HTTP 422 — max_inflight: must be at most 64')).toBeVisible();
    await expect(page.getByText(/released/)).toHaveCount(0);
  });

  test('pumping posts to that cohort and reports what it released', async ({ page, api }) => {
    const calls: unknown[] = [];
    await openThrottle(page, api);
    api.on('post', '/api/v1/work-ticket/fanout/{kind}/{key}/pump', (ctx) => {
      calls.push(ctx.params);
      return fanoutResult(block, [7]);
    });
    await row(page, 'Align block 202').getByRole('button', { name: 'Pump' }).click();
    await expect(page.getByText('Align block 202: pumped, released 1 ticket(s).')).toBeVisible();
    expect(calls).toEqual([{ kind: 'align_block', key: '202' }]);
  });

  test('a second Set while the first is in flight sends nothing more', async ({ page, api }) => {
    const { gate, release } = held();
    let sent = 0;
    await openThrottle(page, api);
    api.on('patch', '/api/v1/work-ticket/fanout/{kind}/{key}', async () => {
      sent++;
      await gate;
      return fanoutResult(shard, [1]);
    });
    await row(page, 'Shard run 101').getByRole('spinbutton').fill('20');
    const set = row(page, 'Shard run 101').getByRole('button', { name: 'Set' });
    await set.click();
    await set.click({ force: true });
    release();
    await expect(page.getByText('Shard run 101: cap 20, released 1 ticket(s).')).toBeVisible();
    expect(sent).toBe(1);
  });

  test('a second Pump while the first is in flight sends nothing more', async ({ page, api }) => {
    const { gate, release } = held();
    let sent = 0;
    await openThrottle(page, api);
    api.on('post', '/api/v1/work-ticket/fanout/{kind}/{key}/pump', async () => {
      sent++;
      await gate;
      return fanoutResult(shard, [1]);
    });
    const pump = row(page, 'Shard run 101').getByRole('button', { name: 'Pump' });
    await pump.click();
    await pump.click({ force: true });
    release();
    await expect(page.getByText('Shard run 101: pumped, released 1 ticket(s).')).toBeVisible();
    expect(sent).toBe(1);
  });
});
