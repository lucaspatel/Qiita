// A feature table as a BIOM 2.1 file (HDF5), written in the browser: what
// `qiita feature-table select --format biom` writes through miint, built here from the
// parsed stream. The table only: sequences and lineage stay in their own files, as the
// CLI's bundle keeps them.
//
// The layout is the BIOM 2.1 spec's (https://biom-format.org/documentation/format_versions/biom-2.1.html):
// root attributes, then `observation/` and `sample/`, each with `ids` and the matrix in
// compressed form, by its own axis (CSR under `observation`, CSC under `sample`).
import type * as H5 from "h5wasm";
import type { FeatureTable } from "./featureTable";

// The parts used here; h5wasm/node exports the same `File` without `FS`.
type H5Module = Pick<typeof H5, "File"> & Partial<Pick<typeof H5, "FS">>;

/** The same nonzero cells, grouped by `outer` (one row per outer code), each row's
 *  entries in `inner` order: `indptr` has `nOuter + 1` offsets into `indices`/`data`. */
function compressed(
  outer: Int32Array,
  inner: Int32Array,
  values: Float64Array,
  nOuter: number,
) {
  const order = Array.from(values.keys()).sort(
    (a, b) => outer[a] - outer[b] || inner[a] - inner[b],
  );
  const indptr = new Int32Array(nOuter + 1);
  for (const i of order) indptr[outer[i] + 1]++;
  for (let k = 0; k < nOuter; k++) indptr[k + 1] += indptr[k];
  return {
    indptr,
    indices: Int32Array.from(order, (i) => inner[i]),
    data: Float64Array.from(order, (i) => values[i]),
  };
}

function axis(
  file: H5.File,
  name: string,
  ids: string[],
  m: ReturnType<typeof compressed>,
) {
  const g = file.create_group(name);
  g.create_dataset({ name: "ids", data: ids });
  g.create_group("metadata");
  g.create_group("group-metadata");
  const matrix = g.create_group("matrix");
  matrix.create_dataset({ name: "data", data: m.data });
  matrix.create_dataset({ name: "indices", data: m.indices });
  matrix.create_dataset({ name: "indptr", data: m.indptr });
}

/** Where the HDF5 library writes the file, and how its bytes are read back: h5wasm's
 *  in-memory filesystem in the browser, a temporary file under Node. */
export type BiomScratch = {
  path: string;
  read: (path: string) => Uint8Array;
  remove: (path: string) => void;
};

const inMemory = (h5: H5Module): BiomScratch => ({
  path: `/${crypto.randomUUID()}.biom`,
  read: (path) => h5.FS!.readFile(path),
  remove: (path) => h5.FS!.unlink(path),
});

/** `table` as BIOM 2.1 bytes; `h5` is h5wasm, already `ready`. */
export function toBiom(
  h5: H5Module,
  table: FeatureTable,
  { id, generatedBy }: { id: string; generatedBy: string },
  scratch: BiomScratch = inMemory(h5),
): Uint8Array {
  const file = new h5.File(scratch.path, "w");
  try {
    const nObs = table.features.length;
    const nSamples = table.samples.length;
    file.create_attribute("id", id);
    file.create_attribute("type", "OTU table");
    file.create_attribute("format-url", "http://biom-format.org");
    file.create_attribute("format-version", new Int32Array([2, 1]));
    file.create_attribute("generated-by", generatedBy);
    file.create_attribute("creation-date", new Date().toISOString());
    file.create_attribute("shape", new Int32Array([nObs, nSamples]));
    file.create_attribute("nnz", new Int32Array([table.c.length]), []);
    axis(
      file,
      "observation",
      table.features,
      compressed(table.f, table.s, table.c, nObs),
    );
    axis(
      file,
      "sample",
      table.samples,
      compressed(table.s, table.f, table.c, nSamples),
    );
  } finally {
    file.close();
  }
  try {
    return scratch.read(scratch.path);
  } finally {
    scratch.remove(scratch.path);
  }
}

/** Save `table` as `<name>.biom`; loads h5wasm on first use. */
export async function downloadBiom(table: FeatureTable, name: string) {
  const h5 = await import("h5wasm");
  await h5.ready;
  const bytes = toBiom(h5, table, { id: name, generatedBy: "qiita-web" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([bytes.slice().buffer as ArrayBuffer], {
      type: "application/x-hdf5",
    }),
  );
  a.download = `${name}.biom`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 0);
}
