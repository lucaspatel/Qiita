// Fake data for the Ideas mockups: one MiSeq i100 run, its pools and samples,
// failed tickets and QC checks. Seeded, so every load draws the same thing.

import { COLS_384, ROWS_384 } from '$lib/plate';

export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const normal = (r: () => number) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());

export const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  if (!s.length) return NaN;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const quantile = (v: number[], q: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))];
};

/** Colors. Categorical in fixed order (validated: CVD ΔE ≥ 13 adjacent); status for state only. */
export const CAT = ['#0d9488', '#7c3aed', '#ea580c', '#2563eb'];
export const STATUS = { ok: '#16a34a', warn: '#d97706', fail: '#dc2626' } as const;
export const INK = { axis: '#d1d5db', grid: '#f3f4f6', muted: '#6b7280', mark: '#9ca3af' };

export const RUN = { id: 'i100-0412', instrument: 'MiSeq i100', date: '2026-11-28', idx: 412 };

export type Severity = 'pass' | 'warn' | 'fail';
export type Sample = {
  id: string;
  well: string;
  row: number;
  col: number;
  blank: boolean;
  biosample: string | null;
  raw: number;
  filtered: number;
  sampleType: string;
  /** Why it's interesting, for the mockups that call it out. */
  tag?: 'failed' | 'contaminated' | 'low-column' | 'resequenced';
};

const TYPES = ['stool', 'saliva', 'skin'];

/** One pool's samples. `size` 384 fills a plate; smaller ones fill row-major. */
export function makePool(pool: number, size: number, seed: number, opts: { lowCol?: number; contaminated?: boolean } = {}): Sample[] {
  const r = rng(seed);
  const wells = ROWS_384.flatMap((row, ri) => COLS_384.map((col) => ({ well: `${row}${col}`, row: ri, col })));
  const out: Sample[] = [];
  let n = 0;
  // Blanks in columns 12 and 24 (32 of 384, ~8%); a small pool gets every 12th well.
  const isBlank = (col: number, i: number) => (size === 384 ? col === 12 || col === 24 : i % 12 === 11);
  for (let i = 0; i < size; i++) {
    const w = wells[i];
    const blank = isBlank(w.col, i);
    let raw = blank ? Math.round(Math.exp(6.3 + 0.9 * normal(r))) : Math.round(Math.exp(Math.log(58000) + 0.42 * normal(r)));
    let tag: Sample['tag'];
    if (!blank && opts.lowCol && w.col === opts.lowCol) {
      raw = Math.round(raw * (0.06 + 0.06 * r()));
      tag = 'low-column';
    }
    if (!blank && (i === 77 || i === 211 || i === 340) && size === 384) {
      raw = i === 211 ? 0 : Math.round(40 + r() * 300);
      tag = 'failed';
    }
    if (blank && opts.contaminated && w.well === 'H12') {
      raw = 31840;
      tag = 'contaminated';
    }
    const filtered = Math.round(raw * (0.86 + 0.08 * r()));
    if (!blank) n++;
    out.push({
      id: blank ? `BLANK.${pool}.${w.well}` : `${11788}.S${String(n + (pool % 100) * 400).padStart(5, '0')}`,
      well: w.well,
      row: w.row,
      col: w.col,
      blank,
      biosample: blank ? null : `SAMEA${(11423000 + pool * 977 + n).toString()}`,
      raw,
      filtered,
      sampleType: TYPES[Math.floor(r() * 3)],
      tag
    });
  }
  return out;
}

export const POOL = { id: 25004, name: 'P25004', samples: makePool(25004, 384, 11, { lowCol: 7, contaminated: true }) };

export const RUN_POOLS = [
  { id: 25004, name: 'P25004', study: 'Infant gut cohort', samples: POOL.samples },
  { id: 25005, name: 'P25005', study: 'Oral microbiome', samples: makePool(25005, 96, 23) },
  { id: 25006, name: 'P25006', study: 'Skin swab pilot', samples: makePool(25006, 192, 37) },
  { id: 25007, name: 'P25007', study: 'Infant gut cohort', samples: makePool(25007, 96, 41, { contaminated: false }).map((s, i) => (i === 40 ? { ...s, raw: 0, filtered: 0, tag: 'failed' as const } : s)) }
];

