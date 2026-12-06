import { describe, expect, it } from "vitest";
import {
  buildRows,
  combine,
  depthOf,
  depthSummary,
  firstLook,
  gcCall,
  gcFit,
  gcVsPool,
  glance,
  isBlank,
  lengthCall,
  lengthSlots,
  mergeCalls,
  parseHistogram,
  parseReport,
  poolGcRefs,
  qualityCall,
  qualityMode,
  sampleMedian,
  worse,
  type MateQc,
  type PoolSample,
} from "./report";

/** A normal-ish GC histogram centred on `mu`, `n` reads. */
const bell = (mu: number, sd: number, n: number) => {
  const out: Record<string, number> = {};
  for (let x = 0; x <= 100; x++) {
    const c = Math.round(
      (n * Math.exp(-((x - mu) ** 2) / (2 * sd * sd))) /
        (sd * Math.sqrt(2 * Math.PI)),
    );
    if (c) out[x] = c;
  }
  return out;
};

const mateJson = (o: Record<string, unknown> = {}) => ({
  reads: 1000,
  total_bases: 151_000,
  mean_quality: 35.1,
  gc_content: 0.52,
  n_content: 0.001,
  min_length: 151,
  max_length: 151,
  mean_length: 151,
  quality_histogram: { "34": 100, "35": 600, "36": 300 },
  gc_histogram: bell(52, 5, 1000),
  length_histogram: { "151": 1000 },
  ...o,
});
const reportJson = (r1: unknown = mateJson(), r2: unknown = mateJson()) => ({
  point: "raw",
  layout: r2 ? "paired" : "single",
  read_pairs: 1000,
  mates: { r1, r2 },
});
const mate = (o: Record<string, unknown> = {}, which: 1 | 2 = 1): MateQc => {
  const r = parseReport(reportJson(mateJson(o), mateJson(o)));
  return (which === 1 ? r.r1 : r.r2)!;
};

describe("parseHistogram", () => {
  it("reads string buckets as ascending numbers", () => {
    expect(parseHistogram({ "36": 2, "4": 1, "151": 7 }, "h")).toEqual([
      [4, 1],
      [36, 2],
      [151, 7],
    ]);
  });
  it("names a bucket that is not a whole number", () => {
    expect(() => parseHistogram({ x: 1 }, "r1.gc_histogram")).toThrow(
      'r1.gc_histogram: bucket "x"',
    );
  });
  it("names a count that is not a count", () => {
    expect(() => parseHistogram({ "3": -1 }, "h")).toThrow(
      "h[3]: expected a count",
    );
  });
});

describe("parseReport", () => {
  it("reads a paired report", () => {
    const r = parseReport(reportJson());
    expect(r.layout).toBe("paired");
    expect(r.r1?.mate).toBe(1);
    expect(r.r2?.mate).toBe(2);
    expect(r.r1?.quality[0]).toEqual([34, 100]);
  });
  it("reads an empty sample as no mates", () => {
    const r = parseReport({
      point: "raw",
      layout: "single",
      read_pairs: 0,
      mates: { r1: null, r2: null },
    });
    expect(r.r1).toBeNull();
    expect(r.readPairs).toBe(0);
  });
  it("keeps a missing mean quality (FASTA) as null", () => {
    expect(
      parseReport(reportJson(mateJson({ mean_quality: null }), null)).r1
        ?.meanQuality,
    ).toBeNull();
  });
  it("throws on a document of another shape, naming the field", () => {
    expect(() =>
      parseReport({
        point: "raw",
        layout: "paired",
        read_pairs: 1,
        mates: { r1: { reads: "x" } },
      }),
    ).toThrow("r1.reads");
    expect(() => parseReport({ point: "neither" })).toThrow("point");
    expect(() => parseReport(null)).toThrow();
  });
});

describe("per sequence quality", () => {
  it("takes the lowest of tied modes, as FastQC does", () => {
    expect(
      qualityMode([
        [20, 5],
        [30, 5],
      ]),
    ).toBe(20);
    expect(qualityMode([])).toBeNull();
  });
  it("passes above Q27, warns at Q27 and below, fails at Q20 and below", () => {
    expect(qualityCall(mate({ quality_histogram: { "28": 10 } }))).toEqual({
      sev: "pass",
    });
    expect(qualityCall(mate({ quality_histogram: { "27": 10 } }))).toEqual({
      sev: "warn",
    });
    expect(qualityCall(mate({ quality_histogram: { "21": 10 } }))).toEqual({
      sev: "warn",
    });
    expect(
      qualityCall(mate({ quality_histogram: { "20": 10, "36": 2 } })),
    ).toEqual({ sev: "fail" });
  });
  it("has no call without qualities", () => {
    expect(qualityCall(mate({ quality_histogram: {} }))).toBeNull();
  });
});

