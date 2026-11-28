// The flow's sheets through kl-run-preflight, as the Pre-flight step builds them.

import { describe, expect, it } from 'vitest';
import { buildPreflight } from './testing/preflight';
import { demoPrep, modelOf } from './testing/demo';

describe('the pre-flight, from the demo prep\'s sheets', () => {
  const { prep, demo } = demoPrep();
  const m = modelOf(prep, demo);
  const built = buildPreflight(m.sheets.map((s) => s.text));

  it('is an amplicon pre-flight holding every row of every study\'s sheet', () => {
    expect(built.sheet_type).toBe('amplicon');
    expect(built.samples).toBe(m.sheets.reduce((n, s) => n + s.built.length, 0));
    expect(built.projects.sort()).toEqual(['DIET_14567', 'IBD_15663', 'INFANT_14812']);
    expect(built.blob_bytes).toBeGreaterThan(0);
  });

  it('holds one value per run, project, plate and sample, as the spec says', () => {
    expect(built.grain_problems).toEqual([]);
  });
});
