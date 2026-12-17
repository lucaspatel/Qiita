// A mocked control plane and Pyodide worker for the Load-a-run demo. `install()` swaps
// the methods the modal calls on the shared `api` and `pyworker` objects (and makes
// `auth` say signed in) for these; `uninstall()` puts them back. Production code is
// untouched: it calls `api.x(...)` as always and gets these answers.
import { api } from "$lib/api";
import { auth } from "$lib/auth.svelte";
import { pyworker } from "$lib/pyodide/pyodide.svelte";
import { featureTableAnswer } from "$lib/featureTable.fixture";
import {
  FILE_NAMES,
  LEGACY_ID,
  MODEL,
  OTHER_POOL_IDX,
  OTHER_STUDIES,
  POOL_IDX,
  PROJECT,
  PROTOCOL_IDX,
  RUN_FOLDER,
  RUN_ID,
  RUN_IDX,
  SAMPLES,
  STUDY,
  decodePicks,
  isMulti,
  poolFile,
  projectSamples,
  sheetProjects,
  sheetRead,
  tableColumns,
  truePicks,
  type SheetVariant,
} from "./data";

// --- how the server behaves: the page binds these ---

export type Knobs = {
  latency: "fast" | "normal" | "slow";
  network: "up" | "down";
  sheet: SheetVariant | "refused" | "unrecognized" | "reading" | "noProject";
  runIdOnSheet: "yes" | "no" | "suffix";
  studyNamed: boolean;
  presubmit:
    | "ok"
    | "warnings"
    | "refused"
    | "noSampleName"
    | "busyThenOk"
    | "error500"
    | "timeout";
  /** `studyLoaded`: another pool on the run holds the RobOct class's 25 samples. */
  run:
    | "new"
    | "otherPool"
    | "loaded"
    | "loading"
    | "failed"
    | "partial"
    | "studyLoaded";
  load: "ok" | "failAt40" | "conflict409" | "timeout" | "netDrop";
  progress: "advance" | "someFailed" | "jobFailed" | "cancelled" | "oldServer";
  asv: "completed" | "running" | "failed" | "didntStart" | "none";
  whoami: "ok" | "down";
  /** The run-folder lookup: answers, or never does (still searching). */
  inspect: "ok" | "hang";
  /** The greengenes2 reference the ASV step needs. */
  reference: "active" | "none";
  /** `notOne`: the caller is no wet-lab admin, and Mission Bay isn't shared with them. */
  access: "all" | "notOne";
};

export const DEFAULT_KNOBS: Knobs = {
  latency: "normal",
  network: "up",
  sheet: "v1",
  runIdOnSheet: "yes",
  studyNamed: true,
  presubmit: "ok",
  run: "new",
  load: "ok",
  progress: "advance",
  asv: "completed",
  whoami: "ok",
  inspect: "ok",
  reference: "active",
  access: "all",
};

export const knobs = $state<Knobs>({ ...DEFAULT_KNOBS });

/** The last requests, newest first, for the page's log. */
export const log = $state<
  { at: number; what: string; status: number | string; ms: number }[]
>([]);

// --- what the server holds ---

type PoolItem = {
  biosample_idx: number;
  prep_sample_idx: number;
  sequenced_sample_idx: number;
};
type Pool = {
  idx: number;
  filename: string;
  created_at: string;
  items: Map<string, PoolItem>;
  /** A metagenomic pool: loaded by bcl-convert, with no ASVs after. */
  meta: boolean;
  /** When its load was submitted, and how that load goes. */
  load: { at: number; progress: Knobs["progress"]; asv: Knobs["asv"] } | null;
};
type World = {
  run: boolean;
  pools: Pool[];
  presubmits: number;
  failedOnce: boolean;
  timedOutOnce: boolean;
  born: number;
};
let world: World = fresh();

function fresh(): World {
  return {
    run: false,
    pools: [],
    presubmits: 0,
    failedOnce: false,
    timedOutOnce: false,
    born: Date.now(),
  };
}

const item = (i: number): PoolItem => ({
  biosample_idx: SAMPLES[i].biosample_idx,
  prep_sample_idx: 70_400 + i,
  sequenced_sample_idx: 90_400 + i,
});
const items = (n: number) =>
  new Map(SAMPLES.slice(0, n).map((s) => [s.item_id, item(s.i)]));

/** Reset the server to what `knobs.run` says it holds; `since` is how long ago a load
 *  it holds started (ms). */
