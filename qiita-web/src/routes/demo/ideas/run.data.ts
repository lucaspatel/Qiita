// Fake data for the run-level mockups: one MiSeq i100 run of four pools, each with a
// different story (a dirty blank, a sample-sheet mistake, a clean pool, one still
// processing). Seeded, so every load draws the same thing.

import { COLS_384, ROWS_384 } from "$lib/plate";

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const normal = (r: () => number) =>
  Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());

export const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  if (!s.length) return NaN;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const fmt = (n: number) => n.toLocaleString("en");
export const compactN = (n: number) =>
  Intl.NumberFormat("en", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(n);
export const pct = (f: number, d = 1) => `${(f * 100).toFixed(d)}%`;

/** Categorical, fixed order (validated: adjacent CVD ΔE ≥ 13). Status for state only. */
export const CAT = ["#0d9488", "#7c3aed", "#ea580c", "#2563eb"];
export const STATUS = {
  pass: "#16a34a",
  warn: "#d97706",
  fail: "#dc2626",
  run: "#2563eb",
} as const;
export const INK = {
  axis: "#d1d5db",
  grid: "#f3f4f6",
  mark: "#9ca3af",
  ref: "#374151",
};

export type Sev = "pass" | "warn" | "fail" | "run";

export const RUN = {
  id: "20261128_SH01234_0412_A2KXYZ",
  name: "i100-0412",
  instrument: "MiSeq i100",
  date: "2026-11-28",
  cycles: "2×151",
  /** Off the instrument's InterOp files; Qiita doesn't read these yet. */
  q30: 0.913,
  clusterPf: 0.874,
};

export type Samp = {
  id: string;
  well: string;
  blank: boolean;
  raw: number;
  passing: number;
  /** Fraction of reads left after host filtering (biological / raw). */
  bio: number;
  meanQ: number;
  gc: number;
  why?: string;
};

export type Pool = {
  name: string;
  study: string;
  samples: Samp[];
  /** Per-sample host-masking state, as GET …/completion buckets them. */
  masked: number;
  running: number;
  failed: number;
};

const WELLS = ROWS_384.flatMap((row) =>
  COLS_384.map((col) => ({ well: `${row}${col}`, col })),
);

type Opts = {
  lowCol?: number;
  dirtyBlank?: string;
  missing?: string[];
  dead?: number[];
  host?: number;
};
function makePool(
  code: number,
  size: number,
  seed: number,
  o: Opts = {},
): Samp[] {
  const r = rng(seed);
  let n = 0;
  return Array.from({ length: size }, (_, i) => {
    const { well, col } =
      WELLS[size === 384 ? i : Math.floor(i / 12) * 24 + (i % 12)];
    const blank = size === 384 ? col === 12 || col === 24 : i % 12 === 11;
    let raw = blank
      ? Math.round(Math.exp(6.2 + 0.8 * normal(r)))
      : Math.round(Math.exp(Math.log(52000) + 0.4 * normal(r)));
    let why: string | undefined;
    if (!blank && o.lowCol === col) {
      raw = Math.round(raw * (0.03 + 0.05 * r()));
      why = `Column ${col} low`;
    }
    if (!blank && o.dead?.includes(i)) {
      raw = i % 2 ? 0 : Math.round(60 + r() * 250);
      why = raw ? "Few reads" : "No reads";
    }
    if (!blank && o.missing?.includes(well)) {
      raw = Math.round(r() * 40);
      why = "Barcode not found";
    }
    if (blank && o.dirtyBlank === well) {
      raw = 31840;
      why = "Dirty blank";
    }
    const host = o.host ?? 0.01;
    const bio = blank ? 1 : Math.min(1, Math.max(0.2, 1 - host * (0.5 + r())));
    const lowQ = raw < 2000;
    if (!blank) n++;
    return {
      id: blank
        ? `BLANK.${code}.${well}`
        : `11788.S${String(code % 100) + String(n).padStart(3, "0")}`,
      well,
      blank,
      raw,
      passing: Math.round(raw * (lowQ ? 0.55 + 0.2 * r() : 0.86 + 0.08 * r())),
      bio,
      meanQ: +(lowQ ? 24 + 5 * r() : 34.2 + 1.6 * normal(r) * 0.5).toFixed(1),
      gc: +(lowQ ? 38 + 10 * r() : 52.5 + 1.2 * normal(r)).toFixed(1),
      why,
    };
  });
}

export const POOLS: Pool[] = [
  {
    name: "P25004",
    study: "Infant gut cohort",
    samples: makePool(25004, 384, 11, {
      lowCol: 7,
      dirtyBlank: "H12",
      dead: [77, 211, 340],
    }),
    masked: 384,
    running: 0,
    failed: 0,
  },
  {
    name: "P25005",
    study: "Oral microbiome",
    samples: makePool(25005, 96, 23, {
      missing: ["B6", "B7", "B8", "B9", "B10", "B11"],
      host: 0.18,
    }),
    masked: 90,
    running: 0,
    failed: 6,
  },
  {
    name: "P25006",
    study: "Skin swab pilot",
    samples: makePool(25006, 192, 37, { host: 0.35 }),
    masked: 192,
    running: 0,
    failed: 0,
  },
  {
    name: "P25007",
    study: "Infant gut cohort",
    samples: makePool(25007, 96, 41, { dead: [40] }),
    masked: 54,
    running: 38,
    failed: 4,
  },
];

/** Reads the demux couldn't place: their barcode matched no sample sheet. */
export const UNASSIGNED = 2_610_000;
export const TOTAL_RAW =
  POOLS.reduce((a, p) => a + p.samples.reduce((b, s) => b + s.raw, 0), 0) +
  UNASSIGNED;

/** Top unassigned barcodes, as Golay demux would count them. `hint` is the best guess. */
export const UNKNOWN_BARCODES: {
  seq: string;
  reads: number;
  hint: string;
  sev: Sev;
}[] = [
  {
    seq: "GGAGACAAGGGA",
    reads: 236_410,
    hint: "P25005 B6 (revcomp)",
    sev: "fail",
  },
  {
    seq: "GACATCTGTCCT",
    reads: 228_905,
    hint: "P25005 B7 (revcomp)",
    sev: "fail",
  },
  {
    seq: "ACGTTAGCAGCT",
    reads: 221_377,
    hint: "P25005 B8 (revcomp)",
    sev: "fail",
  },
  {
    seq: "TTGCACCGTCGA",
    reads: 214_090,
    hint: "P25005 B9 (revcomp)",
    sev: "fail",
  },
  {
    seq: "CTAGTCGGAAGC",
    reads: 205_644,
    hint: "P25005 B10 (revcomp)",
    sev: "fail",
  },
  {
    seq: "AGCTCCATACAG",
    reads: 199_012,
    hint: "P25005 B11 (revcomp)",
    sev: "fail",
  },
  {
    seq: "GGGGGGGGGGGG",
    reads: 61_230,
    hint: "No signal (poly-G)",
    sev: "pass",
  },
  {
    seq: "TCCCTTGTCTCA",
    reads: 4_118,
    hint: "1 mismatch from P25004 A3",
    sev: "pass",
  },
  { seq: "CATGCTAGGTTA", reads: 2_960, hint: "Not in any sheet", sev: "pass" },
];

// ---- Verdicts -------------------------------------------------------------------

export type Verdict = { sev: Sev; label: string; reason: string };

/** A pool's one-line verdict, worst finding first. */
export function verdict(p: Pool): Verdict {
  const bio = p.samples.filter((s) => !s.blank);
  const med = median(bio.map((s) => s.passing));
  const dirty = p.samples.filter((s) => s.blank && s.passing > 0.1 * med);
  const low = bio.filter((s) => s.passing < 0.1 * med);
  if (dirty.length)
    return {
      sev: "fail",
      label: "Check blanks",
      reason: `Blank ${dirty[0].well} has ${compactN(dirty[0].passing)} reads`,
    };
  const missing = bio.filter((s) => s.why === "Barcode not found");
  if (missing.length)
    return {
      sev: "fail",
      label: "Barcodes",
      reason: `${missing.length} samples got no reads; their barcodes are unassigned`,
    };
  if (p.running)
    return {
      sev: "run",
      label: "Processing",
      reason:
        `${p.masked} of ${p.samples.length} host-filtered` +
        (p.failed ? `, ${p.failed} failed` : ""),
    };
  if (low.length > bio.length * 0.03)
    return {
      sev: "warn",
      label: "Low samples",
      reason: `${low.length} samples under 10% of median`,
    };
  return {
    sev: "pass",
    label: "OK",
    reason: low.length
      ? `${low.length} low sample${low.length > 1 ? "s" : ""}`
      : "Nothing to flag",
  };
}

// ---- Sample checks (the MultiQC-style table) -------------------------------------

export type Check = {
  key: "reads" | "passing" | "bio" | "meanQ" | "gc";
  sev: "pass" | "warn" | "fail";
};
/** Thresholds per check: [warn, fail], against the pool's median for reads. */
export function sampleChecks(
  s: Samp,
  poolMed: number,
): Record<Check["key"], "pass" | "warn" | "fail"> {
  const lo = (v: number, warn: number, fail: number) =>
    v < fail ? "fail" : v < warn ? "warn" : "pass";
  const ret = s.raw ? s.passing / s.raw : 0;
  return {
    reads: lo(s.passing, poolMed * 0.25, poolMed * 0.1),
    passing: lo(ret, 0.85, 0.7),
    bio: lo(s.bio, 0.6, 0.3),
    meanQ: lo(s.meanQ, 30, 25),
    gc:
      Math.abs(s.gc - 52.5) > 8
        ? "fail"
        : Math.abs(s.gc - 52.5) > 4
          ? "warn"
          : "pass",
  };
}

// ---- Failed tickets ---------------------------------------------------------------

export type FailGroup = {
  cause: string;
  step: string;
  where: string;
  count: number;
  retriable: boolean;
  /** What a tech does about it. */
  todo: string;
  action: string;
  example: { ticket: number; sample: string; at: string };
  log: string[];
  /** Where the failures fall, pool by pool. */
  pools: Record<string, number>;
};

export const FAILURES: FailGroup[] = [
  {
    cause: "Too few reads to denoise",
    step: "amplicon-rapid-16s › denoise",
    where: "Mostly P25004 column 7",
    count: 17,
    retriable: false,
    todo: "The wells had too few reads. Re-prep and resequence, or leave them out.",
    action: "Add to re-prep list",
    example: { ticket: 90418, sample: "11788.S04031", at: "Nov 29 10:42" },
    log: [
      "[deblur] trimming to 150 nt",
      "[deblur] 212 reads in, 0 sequences out",
      "error: no sequences survived; minimum is 500 reads",
      "exit 3",
    ],
    pools: { P25004: 16, P25007: 1 },
  },
  {
    cause: "Barcode not in sample sheet",
    step: "demux › golay",
    where: "P25005 B6–B11",
    count: 6,
    retriable: false,
    todo: "The sheet has these barcodes reverse-complemented. Fix P25005's sheet, then re-demux.",
    action: "Open sample sheet",
    example: { ticket: 90441, sample: "11788.S05067", at: "Nov 28 21:15" },
    log: [
      "[golay] 96 barcodes loaded",
      "[golay] 6.3% reads unassigned",
      "error: 6 sheet barcodes received 0 reads",
      "exit 2",
    ],
    pools: { P25005: 6 },
  },
  {
    cause: "Ran out of memory",
    step: "host-filter › bowtie2",
    where: "P25007",
    count: 4,
    retriable: true,
    todo: "bowtie2 needed more than 16 GB.",
    action: "Retry 4 with 32 GB",
    example: { ticket: 90502, sample: "11788.S07012", at: "Nov 30 08:03" },
    log: [
      "[miint] host_filter GRCh38+T2T",
      "[bowtie2] loading index (3.4 GB)",
      "slurmstepd: error: Detected 1 oom_kill event",
      "exit 137",
    ],
    pools: { P25007: 4 },
  },
  {
    cause: "Data plane was down",
    step: "amplicon-rapid-16s › classify",
    where: "P25004, P25006",
    count: 3,
    retriable: true,
    todo: "It is back up since 09:40.",
    action: "Retry 3",
    example: { ticket: 90476, sample: "11788.S06118", at: "Nov 29 09:21" },
    log: [
      "[classify] 1,412 ASVs against GG2 2024.09",
      "[flight] DoPut lake.feature_taxonomy",
      "error: connection refused (127.0.0.1:50051)",
      "gave up after 3 tries",
    ],
    pools: { P25004: 2, P25006: 1 },
  },
];
