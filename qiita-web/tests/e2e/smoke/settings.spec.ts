import { expect, type Page } from '@playwright/test';
import { expectAccessible, expectFitsViewport, expectTapTargets } from '../checks';
import { test } from '../fixtures';
import { smokePage } from '../smoke';

const shows = async (page: Page) => {
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await expect(page.getByText('Remember recent studies')).toBeVisible();
};

// Settings are this browser's preferences: no API reads (so no failed state, no list
// to be empty), and they show the same signed out.
smokePage('settings', {
  path: '/settings',
  failed: false,
  signedOut: shows,
  loaded: { ready: shows }
});

// Every optional section opened: a named person in the list, and the LLM fields.
test('settings: the people list and LLM fields fit the screen, accessibly', async ({ page }, info) => {
  await page.goto('/settings');
  await shows(page);
  const people = page.getByRole('checkbox', { name: 'Show user names' });
  await people.setChecked(true);
  await page.getByPlaceholder('User ID').fill('7');
  await page.getByPlaceholder('Label', { exact: true }).fill('Amanda');
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('row', { name: /Amanda/ }).getByRole('textbox')).toHaveValue('Amanda');
  await page.getByRole('checkbox', { name: 'Enable LLM assisted metadata curation' }).setChecked(true);
  await expect(page.getByText('Base URL')).toBeVisible();
  await expectFitsViewport(page);
  await expectAccessible(page);
  if (info.project.use.isMobile) await expectTapTargets(page);
});
