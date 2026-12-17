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
  | "controlTube"
  | MultiVariant;

/** A sheet whose plate holds several projects. Each project's samples sit together in
 *  plate order; `study` is the study its biosamples are really in (null: not on Qiita).
 *  The converter takes a project's Qiita id from the last `_` token of its name, and
 *  gives the plate's blanks to the project of the plate's first row, linking them to
 *  the plate's other projects too. */
export type MultiVariant =
  | "multi2"
  | "multi3"
  | "multiBlanks"
  | "multiMixed"
  | "multiSame"
  | "multiUnmatched";
type MultiProject = { name: string; tag: string; n: number; study: string | null };
const ROB = (n: number): MultiProject => ({
  name: PROJECT,
  tag: "16596.RC",
  n,
  study: "QS8588",
});
const BAY = (name = "MissionBay_16801"): MultiProject => ({
  name,
  tag: "16801.MB",
  n: 9,
  study: "QS8601",
});
export const MULTI: Record<MultiVariant, MultiProject[]> = {
  multi2: [ROB(25), BAY()],
  multi3: [
    ROB(20),
    BAY(),
    { name: "HomeGut_17020", tag: "17020.HG", n: 5, study: null },
  ],
  // The plate's first row is a Mission Bay sample, so its blanks go to that study.
  multiBlanks: [BAY(), ROB(25)],
  multiMixed: [ROB(25), BAY("MissionBay_QS8601")],
  // One study under two project names: by legacy id, and by its QS id.
  multiSame: [ROB(25), { ...ROB(9), name: "RobOct2026Class_QS8588", tag: "16596.RC2" }],
  // A project name with no id after its last `_`: the whole name is read as the id.
  multiUnmatched: [ROB(25), BAY("MissionBay")],
};
export const isMulti = (v: string): v is MultiVariant => v in MULTI;
/** The Qiita id the converter reads from a project name. */
export const projectId = (name: string) => name.split("_").pop()!;
/** Each real sample's project (1-based, as the sheet numbers them); a blank's is the
 *  plate's, the first project's. */
function projectOf(v: SheetVariant, s: Sample): number {
  if (!isMulti(v) || s.blank) return 1;
  let i = s.i;
  for (const [k, p] of MULTI[v].entries()) {
    if (i < p.n) return k + 1;
    i -= p.n;
  }
  return 1;
}
function nameIn(v: SheetVariant, s: Sample): string {
  if (!isMulti(v) || s.blank) return s.name;
  const k = projectOf(v, s);
  const before = MULTI[v].slice(0, k - 1).reduce((a, p) => a + p.n, 0);
  return `${MULTI[v][k - 1].tag}.${String(s.i - before + 1).padStart(2, "0")}`;
}
/** Each project's study, as the browser wrote it in: `1=QS8588;2=QS8601`. */
export type Picks = Record<number, string | null>;
export const encodePicks = (p: Picks) =>
  Object.entries(p)
    .map(([k, s]) => `${k}=${s ?? ""}`)
    .join(";");
export const decodePicks = (t: string): Picks =>
  Object.fromEntries(
    t
      .split(";")
      .filter(Boolean)
      .map((x) => x.split("="))
      .map(([k, s]) => [Number(k), s || null]),
  );
/** Each project's real study, as a sheet that names them would. */
export const truePicks = (v: SheetVariant): Picks =>
  isMulti(v)
    ? Object.fromEntries(MULTI[v].map((p, k) => [k + 1, p.study]))
    : { 1: STUDY.export_entity_id };
/** The projects a sheet holds, numbered as the sheet numbers them. */
export const sheetProjects = (v: SheetVariant) =>
  isMulti(v) ? MULTI[v].map((p) => p.name) : [PROJECT];
/** The real samples of each project, by its number. */
export const projectSamples = (v: SheetVariant, k: number) =>
  SAMPLES.filter((s) => !s.blank && projectOf(v, s) === k).map((s) => ({
    ...s,
    name: nameIn(v, s),
  }));
export const FILE_NAMES: Record<SheetVariant, string> = {
  v1: "RobOct2026Class_16596_prep.txt",
  v2: "RobOct2026Class_16596_prep_384.txt",
  repool: "RobOct2026Class_16596_repool.txt",
  badBarcodes: "RobOct2026Class_16596_prep_fixed.txt",
  meta: "RobOct2026Class_16596_meta.txt",
  preflight: "RobOct2026Class_16596.preflight.db",
  controlTube: "RobOct2026Class_16596_prep_tubes.txt",
  multi2: "Plate_RobOct_MissionBay_prep.txt",
  multi3: "Plate_RobOct_MissionBay_HomeGut_prep.txt",
  multiBlanks: "Plate_MissionBay_RobOct_prep.txt",
  multiMixed: "Plate_RobOct_MissionBay_QS_prep.txt",
  multiSame: "Plate_RobOct_twice_prep.txt",
  multiUnmatched: "Plate_RobOct_MissionBay_noid_prep.txt",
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

/** The sheet as the browser reads it: before presubmit (`stage: 'read'`), with its
 *  studies written in (`'studies'`), or as presubmit returned it (`'presubmitted'`). */
export function sheetRead(
  v: SheetVariant,
  stage: "read" | "studies" | "presubmitted",
  opts: { runId: string | null; studies: Picks; nonce: string },
): PreflightRead {
  const samples = sheetSamples(v).map((s) => ({ ...s, name: nameIn(v, s) }));
  const meta = v === "meta";
  const pre = v === "preflight";
  const named = stage !== "read" || pre;
  const studyOf = (k: number) => (named ? (opts.studies[k] ?? null) : null);
  const names = sheetProjects(v);
  const after = stage === "presubmitted";
  const bc = (s: Sample) =>
    v === "badBarcodes" && s.i === 5
      ? SAMPLES[4].barcode
      : v === "badBarcodes" && s.i === 70
        ? "NNNNACGTACGT"
        : s.barcode;
  return {
    blob: blob(stage, v, encodePicks(opts.studies), opts.nonce),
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
    projects: names.map((name, k) => ({
      project_idx: k + 1,
      name,
      external_project_id: isMulti(v) ? projectId(name) : LEGACY_ID,
      bioproject_accession: null,
      export_entity_id: studyOf(k + 1),
    })),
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
      project_idx: projectOf(v, s),
      export_entity_id: after ? s.qb : null,
      refs: after
        ? {
            biosample: { export_entity_id: s.qb },
            primary_project: { export_entity_id: studyOf(projectOf(v, s)) },
            // A blank is linked to every other project on its plate too.
            secondary_projects: s.blank
              ? names.slice(1).map((_, k) => ({ export_entity_id: studyOf(k + 2) }))
              : [],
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
    "project_name",
  ];
  if (v === "v2") head[3] = "well_id_384";
  const names = sheetProjects(v);
  const rows = sheetSamples(v).map((s) =>
    [
      nameIn(v, s),
      s.barcode,
      "GTGYCAGCMGCCGCGGTAA",
      s.well,
      s.tube ?? "",
      "BIOM200 class",
      RUN_ID,
      names[projectOf(v, s) - 1],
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
