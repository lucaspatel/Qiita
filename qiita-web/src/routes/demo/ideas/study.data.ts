// Fake data for the post-run QC mockups (plate view, re-prep list): one amplicon pool
// on run i100-0412, its samples from four 96-well plates, and an earlier run some of
// them were first sequenced on. Seeded, so every load draws the same thing.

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
export const fmt = (n: number) => n.toLocaleString('en');
export const compactN = (n: number) => Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

export const STATUS = { ok: '#16a34a', warn: '#d97706', fail: '#dc2626' } as const;

export const POOL = { name: 'P25004', run: 'i100-0412', earlierRun: 'i100-0391' };
/** Reads passing QC a sample needs; under it, it goes on the re-prep / top-up list. */
export const TARGET = 5000;

export const ROWS = 'ABCDEFGH'.split('');
export const COLS = Array.from({ length: 12 }, (_, i) => i + 1);
/** Where the controls go on a new plate: the mock community at G12, blanks at H11 and H12. */
export const CONTROL_WELLS: Record<string, 'mock' | 'blank'> = { G12: 'mock', H11: 'blank', H12: 'blank' };

export type Kind = 'sample' | 'blank' | 'mock';
export type Severity = 'pass' | 'warn' | 'fail';

export type Well = {
  plate: number;
  well: string;
  row: number;
  col: number;
  kind: Kind;
  id: string;
  raw: number;
  qc: number;
  verdict: Severity;
  /** What's wrong, in a few words, when something is. */
  issue: string | null;
};

// Controls on every plate: blanks at H11, H12 and scattered wells; the mock community at G12.
const BLANKS = [
  ['H11', 'H12', 'B4', 'E9', 'C2', 'F6'],
  ['H11', 'H12', 'A8', 'D3', 'G5', 'C10'],
  ['H11', 'H12', 'D7', 'B2', 'F10', 'A5'],
  ['H11', 'H12', 'B6', 'D2']
];
const MOCK = 'G12';
/** Plate 4 is the re-run plate: samples in A1–E12, controls in G and H. */
const used = (plate: number, row: number, well: string) => plate < 4 || row < 5 || (row >= 6 && (well === MOCK || BLANKS[3].includes(well)));

export const WELLS: Well[] = (() => {
  const r = rng(2026);
  const out: Well[] = [];
  let n = 0;
  for (let plate = 1; plate <= 4; plate++) {
    for (let row = 0; row < 8; row++) {
      for (const col of COLS) {
        const well = `${ROWS[row]}${col}`;
        if (!used(plate, row, well)) continue;
        const kind: Kind = well === MOCK ? 'mock' : BLANKS[plate - 1].includes(well) ? 'blank' : 'sample';
        let raw =
          kind === 'blank' ? Math.round(Math.exp(5.6 + 0.9 * normal(r))) : kind === 'mock' ? Math.round(52000 + 9000 * normal(r)) : Math.round(Math.exp(Math.log(46000) + 0.5 * normal(r)));
        let keep = 0.88 + 0.07 * r();
        let issue: string | null = null;
        // Plate 2, column 7: a pipetting miss at library prep, every sample in it shallow.
        if (plate === 2 && col === 7 && kind === 'sample') {
          raw = Math.round(1200 + 3600 * r());
          issue = 'Column 7 low';
        }
        // Plate 1: an empty well and a library that failed QC.
        if (plate === 1 && well === 'D5') {
          raw = 0;
          issue = 'No reads';
        }
        if (plate === 1 && well === 'B9') {
          raw = 21800;
          keep = 0.31;
          issue = 'Most reads failed QC';
        }
        // Plate 3: a blank as deep as a sample, between its two deepest neighbours.
        if (plate === 3 && well === 'D7') {
          raw = 38400;
          issue = 'Dirty blank';
        }
        if (plate === 3 && (well === 'D6' || well === 'D8')) raw = well === 'D6' ? 104000 : 97000;
        // Plate 1, row A: an edge effect, the top row a third of the rest.
        if (plate === 1 && row === 0 && kind === 'sample') raw = Math.round(raw * 0.3);
        // A few scattered shallow samples.
        if (kind === 'sample' && issue === null && r() < 0.025) {
          raw = Math.round(1500 + 3200 * r());
          issue = 'Shallow';
        }
        const qc = Math.round(raw * keep);
        const verdict: Severity = kind !== 'sample' ? 'pass' : raw === 0 || keep < 0.6 ? 'fail' : qc < TARGET ? 'warn' : 'pass';
        if (kind === 'sample') n++;
        out.push({
          plate,
          well,
          row,
          col,
          kind,
          id: kind === 'blank' ? `BLANK.P${plate}.${well}` : kind === 'mock' ? `ZYMO.P${plate}` : `11788.I${String(n).padStart(4, '0')}`,
          raw,
          qc,
          verdict,
          issue
        });
      }
    }
  }
  return out;
})();

export const SAMPLES = WELLS.filter((w) => w.kind === 'sample');

// ---- Earlier run: plate 4's first 20 samples, sequenced shallow once already ----

export type Attempt = { run: string; plate: number; well: string; qc: number };
export const EARLIER: Record<string, Attempt> = (() => {
  const r = rng(391);
  const out: Record<string, Attempt> = {};
  SAMPLES.filter((s) => s.plate === 4)
    .slice(0, 20)
    .forEach((s, i) => {
      out[s.id] = { run: POOL.earlierRun, plate: 2, well: `${ROWS[i % 8]}${3 + Math.floor(i / 8)}`, qc: Math.round(800 + 3200 * r()) };
    });
  return out;
})();
// Three of the re-run samples came back shallow again.
for (const s of SAMPLES.filter((s) => s.plate === 4).slice(3, 6)) {
  s.qc = Math.round(s.qc * 0.03);
  s.raw = Math.round(s.qc / 0.9);
  s.issue = 'Shallow again';
  s.verdict = 'warn';
}
