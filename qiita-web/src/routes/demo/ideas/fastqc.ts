// Fake FastQC reports for the FastQC mockup: every well of the 16S pool, per mate, with
// FastQC's modules, thresholds and pass/warn/fail calls. Seeded, so every load draws
// the same thing.

import { POOL, normal, rng, type Sample, type Severity } from './data';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const avg = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

export type Mod = 'basic' | 'pbq' | 'psq' | 'pbc' | 'gc' | 'n' | 'len' | 'dup' | 'over' | 'adapt';
/** FastQC's modules in its order. `today`: what qc_report already carries feeds it.
 *  `amplicon`: why FastQC flags it on every 16S library. */
export const MODULES: { id: Mod; name: string; short: string; today: boolean; amplicon?: string }[] = [
  { id: 'basic', name: 'Basic Statistics', short: 'Basic stats', today: true },
  { id: 'pbq', name: 'Per base sequence quality', short: 'Base quality', today: false },
  { id: 'psq', name: 'Per sequence quality scores', short: 'Seq quality', today: true },
  { id: 'pbc', name: 'Per base sequence content', short: 'Base content', today: false, amplicon: 'every read starts at the same primer.' },
  { id: 'gc', name: 'Per sequence GC content', short: 'Seq GC', today: true },
  { id: 'n', name: 'Per base N content', short: 'Base N', today: false },
  { id: 'len', name: 'Sequence Length Distribution', short: 'Length', today: true },
  { id: 'dup', name: 'Sequence Duplication Levels', short: 'Duplication', today: false, amplicon: 'most reads are copies of a few amplicons.' },
  { id: 'over', name: 'Overrepresented sequences', short: 'Overrep.', today: false, amplicon: 'the top hits are the most common amplicons.' },
  { id: 'adapt', name: 'Adapter Content', short: 'Adapters', today: false }
];

const LEN = 151;
/** FastQC's position groups for 151 bp: 1–9, then fives. */
export const BINS: [number, number][] = [
  ...Array.from({ length: 9 }, (_, i): [number, number] => [i + 1, i + 1]),
  ...Array.from({ length: 29 }, (_, i): [number, number] => [10 + i * 5, Math.min(14 + i * 5, LEN)])
];
export const binLabel = ([a, b]: [number, number]) => (a === b ? `${a}` : `${a}-${b}`);
const binned = (v: number[]) => BINS.map(([a, b]) => avg(v.slice(a - 1, b)));

export const DUP_LEVELS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '>10', '>50', '>100', '>500', '>1k', '>5k', '>10k'];
const DUP_MULT = [1, 2, 3, 4, 5, 6, 7, 8, 9, 25, 75, 300, 750, 3000, 7500, 15000];
const DUP_SHAPE = [7, 1.6, 0.9, 0.6, 0.5, 0.4, 0.35, 0.3, 0.3, 2.5, 4, 12, 17, 31, 17, 5];

export const ADAPTERS = ['Illumina Universal Adapter', "Illumina Small RNA 3' Adapter", "Illumina Small RNA 5' Adapter", 'Nextera Transposase Sequence', 'PolyA', 'PolyG'];

// V4 reads from the 515F/806R primers: the start of each mate is near-fixed.
const START = {
  1: 'TACGGAGGGTGCAAGCGTTAATCGGAATTACTGGGCGTAAAGCGCACGCA',
  2: 'CCTGTTTGCTCCCCACGCTTTCGCACCTCAGCGTCAGTAATGGTCCAGTA'
};
const ASV = {
  1: [
    'TACGGAGGATCCGAGCGTTATCCGGATTTATTGGGTTTAAAGGGAGCGTA',
    'TACGTAGGTGGCAAGCGTTATCCGGATTTATTGGGCGTAAAGCGAGCGCA',
    'TACGTAGGGGGCAAGCGTTATCCGGATTTACTGGGTGTAAAGGGAGCGTA',
    'TACGGAGGGTGCAAGCGTTAATCGGAATTACTGGGCGTAAAGCGCACGCA',
    'TACGTAGGGTGCAAGCGTTATCCGGAATTATTGGGCGTAAAGGGCTCGTA',
    'TACGTAGGGGGCGAGCGTTATCCGGATTCATTGGGCGTAAAGCGCGCGCA',
    'TACGGAGGGTGCGAGCGTTAATCGGAATAACTGGGCGTAAAGGGCACGCA'
  ],
  2: [
    'CCTGTTCGCTACCCATGCTTTCGAGCCTCAGCGTCAGTTGCAGACCAGAG',
    'CCTGTTTGCTCCCCACGCTTTCGCACCTCAGCGTCAGTAATGGTCCAGTA',
    'CCTGTTTGATACCCACACTTTCGAGCATCAGCGTCAGTTACAGTCCAGTA',
    'CCTGTTTGCTCCCCACGCTTTCGCGCCTCAGCGTCAGTTACAGACCAGAA',
    'CCTGTTCGCTCCCCACGCTTTCGTCCCTCAGCGTCAGTAGCAGTCCAGAA',
    'CCTGTTTGCTACCCACGCTTTCGTGCCTCAGTGTCAGTTGCAGTCCAGAA',
    'CCTGTTTGCTCCCCACGCTTTCGCACATCAGCGTCAGTTACAGTCCAGAA'
  ]
};
const PHIX = { 1: 'GAGTTTTATCGCTTCCATGACGCAGAAGTTAACACTTTCGGATATTTCTG', 2: 'ACCTTTCGCCATCAACTAACGATTCTGTCAAAAACTGACGCGTTGGATGA' };
const DIMER = { 1: 'GGACTACCAGGGTATCTAATATCTCGTATGCCGTCTTCTGCTTGAAAAAA', 2: 'ATTAGAAACCCGTGTAGTCCTTACCGCGGCTGCTGGCACGTAGTTAGCCG' };
const PCR1 = 'AATGATACGGCGACCACCGAGATCTACACTCTTTCCCTACACGACGCTCT';

