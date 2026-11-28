// One describe block per page that exercises the states every page must handle:
// signed out, loaded (plus the accessibility, screen-fit and, on phones, tap-target
// checks), every API read failing, and, where the page lists things, empty.

import { expect, type Page } from '@playwright/test';
import type { FakeApi } from './api';
import { expectAccessible, expectFitsViewport, expectTapTargets } from './checks';
import { test } from './fixtures';

type State = { setup?: (api: FakeApi) => void; ready: (page: Page) => Promise<void> };

export function smokePage(
  name: string,
  opts: {
    path: string;
    loaded: State;
    empty?: State;
    /** What a signed-out visitor sees; default the "Log in to …" prompt. */
    signedOut?: (page: Page) => Promise<void>;
    /** Whether the failed-read state shows an error (default true). A page that reads
     *  nothing on load sets this false. */
    failed?: boolean;
  }
) {
  test.describe(name, () => {
    test.describe('signed out', () => {
      test.use({ signedIn: false });
      test('says how to get in', async ({ page }) => {
        await page.goto(opts.path);
        if (opts.signedOut) await opts.signedOut(page);
        else await expect(page.getByText(/^Log in to /)).toBeVisible();
        await expectFitsViewport(page);
      });
    });

    test('loaded: shows its content, accessibly, within the screen', async ({ page, api }, info) => {
      opts.loaded.setup?.(api);
      await page.goto(opts.path);
      await opts.loaded.ready(page);
      await expectFitsViewport(page);
      await expectAccessible(page);
      if (info.project.use.isMobile) await expectTapTargets(page);
    });

    if (opts.failed !== false)
      test('a failed read says so', async ({ page, api }) => {
        opts.loaded.setup?.(api);
        // Everything but who the caller is fails, so the page itself must report it.
        api.failAll(503, 'Service Unavailable', /^\/api\/v1\/(?!auth\/whoami)/);
        await page.goto(opts.path);
        await expect(page.getByRole('alert').first()).toBeVisible();
      });

    if (opts.empty) {
      const empty = opts.empty;
      test('empty: says there is nothing yet', async ({ page, api }) => {
        empty.setup?.(api);
        await page.goto(opts.path);
        await empty.ready(page);
        await expectFitsViewport(page);
      });
    }
  });
}
