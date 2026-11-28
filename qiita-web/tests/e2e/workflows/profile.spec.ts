// The profile page's writes: saving the profile fields (PATCH /user/me) and revoking an
// API token (DELETE /auth/token/{idx}). The page has no way to create a token; the
// CLI mints them.

import { expect, type Page } from '@playwright/test';
import type { FakeApi } from '../api';
import { apiToken, userProfile } from '../data/tickets';
import { held } from '../data/workflows';
import { test } from '../fixtures';

async function openProfile(page: Page, api: FakeApi, tokens = [apiToken(), apiToken({ token_idx: 2, label: 'old-notebook' })]) {
  api.reply('get', '/api/v1/user/me', userProfile()).reply('get', '/api/v1/auth/token', tokens);
  await page.goto('/profile');
  await expect(page.getByLabel('Affiliation')).toHaveValue('UC San Diego');
}

const saveButton = (page: Page) => page.getByRole('button', { name: /^(Save profile|Saving…)$/ });

test('saving sends every profile field, a blank ORCID as null', async ({ page, api }) => {
  const bodies: unknown[] = [];
  api.on('patch', '/api/v1/user/me', (ctx) => {
    bodies.push(ctx.body);
    return userProfile({ affiliation: 'Scripps', phone: '555-0199' });
  });
  await openProfile(page, api);
  await page.getByLabel('Affiliation').fill('Scripps');
  await page.getByLabel('Phone').fill('555-0199');
  await page.getByLabel('ORCID (optional)').fill('   ');
  await page.getByRole('checkbox', { name: 'Receive processing emails' }).uncheck();
  await saveButton(page).click();

  await expect(page.getByText('Saved.')).toBeVisible();
  expect(bodies).toEqual([
    { affiliation: 'Scripps', address: '9500 Gilman Dr', phone: '555-0199', orcid: null, receive_processing_emails: false }
  ]);
});

test('an ORCID is sent trimmed', async ({ page, api }) => {
  const bodies: { orcid?: unknown }[] = [];
  api.on('patch', '/api/v1/user/me', (ctx) => {
    bodies.push(ctx.body as { orcid?: unknown });
    return userProfile({ orcid: '0000-0002-1825-0097' });
  });
  await openProfile(page, api);
  await page.getByLabel('ORCID (optional)').fill(' 0000-0002-1825-0097 ');
  await saveButton(page).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  expect(bodies.map((b) => b.orcid)).toEqual(['0000-0002-1825-0097']);
});

test('a 422 refusal shows the field and reason, and keeps the edits', async ({ page, api }) => {
  api.on('patch', '/api/v1/user/me', () => ({ status: 422, detail: 'orcid: not a valid ORCID iD' }));
  await openProfile(page, api);
  await page.getByLabel('ORCID (optional)').fill('1234');
  await saveButton(page).click();
  await expect(page.getByText('HTTP 422 — orcid: not a valid ORCID iD')).toBeVisible();
  await expect(page.getByText('Saved.')).toHaveCount(0);
  await expect(page.getByLabel('ORCID (optional)')).toHaveValue('1234');
  await expect(saveButton(page)).toBeEnabled();
});

test('a server error on save is shown', async ({ page, api }) => {
  api.on('patch', '/api/v1/user/me', () => ({ status: 503, detail: 'Service Unavailable' }));
  await openProfile(page, api);
  await saveButton(page).click();
  await expect(page.getByText('HTTP 503 — Service Unavailable')).toBeVisible();
});

test('the save button is disabled while saving, so one click saves once', async ({ page, api }) => {
  const { gate, release } = held();
  let saves = 0;
  api.on('patch', '/api/v1/user/me', async () => {
    saves++;
    await gate;
    return userProfile();
  });
  await openProfile(page, api);
  await saveButton(page).click();
  await expect(saveButton(page)).toHaveText('Saving…');
  await expect(saveButton(page)).toBeDisabled();
  await saveButton(page).click({ force: true });
  release();
  await expect(page.getByText('Saved.')).toBeVisible();
  expect(saves).toBe(1);
});

test('revoking a token deletes that token and the list shows it revoked', async ({ page, api }) => {
  const deleted: string[] = [];
  await openProfile(page, api);
  api.on('delete', '/api/v1/auth/token/{token_idx}', ({ params }) => {
    deleted.push(params.token_idx);
    return undefined;
  });
  api.reply('get', '/api/v1/auth/token', [apiToken(), apiToken({ token_idx: 2, label: 'old-notebook', revoked_at: '2026-11-27T09:00:00Z' })]);
  const row = page.getByRole('row', { name: /old-notebook/ });
  await row.getByRole('button', { name: 'Revoke' }).click();

  await expect(row.getByText('revoked')).toBeVisible();
  expect(deleted).toEqual(['2']);
  await expect(page.getByRole('row', { name: /laptop-cli/ }).getByRole('button', { name: 'Revoke' })).toBeVisible();
});

test('a refused revoke is reported and the token stays live', async ({ page, api }) => {
  await openProfile(page, api);
  api.on('delete', '/api/v1/auth/token/{token_idx}', () => ({ status: 404, detail: 'Not Found' }));
  const row = page.getByRole('row', { name: /old-notebook/ });
  await row.getByRole('button', { name: 'Revoke' }).click();
  await expect(page.getByText('revoke failed: HTTP 404 — Not Found')).toBeVisible();
  await expect(row.getByRole('button', { name: 'Revoke' })).toBeVisible();
});

test('a second click on Revoke while the first is in flight sends nothing more', async ({ page, api }) => {
  const { gate, release } = held();
  const deleted: string[] = [];
  await openProfile(page, api);
  api.on('delete', '/api/v1/auth/token/{token_idx}', async ({ params }) => {
    deleted.push(params.token_idx);
    await gate;
    return undefined;
  });
  api.reply('get', '/api/v1/auth/token', [apiToken(), apiToken({ token_idx: 2, label: 'old-notebook', revoked_at: '2026-11-27T09:00:00Z' })]);
  const row = page.getByRole('row', { name: /old-notebook/ });
  await row.getByRole('button', { name: 'Revoke' }).click();
  await row.getByRole('button', { name: /^Revok/ }).click({ force: true });
  release();
  await expect(row.getByText('revoked')).toBeVisible();
  expect(deleted).toEqual(['2']);
  await expect(page.getByText(/revoke failed/)).toHaveCount(0);
});
