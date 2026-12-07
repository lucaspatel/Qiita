// Fake data for the barcodes mockup: one MiSeq i100 run of four pools, one of whose
// sheets has six barcodes reverse-complemented.

import type { Sev } from "$lib/fastqc/report";

export const fmt = (n: number) => n.toLocaleString("en");
export const compactN = (n: number) =>
  Intl.NumberFormat("en", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(n);
export const pct = (f: number, d = 1) => `${(f * 100).toFixed(d)}%`;

/** Categorical, fixed order (validated: adjacent CVD ΔE ≥ 13). */
export const CAT = ["#0d9488", "#7c3aed", "#ea580c", "#2563eb"];

/** Each pool's demultiplexed reads. */
export const POOLS: { name: string; reads: number }[] = [
  { name: "P25004", reads: 18_940_000 },
  { name: "P25005", reads: 4_310_000 },
  { name: "P25006", reads: 9_620_000 },
  { name: "P25007", reads: 4_580_000 },
];

/** Reads the demux couldn't place: their barcode matched no sample sheet. */
export const UNASSIGNED = 2_610_000;
export const TOTAL_RAW =
  POOLS.reduce((a, p) => a + p.reads, 0) + UNASSIGNED;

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
