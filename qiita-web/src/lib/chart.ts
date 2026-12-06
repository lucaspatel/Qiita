// Scales, ticks and colours for hand-drawn SVG charts.

/** Categorical in fixed order (validated: CVD ΔE ≥ 13 adjacent); status for state only. */
export const CAT = ['#0d9488', '#7c3aed', '#ea580c', '#2563eb'];
export const STATUS = { ok: '#16a34a', warn: '#d97706', fail: '#dc2626' } as const;
export const INK = { axis: '#d1d5db', grid: '#f3f4f6', muted: '#6b7280', mark: '#9ca3af' };

export const scale = (d0: number, d1: number, r0: number, r1: number) => (v: number) => r0 + ((v - d0) / (d1 - d0 || 1)) * (r1 - r0);

export function ticks(lo: number, hi: number, n = 4): number[] {
  const step0 = (hi - lo) / n;
  const p = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= step0) ?? p * 10;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

/** Powers of ten between lo and hi (both > 0). */
export const logTicks = (lo: number, hi: number) => {
  const out = [];
  for (let e = Math.ceil(Math.log10(lo)); 10 ** e <= hi; e++) out.push(10 ** e);
  return out;
};

export const path = (pts: [number, number][]) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
