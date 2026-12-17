// Fake but realistic data for the Load-a-run demo: one MiSeq i100 amplicon run of a
// class's 96-well plate, 34 samples and 62 extraction blanks.
import type { PreflightRead } from "$lib/pyodide/pyodide.svelte";
import { rng } from "../grid/mock";

export const RUN_ID = "20261015_SL00377_0011_ASC2312210-SC3";
export const RUN_FOLDER = `/qmounts/qiita_data/sequencing/illumina/${RUN_ID}`;
export const MODEL = "Illumina MiSeq i100";
export const PROJECT = "RobOct2026Class_16596";
export const LEGACY_ID = "16596";
export const STUDY = {
  study_idx: 30112,
  export_entity_id: "QS8588",
  title: "BIOM200 2026",
};
export const OTHER_STUDIES = [
  { study_idx: 29874, export_entity_id: "QS8412", title: "BIOM200 2025" },
  {
    study_idx: 30140,
    export_entity_id: "QS8601",
    title: "Mission Bay sediment time series",
  },
  {
    study_idx: 28811,
    export_entity_id: "QS7720",
    title: "Home microbiome pilot",
  },
];
export const RUN_IDX = 7;
export const POOL_IDX = 12;
export const OTHER_POOL_IDX = 11;
export const PROTOCOL_IDX = 3;

const ROWS = "ABCDEFGH";
/** Wells in column order, as the plate is filled. */
const WELLS = Array.from(
  { length: 96 },
  (_, i) => `${ROWS[i % 8]}${Math.floor(i / 8) + 1}`,
);
const REAL = 34;

export type Sample = {
  i: number;
  item_id: string;
  well: string;
  name: string;
  tube: string | null;
  blank: boolean;
  barcode: string;
  biosample_idx: number;
  /** Its QB, once it has one. */
  qb: string;
  /** Whether the sheet names its biosample before presubmit: two blanks reused from an
   *  earlier run do; the class's samples are found by name. */
  namedOnSheet: boolean;
  /** Reads demultiplexing lands for it. */
  reads: number;
};

const r = rng(16596);
const BASES = "ACGT";
const seen = new Set<string>();
function barcode(): string {
  for (;;) {
    const b = Array.from({ length: 12 }, () => BASES[Math.floor(r() * 4)]).join(
      "",
    );
    if (!seen.has(b)) return (seen.add(b), b);
  }
}

export const SAMPLES: Sample[] = WELLS.map((well, i) => {
  const blank = i >= REAL;
  const reads = blank
    ? i === 40 || i === 77
      ? 0
      : Math.floor(r() * 400)
    : i === REAL - 1
      ? 210
      : 18_000 + Math.floor(r() * 60_000);
  return {
    i,
    item_id: String(i + 1),
    well,
    name: blank
      ? `BLANK.RobOct2026Class.1.${well}`
      : `16596.RC.${String(i + 1).padStart(2, "0")}`,
    tube: blank ? null : String(364389702 + i * 3).padStart(10, "0"),
    blank,
    barcode: barcode(),
    biosample_idx: 81200 + i,
    qb: `QB${blank ? 211000 + i : 210400 + i}`,
    namedOnSheet: !blank || i === REAL || i === REAL + 1,
    reads,
  };
});

/** `meta`: a metagenomic sheet; `preflight`: a pre-flight file, which names its study
 *  and needs no converting; `controlTube`: a blank given a real sample's tube. */
export type SheetVariant =
  | "v1"
  | "v2"
  | "repool"
  | "badBarcodes"
  | "meta"
  | "preflight"
  | "controlTube";
export const FILE_NAMES: Record<SheetVariant, string> = {
  v1: "RobOct2026Class_16596_prep.txt",
  v2: "RobOct2026Class_16596_prep_384.txt",
  repool: "RobOct2026Class_16596_repool.txt",
  badBarcodes: "RobOct2026Class_16596_prep_fixed.txt",
  meta: "RobOct2026Class_16596_meta.txt",
  preflight: "RobOct2026Class_16596.preflight.db",
  controlTube: "RobOct2026Class_16596_prep_tubes.txt",
};
/** The pool file name the modal derives from a converted sheet's. */
export const poolFile = (v: SheetVariant) =>
  v === "preflight"
    ? FILE_NAMES[v]
    : FILE_NAMES[v].replace(/\.[^.]+$/, "") + ".preflight.db";

export const sheetSamples = (v: SheetVariant) =>
  v === "repool" ? SAMPLES.slice(0, 48) : SAMPLES;

const enc = new TextEncoder();
/** A blob that says what it is, so a later read of it (presubmit's answer) knows. */
export const blob = (...parts: string[]) => enc.encode(parts.join("|"));