export function reset(since = 0) {
  world = fresh();
  const k = knobs;
  const ago = (ms: number) => ({
    at: Date.now() - ms,
    progress: k.progress,
    asv: k.asv,
  });
  if (k.run !== "new") world.run = true;
  if (k.run === "otherPool" || k.run === "loaded")
    world.pools.push({
      idx: OTHER_POOL_IDX,
      filename: "RobSep2026Class_16410_prep.preflight.db",
      created_at: "2026-10-16T17:02:11Z",
      meta: false,
      // Another class's samples: no biosample in common.
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- server state, never rendered
      items: new Map(
        Array.from({ length: 48 }, (_, j) => [
          String(j + 1),
          {
            biosample_idx: 60_001 + j,
            prep_sample_idx: 69_001 + j,
            sequenced_sample_idx: 89_001 + j,
          },
        ]),
      ),
      load: {
        at: Date.now() - 86_400_000,
        progress: "advance",
        asv: "completed",
      },
    });
  if (k.run === "studyLoaded")
    world.pools.push({
      idx: OTHER_POOL_IDX,
      filename: "RobOct2026Class_16596_prep.preflight.db",
      created_at: "2026-10-16T17:02:11Z",
      meta: false,
      // The class's 25 samples, loaded from their own sheet.
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- server state, never rendered
      items: new Map(
        projectSamples("multi2", 1).map((s, j) => [String(j + 1), item(s.i)]),
      ),
      load: {
        at: Date.now() - 86_400_000,
        progress: "advance",
        asv: "completed",
      },
    });
  if (
    k.run === "loaded" ||
    k.run === "loading" ||
    k.run === "failed" ||
    k.run === "partial"
  )
    world.pools.push({
      idx: POOL_IDX,
      filename: poolFile("v1"),
      created_at: "2026-10-16T18:40:03Z",
      meta: false,
      items: items(k.run === "partial" ? 40 : 96),
      load:
        k.run === "partial"
          ? null
          : k.run === "loading"
            ? ago(since || 6_000)
            : {
                ...ago(3_600_000),
                progress: k.run === "failed" ? "someFailed" : k.progress,
              },
    });
}

/** Start a load on the pool now, as the tracked scenarios do. */
export function loadingSince(ms: number) {
  world.run = true;
  let p = world.pools.find((x) => x.idx === POOL_IDX);
  if (!p)
    world.pools.push(
      (p = {
        idx: POOL_IDX,
        filename: poolFile(knobs.sheet === "meta" ? "meta" : "v1"),
        created_at: "2026-10-16T18:40:03Z",
        meta: knobs.sheet === "meta",
        items: items(96),
        load: null,
      }),
    );
  p.load = { at: Date.now() - ms, progress: knobs.progress, asv: knobs.asv };
}

// --- plumbing ---

type R =
  | { ok: true; status: number; data: unknown }
  | { ok: false; status: number; detail: string; refused?: unknown };
const ok = (data: unknown, status = 200): R => ({ ok: true, status, data });
const no = (status: number, detail: string): R => ({
  ok: false,
  status,
  detail,
});
const TIMEOUT = (s: number) =>
  no(0, `request timed out after ${s}s — backend unreachable?`);