describe("per sequence GC", () => {
  it("fits a normal to a normal, with little deviation", () => {
    const fit = gcFit(parseHistogram(bell(50, 6, 10_000), "h"))!;
    expect(fit.mode).toBeCloseTo(50, 0);
    expect(fit.sd).toBeCloseTo(6, 0);
    expect(fit.deviation).toBeLessThan(3);
    expect(fit.theoretical.reduce((a, b) => a + b, 0)).toBeCloseTo(10_000, -2);
  });
  it("averages a flat top into the mode", () => {
    // 48–52 all within 10% of the peak.
    const fit = gcFit([
      [47, 10],
      [48, 99],
      [49, 100],
      [50, 100],
      [51, 100],
      [52, 95],
      [53, 10],
    ])!;
    expect(fit.mode).toBe(50);
  });
  it("passes a normal, warns past 15% off, fails past 30%", () => {
    expect(gcCall(mate({ gc_histogram: bell(50, 6, 10_000) }), null)).toEqual({
      sev: "pass",
    });
    // Two peaks: far from one normal.
    const two = Object.fromEntries(
      Object.entries(bell(35, 3, 5000)).concat(
        Object.entries(bell(65, 3, 5000)),
      ),
    );
    expect(gcCall(mate({ gc_histogram: two }), null)?.sev).toBe("fail");
  });
});

