// Pyodide (~30 MB from cdn.jsdelivr.net) served to the browser from a cache on disk: the
// first run fetches each file once from Node, later runs need no network.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { Page } from '@playwright/test';

const CACHE = join(import.meta.dirname, '../.cache/pyodide');

export async function cachePyodide(page: Page) {
  mkdirSync(CACHE, { recursive: true });
  await page.context().route('**/cdn.jsdelivr.net/pyodide/**', async (route) => {
    const url = route.request().url();
    const file = join(CACHE, createHash('sha256').update(url).digest('hex'));
    if (!existsSync(file)) {
      const res = await fetch(url);
      if (!res.ok) return route.fulfill({ status: res.status });
      writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      writeFileSync(`${file}.type`, res.headers.get('content-type') ?? 'application/octet-stream');
    }
    await route.fulfill({
      body: readFileSync(file),
      headers: { 'content-type': readFileSync(`${file}.type`, 'utf8'), 'access-control-allow-origin': '*' }
    });
  });
}
