import { describe, expect, it } from 'vitest';
import { fitLadder, inferLevels, spikeFlags } from './spikein';

// QS7's shape: two inserts per decade, top to bottom 10^4 .. 10^0.
const ladder = (scale = 1) => [16, 1327, 1565, 1, 14069, 1, 140, 176, 14, 13396].map((r) => Math.round(r * scale));

describe('inferLevels', () => {
  it('reads each insert’s decade off the cohort medians', () => {
    expect(inferLevels([ladder(), ladder(2), ladder(0.5)])).toEqual([-3, -1, -1, -4, 0, -4, -2, -2, -3, 0]);
  });
  it('leaves an insert no sample saw without a level', () => {
    expect(inferLevels([[0, 10, 100], [0, 12, 90]])).toEqual([null, -1, 0]);
  });
});

describe('fitLadder', () => {
  const levels = inferLevels([ladder()]);
  it('fits a clean ladder at slope ~1', () => {
    const f = fitLadder(ladder(3), levels)!;
    expect(f.r2).toBeGreaterThan(0.98);
    expect(f.slope).toBeGreaterThan(0.9);
    expect(f.slope).toBeLessThan(1.1);
    expect(spikeFlags(ladder(3), f)).toEqual([]);
  });
  it('needs three levels with reads', () => {
    const sparse = [0, 0, 0, 0, 500, 0, 0, 0, 0, 480];
    expect(fitLadder(sparse, levels)).toBeNull();
    expect(spikeFlags(sparse, null)).toEqual(['few_levels']);
  });
  it('flags a sample with no SynDNA reads', () => {
    expect(spikeFlags(Array(10).fill(0), null)).toEqual(['no_spikein']);
  });
  it('flags a flat ladder', () => {
    const flat = [100, 120, 110, 90, 130, 95, 105, 115, 100, 125];
    const f = fitLadder(flat, levels)!;
    expect(spikeFlags(flat, f)).toContain('slope');
  });
});
