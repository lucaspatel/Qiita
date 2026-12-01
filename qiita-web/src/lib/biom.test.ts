import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import h5wasm, { type Dataset } from "h5wasm/node";
import { beforeAll, describe, expect, it } from "vitest";
import { toBiom } from "./biom";
import { parseFeatureTable } from "./featureTable";
import { featureTableAnswer } from "./featureTable.fixture";

const dir = mkdtempSync(join(tmpdir(), "biom-"));
const scratch = {
  path: join(dir, "table.biom"),
  read: (p: string) => new Uint8Array(readFileSync(p)),
  remove: (p: string) => rmSync(p),
};

beforeAll(async () => {
  await h5wasm.ready;
});

// QM3 has no observation; QF2 is seen by two samples.
const table = () =>
  parseFeatureTable(
    featureTableAnswer(
      {
        samples: [
          { export_id: "QM1", biosample: "QB1" },
          { export_id: "QM2", biosample: "QB2" },
          { export_id: "QM3", biosample: "QB3" },
        ],
      },
      [
        {
          sample: "QM2",
          feature: "QF2",
          value: 9,
          sequence: "TTGA",
          md5: "m2",
        },
        {
          sample: "QM1",
          feature: "QF1",
          value: 5,
          sequence: "ACGT",
          md5: "m1",
        },
        {
          sample: "QM1",
          feature: "QF2",
          value: 3,
          sequence: "TTGA",
          md5: "m2",
        },
      ],
    ),
  );

describe("toBiom", () => {
  it("writes BIOM 2.1: ids on both axes and the matrix by each axis", () => {
    const bytes = toBiom(
      h5wasm,
      table(),
      { id: "QS1", generatedBy: "qiita-web test" },
      scratch,
    );
    const path = join(dir, "read-back.biom");
    writeFileSync(path, bytes);
    const f = new h5wasm.File(path, "r");
    const read = (p: string) => (f.get(p) as Dataset).value;
    try {
      expect(f.attrs["format-version"].value).toEqual(new Int32Array([2, 1]));
      expect(f.attrs["shape"].value).toEqual(new Int32Array([2, 3]));
      expect(Number(f.attrs["nnz"].value)).toBe(3);
      expect(read("observation/ids")).toEqual(["QF2", "QF1"]);
      expect(read("sample/ids")).toEqual(["QM1", "QM2", "QM3"]);
      // By observation: QF2 is (QM1 3, QM2 9), QF1 is (QM1 5).
      expect(
        Array.from(read("observation/matrix/indptr") as Int32Array),
      ).toEqual([0, 2, 3]);
      expect(
        Array.from(read("observation/matrix/indices") as Int32Array),
      ).toEqual([0, 1, 0]);
      expect(
        Array.from(read("observation/matrix/data") as Float64Array),
      ).toEqual([3, 9, 5]);
      // By sample: QM1 is (QF2 3, QF1 5), QM2 is (QF2 9), QM3 is empty.
      expect(Array.from(read("sample/matrix/indptr") as Int32Array)).toEqual([
        0, 2, 3, 3,
      ]);
      expect(Array.from(read("sample/matrix/indices") as Int32Array)).toEqual([
        0, 1, 0,
      ]);
      expect(Array.from(read("sample/matrix/data") as Float64Array)).toEqual([
        3, 5, 9,
      ]);
    } finally {
      f.close();
      rmSync(path);
    }
  });
});