/** Outlier rules over the non-blank samples' passing-QC reads. */
export function outliers(samples: Sample[]) {
  const bio = samples.filter((s) => !s.blank);
  const med = median(bio.map((s) => s.filtered));
  const top = quantile(bio.map((s) => s.filtered), 0.99);
  return bio.flatMap((s) => {
    const why = s.filtered === 0 ? 'No reads' : s.filtered < med * 0.1 ? '< 10% of median' : s.filtered >= top ? 'Top 1%' : null;
    return why ? [{ s, why }] : [];
  });
}


// ---- Failed tickets -----------------------------------------------------------

export type FailedTicket = {
  idx: number;
  action: string;
  step: string;
  stage: 'submit' | 'run' | 'ingest';
  type: 'transient' | 'permanent';
  reason: string;
  /** The reason with sample-specific bits taken out, which tickets group on. */
  pattern: string;
  pool: string;
  sample: string;
  retries: number;
  at: string;
  log: string[];
};

type FailDef = Pick<FailedTicket, 'action' | 'step' | 'stage' | 'type' | 'pattern' | 'log'> & { reason: (s: string) => string };
const FAILS: FailDef[] = [
  {
    action: 'amplicon-rapid-16s',
    step: 'denoise',
    stage: 'run',
    type: 'permanent',
    pattern: 'Too few reads to denoise (< 500 after filtering)',
    reason: (s) => `${s}: too few reads to denoise (212 < 500 after filtering)`,
    log: ['[deblur] trimming to 150 nt', '[deblur] 212 reads in, 0 sequences out', 'error: no sequences survived; minimum is 500 reads', 'exit 3']
  },
  {
    action: 'host-filter',
    step: 'bowtie2',
    stage: 'run',
    type: 'transient',
    pattern: 'SLURM job killed: out of memory',
    reason: (s) => `${s}: SLURM job 8812331 killed: out of memory (16G)`,
    log: ['[miint] host_filter GRCh38+T2T', '[bowtie2] loading index (3.4 GB)', 'slurmstepd: error: Detected 1 oom_kill event', 'exit 137']
  },
  {
    action: 'amplicon-rapid-16s',
    step: 'classify',
    stage: 'run',
    type: 'transient',
    pattern: 'Data plane unavailable',
    reason: () => 'Flight DoPut failed: data plane unavailable (connection refused)',
    log: ['[classify] 1,412 ASVs against GG2 2024.09', '[flight] DoPut lake.feature_taxonomy', 'error: connection refused (127.0.0.1:50051)', 'retrying in 30s… gave up after 3 tries']
  },
  {
    action: 'demux',
    step: 'golay',
    stage: 'ingest',
    type: 'permanent',
    pattern: 'Barcode not in sample sheet',
    reason: (s) => `${s}: barcode TCCCTTGTCTCC not in the sample sheet`,
    log: ['[golay] 384 barcodes loaded', '[golay] 2.1% reads unassigned', 'error: barcode TCCCTTGTCTCC not in the sample sheet', 'exit 2']
  }
];

export const FAILED: FailedTicket[] = (() => {
  const r = rng(5);
  const pools = RUN_POOLS.map((p) => p.name);
  const weights = [17, 9, 6, 2];
  const out: FailedTicket[] = [];
  let idx = 90412;
  FAILS.forEach((f, k) => {
    for (let i = 0; i < weights[k]; i++) {
      const pool = k === 3 ? 'P25005' : pools[Math.floor(r() * (k === 0 ? 2 : 4))];
      const sample = `11788.S${String(Math.floor(r() * 9000) + 1000).padStart(5, '0')}`;
      out.push({
        idx: idx++,
        action: f.action,
        step: f.step,
        stage: f.stage,
        type: f.type,
        pattern: f.pattern,
        reason: f.reason(sample),
        pool,
        sample,
        retries: f.type === 'transient' ? 1 + Math.floor(r() * 3) : 0,
        at: `2026-11-${28 + Math.floor(r() * 3)} ${String(8 + Math.floor(r() * 12)).padStart(2, '0')}:${String(Math.floor(r() * 60)).padStart(2, '0')}`,
        log: f.log
      });
    }
  });
  return out;
})();

// ---- QC checks ----------------------------------------------------------------

