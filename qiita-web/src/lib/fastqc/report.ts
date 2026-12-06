// FastQC from the stored qc_report.json documents: parse a sample's report, call the
// modules its histograms can answer with FastQC's own pass/warn/fail rules, and rank a
// pool's samples worst first. The document's shape is owned by the producer,
// qiita-compute-orchestrator's jobs/qc_report.py.

export type Sev = "pass" | "warn" | "fail";
export type Point = "raw" | "filtered";
export type View = "both" | "r1" | "r2";

/** The modules the report can answer, in FastQC's order. */
export type ClientMod = "basic" | "psq" | "gc" | "len";
export type ModId =
  ClientMod | "pbq" | "tile" | "pbc" | "pbn" | "dup" | "over" | "adapt";
export type ModuleDef = {
  id: ModId;
  name: string;
  short: string;
  client: boolean;
};

/** Every FastQC module: the ones the report answers, then those it has no data for. */
export const MODULES: ModuleDef[] = [
  { id: "basic", name: "Basic Statistics", short: "Basic stats", client: true },
  {
    id: "psq",
    name: "Per sequence quality scores",
    short: "Seq quality",
    client: true,
  },
  { id: "gc", name: "Per sequence GC content", short: "Seq GC", client: true },
  {
    id: "len",
    name: "Sequence Length Distribution",
    short: "Length",
    client: true,
  },
  {
    id: "pbq",
    name: "Per base sequence quality",
    short: "Base quality",
    client: false,
  },
  {
    id: "tile",
    name: "Per tile sequence quality",
    short: "Tile",
    client: false,
  },
  {
    id: "pbc",
    name: "Per base sequence content",
    short: "Base content",
    client: false,
  },
  { id: "pbn", name: "Per base N content", short: "Base N", client: false },
  {
    id: "dup",
    name: "Sequence Duplication Levels",
    short: "Duplication",
    client: false,
  },
  {
    id: "over",
    name: "Overrepresented sequences",
    short: "Overrep.",
    client: false,
  },
  { id: "adapt", name: "Adapter Content", short: "Adapters", client: false },
];
export const CLIENT_MODS = MODULES.filter((m) => m.client).map(
  (m) => m.id as ClientMod,
);

/** A histogram as [value, count] pairs, ascending by value. */
export type Bins = [number, number][];

export type MateQc = {
  mate: 1 | 2;
  reads: number;
  totalBases: number;
  /** Null for reads without qualities. */
  meanQuality: number | null;
  /** Fractions, 0–1. */
  gc: number | null;
  n: number | null;
  minLength: number;
  maxLength: number;
  meanLength: number;
  /** Reads by their mean quality, rounded to a whole Phred score. */
  quality: Bins;
  /** Reads by their GC percent, rounded to a whole percent. */
  gcHist: Bins;
  length: Bins;
};

export type QcReport = {
  point: Point;
  layout: "paired" | "single";
  readPairs: number;
  /** Null when the sample has no reads. */
  r1: MateQc | null;
  r2: MateQc | null;
};

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const count = (v: unknown, what: string): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0)
    throw new Error(`${what}: expected a count, got ${JSON.stringify(v)}`);
  return v;
};
const num = (v: unknown, what: string): number => {
  if (typeof v !== "number" || !Number.isFinite(v))
    throw new Error(`${what}: expected a number, got ${JSON.stringify(v)}`);
  return v;
};
const numOrNull = (v: unknown, what: string) =>
  v == null ? null : num(v, what);

/** `{"36": 812, ...}` as ascending bins. */
export function parseHistogram(v: unknown, what: string): Bins {
  if (!isObj(v))
    throw new Error(`${what}: expected an object, got ${JSON.stringify(v)}`);
  return Object.entries(v)
    .map(([k, c]): [number, number] => {
      const x = Number(k);
      if (k.trim() === "" || !Number.isInteger(x))
        throw new Error(
          `${what}: bucket ${JSON.stringify(k)} is not a whole number`,
        );
      return [x, count(c, `${what}[${k}]`)];
    })
    .sort((a, b) => a[0] - b[0]);
}

