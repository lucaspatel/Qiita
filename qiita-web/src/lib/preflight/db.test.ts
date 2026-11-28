import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

// In the browser this is a URL the bundler serves; in node sql.js reads the file.
vi.mock('sql.js/dist/sql-wasm.wasm?url', () => {
  const sqlJs = createRequire(import.meta.url).resolve('sql.js');
  return { default: join(dirname(sqlJs), 'sql-wasm.wasm') };
});

import initSqlJs from 'sql.js';
import { allRelations, changes, columns, exportBytes, foreignKeys, objectSql, openPreflight, run, schemaVersion, tables, viewNames } from './db';

/** A small preflight-shaped database, as bytes, the way a .db file arrives. */
async function fixture(): Promise<Uint8Array> {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run(`
    PRAGMA user_version = 3;
    CREATE TABLE pool (pool_id INTEGER PRIMARY KEY, name TEXT NOT NULL DEFAULT 'p');
    CREATE TABLE "sample's" (id INTEGER PRIMARY KEY, pool_id INTEGER REFERENCES pool(pool_id), name TEXT);
    CREATE VIEW sample_names AS SELECT name FROM "sample's";
    INSERT INTO pool (pool_id, name) VALUES (1, 'P1');
    INSERT INTO "sample's" (pool_id, name) VALUES (1, 'a'), (1, 'b');
  `);
  const bytes = db.export();
  db.close();
  return bytes;
}

describe('a preflight opened in the browser', () => {
  it('reads its schema version, and its tables with row counts in name order, views left out', async () => {
    const db = await openPreflight(await fixture());
    expect(schemaVersion(db)).toBe(3);
    expect(tables(db)).toEqual([
      { name: 'pool', rows: 1 },
      { name: "sample's", rows: 2 }
    ]);
    expect(viewNames(db)).toEqual(['sample_names']);
  });

  it('describes columns and the foreign keys between tables', async () => {
    const db = await openPreflight(await fixture());
    expect(columns(db, 'pool')).toEqual([
      { name: 'pool_id', type: 'INTEGER', notnull: false, dflt: null, pk: true },
      { name: 'name', type: 'TEXT', notnull: true, dflt: "'p'", pk: false }
    ]);
    expect(foreignKeys(db, "sample's")).toEqual([{ from: 'pool_id', table: 'pool', to: 'pool_id' }]);
    expect(allRelations(db)).toEqual([{ from: "sample's", fromCol: 'pool_id', to: 'pool', toCol: 'pool_id' }]);
  });

  it('gives back the stored CREATE statement, for a name with a quote in it too', async () => {
    const db = await openPreflight(await fixture());
    expect(objectSql(db, "sample's")).toMatch(/^CREATE TABLE "sample's"/);
    expect(objectSql(db, 'no such')).toBe('');
  });

  it('runs a query, and an edit reports the rows it changed', async () => {
    const db = await openPreflight(await fixture());
    expect(run(db, `SELECT name FROM "sample's" ORDER BY name`)).toEqual({ columns: ['name'], rows: [['a'], ['b']] });
    expect(run(db, `UPDATE "sample's" SET name = 'z' WHERE name = 'a'`)).toEqual({ columns: [], rows: [] });
    expect(changes(db)).toBe(1);
  });

  it('an edited database survives export and re-opening', async () => {
    const db = await openPreflight(await fixture());
    run(db, `INSERT INTO pool (pool_id, name) VALUES (2, '=P2')`);
    const again = await openPreflight(exportBytes(db));
    expect(run(again, 'SELECT name FROM pool ORDER BY pool_id').rows).toEqual([['P1'], ['=P2']]);
    expect(schemaVersion(again)).toBe(3);
  });

  it('reads a table whose name holds a double quote', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    raw.run('CREATE TABLE "odd""name" (x INTEGER PRIMARY KEY); INSERT INTO "odd""name" VALUES (1);');
    const db = await openPreflight(raw.export());
    expect(tables(db)).toEqual([{ name: 'odd"name', rows: 1 }]);
    expect(columns(db, 'odd"name').map((c) => c.name)).toEqual(['x']);
    expect(foreignKeys(db, 'odd"name')).toEqual([]);
  });

  it('a database with no version stamp reads as version 0', async () => {
    const SQL = await initSqlJs();
    const db = await openPreflight(new SQL.Database().export());
    expect(schemaVersion(db)).toBe(0);
    expect(tables(db)).toEqual([]);
  });
});