export type Check = { name: string; value: string; threshold: string; severity: Severity; reason: string };
export const CHECK_NAMES = ['data_type', 'composition', 'host_fraction', 'read_retention', 'amplicon_region', 'orientation', 'classifier'];

export function checks(s: Sample): Check[] {
  const r = rng(s.raw + s.row * 31 + s.col);
  const retention = s.raw ? s.filtered / s.raw : 0;
  const host = s.sampleType === 'skin' ? (r() < 0.06 ? 0.55 : 0.1 + 0.32 * r()) : s.sampleType === 'saliva' ? 0.05 + 0.2 * r() : 0.002 + 0.01 * r();
  const region = s.raw < 1000 ? 0.62 : 0.97 + 0.03 * r();
  const fwd = 0.5 + 0.015 * normal(r);
  const cls = s.raw < 1000 ? 0.41 : 0.88 + 0.1 * r();
  const sev = (bad: boolean, worse: boolean): Severity => (worse ? 'fail' : bad ? 'warn' : 'pass');
  return [
    { name: 'data_type', value: '16S amplicon', threshold: '16S amplicon', severity: 'pass', reason: 'Matches the prep.' },
    { name: 'composition', value: s.raw < 1000 ? 'N 4.1%' : 'N 0.02%', threshold: 'N < 1%', severity: sev(false, s.raw < 1000), reason: s.raw < 1000 ? 'Many ambiguous bases.' : 'Base mix as expected.' },
    { name: 'host_fraction', value: `${(host * 100).toFixed(1)}%`, threshold: '< 50%', severity: sev(host > 0.4, host > 0.5), reason: host > 0.4 ? 'Much of the sample is host.' : 'Little host.' },
    { name: 'read_retention', value: `${(retention * 100).toFixed(1)}%`, threshold: '≥ 80%', severity: sev(retention < 0.86, retention < 0.8), reason: retention < 0.8 ? 'Most reads failed QC.' : 'Most reads pass QC.' },
    { name: 'amplicon_region', value: `V4 ${(region * 100).toFixed(0)}%`, threshold: '≥ 90% V4', severity: sev(false, region < 0.9), reason: region < 0.9 ? 'Reads align outside V4.' : 'Reads cover V4.' },
    { name: 'orientation', value: `${(fwd * 100).toFixed(0)}% fwd`, threshold: '40–60%', severity: sev(Math.abs(fwd - 0.5) > 0.04, Math.abs(fwd - 0.5) > 0.1), reason: 'Mixed orientation, as expected for this prep.' },
    { name: 'classifier', value: `${(cls * 100).toFixed(0)}% genus`, threshold: '≥ 70%', severity: sev(cls < 0.87, cls < 0.7), reason: cls < 0.7 ? 'Few reads classify to genus.' : 'Classifies well.' }
  ];
}
export const worst = (cs: Check[]): Severity => (cs.some((c) => c.severity === 'fail') ? 'fail' : cs.some((c) => c.severity === 'warn') ? 'warn' : 'pass');

// ---- Per-sample read QC (fastp-like) -----------------------------------------------

/** What makes a sample's reads odd, for the few the Sample QC mockup calls out. */
export type QcOdd = { gcShift?: number; tailDrop?: boolean; short?: boolean };
export type ReadQc = { qual: number[]; gc: number[]; len: number[] };
/** The pool's spread per position: quartiles across its samples. */
export type Band = { lo: number[]; mid: number[]; hi: number[] };
/** Mean quality by position (150 cycles), GC histogram (% of reads in 2% bins), read
 *  length histogram (% of reads, 100–151 bp). Fewer reads, noisier curves. */