function parseMate(v: unknown, mate: 1 | 2): MateQc | null {
  if (v == null) return null;
  const w = `r${mate}`;
  if (!isObj(v)) throw new Error(`${w}: expected an object`);
  return {
    mate,
    reads: count(v.reads, `${w}.reads`),
    totalBases: count(v.total_bases, `${w}.total_bases`),
    meanQuality: numOrNull(v.mean_quality, `${w}.mean_quality`),
    gc: numOrNull(v.gc_content, `${w}.gc_content`),
    n: numOrNull(v.n_content, `${w}.n_content`),
    minLength: count(v.min_length, `${w}.min_length`),
    maxLength: count(v.max_length, `${w}.max_length`),
    meanLength: num(v.mean_length, `${w}.mean_length`),
    quality: parseHistogram(v.quality_histogram, `${w}.quality_histogram`),
    gcHist: parseHistogram(v.gc_histogram, `${w}.gc_histogram`),
    length: parseHistogram(v.length_histogram, `${w}.length_histogram`),
  };
}

/** A stored qc_report.json; throws, naming the field, on a document of another shape. */
export function parseReport(v: unknown): QcReport {
  if (!isObj(v)) throw new Error("expected an object");
  if (v.point !== "raw" && v.point !== "filtered")
    throw new Error(
      `point: expected raw or filtered, got ${JSON.stringify(v.point)}`,
    );
  if (v.layout !== "paired" && v.layout !== "single")
    throw new Error(
      `layout: expected paired or single, got ${JSON.stringify(v.layout)}`,
    );
  if (!isObj(v.mates)) throw new Error("mates: expected an object");
  return {
    point: v.point,
    layout: v.layout,
    readPairs: count(v.read_pairs, "read_pairs"),
    r1: parseMate(v.mates.r1, 1),
    r2: parseMate(v.mates.r2, 2),
  };
}

// ---- Module calls ----------------------------------------------------------------

/** One module's verdict on one mate. `expected`: the library type always trips it
 *  (GC on an amplicon), so it is drawn faint and doesn't rank the sample. */
export type Call = { sev: Sev; expected?: boolean };

/** FastQC's limits.txt defaults. */
export const LIMITS = {
  quality: { warn: 27, fail: 20 },
  gc: { warn: 15, fail: 30 },
};

/** The most frequent mean quality; the lowest wins a tie, as FastQC's scan does. */
export function qualityMode(bins: Bins): number | null {
  let best: [number, number] | null = null;
  for (const b of bins) if (!best || b[1] > best[1]) best = b;
  return best && best[1] > 0 ? best[0] : null;
}

/** Per sequence quality scores: warn when the most frequent mean quality is at or
 *  below Q27, fail at or below Q20. */
export function qualityCall(m: MateQc): Call | null {
  const mode = qualityMode(m.quality);
  if (mode == null) return null;
  return {
    sev:
      mode <= LIMITS.quality.fail
        ? "fail"
        : mode <= LIMITS.quality.warn
          ? "warn"
          : "pass",
  };
}

export type GcFit = {
  /** Reads at each GC percent, 0–100. */
  observed: number[];
  /** The normal FastQC fits, scaled to the read count. */
  theoretical: number[];
  mode: number;
  sd: number;
  /** Sum of |observed − theoretical| as a percent of reads. */
  deviation: number;
};

/** FastQC's theoretical GC distribution: a normal centred on the mode (averaged over
 *  the bins within 10% of the peak, unless that run reaches either end), with the
 *  distribution's spread about it. */
export function gcFit(bins: Bins): GcFit | null {
  const d = new Array<number>(101).fill(0);
  for (const [x, c] of bins) if (x >= 0 && x <= 100) d[x] += c;
  const total = d.reduce((a, b) => a + b, 0);
  if (!total) return null;
  let first = 0;
  for (let i = 1; i < d.length; i++) if (d[i] > d[first]) first = i;
  const floor = d[first] - d[first] / 10;
  let sum = 0,
    k = 0,
    offTop = true,
    offBottom = true;
  for (let i = first; i < d.length; i++) {
    if (d[i] > floor) {
      sum += i;
      k++;
    } else {
      offTop = false;
      break;
    }
  }
  for (let i = first - 1; i >= 0; i--) {
    if (d[i] > floor) {
      sum += i;
      k++;
    } else {
      offBottom = false;
      break;
    }
  }
  const mode = offTop || offBottom ? first : sum / k;
  const sd =
    total > 1
      ? Math.sqrt(
          d.reduce((a, c, i) => a + (i - mode) ** 2 * c, 0) / (total - 1),
        )
      : 0;
  const theoretical = d.map((_, i) =>
    sd > 0
      ? (Math.exp(-((i - mode) ** 2) / (2 * sd * sd)) /
          (sd * Math.sqrt(2 * Math.PI))) *
        total
      : i === Math.round(mode)
        ? total
        : 0,
  );
  const deviation =
    (theoretical.reduce((a, t, i) => a + Math.abs(t - d[i]), 0) / total) * 100;
  return { observed: d, theoretical, mode, sd, deviation };
}

