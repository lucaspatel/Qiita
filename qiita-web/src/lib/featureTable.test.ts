import { describe, expect, it } from 'vitest';
import { dropEmptySamples, keepFeatures, parseFeatureTable, richness } from './featureTable';
import { featureTableAnswer } from './featureTable.fixture';

const SAMPLES = [
  { export_id: 'QM1', biosample: 'SAMEA1' },
  { export_id: 'QM2', biosample: 'QB7' },
  { export_id: 'QM3', biosample: 'QB8' }
];
const GG2 = { name: 'gg2', version: '2024.09' };

// An answer as the control plane streams it: QM3 has no observation.
function answer({ taxonomy = false, stated }: { taxonomy?: boolean; stated?: number } = {}) {
  const ranks = { QF1: { domain: 'd__Bacteria', phylum: 'p__Firmicutes' }, QF2: {} };
  const row = (sample: string, feature: 'QF1' | 'QF2', value: number) => ({
    sample,
    feature,
    value,
    sequence: feature === 'QF1' ? 'ACGT' : 'TTGA',
    md5: feature === 'QF1' ? 'm1' : 'm2',
    ranks: ranks[feature]
  });
  return featureTableAnswer(
    { parameters: { trim: 150 }, taxonomy: taxonomy ? GG2 : null, samples: SAMPLES },
    [row('QM1', 'QF1', 5), row('QM1', 'QF2', 3), row('QM2', 'QF2', 9)],
    stated
  );
}

describe('parseFeatureTable', () => {
  it('reads columns in the metadata order, keeping a column with no observation', () => {
    const t = parseFeatureTable(answer());
    expect(t.samples).toEqual(['QM1', 'QM2', 'QM3']);
    expect(t.biosampleOf).toEqual({ QM1: 'SAMEA1', QM2: 'QB7', QM3: 'QB8' });
    expect(t.features).toEqual(['QF1', 'QF2']);
    expect([...t.s]).toEqual([0, 0, 1]);
    expect([...t.c]).toEqual([5, 3, 9]);
    expect(t.sequenceOf.get('QF2')).toBe('TTGA');
    expect(t.md5Of.get('QF1')).toBe('m1');
    expect(t.taxonomy).toBeNull();
    expect(t.taxonomyOf.size).toBe(0);
  });

  it('reads the named ranks of each classified feature, and none for an unclassified one', () => {
    const t = parseFeatureTable(answer({ taxonomy: true }));
    expect(t.taxonomy).toEqual({ name: 'gg2', version: '2024.09' });
    expect(t.taxonomyOf.get('QF1')).toBe('d__Bacteria;p__Firmicutes');
    expect(t.taxonomyOf.has('QF2')).toBe(false);
  });

  it('refuses an answer without its columns', () => {
    expect(() => parseFeatureTable(new Uint8Array([1, 2, 3]))).toThrow();
  });

  it('refuses an answer holding fewer rows than it states, as a cut stream does', () => {
    expect(() => parseFeatureTable(answer({ stated: 4 }))).toThrow(/holds 3 rows but states 4/);
  });
});

describe('narrowing', () => {
  it('keeps only the classified features, then drops the samples left empty', () => {
    const t = parseFeatureTable(answer({ taxonomy: true }));
    const kept = keepFeatures(t, (f) => t.taxonomyOf.has(f));
    expect(kept.features).toEqual(['QF1']);
    expect([...kept.c]).toEqual([5]);
    const { table, dropped } = dropEmptySamples(kept);
    expect(table.samples).toEqual(['QM1']);
    expect(dropped).toEqual(['QM2', 'QM3']);
  });

  it('counts the features each column observes', () => {
    expect(Object.fromEntries(richness(parseFeatureTable(answer())))).toEqual({ QM1: 2, QM2: 1, QM3: 0 });
  });
});