export function readQc(seed: number, mate: 1 | 2, reads: number, opts: QcOdd & { filtered?: boolean } = {}): ReadQc {
  const r = rng(seed * 7 + mate);
  const level = 0.9 * normal(r);
  const drop = (mate === 2 ? 5 : 2.5) * (1 + 0.2 * normal(r));
  const noise = 0.06 + 6 / Math.sqrt(Math.max(reads, 20));
  const qual = Array.from({ length: 150 }, (_, i) => {
    let q = 35.5 + level - (drop * i * i) / 22500 - (i < 4 ? 3 - i : 0) + noise * normal(r);
    if (opts.tailDrop && mate === 2 && i > 95) q -= (14 * (i - 95) ** 2) / 3025;
    // Filtering trims the low-quality tails, so what is left reads better.
    return opts.filtered && q < 30 ? 30 - (30 - q) * 0.3 : q;
  });
  const gcMean = 54 + 1.1 * normal(r) + (opts.gcShift ?? 0);
  const gcRaw = Array.from({ length: 50 }, (_, b) => Math.exp(-((b * 2 + 1 - gcMean) ** 2) / (2 * 3.5 ** 2)) * (1 + noise * normal(r)));
  const len = Array.from({ length: 52 }, (_, i) => (opts.short ? Math.exp(-((i - 18) ** 2) / 60) * 0.6 : 0) + (i === 51 ? 1 : 0));
  return { qual, gc: pct(gcRaw), len: pct(len) };
}
const pct = (v: number[]) => {
  const sum = v.reduce((a, b) => a + Math.max(0, b), 0);
  return v.map((d) => (Math.max(0, d) / sum) * 100);
};

// ---- Attrition --------------------------------------------------------------------

export const STAGES = ['Raw', 'Passed QC', 'Masked', 'ASVs'] as const;
export type Attr = { s: Sample; reached: number; stoppedAt: string | null; reason: string | null; asvs: number };
export function attrition(samples: Sample[]): Attr[] {
  return samples.map((s, i) => {
    if (s.raw === 0) return { s, reached: 0, stoppedAt: 'Raw', reason: 'No reads demultiplexed', asvs: 0 };
    if (s.blank) return { s, reached: 2, stoppedAt: 'Masked', reason: 'Control: left out of the cohort', asvs: Math.round(s.filtered / 900) };
    if (s.filtered < 500) return { s, reached: 1, stoppedAt: 'Passed QC', reason: 'Below 500 reads after QC', asvs: 0 };
    if (s.filtered < 5000) return { s, reached: 2, stoppedAt: 'Masked', reason: 'Masked: rarefaction depth 5,000', asvs: 0 };
    return { s, reached: 3, stoppedAt: null, reason: null, asvs: Math.round(80 + (s.filtered / 58000) * 140 + (i % 37)) };
  });
}

// ---- Diversity --------------------------------------------------------------------

export const GROUPS = ['stool', 'saliva', 'skin'];
export const alpha = (() => {
  const r = rng(99);
  const base: Record<string, [number, number]> = { stool: [4.6, 210], saliva: [3.9, 140], skin: [3.1, 95] };
  return POOL.samples
    .filter((s) => !s.blank && s.filtered > 5000)
    .map((s) => {
      const [h, o] = base[s.sampleType];
      return { s, group: s.sampleType, shannon: h + 0.45 * normal(r), observed: Math.max(20, Math.round(o + 35 * normal(r))) };
    });
})();

/** Rarefaction: observed features at each depth, a saturating curve toward `observed`. */
export function rarefaction(observed: number, depth: number) {
  const k = depth / 8;
  return Array.from({ length: 21 }, (_, i) => {
    const d = (i / 20) * depth;
    return { d, y: observed * (1 - Math.exp(-d / k)) * (d / (d + 200)) };
  });
}

// ---- Resequenced --------------------------------------------------------------------

export const RESEQ = (() => {
  const r = rng(7);
  const runs = ['i100-0391', 'i100-0398', 'i100-0412'];
  return Array.from({ length: 9 }, (_, i) => {
    const first = Math.round(Math.exp(Math.log(7000) + 0.45 * normal(r)));
    const seen = [
      { run: runs[i % 2], pool: i % 2 ? 'P24981' : 'P24957', reads: first },
      { run: runs[2], pool: i < 6 ? 'P25004' : 'P25007', reads: Math.round(first * (0.8 + 2.2 * r())) }
    ];
    if (i === 2) seen.splice(1, 0, { run: 'i100-0398', pool: 'P24981', reads: Math.round(first * 0.7) });
    const total = seen.reduce((a, b) => a + b.reads, 0);
    return { biosample: `SAMEA${11421200 + i * 37}`, sample: `11788.S${String(204 + i * 13).padStart(5, '0')}`, seen, total };
  });
})();
export const TOPUP_TARGET = 20000;

export const fmt = (n: number) => n.toLocaleString('en');
export const compactN = (n: number) => Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
