// The Load-a-run demo's scenarios: where each starts and how the mocked server behaves.
// The demo page, its redesign page and the compare page all run these.
import type { Knobs } from "./server.svelte";
import type { SheetVariant } from "./data";

/** `drop`: the sheet dropped in ('user': a file the `sheet` knob reads); `track`: a load
 *  started this long ago (ms), followed by URL; `pool`: the followed pool; `load`: click
 *  Load once it is enabled. */
export type Start = {
  drop?: SheetVariant | "user";
  track?: number;
  pool?: number;
  load?: boolean;
};
export type Scenario = {
  id: string;
  label: string;
  knobs?: Partial<Knobs>;
  start?: Start;
};

const D: Start = { drop: "v1" };
const L: Start = { drop: "v1", load: true };
const TRACK = (ms: number): Start => ({ track: ms });

export const GROUPS: [string, Scenario[]][] = [
  [
    "Sheet",
    [
      { id: "empty", label: "Empty (drop zone)", start: {} },
      {
        id: "reading",
        label: "Reading…",
        knobs: { sheet: "reading" },
        start: { drop: "user" },
      },
      { id: "v1", label: "Amplicon pre-prep", start: D },
      { id: "meta", label: "Metagenomic pre-prep", start: { drop: "meta" } },
      { id: "preflight", label: "Preflight file", start: { drop: "preflight" } },
      { id: "v2", label: "Respelled (well_id_384)", start: { drop: "v2" } },
      {
        id: "refused",
        label: "Refused: missing columns",
        knobs: { sheet: "refused" },
        start: { drop: "user" },
      },
      {
        id: "unrecognized",
        label: "Not a pre-prep sheet",
        knobs: { sheet: "unrecognized" },
        start: { drop: "user" },
      },
      { id: "barcodes", label: "Barcodes clash", start: { drop: "badBarcodes" } },
      {
        id: "control-tube",
        label: "Blank has a sample's tube",
        start: { drop: "controlTube" },
      },
    ],
  ],
  [
    "Study / account",
    [
      {
        id: "unnamed",
        label: "Study not named: pick it",
        knobs: { studyNamed: false },
        start: D,
      },
      {
        id: "whoami",
        label: "Account check fails",
        knobs: { whoami: "down" },
        start: D,
      },
    ],
  ],
  [
    "Presubmit",
    [
      { id: "pre-ok", label: "OK: 60 blanks made", start: D },
      {
        id: "pre-warn",
        label: "OK with warnings",
        knobs: { presubmit: "warnings" },
        start: D,
      },
      {
        id: "pre-refused",
        label: "Refused: problems",
        knobs: { presubmit: "refused" },
        start: D,
      },
      {
        id: "pre-noname",
        label: "No sample_name field",
        knobs: { presubmit: "noSampleName" },
        start: D,
      },
      {
        id: "pre-busy",
        label: "503, then OK on retry",
        knobs: { presubmit: "busyThenOk" },
        start: D,
      },
      {
        id: "pre-500",
        label: "500",
        knobs: { presubmit: "error500" },
        start: D,
      },
      {
        id: "pre-timeout",
        label: "Times out",
        knobs: { presubmit: "timeout" },
        start: D,
      },
      {
        id: "pre-slow",
        label: "Slow server",
        knobs: { latency: "slow" },
        start: D,
      },
    ],
  ],
  [
    "Run",
    [
      {
        id: "run-empty",
        label: "Run ID empty",
        knobs: { runIdOnSheet: "no" },
        start: D,
      },
      {
        id: "run-suffix",
        label: "Not found (_1 suffix)",
        knobs: { runIdOnSheet: "suffix" },
        start: D,
      },
      {
        id: "run-searching",
        label: "Still searching",
        knobs: { inspect: "hang" },
        start: D,
      },
      { id: "run-found", label: "Found, new", start: D },
      {
        id: "run-registered",
        label: "Registered, other pool",
        knobs: { run: "otherPool" },
        start: D,
      },
      {
        id: "run-overlap",
        label: "Second sheet: overlap",
        knobs: { run: "loaded" },
        start: { drop: "repool" },
      },
      {
        id: "no-gg2",
        label: "No greengenes2 reference",
        knobs: { reference: "none" },
        start: D,
      },
    ],
  ],
  [
    "Pool",
    [
      {
        id: "pool-loaded",
        label: "Already loaded",
        knobs: { run: "loaded" },
        start: D,
      },
      {
        id: "pool-loading",
        label: "Loading now",
        knobs: { run: "loading" },
        start: D,
      },
      {
        id: "pool-failed",
        label: "Last load: 3 failed",
        knobs: { run: "failed" },
        start: D,
      },
      {
        id: "pool-jobfailed",
        label: "Load failed",
        knobs: { run: "loaded", progress: "jobFailed" },
        start: D,
      },
      {
        id: "pool-cancelled",
        label: "Load cancelled",
        knobs: { run: "loaded", progress: "cancelled" },
        start: D,
      },
      {
        id: "pool-partial",
        label: "Stopped after 40",
        knobs: { run: "partial" },
        start: D,
      },
    ],
  ],
  [
    "Load (clicks Load)",
    [
      { id: "load-ok", label: "OK, then progress", start: L },
      {
        id: "load-meta",
        label: "Metagenomic",
        start: { drop: "meta", load: true },
      },
      {
        id: "load-40",
        label: "Sample 40 fails",
        knobs: { load: "failAt40" },
        start: L,
      },
      {
        id: "load-409",
        label: "409 already started",
        knobs: { load: "conflict409" },
        start: L,
      },
      {
        id: "load-timeout",
        label: "Submit times out",
        knobs: { load: "timeout" },
        start: L,
      },
      {
        id: "load-drop",
        label: "Network drops at submit",
        knobs: { load: "netDrop" },
        start: L,
      },
      {
        id: "load-slow",
        label: "Slow server",
        knobs: { latency: "slow" },
        start: L,
      },
    ],
  ],
  [
    "Following a load",
    [
      { id: "f-0", label: "Queued", start: TRACK(0) },
      { id: "f-40", label: "40 of 96", start: TRACK(6_000) },
      {
        id: "f-done",
        label: "Done, per-sample results",
        start: TRACK(3_600_000),
      },
      {
        id: "f-some",
        label: "Done, 3 failed",
        knobs: { progress: "someFailed", asv: "none" },
        start: TRACK(3_600_000),
      },
      {
        id: "f-failed",
        label: "Job failed",
        knobs: { progress: "jobFailed" },
        start: TRACK(3_600_000),
      },
      {
        id: "f-cancelled",
        label: "Cancelled",
        knobs: { progress: "cancelled" },
        start: TRACK(3_600_000),
      },
      {
        id: "f-old",
        label: "Old server (no ingest_*)",
        knobs: { progress: "oldServer" },
        start: TRACK(20_000),
      },
      {
        id: "f-asv-run",
        label: "ASVs running",
        knobs: { asv: "running" },
        start: TRACK(16_000),
      },
      {
        id: "f-asv-failed",
        label: "ASVs failed",
        knobs: { asv: "failed" },
        start: TRACK(3_600_000),
      },
      {
        id: "f-asv-nostart",
        label: "ASVs didn’t start",
        knobs: { asv: "didntStart" },
        start: TRACK(3_600_000),
      },
      {
        id: "f-meta",
        label: "Metagenomic done",
        knobs: { sheet: "meta" },
        start: TRACK(3_600_000),
      },
      {
        id: "f-mismatch",
        label: "Link to the wrong pool",
        start: { track: 3_600_000, pool: 99 },
      },
    ],
  ],
  [
    "Several studies",
    [
      { id: "ms-two", label: "Two studies", start: { drop: "multi2" } },
      {
        id: "ms-three",
        label: "Three, one not on Qiita",
        start: { drop: "multi3" },
      },
      {
        id: "ms-access",
        label: "No access to one",
        knobs: { access: "notOne" },
        start: { drop: "multi2" },
      },
      {
        id: "ms-blanks",
        label: "Blanks shared on the plate",
        start: { drop: "multiBlanks" },
      },
      {
        id: "ms-loaded",
        label: "One study already on the run",
        knobs: { run: "studyLoaded" },
        start: { drop: "multi2" },
      },
      {
        id: "ms-noproject",
        label: "Row with no project_name",
        knobs: { sheet: "noProject" },
        start: { drop: "user" },
      },
      {
        id: "ms-unmatched",
        label: "project_name matches no study",
        start: { drop: "multiUnmatched" },
      },
      {
        id: "ms-mixed",
        label: "Legacy id + QS id",
        start: { drop: "multiMixed" },
      },
      {
        id: "ms-same",
        label: "One study under two names",
        start: { drop: "multiSame" },
      },
    ],
  ],
  [
    "Network",
    [
      {
        id: "down",
        label: "Network down",
        knobs: { network: "down" },
        start: D,
      },
    ],
  ],
];

export const ALL = GROUPS.flatMap(([, s]) => s);
