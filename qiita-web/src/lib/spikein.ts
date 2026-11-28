// SynDNA spike-in calibration. The pool is a ladder: its inserts were added at
// tenfold steps of dose, so a sample whose spike-in behaved has log(reads) on a line
// of slope ~1 against log(dose). The doses are not stored anywhere Qiita serves, so
// each insert's level is read off the cohort: its median reads, in decades below the
// most abundant insert. An insert no sample saw has no level.

export type Fit = { r2: number; slope: number; intercept: number; levels: number };
export type SpikeFlag = 'no_spikein' | 'few_levels' | 'poor_fit' | 'slope';

export const FLAG_LABEL: Record<SpikeFlag, string> = {
  no_spikein: 'no SynDNA reads',
  few_levels: 'under 3 levels seen',
  poor_fit: 'ladder fits poorly',
  slope: 'slope off 1'
};

const R2_MIN = 0.95;
const SLOPE_RANGE: [number, number] = [0.8, 1.25];

function median(v: number[]): number {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Each insert's dose level in decades (0 = the most abundant), or null when its
 *  median is 0. `counts` is one row of per-insert reads per sample. */
export function inferLevels(counts: number[][]): (number | null)[] {
  if (!counts.length) return [];
  const meds = counts[0].map((_, i) => median(counts.map((c) => c[i])));
  const top = Math.max(...meds);
  if (top <= 0) return meds.map(() => null);
  // `|| 0`: a rounded small negative is -0.
  return meds.map((m) => (m > 0 ? Math.round(Math.log10(m / top)) || 0 : null));
}

/** Least squares of log10(reads) on level, over the inserts with a level and reads.
 *  Null when fewer than 3 distinct levels have reads. */
export function fitLadder(reads: number[], levels: (number | null)[]): Fit | null {
  const pts = reads.flatMap((r, i) => (r > 0 && levels[i] != null ? [[levels[i]!, Math.log10(r)] as const] : []));
  const seen = new Set(pts.map(([x]) => x)).size;
  if (seen < 3) return null;
  const n = pts.length;
  const mx = pts.reduce((a, [x]) => a + x, 0) / n;
  const my = pts.reduce((a, [, y]) => a + y, 0) / n;
  const sxx = pts.reduce((a, [x]) => a + (x - mx) ** 2, 0);
  const sxy = pts.reduce((a, [x, y]) => a + (x - mx) * (y - my), 0);
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  const sst = pts.reduce((a, [, y]) => a + (y - my) ** 2, 0);
  const ssr = pts.reduce((a, [x, y]) => a + (y - (intercept + slope * x)) ** 2, 0);
  return { r2: sst ? 1 - ssr / sst : 1, slope, intercept, levels: seen };
}

export function spikeFlags(reads: number[], fit: Fit | null): SpikeFlag[] {
  if (reads.every((r) => r === 0)) return ['no_spikein'];
  if (!fit) return ['few_levels'];
  const out: SpikeFlag[] = [];
  if (fit.r2 < R2_MIN) out.push('poor_fit');
  if (fit.slope < SLOPE_RANGE[0] || fit.slope > SLOPE_RANGE[1]) out.push('slope');
  return out;
}
