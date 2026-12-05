// duckdb-miint in the browser: DuckDB-Wasm with the miint extension loaded, booted
// once on first use and shared by every caller. Operations that miint already
// implements (and the CLI and server run natively) go through here rather than
// being rewritten in TypeScript.
import * as duckdb from '@duckdb/duckdb-wasm';
import wasmUrl from '@duckdb/duckdb-wasm/dist/duckdb-base.wasm?url';
import workerUrl from '@duckdb/duckdb-wasm/dist/duckdb-browser-base.worker.js?url';

// The runtime and the extension are an ABI-matched pair: miint is built for one
// DuckDB version, and duckdb-wasm 1.33.1-dev110..dev119 embed DuckDB v2.0.0 (the
// version is pinned in package.json). The extension is not signed. A path (a local
// build served from static/) is resolved against the page.
export const MIINT_EXTENSION_URL =
  (import.meta.env.VITE_MIINT_EXTENSION_URL as string | undefined) ??
  'https://ftp.microbio.me/pub/miint/tagged/v2.0.0/wasm_eh/miint.duckdb_extension.wasm';

export type Miint = { db: duckdb.AsyncDuckDB; conn: duckdb.AsyncDuckDBConnection };

let booting: Promise<Miint> | null = null;

async function boot(): Promise<Miint> {
  const db = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING), new Worker(workerUrl));
  await db.instantiate(wasmUrl);
  await db.open({ allowUnsignedExtensions: true });
  const conn = await db.connect();
  await conn.query(`LOAD '${new URL(MIINT_EXTENSION_URL, location.href).href}'`);
  return { db, conn };
}

/** The shared engine; the first call downloads DuckDB (34 MB) and miint (14-17 MB),
 *  which the browser then caches. */
export function miint(): Promise<Miint> {
  booting ??= boot().catch((e) => {
    booting = null;
    throw e;
  });
  return booting;
}

/** A name for a file or table that no concurrent call will also use. */
// getRandomValues, not randomUUID: randomUUID exists only in a secure context, and
// a dev server reached over plain http on a LAN address is not one.
export const scratchName = (stem: string) =>
  `${stem}_${Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