/** How long a call takes: `heavy` is a call that does real work on the server. */
function delay(weight: "light" | "heavy" | "tiny"): number {
  const base = {
    fast: { tiny: 10, light: 60, heavy: 150 },
    normal: { tiny: 40, light: 250, heavy: 900 },
    slow: { tiny: 150, light: 1200, heavy: 5000 },
  }[knobs.latency][weight];
  return base * (0.7 + Math.random() * 0.6);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One mocked route: wait, answer (network down answers nothing), and log it. */
function route<A extends unknown[]>(
  what: string | ((...a: A) => string),
  weight: "light" | "heavy" | "tiny",
  answer: (...a: A) => R | Promise<R>,
) {
  return async (...a: A): Promise<R> => {
    const t0 = performance.now();
    const label = typeof what === "string" ? what : what(...a);
    await sleep(delay(weight));
    const res =
      knobs.network === "down"
        ? no(0, "network error: TypeError: Failed to fetch")
        : await answer(...a);
    log.unshift({
      at: Date.now(),
      what: label,
      status: res.status || "net",
      ms: Math.round(performance.now() - t0),
    });
    log.length = Math.min(log.length, 40);
    return res;
  };
}

// --- the pool's progress, from when its load started ---

/** A load is at 0 done until ADVANCE_MS, at 40 until DONE_MS, then finished. */
const ADVANCE_MS = 5_000;
const DONE_MS = 15_000;
const ASV_MS = 9_000;
/** A new load's ticket waits for a slot this long. */
const PENDING_MS = 2_500;

function completion(p: Pool) {
  const n = p.items.size;
  const base = {
    sequenced_pool_idx: p.idx,
    sequencing_run_idx: RUN_IDX,
    reference_idx: 4,
    sample_count: n,
  };
  const zero = {
    completed: 0,
    in_flight: 0,
    no_data: 0,
    cancelled: 0,
    failed: 0,
    not_submitted: 0,
  };
  let b = { ...zero, not_submitted: n };
  let demux: string = "not_submitted";
  let processed = 0;
  const L = p.load;
  if (L) {
    const e = Date.now() - L.at;
    const stage = e < ADVANCE_MS ? 0 : e < DONE_MS ? 1 : 2;
    if (stage < 2) {
      const done = stage ? 40 : 0;
      b = { ...zero, completed: done, in_flight: n - done };
      demux = "in_flight";
    } else {
      const ended: Record<Knobs["progress"], Partial<typeof zero>> = {
        jobFailed: { failed: n },
        cancelled: { cancelled: n },
        someFailed: { completed: n - 5, no_data: 2, failed: 3 },
        advance: { completed: n - 2, no_data: 2 },
        oldServer: { completed: n - 2, no_data: 2 },
      };
      b = { ...zero, ...ended[L.progress] };
      demux =
        L.progress === "jobFailed" || L.progress === "cancelled"
          ? "failed"
          : "completed";
    }
    if (stage === 2 && asvState(p) === "completed") processed = b.completed;
    // A server older than the per-sample load counts: its rollup says nothing of the reads.
    if (L.progress === "oldServer")
      return {
        ...base,
        demux_state: "not_submitted",
        samples_completed: 0,
        samples_invalidated: 0,
        samples_in_flight: 0,
        samples_no_data: 0,
        samples_failed: 0,
        samples_cancelled: 0,
        samples_not_submitted: n,
        samples_processed: 0,
        complete: false,
        fully_processed: false,
      };
  }
  const ingest_complete = b.in_flight === 0 && b.not_submitted === 0;
  return {
    ...base,
    demux_state: demux,
    ingest_completed: b.completed,
    ingest_in_flight: b.in_flight,
    ingest_no_data: b.no_data,
    ingest_cancelled: b.cancelled,
    ingest_failed: b.failed,
    ingest_not_submitted: b.not_submitted,
    samples_completed: processed,
    samples_invalidated: 0,
    samples_in_flight: 0,
    samples_no_data: 0,
    samples_failed: 0,
    samples_cancelled: 0,
    samples_not_submitted: n - processed,
    samples_processed: processed,
    ingest_complete,
    complete: ingest_complete && processed > 0,
    fully_processed: processed === n,
  };
}

/** The ASV follow-on's state, or null before it starts. */
function asvState(p: Pool): "processing" | "completed" | "failed" | null {
  const L = p.load;
  if (
    !L ||
    p.meta ||
    L.asv === "none" ||
    L.asv === "didntStart" ||
    ["jobFailed", "cancelled", "oldServer"].includes(L.progress)
  )
    return null;
  const e = Date.now() - L.at - DONE_MS;
  if (e < 0) return null;
  if (L.asv === "running" || e < ASV_MS) return "processing";
  return L.asv === "failed" ? "failed" : "completed";
}

const iso = (t: number) => new Date(t).toISOString();
function tickets(p: Pool) {
  const L = p.load;
  if (!L) return [];
  const e = Date.now() - L.at;
  const scope = {
    kind: "sequenced_pool",
    sequenced_pool_idx: p.idx,
    sequencing_run_idx: RUN_IDX,
  };
  const old = L.progress === "oldServer";
  const running = old || e < DONE_MS;
  const state = running
    ? e < PENDING_MS
      ? "pending"
      : "processing"
    : L.progress === "jobFailed"
      ? "failed"
      : L.progress === "cancelled"
        ? "cancelled"
        : "completed";
  const asv = asvState(p);
  const follow = L.asv !== "none" && !p.meta;
  const demux = {
    work_ticket_idx: 4101 + p.idx * 10,
    action_id: p.meta ? "bcl-convert" : "golay-demux",
    action_version: "1.0.0",
    originator_principal_idx: 14,
    scope_target: scope,
    action_context: { bcl_input_dir: RUN_FOLDER, amplicon: !p.meta },
    state,
    current_step_index: running ? 1 : null,
    current_step_name: running
      ? p.meta
        ? "bcl_convert"
        : "golay_demux"
      : null,
    failure_reason:
      state === "failed"
        ? "container exited 1; stderr tail:\nWARN: 3 tiles have no clusters\nERROR: no reads matched any Golay barcode in Undetermined_S0_L001_R1_001.fastq.gz"
        : null,
    on_success: follow
      ? {
          action_id: "amplicon",
          action_version: "1.0.0",
          action_context: { sortmerna_reference_idx: 4, trim: 150 },
        }
      : null,
    follow_on_work_ticket_idx: asv ? 4102 + p.idx * 10 : null,
    follow_on_error:
      L.asv === "didntStart" && state === "completed"
        ? "reference 'gg2-2024.09' is not indexed for sortmerna"
        : null,
    created_at: iso(L.at),
    updated_at: iso(Date.now()),
  };
  if (!asv) return [demux];
  return [
    demux,
    {
      ...demux,
      work_ticket_idx: 4102 + p.idx * 10,
      action_id: "amplicon",
      action_context: { sortmerna_reference_idx: 4, trim: 150 },
      state: asv,
      current_step_name: asv === "processing" ? "deblur" : null,
      failure_reason:
        asv === "failed"
          ? "container exited 137; stderr tail:\nKilled: out of memory in deblur (limit 16G)"
          : null,
      on_success: null,
      follow_on_work_ticket_idx: null,
      follow_on_error: null,
    },
  ];
}

// --- the routes the modal calls ---

const poolOf = (run: number, pool: number) =>
  run === RUN_IDX && world.run
    ? world.pools.find((p) => p.idx === pool)
    : undefined;
const STUDIES = [STUDY, ...OTHER_STUDIES];
/** The studies the caller can see: all, for a wet-lab admin. */
const visible = () =>
  knobs.access === "notOne"
    ? STUDIES.filter((s) => s.export_entity_id !== "QS8601")
    : STUDIES;
const idxOf = (qs: string | null | undefined) =>
  STUDIES.find((s) => s.export_entity_id === qs)?.study_idx;
const study = (s: (typeof STUDIES)[number]) => ({
  ...s,
  alias: null,
  bioproject_accession: null,
  ena_study_accession: null,
  default_tier: "private",
  caller_tier: "admin",
  access_via: "direct",
  record_view: "full",
  updated_at: "2026-10-14T21:00:00Z",
});
const dec = new TextDecoder();
type Ref = { export_entity_id?: string | null };
type RosterRow = {
  item_id: string;
  primary_project?: Ref;
  secondary_projects?: Ref[];
};

const mocks = {
  whoami: route("GET /auth/whoami", "tiny", () =>
    // Down for the scenario's first seconds (the page shell asks too), so Retry works.
    knobs.whoami === "down" && Date.now() - world.born < 3_000
      ? no(502, "Bad Gateway")
      : ok({
      kind: "human",
      principal_idx: 14,
      email: "wetlab@example.org",
      system_role: knobs.access === "notOne" ? "user" : "wet_lab_admin",
      scopes: ["biosample:write", "study:read", "study:write"],
      profile_complete: true,
    }),
  ),
  prepProtocols: route("GET /prep-protocol", "tiny", () =>
    ok([
      {
        prep_protocol_idx: 1,
        name: "short_read_metagenomics",
        description: null,
        retired: false,
        created_by_idx: 1,
        created_at: "2026-05-01T00:00:00Z",
      },
      {
        prep_protocol_idx: PROTOCOL_IDX,
        name: "short_read_amplicon",
        description: null,
        retired: false,
        created_by_idx: 1,
        created_at: "2026-05-01T00:00:00Z",
      },
    ]),
  ),
  studies: route("GET /study", "light", () =>
    ok({ studies: visible().map(study), next_after_study_idx: null }),
  ),
  studyRecord: route(
    (i: number) => `GET /study/${i}`,
    "light",
    (i: number) => {
      const s = visible().find((x) => x.study_idx === i);
      if (!s) return no(404, `study ${i} not found`);
      const old =
        s === STUDY
          ? knobs.studyNamed
            ? LEGACY_ID
            : null
          : ({ QS8412: "15112", QS8601: "16801" } as Record<string, string>)[
              s.export_entity_id
            ] ?? null;
      return ok({
        ...study(s),
        extra_metadata: old ? { old_qiita_study_id: old } : {},
      });
    },
  ),
  presubmitPreflight: route(
    "POST /biosample/presubmit-preflight",
    "heavy",
    (b64: string) => {
      world.presubmits++;
      const [, v, picked, nonce] = dec
        .decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))
        .split("|");
      const picks = decodePicks(picked);
      const qs = picks[1] ?? "";
      const k = knobs.presubmit;
      if (knobs.access === "notOne")
        return no(403, "requires system_role at least 'wet_lab_admin'");
      if (k === "timeout") return TIMEOUT(120);
      if (k === "error500") return no(500, "Internal Server Error");
      if (k === "busyThenOk" && world.presubmits === 1)
        return no(503, "deadlock detected; nothing was written");
      if (k === "noSampleName")
        return no(
          422,
          `the study with export_entity_id '${qs}' has no biosample field 'sample_name', so the legacy sample_name lookup cannot run there`,
        );
      const reals = SAMPLES.filter((s) => !s.blank);
      const problem = (s: (typeof SAMPLES)[number], m: string) => ({
        item_id: `plate RobOct2026Class_P1 well ${s.well}`,
        message: `sample_name '${s.name}': ${m}`,
      });
      const notFound = (s: (typeof SAMPLES)[number]) =>
        problem(
          s,
          `no biosample in the study with export_entity_id '${qs}' has sample_name '${s.name}'`,
        );
      // A sheet of several projects: each project's samples are looked for in the
      // study written in for it.
      const multiProblems = isMulti(v)
        ? sheetProjects(v as SheetVariant).flatMap((_, j) => {
            const want = truePicks(v as SheetVariant)[j + 1];
            const got = picks[j + 1];
            return got === want
              ? []
              : projectSamples(v as SheetVariant, j + 1).map((s) =>
                  problem(
                    s,
                    `no biosample in the study with export_entity_id '${got}' has sample_name '${s.name}'`,
                  ),
                );
          })
        : null;
      const problems = multiProblems
        ? multiProblems
        : qs !== STUDY.export_entity_id
          ? reals.map(notFound)
          : k === "refused"
            ? [
                notFound(reals[6]),
                notFound(reals[19]),
                notFound(reals[27]),
                problem(
                  SAMPLES[50],
                  "control sample_type 'control blank' has no template; every control sample_type needs one",
                ),
                {
                  item_id: PROJECT,
                  message: `project ${PROJECT} names study ${qs}, which you can't write to`,
                },
              ]
            : [];
      if (problems.length)
        return {
          ok: false,
          status: 422,
          detail: "items have problems",
          refused: {
            message: `${problems.length} items have problems`,
            problems,
          },
        };
      const warnings =
        k === "warnings"
          ? [
              problem(
                SAMPLES[12],
                "is flagged do-not-use, so presubmit leaves it out",
              ),
              problem(
                SAMPLES[34],
                "its biosample was made for an earlier run of this plate, and is reused",
              ),
            ]
          : [];
      return ok({
        presubmitted_preflight: btoa(
          ["presubmitted", v, picked, nonce].join("|"),
        ),
        warnings,
      });
    },
  ),
  resolveRoster: route(
    "POST /biosample/resolve-roster",
    "light",
    (rows: RosterRow[]) =>
      ok({
        rows: rows.map((x) => ({
          item_id: x.item_id,
          biosample_idx: SAMPLES[Number(x.item_id) - 1].biosample_idx,
          primary_study_idx:
            idxOf(x.primary_project?.export_entity_id) ?? STUDY.study_idx,
          secondary_study_idxs: (x.secondary_projects ?? []).flatMap(
            (p) => idxOf(p.export_entity_id) ?? [],
          ),
        })),
      }),
  ),
  inspectRunFolder: route(
    (b: { run_id?: string }) => `POST /run-folder/inspect ${b.run_id}`,
    "heavy",
    (b: { run_id?: string | null }) => {
      const id = b.run_id ?? "";
      if (knobs.inspect === "hang") return new Promise<R>(() => {});
      if (id.includes("/")) return no(422, "run_id must be a bare folder name");
      if (id !== RUN_ID)
        return no(404, `no run folder matches ${id} under any ingest root`);
      return ok({
        path: RUN_FOLDER,
        platform: "illumina",
        illumina: { instrument_run_id: RUN_ID, instrument_model: MODEL },
      });
    },
  ),
  lookupRuns: route(
    "POST /sequencing-run/lookup-by-instrument-run-id",
    "light",
    (ids: string[]) =>
      ok({
        resolved: world.run
          ? Object.fromEntries(
              ids.filter((i) => i === RUN_ID).map((i) => [i, RUN_IDX]),
            )
          : {},
        missing: world.run ? ids.filter((i) => i !== RUN_ID) : ids,
      }),
  ),
  runPools: route(
    (r: number) => `GET /sequencing-run/${r}/sequenced-pool`,
    "light",
    (r: number) =>
      r === RUN_IDX && world.run
        ? ok({
            sequencing_run_idx: r,
            sequenced_pool: world.pools.map((p) => ({
              sequenced_pool_idx: p.idx,
              sequencing_run_idx: r,
              run_preflight_filename: p.filename,
              extra_metadata: null,
              created_by_idx: 14,
              created_at: p.created_at,
            })),
            count: world.pools.length,
          })
        : no(404, "sequencing run not found"),
  ),
  poolSamples: route(
    (r: number, p: number) =>
      `GET /sequencing-run/${r}/sequenced-pool/${p}/sequenced-sample/list`,
    "light",
    (r: number, p: number) => {
      const pool = poolOf(r, p);
      if (!pool) return no(404, "sequenced pool not found");
      const samples = [...pool.items].map(([id, x]) => ({
        ...x,
        sequenced_pool_item_id: id,
        raw_read_count_r1r2: null,
        biological_read_count_r1r2: null,
        quality_filtered_read_count_r1r2: null,
        spikein_read_count_r1r2: null,
        ena_experiment_accession: null,
        ena_run_accession: null,
        biosample_accession: null,
        ena_sample_accession: null,
        fraction_passing_quality_filter: null,
      }));
      return ok({
        samples,
        count: samples.length,
        truncated: false,
        caller_system_role: "wet_lab_admin",
      });
    },
  ),
  poolCompletion: route(
    (r: number, p: number) =>
      `GET /sequencing-run/${r}/sequenced-pool/${p}/completion`,
    "tiny",
    (r: number, p: number) => {
      if (r !== RUN_IDX) return no(404, "sequencing run not found");
      const pool = poolOf(r, p);
      return pool
        ? ok(completion(pool))
        : no(422, `sequenced pool ${p} is not on sequencing run ${r}`);
    },
  ),
  sequencingRun: route(
    (r: number) => `GET /sequencing-run/${r}`,
    "tiny",
    (r: number) =>
      r === RUN_IDX && world.run
        ? ok({
            sequencing_run_idx: r,
            instrument_run_id: RUN_ID,
            platform: "illumina",
            instrument_model: MODEL,
          })
        : no(404, "sequencing run not found"),
  ),
  createRun: route("POST /sequencing-run", "light", () => {
    const had = world.run;
    world.run = true;
    return ok(
      {
        sequencing_run_idx: RUN_IDX,
        instrument_run_id: RUN_ID,
        platform: "illumina",
        instrument_model: MODEL,
      },
      had ? 200 : 201,
    );
  }),
  createPool: route(
    "POST /sequencing-run/7/sequenced-pool",
    "heavy",
    (_r: number, body: { run_preflight_filename?: string }) => {
      const filename = body.run_preflight_filename ?? "preflight.db";
      let p = world.pools.find((x) => x.filename === filename);
      if (p)
        return ok(
          { sequenced_pool_idx: p.idx, sequencing_run_idx: RUN_IDX },
          200,
        );
      const idx = world.pools.some((x) => x.idx === POOL_IDX)
        ? POOL_IDX + 1
        : POOL_IDX;
      p = {
        idx,
        filename,
        created_at: iso(Date.now()),
        meta: filename === poolFile("meta"),
        items: new Map(),
        load: null,
      };
      world.pools.push(p);
      return ok({ sequenced_pool_idx: idx, sequencing_run_idx: RUN_IDX }, 201);
    },
  ),
  createSequencedSample: route(
    (_r: number, p: number, b: { sequenced_pool_item_id: string }) =>
      `POST …/sequenced-pool/${p}/sequenced-sample ${b.sequenced_pool_item_id}`,
    "tiny",
    (
      r: number,
      p: number,
      b: { sequenced_pool_item_id: string; biosample_idx: number },
    ) => {
      const pool = poolOf(r, p);
      if (!pool) return no(404, "sequenced pool not found");
      if (
        knobs.load === "failAt40" &&
        !world.failedOnce &&
        pool.items.size === 39
      ) {
        world.failedOnce = true;
        return no(500, "deadlock detected");
      }
      const i = Number(b.sequenced_pool_item_id) - 1;
      const x = item(i);
      pool.items.set(b.sequenced_pool_item_id, x);
      return ok(
        { ...x, sequenced_pool_item_id: b.sequenced_pool_item_id },
        201,
      );
    },
  ),
  submitWorkTicket: route(
    "POST /work-ticket",
    "heavy",
    (b: { scope_target: { sequenced_pool_idx?: number } }) => {
      const pool = world.pools.find(
        (p) => p.idx === b.scope_target.sequenced_pool_idx,
      );
      if (!pool) return no(404, "sequenced pool not found");
      // A load in flight or done refuses another; one that failed or was cancelled doesn't.
      const ended =
        pool.load &&
        Date.now() - pool.load.at >= DONE_MS &&
        ["jobFailed", "cancelled"].includes(pool.load.progress);
      if ((pool.load && !ended) || knobs.load === "conflict409") {
        if (!pool.load || ended)
          pool.load = {
            at: Date.now() - 2_000,
            progress: knobs.progress,
            asv: knobs.asv,
          };
        return no(
          409,
          `a golay-demux ticket for sequenced pool ${pool.idx} is already in flight`,
        );
      }
      pool.load = { at: Date.now(), progress: knobs.progress, asv: knobs.asv };
      // The ticket was made; only its answer is lost.
      if (knobs.load === "timeout" && !world.timedOutOnce)
        return ((world.timedOutOnce = true), TIMEOUT(10));
      if (knobs.load === "netDrop" && !world.timedOutOnce)
        return (
          (world.timedOutOnce = true),
          no(0, "network error: TypeError: Failed to fetch")
        );
      return ok(
        { work_ticket_idx: 4101 + pool.idx * 10, state: "pending" },
        202,
      );
    },
  ),
  tickets: route(
    (q: { sequenced_pool_idx?: number }) =>
      `GET /work-ticket?sequenced_pool_idx=${q.sequenced_pool_idx ?? ""}`,
    "light",
    (q: { sequenced_pool_idx?: number }) => {
      const pool = world.pools.find((p) => p.idx === q.sequenced_pool_idx);
      const ts = pool ? tickets(pool) : [];
      return ok({ tickets: ts, count: ts.length });
    },
  ),

  // --- the per-sample results, once the ASVs are done ---
  lookupStudyBiosamples: route(
    "POST /study/…/biosample/lookup",
    "light",
    (_s: number, _k: string, values: string[]) =>
      ok({
        resolved: Object.fromEntries(
          values.map((v) => [v, SAMPLES[Number(v) - 81200]?.qb]),
        ),
        missing: [],
      }),
  ),
  references: route("GET /reference", "light", () =>
    ok(
      knobs.reference === "none"
        ? []
        : [
            {
              reference_idx: 4,
              name: "greengenes2",
              version: "2024.09",
              status: "active",
            },
          ],
    ),
  ),
  reference: route("GET /reference/4", "tiny", () =>
    ok({ reference_idx: 4, name: "gg2-2024.09", version: "2024.09" }),
  ),
  featureTable: route("POST /feature-table", "heavy", () => {
    const t = tableColumns(SAMPLES);
    return ok(
      featureTableAnswer(
        { parameters: { trim: 150 }, samples: t.columns },
        t.rows,
      ).slice().buffer,
    );
  }),
  sequenceRange: route(
    (p: number) => `GET /sequence-range/${p}`,
    "tiny",
    (p: number) => {
      const s = SAMPLES[p - 70_400];
      if (!s || !s.reads)
        return no(404, `prep_sample ${p} has no sequence range`);
      return ok({
        prep_sample_idx: p,
        sequence_idx_start: 1_000_000 * (s.i + 1),
        sequence_idx_stop: 1_000_000 * (s.i + 1) + s.reads - 1,
        created_at: "2026-10-16T19:10:00Z",
      });
    },
  ),
  studyBiosample: route(
    (_s: number, b: number) => `GET /study/30112/biosample/${b}`,
    "tiny",
    (_s: number, b: number) => {
      const s = SAMPLES[b - 81200];
      return s
        ? ok({
            biosample_idx: b,
            matrix_tube_id: s.tube,
            local_metadata: { sample_name: { value: s.name } },
          })
        : no(404, "biosample not found");
    },
  ),
};

