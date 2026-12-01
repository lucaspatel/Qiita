// A feature table as a BIOM 2.1 file, written by miint's `COPY … (FORMAT BIOM)`:
// the same writer `qiita feature-table select --format biom` runs natively.
import { makeVector, Table, tableToIPC, Utf8, vectorFromArray } from 'apache-arrow';
import type { FeatureTable } from '$lib/featureTable';
import { miint, scratchName } from './engine';

const sqlString = (s: string) => `'${s.replaceAll("'", "''")}'`;

/** `table` as BIOM 2.1 bytes. */
export async function writeBiom(table: FeatureTable, { id, generatedBy }: { id: string; generatedBy: string }) {
  const { db, conn } = await miint();
  const rows = new Table({
    feature_id: vectorFromArray(Array.from(table.f, (f) => table.features[f]), new Utf8()),
    sample_id: vectorFromArray(Array.from(table.s, (s) => table.samples[s]), new Utf8()),
    value: makeVector(table.c)
  });
  const name = scratchName('ft');
  const out = `${name}.biom`;
  await conn.insertArrowFromIPCStream(tableToIPC(rows, 'stream'), { name });
  try {
    await conn.query(
      `COPY ${name} TO ${sqlString(out)} (FORMAT BIOM, ID ${sqlString(id)}, GENERATED_BY ${sqlString(generatedBy)})`
    );
    return await db.copyFileToBuffer(out);
  } finally {
    await conn.query(`DROP TABLE IF EXISTS ${name}`);
    await db.dropFile(out).catch(() => {});
  }
}

/** Save `table` as `<name>.biom`. */
export async function downloadBiom(table: FeatureTable, name: string) {
  const bytes = await writeBiom(table, { id: name, generatedBy: 'qiita-web' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type: 'application/x-hdf5' }));
  a.download = `${name}.biom`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 0);
}