/** The sheet as the browser reads it: before presubmit (`stage: 'read'`), with its study
 *  written in (`'studies'`), or as presubmit returned it (`'presubmitted'`). */
export function sheetRead(
  v: SheetVariant,
  stage: "read" | "studies" | "presubmitted",
  opts: { runId: string | null; study: string; nonce: string },
): PreflightRead {
  const samples = sheetSamples(v);
  const meta = v === "meta";
  const pre = v === "preflight";
  const study = stage === "read" && !pre ? null : opts.study;
  const after = stage === "presubmitted";
  const bc = (s: Sample) =>
    v === "badBarcodes" && s.i === 5
      ? SAMPLES[4].barcode
      : v === "badBarcodes" && s.i === 70
        ? "NNNNACGTACGT"
        : s.barcode;
  return {
    blob: blob(stage, v, opts.study, opts.nonce),
    converted: !pre,
    kind: meta ? "illumina" : "amplicon",
    sheet_type: meta ? "metagenomic" : "amplicon",
    layout: pre
      ? null
      : meta
        ? "metagenomic v100"
        : v === "v2"
          ? "amplicon v2"
          : "amplicon v1",
    renamed: v === "v2" ? { well_id_384: "well_id" } : {},
    problem: after
      ? null
      : `input sample plate RobOct2026Class_P1 well ${samples[REAL + 2]?.well ?? "A1"} has neither a biosample identifier nor a project's study`,
    run: {
      experiment_name: "RobOct2026Class",
      run_date: "2026-10-15",
      instrument_type: "MiSeq i100",
      external_run_id: opts.runId,
      platform: "Illumina",
      assay: "Amplicon",
    },
    projects: [
      {
        project_idx: 1,
        name: PROJECT,
        external_project_id: LEGACY_ID,
        bioproject_accession: null,
        export_entity_id: study,
      },
    ],
    inputs: samples.map((s) => ({
      locator: `plate RobOct2026Class_P1 well ${s.well}`,
      input_sample_idx: s.i + 1,
      sample_name: s.name,
      is_control: s.blank,
      export_entity_id: after || (s.blank && s.namedOnSheet) ? s.qb : null,
    })),
    samples: samples.map((s) => ({
      item_id: s.item_id,
      input_sample_idx: s.i + 1,
      sample_name: s.name,
      biosample_accession: null,
      matrix_tube_id:
        v === "controlTube" && s.i === REAL + 6 ? SAMPLES[2].tube : s.tube,
      sample_type: s.blank ? "control blank" : "sample",
      project_idx: 1,
      export_entity_id: after ? s.qb : null,
      refs: after
        ? {
            biosample: { export_entity_id: s.qb },
            primary_project: { export_entity_id: opts.study },
            secondary_projects: [],
          }
        : null,
      barcode: meta ? null : bc(s),
      barcodes_are_rc: false,
    })),
  };
}

/** A legacy sheet's first lines, for a file to drop. */
export function sheetText(v: SheetVariant, nonce: string): string {
  const head = [
    "sample_name",
    "barcode",
    "primer",
    "well_id",
    "TubeCode",
    "experiment_design_description",
    "run_prefix",
  ];
  if (v === "v2") head[3] = "well_id_384";
  const rows = sheetSamples(v).map((s) =>
    [
      s.name,
      s.barcode,
      "GTGYCAGCMGCCGCGGTAA",
      s.well,
      s.tube ?? "",
      "BIOM200 class",
      RUN_ID,
    ].join("\t"),
  );
  return [`#demo sheet=${v} nonce=${nonce}`, head.join("\t"), ...rows].join(
    "\n",
  );
}

/** The ASVs' feature table: each sample with enough reads, its reads spread over
 *  some features. */
export function tableColumns(samples: Sample[]) {
  const t = rng(8588);
  const features = Array.from({ length: 60 }, (_, k) => ({
    id: `QF${4_120_000 + k}`,
    seq: Array.from({ length: 150 }, () => BASES[Math.floor(t() * 4)]).join(""),
  }));
  const cols = samples
    .filter((s) => s.reads > 250)
    .map((s) => ({ export_id: `QM${300_000 + s.i}`, biosample: s.qb, s }));
  const rows = cols.flatMap((c) => {
    const n = c.s.blank ? 1 + Math.floor(t() * 3) : 12 + Math.floor(t() * 40);
    const total = Math.floor(c.s.reads * (c.s.blank ? 0.5 : 0.82));
    const picks = features.slice(0, n);
    const each = Math.max(1, Math.floor(total / n));
    return picks.map((f) => ({
      sample: c.export_id,
      feature: f.id,
      value: each,
      sequence: f.seq,
      md5: null,
    }));
  });
  return {
    columns: cols.map(({ export_id, biosample }) => ({ export_id, biosample })),
    rows,
  };
}