// --- the Pyodide worker's pre-flight reads ---

let nonceSeq = 0;
async function preflight(req: {
  op: "read" | "studies" | "build";
  data?: Uint8Array;
  name?: string;
  projects?: [number, string][];
}) {
  const t0 = performance.now();
  const text = dec.decode(req.data?.subarray(0, 200) ?? new Uint8Array());
  const say = (what: string) =>
    log.unshift({
      at: Date.now(),
      what: `pyodide ${what}`,
      status: "ok",
      ms: Math.round(performance.now() - t0),
    });
  const parts = text.split("|");
  if (req.op === "studies") {
    await sleep(delay("light"));
    const [, v, picked, nonce] = parts;
    const picks = { ...decodePicks(picked), ...Object.fromEntries(req.projects ?? []) };
    say("studies");
    // The pre-flight holds each study on one project only.
    const ids = Object.values(picks).filter(Boolean);
    if (new Set(ids).size < ids.length)
      throw new Error(
        "Traceback (most recent call last):\n  …\nsqlite3.IntegrityError: UNIQUE constraint failed: project.study_export_entity_id",
      );
    return sheetRead(v as SheetVariant, "studies", {
      runId: runIdFor(),
      studies: picks,
      nonce,
    });
  }
  if (req.op !== "read") throw new Error("the demo reads sheets only");
  if (parts[0] === "presubmitted") {
    await sleep(delay("light"));
    say("read (presubmitted)");
    return sheetRead(parts[1] as SheetVariant, "presubmitted", {
      runId: runIdFor(),
      studies: decodePicks(parts[2]),
      nonce: parts[3],
    });
  }
  // A dropped sheet: the demo's own says what it is; any other follows the knob.
  const named = /^#demo sheet=(\w+) nonce=(\S+)/.exec(text);
  const kind = (named?.[1] as Knobs["sheet"]) ?? knobs.sheet;
  const nonce = named?.[2] ?? `f${++nonceSeq}`;
  if (kind === "reading") return new Promise<never>(() => {});
  await sleep(
    knobs.latency === "fast" ? 200 : knobs.latency === "slow" ? 4000 : 1200,
  );
  say(`read ${req.name}`);
  if (kind === "refused")
    throw new Error(
      "Traceback (most recent call last):\n  …\nValueError: missing required column(s): barcode, primer (closest: amplicon v1)",
    );
  if (kind === "noProject")
    throw new Error(
      "ValueError: Validation errors:\n  [Bioinformatics] QiitaID cell is empty; every project requires a non-empty value",
    );
  if (kind === "unrecognized")
    throw new Error(
      "ValueError: No registered pre-prep format matches this header",
    );
  return sheetRead(kind, "read", {
    runId: runIdFor(),
    studies: truePicks(kind),
    nonce,
  });
}
const runIdFor = () =>
  knobs.runIdOnSheet === "no"
    ? null
    : knobs.runIdOnSheet === "suffix"
      ? `${RUN_ID}_1`
      : RUN_ID;

export { FILE_NAMES };

// --- install / uninstall ---

const saved: Record<string, unknown> = {};
let savedAuth: PropertyDescriptor | undefined;
let savedPreflight = false;

export function install() {
  const target = api as unknown as Record<string, unknown>;
  for (const [k, fn] of Object.entries(mocks)) {
    if (!(k in saved)) saved[k] = target[k];
    target[k] = fn;
  }
  savedAuth ??= Object.getOwnPropertyDescriptor(auth, "isSet");
  Object.defineProperty(auth, "isSet", { get: () => true, configurable: true });
  (pyworker as unknown as { preflight: unknown }).preflight = preflight;
  savedPreflight = true;
}

export function uninstall() {
  const target = api as unknown as Record<string, unknown>;
  for (const [k, fn] of Object.entries(saved)) target[k] = fn;
  for (const k of Object.keys(saved)) delete saved[k];
  if (savedAuth) Object.defineProperty(auth, "isSet", savedAuth);
  savedAuth = undefined;
  // The worker's own method is on its prototype: removing the shadow restores it.
  if (savedPreflight)
    delete (pyworker as unknown as { preflight?: unknown }).preflight;
  savedPreflight = false;
}