describe("per sequence GC against an amplicon pool", () => {
  // Amplicon samples: a few spikes each, between 50% and 56%, none fitting a normal.
  const spiky = (peaks: [number, number][]) =>
    Object.fromEntries(peaks.map(([g, c]) => [String(g), c]));
  const amp = [
    spiky([[50, 300], [53, 500], [56, 200]]),
    spiky([[51, 700], [55, 300]]),
    spiky([[52, 400], [54, 400], [56, 200]]),
    spiky([[50, 100], [53, 900]]),
  ];
  const sample = (gc: Record<string, number>, blank = false) => ({
    blank,
    report: parseReport(
      reportJson(mateJson({ gc_histogram: gc }), mateJson({ gc_histogram: gc })),
    ),
  });
  // Half the reads at 40% and half at 64%: a mixed well.
  const mixed = { ...bell(40, 3, 500), ...bell(64, 3, 500) };
  const pool = [
    ...amp.map((g) => sample(g)),
    sample(mixed),
    sample(bell(50, 7, 1000), true),
  ];
  const refs = poolGcRefs(pool);

  it("takes the range from the samples' median percentiles, ignoring the odd one and blanks", () => {
    expect(refs[1]).toMatchObject({ lo: 48, hi: 58 });
    expect(refs[2]).toMatchObject({ lo: 48, hi: 58 });
    // The profile is each sample's share, averaged: it sums to one.
    expect(refs[1]!.profile.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
  });
  it("passes spiky amplicon samples that FastQC's normal fails", () => {
    for (const g of amp) {
      expect(gcCall(mate({ gc_histogram: g }), null)?.sev).toBe("fail");
      expect(gcCall(mate({ gc_histogram: g }), refs)).toEqual({ sev: "pass" });
    }
  });
  it("fails a mixed well, warns past 15% of reads outside, fails past 30%", () => {
    expect(gcCall(mate({ gc_histogram: mixed }), refs)?.sev).toBe("fail");
    const some = { "53": 800, "70": 200 };
    expect(gcVsPool(parseHistogram(some, "h"), refs[1]!)?.deviation).toBe(20);
    expect(gcCall(mate({ gc_histogram: some }), refs)?.sev).toBe("warn");
  });
  it("scales the pool's profile to the sample's reads", () => {
    const v = gcVsPool(parseHistogram({ "53": 2000 }, "h"), refs[1]!)!;
    expect(v.reference.reduce((a, b) => a + b, 0)).toBeCloseTo(2000);
    expect(v.deviation).toBe(0);
  });
  it("expects a blank to differ, so it doesn't count", () => {
    expect(gcCall(mate({ gc_histogram: mixed }), refs, true)).toEqual({
      sev: "fail",
      expected: true,
    });
  });
  it("has no reference without a sample with reads", () => {
    expect(poolGcRefs([sample(bell(50, 7, 1000), true)])).toEqual({});
    expect(gcCall(mate({ gc_histogram: amp[0] }), {})).toBeNull();
  });
});

describe("per sequence GC, edge cases", () => {
  it("fits every read at one GC as a spike, with no deviation", () => {
    expect(gcFit([[55, 1000]])).toMatchObject({
      mode: 55,
      sd: 0,
      deviation: 0,
    });
  });
  it("has no fit over no reads", () => expect(gcFit([])).toBeNull());
});

describe("sequence length", () => {
  it("passes one length, warns on several, fails on an empty read", () => {
    expect(lengthCall(mate({ length_histogram: { "151": 9 } }))).toEqual({
      sev: "pass",
    });
    expect(
      lengthCall(mate({ length_histogram: { "35": 1, "151": 9 } })),
    ).toEqual({ sev: "warn" });
    expect(
      lengthCall(mate({ length_histogram: { "0": 1, "151": 9 } })),
    ).toEqual({ sev: "fail" });
  });
});

describe("length slots", () => {
  it("gives one slot per length with a margin each side", () => {
    expect(
      lengthSlots([
        [150, 2],
        [151, 8],
      ]),
    ).toEqual([
      { lo: 149, hi: 149, count: 0 },
      { lo: 150, hi: 150, count: 2 },
      { lo: 151, hi: 151, count: 8 },
      { lo: 152, hi: 152, count: 0 },
    ]);
  });
  it("groups a long-read spread into round widths", () => {
    const s = lengthSlots([
      [1000, 1],
      [15_000, 3],
      [15_020, 1],
    ]);
    expect(s.length).toBeLessThanOrEqual(120);
    expect(s[0].lo % (s[0].hi - s[0].lo + 1)).toBe(0);
    expect(s.reduce((a, x) => a + x.count, 0)).toBe(5);
  });
  it("is empty with no reads", () => expect(lengthSlots([])).toEqual([]));
});

describe("R1+R2", () => {
  it("takes the worse mate, R1 on a tie", () => {
    expect(worse({ sev: "warn", mate: 1 }, { sev: "fail", mate: 2 })).toEqual({
      sev: "fail",
      mate: 2,
    });
    expect(
      worse({ sev: "warn", mate: 1 }, { sev: "warn", mate: 2 })?.mate,
    ).toBe(1);
    expect(worse(null, { sev: "pass", mate: 2 })?.mate).toBe(2);
  });
  it("ranks an expected fail below a real warn", () => {
    expect(
      worse({ sev: "fail", expected: true, mate: 1 }, { sev: "warn", mate: 2 })
        ?.mate,
    ).toBe(2);
  });
  it("merges each module over the mates", () => {
    const r1 = mate({ quality_histogram: { "36": 10 } }, 1);
    const r2 = mate({ quality_histogram: { "24": 10 } }, 2);
    const cells = mergeCalls([r1, r2], null);
    expect(cells.psq).toEqual({ sev: "warn", mate: 2 });
    expect(cells.basic).toEqual({ sev: "pass", mate: 1 });
  });
  it("weights GC and quality by bases", () => {
    const a = mate({ total_bases: 300, gc_content: 0.5, mean_quality: 36 }, 1);
    const b = mate({ total_bases: 100, gc_content: 0.3, mean_quality: 20 }, 2);
    expect(combine([a, b])).toEqual({ gc: 0.45, meanQuality: 32 });
    expect(combine([])).toEqual({ gc: null, meanQuality: null });
  });
});

describe("ranking a pool", () => {
  const s = (
    item: string,
    rep: unknown,
    o: Partial<PoolSample> = {},
  ): PoolSample => {
    const report = rep ? parseReport(rep) : null;
    return {
      item,
      blank: false,
      reads: report?.readPairs ?? null,
      report,
      ...o,
    };
  };
  const good = reportJson();
  const lowQ = reportJson(mateJson({ quality_histogram: { "18": 10 } }));
  const r2Bad = reportJson(
    mateJson(),
    mateJson({ quality_histogram: { "25": 10 } }),
  );
  const empty = {
    point: "raw",
    layout: "single",
    read_pairs: 0,
    mates: { r1: null, r2: null },
  };
  const pool = [
    s("1", good),
    s("2", lowQ),
    s("3", null),
    s("4", empty),
    s("5", r2Bad),
    s("6", good, { reads: 50 }),
    s("7", good, { passingQc: 0 }),
    s("B", good, { blank: true, reads: 400 }),
  ];

  it("puts depth problems first, then the worst calls, and no report last", () => {
    expect(buildRows(pool, "both", null).map((r) => [r.item, r.depth])).toEqual(
      [
        ["4", "none"],
        ["7", "nopass"],
        ["6", "low"],
        ["B", "blank"],
        ["2", null],
        ["5", null],
        ["1", null],
        ["3", null],
      ],
    );
  });
  it("flags what needs a look: a depth problem or a warn or fail", () => {
    expect(
      buildRows(pool, "both", null)
        .filter((r) => r.look)
        .map((r) => r.item),
    ).toEqual(["4", "7", "6", "B", "2", "5"]);
  });
  it("ranks by the mates shown", () => {
    expect(
      buildRows(pool, "r1", null).find((r) => r.item === "5")?.cells?.psq?.sev,
    ).toBe("pass");
    expect(
      buildRows(pool, "r2", null).find((r) => r.item === "5")?.cells?.psq?.sev,
    ).toBe("warn");
  });
  it("opens a report on its worst call", () => {
    expect(firstLook(parseReport(r2Bad), "both", null)).toEqual({
      mate: 2,
      mod: "psq",
    });
    expect(firstLook(parseReport(good), "both", null)).toEqual({
      mate: 1,
      mod: "basic",
    });
  });
});

describe("blanks", () => {
  it("reads a control by its host-filter resolution or BLANK in the item id", () => {
    expect(
      isBlank({
        sequenced_pool_item_id: "7",
        host_filter: { outcome: "control" },
      }),
    ).toBe(true);
    expect(
      isBlank({ sequenced_pool_item_id: "BLANK_1_E12_S5", host_filter: null }),
    ).toBe(true);
    expect(
      isBlank({
        sequenced_pool_item_id: "15663.blank.3",
        host_filter: { outcome: "pass_through" },
      }),
    ).toBe(true);
    expect(isBlank({ sequenced_pool_item_id: "Sblanket1" })).toBe(false);
    expect(
      isBlank({
        sequenced_pool_item_id: "12",
        host_filter: { outcome: "filter" },
      }),
    ).toBe(false);
  });
});

describe("depth", () => {
  const pool = [
    { blank: false, reads: 1000 },
    { blank: false, reads: 2000 },
    { blank: false, reads: 50 },
    { blank: false, reads: 0 },
    { blank: false, reads: 3000, passingQc: 0 },
    { blank: false, reads: null },
    { blank: true, reads: 20 },
    { blank: true, reads: 900 },
  ];
  it("calls no reads, none passing QC, low against the median, and a high blank", () => {
    const med = sampleMedian(pool);
    expect(med).toBe(1000);
    expect(pool.map((s) => depthOf(s, med))).toEqual([
      null,
      null,
      "low",
      "none",
      "nopass",
      null,
      null,
      "blank",
    ]);
  });
  it("sums a pool's problems, worst first, or says OK, or that nothing is counted", () => {
    expect(depthSummary(pool)).toBe(
      "1 no reads · 1 none pass QC · 1 low · 1 high blank",
    );
    expect(depthSummary(pool.slice(0, 2))).toBe("OK");
    expect(depthSummary([{ blank: false, reads: null }])).toBe("No counts yet");
  });
  it("puts the pool in one line", () => {
    expect(glance(pool)).toEqual({
      samples: 5,
      blanks: 2,
      median: 1000,
      blankShare: 0.46,
      uncounted: 1,
    });
  });
  it("has no median or share without samples", () => {
    expect(glance([{ blank: true, reads: 5 }])).toMatchObject({
      samples: 0,
      median: null,
      blankShare: null,
    });
    expect(depthOf({ blank: true, reads: 5 }, null)).toBeNull();
  });
});
