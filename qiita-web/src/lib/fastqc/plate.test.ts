import { describe, expect, it } from "vitest";
import { byWell, parseWell, plateFormat, reprepRows, reprepTsv, streaks, verdictOf } from "./plate";
import { buildRows, nameOf, placeOf, type PoolSample } from "./report";

const sample = (o: Partial<PoolSample> & { item: string }): PoolSample => ({
  blank: false,
  reads: 10_000,
  passingQc: 9_000,
  report: null,
  ...o,
});

describe("wells", () => {
  it("parses a well, zero-padded or not, and refuses what isn't one", () => {
    expect(parseWell("C14")).toEqual({ row: 2, col: 14 });
    expect(parseWell("a01")).toEqual({ row: 0, col: 1 });
    expect(parseWell("Q1")).toBeNull();
    expect(parseWell("A25")).toBeNull();
    expect(parseWell(null)).toBeNull();
  });

  it("orders row-major, unparseable last", () => {
    expect(["B1", "x", "A12", "A2"].sort(byWell)).toEqual(["A2", "A12", "B1", "x"]);
  });

  it("is a 384-well plate once a well is past H or 12", () => {
    expect(plateFormat(["A1", "H12"])).toBe(96);
    expect(plateFormat(["A1", "I1"])).toBe(384);
    expect(plateFormat(["A13"])).toBe(384);
  });
});

describe("verdictOf", () => {
  it("takes the depth problem, else nothing to judge", () => {
    const rows = buildRows(
      [
        sample({ item: "a", reads: 0, passingQc: 0 }),
        sample({ item: "b", reads: 100 }),
        sample({ item: "c" }),
        sample({ item: "d", reads: null, passingQc: null }),
        sample({ item: "e" }),
      ],
      "both",
      null,
    );
    const by = Object.fromEntries(rows.map((r) => [r.item, verdictOf(r)]));
    expect(by).toEqual({ a: "fail", b: "warn", c: "pass", d: null, e: "pass" });
  });
});

describe("streaks", () => {
  const plate = (bad: (row: number, col: number) => boolean) =>
    Array.from({ length: 16 * 24 }, (_, i) => {
      const row = Math.floor(i / 24), col = (i % 24) + 1;
      return { well: `${"ABCDEFGHIJKLMNOP"[row]}${col}`, blank: false, sev: bad(row, col) ? ("fail" as const) : ("pass" as const) };
    });

  it("names a column that failed together", () => {
    expect(streaks(plate((_, c) => c === 14))).toEqual([{ label: "Column 14", flagged: 16, of: 16 }]);
  });

  it("names nothing on a plate that failed everywhere", () => {
    expect(streaks(plate((r) => r % 2 === 0 || r === 3))).toEqual([]);
  });

  it("leaves blanks out", () => {
    const wells = plate(() => false).map((w) => (w.well.endsWith("24") ? { ...w, blank: true, sev: "fail" as const } : w));
    expect(streaks(wells)).toEqual([]);
  });
});

describe("re-prep", () => {
  const rows = buildRows(
    [
      sample({ item: "1", plate: "P_2", well: "A1", tube: "T1", reads: 0, passingQc: 0 }),
      sample({ item: "2", plate: "P_10", well: "B3", tube: "T2", reads: 50 }),
      sample({ item: "3", plate: "P_2", well: "A12", tube: "T3", reads: 80, passingQc: 0 }),
      sample({ item: "4", plate: "P_2", well: "A2", tube: "T4", reads: 90 }),
      sample({ item: "5", plate: "P_2", well: "H12", tube: "T5", blank: true, reads: 9000 }),
      ...Array.from({ length: 6 }, (_, i) => sample({ item: `ok${i}`, plate: "P_2", well: `C${i + 1}` })),
    ],
    "both",
    null,
  );

  it("takes the depth failures, not a high blank, by plate then well", () => {
    expect(reprepRows(rows).map((r) => r.item)).toEqual(["1", "4", "3", "2"]);
  });

  it("writes the bench's TSV", () => {
    expect(reprepTsv(rows)).toBe(
      "input_plate\tinput_well\ttube_barcode\treason\n" +
        "P_2\tA1\tT1\tNo reads\n" +
        "P_2\tA2\tT4\tLow\n" +
        "P_2\tA12\tT3\tNone pass QC\n" +
        "P_10\tB3\tT2\tLow\n",
    );
  });
});

describe("names", () => {
  it("puts the tube first, then the plate and well", () => {
    expect(nameOf({ item: "s1", tube: "0363", plate: "P1", well: "A1" })).toBe("0363 · P1 · A1");
    expect(nameOf({ item: "s1", plate: "P1", well: null })).toBe("s1 · P1");
    expect(nameOf({ item: "s1" })).toBe("s1");
    expect(placeOf({ plate: null, well: "A1" })).toBeNull();
  });
});