/** What makes a well's reads odd, for the few the mockup calls out. */
export type Odd = { tail?: number; insert?: boolean; phix?: number; dimer?: number; gcMix?: number };

export type Box = { lo: number; q1: number; med: number; q3: number; hi: number; mean: number };
export type Over = { seq: string; count: number; pct: number; source: string };
export type Call = { sev: Severity; expected: boolean };
export type MateReport = {
  mate: 1 | 2;
  reads: number;
  bases: number;
  gc: number;
  meanQ: number;
  remaining: number;
  pbq: Box[];
  /** Reads by their mean quality, Q0–41. */
  psq: number[];
  pbc: { A: number; C: number; G: number; T: number }[];
  gcObs: number[];
  gcTheo: number[];
  n: number[];
  len: [number, number][];
  dup: { dedup: number[]; total: number[] };
  over: Over[];
  adapt: { name: string; v: number[] }[];
  calls: Record<Mod, Call>;
};

const sev = (v: number, warn: number, fail: number): Severity => (v > fail ? 'fail' : v > warn ? 'warn' : 'pass');

function mateReport(seed: number, mate: 1 | 2, reads: number, odd: Odd): MateReport {
  const r = rng(seed * 7 + mate);
  const noise = 5 / Math.sqrt(Math.max(reads, 20));

  // Quality by position: high, a small dip on the first cycles, a slow 3' fall (R2 more).
  const level = 0.8 * normal(r);
  const drop = (mate === 2 ? 5 : 2.5) * (1 + 0.2 * normal(r));
  const pos = Array.from({ length: LEN }, (_, i) => {
    let m = 35.5 + level - (drop * i * i) / 22500 - (i < 4 ? 3 - i : 0);
    let spread = 1.6 + 5 * (i / LEN) ** 2;
    if (odd.tail && mate === 2 && i > 95) {
      const k = ((i - 95) / 55) ** 2;
      m -= 19 * odd.tail * k;
      spread += 6 * odd.tail * k;
    }
    m += noise * 3 * normal(r);
    spread *= 1 + noise * 2;
    const q3 = Math.min(39, m + 0.8 * spread);
    return { lo: clamp(m - 1.9 * spread, 2, 39), q1: clamp(m - 0.55 * spread, 2, 39), med: Math.min(q3, m + 0.35 * spread), q3, hi: Math.min(40, m + 1.2 * spread), mean: m };
  });
  const pbq = BINS.map(([a, b]) => {
    const g = pos.slice(a - 1, b);
    const k = (key: keyof Box) => avg(g.map((p) => p[key]));
    return { lo: k('lo'), q1: k('q1'), med: k('med'), q3: k('q3'), hi: k('hi'), mean: k('mean') };
  });
  const meanQ = avg(pos.map((p) => p.mean));

  // Reads by mean quality: a peak just above the mean and a long left tail.
  const qsd = 1.1 + 0.25 * avg(pos.map((p) => p.q3 - p.q1));
  const psq = Array.from({ length: 42 }, (_, q) => 0.94 * Math.exp(-((q - meanQ - 0.8) ** 2) / (2 * qsd ** 2)) + 0.06 * Math.exp(-((q - meanQ + 7) ** 2) / 50));
  const psqSum = psq.reduce((a, b) => a + b, 0);
  const psqN = psq.map((d) => Math.max(0, Math.round((d / psqSum) * reads * (1 + noise * normal(r)))));

  // Base content: near-fixed at the primer end, settling but never even (one locus).
  const cr = rng(mate * 101);
  const pbcPos = Array.from({ length: LEN }, (_, i) => {
    const top = i < 50 ? START[mate][i] : 'ACGT'[Math.floor(cr() * 4)];
    let d = 0.32 + 0.6 * Math.exp(-i / 22);
    if (cr() < 0.2) d = Math.max(d, 0.6 + 0.2 * cr());
    const rest = [cr(), cr(), cr()];
    const rs = rest.reduce((a, b) => a + b, 0);
    const others = 'ACGT'.split('').filter((b) => b !== top);
    const out: Record<string, number> = { [top]: d };
    others.forEach((b, k) => (out[b] = ((1 - d) * rest[k]) / rs));
    for (const b of 'ACGT') out[b] *= 1 + 0.04 * normal(r);
    return { A: out.A, C: out.C, G: out.G, T: out.T };
  });
  const pbc = BINS.map(([a, b]) => {
    const g = pbcPos.slice(a - 1, b);
    const raw = { A: avg(g.map((p) => p.A)), C: avg(g.map((p) => p.C)), G: avg(g.map((p) => p.G)), T: avg(g.map((p) => p.T)) };
    const t = raw.A + raw.C + raw.G + raw.T;
    return { A: (raw.A / t) * 100, C: (raw.C / t) * 100, G: (raw.G / t) * 100, T: (raw.T / t) * 100 };
  });
  const pbcWorst = Math.max(...pbc.map((p) => Math.max(Math.abs(p.A - p.T), Math.abs(p.G - p.C))));

  // GC per read: one locus across a few taxa, plus whatever else is in the tube.
  const gcMean = 54 + 1.1 * normal(r);
  const parts: [number, number, number][] = [
    [gcMean, 3.4, 0.8],
    [gcMean - 4, 2.8, 0.05]
  ];
  if (odd.gcMix) parts.push([gcMean + 12, 3.5, odd.gcMix]);
  if (odd.phix) parts.push([44.5, 3, odd.phix / 100]);
  const dens = Array.from({ length: 101 }, (_, g) => parts.reduce((a, [m, sd, w]) => a + w * Math.exp(-((g - m) ** 2) / (2 * sd * sd)), 0));
  const dsum = dens.reduce((a, b) => a + b, 0);
  const gcObs = dens.map((d) => {
    const e = (d / dsum) * reads;
    return Math.max(0, Math.round(e + Math.sqrt(e) * normal(r)));
  });
  const total = gcObs.reduce((a, b) => a + b, 0) || 1;
  // The theoretical curve: a normal with the observed mean and spread.
  const gc = gcObs.reduce((a, c, g) => a + c * g, 0) / total;
  const sd = Math.sqrt(gcObs.reduce((a, c, g) => a + c * (g - gc) ** 2, 0) / total) || 1;
  const theoRaw = Array.from({ length: 101 }, (_, g) => Math.exp(-((g - gc) ** 2) / (2 * sd * sd)));
  const tsum = theoRaw.reduce((a, b) => a + b, 0);
  const gcTheo = theoRaw.map((t) => (t / tsum) * total);
  const gcDev = (gcObs.reduce((a, o, g) => a + Math.abs(o - gcTheo[g]), 0) / total) * 100;

  // N by position: a little on the first cycle of R1, near zero after.
  const n = binned(Array.from({ length: LEN }, (_, i) => Math.max(0, (mate === 1 && i === 0 ? 0.35 : 0.01) * (1 + 0.5 * normal(r)))));

  // Duplication: FastQC looks at the first 100k reads; a shallow sample has no deep levels.
  const cap = Math.min(reads, 100000) * 0.3;
  const dt = DUP_SHAPE.map((w, k) => (DUP_MULT[k] > cap ? 0 : w * (1 + 0.25 * normal(r)) * (k === 0 && reads < 2000 ? 4 : 1)));
  const dts = dt.reduce((a, b) => a + Math.max(0, b), 0);
  const dupTotal = dt.map((v) => (Math.max(0, v) / dts) * 100);
  const distinct = dupTotal.map((v, k) => v / DUP_MULT[k]);
  const ds = distinct.reduce((a, b) => a + b, 0);
  const remaining = ds;
  const dupDedup = distinct.map((v) => (v / ds) * 100);

  // Overrepresented: the top amplicons, then anything that isn't 16S.
  const over: Over[] = [];
  const asv = [...ASV[mate]].sort(() => r() - 0.5);
  let share = 3 + 12 * r();
  for (const s of asv.slice(0, 4 + Math.floor(r() * 3))) {
    over.push({ seq: s, pct: share, count: 0, source: 'No Hit' });
    share *= 0.45 + 0.35 * r();
  }
  if (odd.phix) over.push({ seq: PHIX[mate], pct: odd.phix * 0.6, count: 0, source: 'PhiX (spike-in)' });
  if (odd.dimer) over.push({ seq: DIMER[mate], pct: odd.dimer, count: 0, source: 'Primer dimer (806R + P7)' });
  if (odd.insert) over.push({ seq: PCR1, pct: 0.42, count: 0, source: 'Illumina Single End PCR Primer 1 (97% over 36bp)' });
  for (const o of over) o.count = Math.round((o.pct / 100) * reads);
  const overShown = over.filter((o) => o.count > 0 && o.pct > 0.1).sort((a, b) => b.pct - a.pct);

  // Adapters: cumulative % of reads with the adapter by each position.
  const ramp = (i: number, from: number, to: number) => clamp((i - from) / (to - from), 0, 1);
  const adapt = ADAPTERS.map((name) => ({
    name,
    v: binned(
      Array.from({ length: LEN }, (_, i) => {
        if (name === 'PolyG') return 0.02 + 0.25 * (i / LEN) ** 3 * (mate === 2 ? 2 : 1);
        if (name !== 'Illumina Universal Adapter') return 0;
        return 0.003 * (i / LEN) + (odd.insert ? 14 * ramp(i, 58, 150) ** 1.3 : 0) + (odd.dimer ? 6.4 * ramp(i, 44, 75) : 0);
      })
    )
  }));
  const adaptMax = Math.max(...adapt.map((a) => Math.max(...a.v)));

  const pbqSev: Severity = pbq.some((b) => b.q1 < 5 || b.med < 20) ? 'fail' : pbq.some((b) => b.q1 < 10 || b.med < 25) ? 'warn' : 'pass';
  const psqMode = psqN.indexOf(Math.max(...psqN));
  const nonHit = overShown.some((o) => o.source !== 'No Hit');
  const call = (s: Severity, expected = false): Call => ({ sev: s, expected: expected && s !== 'pass' });
  const calls: Record<Mod, Call> = {
    basic: call('pass'),
    pbq: call(pbqSev),
    psq: call(psqMode < 20 ? 'fail' : psqMode < 27 ? 'warn' : 'pass'),
    pbc: call(sev(pbcWorst, 10, 20), true),
    gc: call(sev(gcDev, 15, 30)),
    n: call(sev(Math.max(...n), 5, 20)),
    len: call('pass'),
    dup: call(remaining < 50 ? 'fail' : remaining < 80 ? 'warn' : 'pass', true),
    over: call(sev(Math.max(0, ...overShown.map((o) => o.pct)), 0.1, 1), !nonHit),
    adapt: call(sev(adaptMax, 5, 10))
  };

  return {
    mate,
    reads,
    bases: reads * LEN,
    gc,
    meanQ,
    remaining,
    pbq,
    psq: psqN,
    pbc,
    gcObs,
    gcTheo,
    n,
    len: [[LEN, reads]],
    dup: { dedup: dupDedup, total: dupTotal },
    over: overShown,
    adapt,
    calls
  };
}

export type Report = { s: Sample; r1: MateReport; r2: MateReport };

const bio = POOL.samples.filter((s) => !s.blank && s.raw > 0);
const lowBlank = POOL.samples.filter((s) => s.blank && s.raw > 0).reduce((a, b) => (b.raw < a.raw ? b : a));
const ODD = new Map<string, Odd>([
  [bio[140].id, { tail: 1 }],
  [bio[23].id, { tail: 0.55 }],
  [bio[200].id, { insert: true }],
  [bio[58].id, { gcMix: 0.4 }],
  [bio[95].id, { phix: 8 }],
  [bio[260].id, { dimer: 2.6 }]
]);
export { lowBlank };

/** Every well with reads; a well with none has no report (FastQC stops on an empty file). */
export const REPORTS: Map<string, Report> = new Map(
  POOL.samples
    .filter((s) => s.raw > 0)
    .map((s) => {
      const seed = s.row * 24 + s.col + 1;
      const odd = ODD.get(s.id) ?? {};
      return [s.id, { s, r1: mateReport(seed, 1, s.raw, odd), r2: mateReport(seed, 2, s.raw, odd) }];
    })
);