/** Per sequence GC content: warn when the reads stray from the normal by more than
 *  15% of reads, fail past 30%. */
export function gcCall(m: MateQc, amplicon: boolean): Call | null {
  const fit = gcFit(m.gcHist);
  if (!fit) return null;
  const sev: Sev =
    fit.deviation > LIMITS.gc.fail
      ? "fail"
      : fit.deviation > LIMITS.gc.warn
        ? "warn"
        : "pass";
  return amplicon && sev !== "pass" ? { sev, expected: true } : { sev };
}

/** Sequence Length Distribution: warn when the reads differ in length, fail when any
 *  has none. */
export function lengthCall(m: MateQc): Call | null {
  const seen = m.length.filter(([, c]) => c > 0);
  if (!seen.length) return null;
  return {
    sev: seen.some(([l]) => l === 0)
      ? "fail"
      : seen.length > 1
        ? "warn"
        : "pass",
  };
}

/** Length bins for the plot: one slot per length from one below the shortest to one
 *  above the longest, or, over `max` slots, FastQC-style groups of a round width. */
export function lengthSlots(
  bins: Bins,
  max = 120,
): { lo: number; hi: number; count: number }[] {
  const seen = bins.filter(([, c]) => c > 0);
  if (!seen.length) return [];
  const lo = Math.max(0, seen[0][0] - 1),
    hi = seen[seen.length - 1][0] + 1;
  const width =
    [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000].find(
      (w) => (hi - lo + 1) / w <= max,
    ) ?? 10000;
  const start = Math.floor(lo / width) * width;
  const slots = Array.from(
    { length: Math.floor(hi / width) - start / width + 1 },
    (_, i) => ({
      lo: start + i * width,
      hi: start + (i + 1) * width - 1,
      count: 0,
    }),
  );
  for (const [l, c] of seen)
    slots[Math.floor(l / width) - start / width].count += c;
  return slots;
}

export type MateCalls = Record<ClientMod, Call | null>;

/** Every module the report answers, for one mate. Basic Statistics always passes. */
export function mateCalls(m: MateQc, amplicon: boolean): MateCalls {
  return {
    basic: { sev: "pass" },
    psq: qualityCall(m),
    gc: gcCall(m, amplicon),
    len: lengthCall(m),
  };
}

// ---- Ranking a pool ----------------------------------------------------------------

export type Cell = Call & { mate: 1 | 2 };
const SEV_RANK: Record<Sev, number> = { pass: 0, warn: 1, fail: 2 };

/** What a call counts for when ranking samples: an expected one counts nothing. */
export const weight = (c: Call | null) =>
  !c || c.expected ? 0 : c.sev === "fail" ? 3 : c.sev === "warn" ? 1 : 0;

/** The worse of two mates' calls; R1 on a tie. */
export function worse(a: Cell | null, b: Cell | null): Cell | null {
  if (!a || !b) return a ?? b;
  return weight(b) > weight(a) ||
    (weight(b) === weight(a) && SEV_RANK[b.sev] > SEV_RANK[a.sev])
    ? b
    : a;
}

export const matesOf = (rep: QcReport, view: View): MateQc[] =>
  (view === "r1"
    ? [rep.r1]
    : view === "r2"
      ? [rep.r2]
      : [rep.r1, rep.r2]
  ).filter((m): m is MateQc => m != null);

/** Each module's call over the mates shown: the worse mate's, under R1+R2. */
export function mergeCalls(
  mates: MateQc[],
  amplicon: boolean,
): Record<ClientMod, Cell | null> {
  const per = mates.map((m) => ({
    mate: m.mate,
    calls: mateCalls(m, amplicon),
  }));
  return Object.fromEntries(
    CLIENT_MODS.map((id) => [
      id,
      per
        .map(({ mate, calls }): Cell | null =>
          calls[id] ? { ...calls[id], mate } : null,
        )
        .reduce(worse, null),
    ]),
  ) as Record<ClientMod, Cell | null>;
}

/** GC and mean quality over the mates shown, weighted by their bases. */
export function combine(mates: MateQc[]): {
  gc: number | null;
  meanQuality: number | null;
} {
  const avg = (f: (m: MateQc) => number | null) => {
    const has = mates.filter((m) => f(m) != null && m.totalBases > 0);
    const bases = has.reduce((a, m) => a + m.totalBases, 0);
    return bases
      ? has.reduce((a, m) => a + f(m)! * m.totalBases, 0) / bases
      : null;
  };
  return { gc: avg((m) => m.gc), meanQuality: avg((m) => m.meanQuality) };
}

/** One pool member, with what the page knows of it. */
export type PoolSample = {
  item: string;
  biosample: string | null;
  blank: boolean;
  /** The report at the point shown; null when none is stored. */
  report: QcReport | null;
  /** Why a stored report could not be read. */
  error?: string;
};

export type Row = PoolSample & {
  cells: Record<ClientMod, Cell | null> | null;
  score: number;
  reads: number | null;
  gc: number | null;
  meanQuality: number | null;
};

/** The table's rows, worst first: no reads, then by summed call weight, then fewest
 *  reads; samples without a report last. */
export function buildRows(
  samples: PoolSample[],
  view: View,
  amplicon: boolean,
): Row[] {
  return samples
    .map((s): Row => {
      if (!s.report)
        return {
          ...s,
          cells: null,
          score: -1,
          reads: null,
          gc: null,
          meanQuality: null,
        };
      const mates = matesOf(s.report, view);
      const cells = mates.length ? mergeCalls(mates, amplicon) : null;
      return {
        ...s,
        cells,
        score:
          s.report.readPairs === 0
            ? 100
            : cells
              ? CLIENT_MODS.reduce((a, id) => a + weight(cells[id]), 0)
              : 0,
        reads: s.report.readPairs,
        ...combine(mates),
      };
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        (a.reads ?? Infinity) - (b.reads ?? Infinity) ||
        a.item.localeCompare(b.item, "en", { numeric: true }),
    );
}

/** The mate and module a sample's report opens on: its worst call. */
export function firstLook(
  rep: QcReport,
  view: View,
  amplicon: boolean,
): { mate: 1 | 2; mod: ClientMod } {
  const mates = matesOf(rep, view);
  let best: { mate: 1 | 2; mod: ClientMod; w: number } = {
    mate: mates[0]?.mate ?? 1,
    mod: "basic",
    w: 0,
  };
  for (const m of mates) {
    const calls = mateCalls(m, amplicon);
    for (const id of CLIENT_MODS)
      if (weight(calls[id]) > best.w)
        best = { mate: m.mate, mod: id, w: weight(calls[id]) };
  }
  return { mate: best.mate, mod: best.mod };
}

// ---- The pool at a glance ------------------------------------------------------------

/** A control, by the pool roster's host-filter resolution (a negative or positive
 *  control's sample type, or its "control sample" host marker), or BLANK in the
 *  item id, the FASTQ name bcl-convert writes from the sample name. */
export const isBlank = (s: {
  sequenced_pool_item_id: string;
  host_filter?: { outcome: string } | null;
}) =>
  s.host_filter?.outcome === "control" ||
  /(^|[^a-z])blank/i.test(s.sequenced_pool_item_id);

export const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** A sample under this share of the samples' median is low; a blank over it is high. */
export const LOOK_SHARE = 0.1;

/** `passingQc`: the roster's reads passing QC, where counted. */
export type Dot = {
  item: string;
  blank: boolean;
  reads: number;
  passingQc?: number | null;
};
export type Look = Dot & {
  why: "No reads" | "Low reads" | "High blank" | "None pass QC";
};

export function glance(dots: Dot[]) {
  const bio = dots.filter((d) => !d.blank);
  const blanks = dots.filter((d) => d.blank);
  const med = median(bio.map((d) => d.reads));
  const blankMed = median(blanks.map((d) => d.reads));
  const cut = med == null ? null : LOOK_SHARE * med;
  const look: Look[] =
    cut == null
      ? []
      : [
          ...blanks
            .filter((d) => d.reads > cut)
            .sort((a, b) => b.reads - a.reads)
            .map((d): Look => ({ ...d, why: "High blank" })),
          ...bio
            .filter((d) => d.reads < cut)
            .sort((a, b) => a.reads - b.reads)
            .map((d): Look => ({
              ...d,
              why: d.reads ? "Low reads" : "No reads",
            })),
        ];
  // Reads that all failed QC, which a raw count doesn't show.
  for (const d of bio)
    if (
      d.passingQc === 0 &&
      d.reads > 0 &&
      !look.some((l) => l.item === d.item)
    )
      look.push({ ...d, why: "None pass QC" });
  return {
    samples: bio.length,
    blanks: blanks.length,
    median: med,
    /** The blanks' median as a share of the samples'. */
    blankShare: med && blankMed != null ? blankMed / med : null,
    look,
  };
}
