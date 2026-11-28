import { tableFromArrays, tableToIPC } from 'apache-arrow';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { dropEmptySamples, keepFeatures, parseFeatureTable, richness } from './featureTable';

const ipc = (cols: Parameters<typeof tableFromArrays>[0]) => tableToIPC(tableFromArrays(cols), 'stream');

// An answer as `pack_feature_table` writes it: QM3 has no observation.
function answer({ taxonomy = false } = {}) {
  const parts: Record<string, Uint8Array> = {
    'samples.json': strToU8(
      JSON.stringify({
        method: 'amplicon',
        value_kind: 'count',
        parameters: { trim: 150 },
        taxonomy: taxonomy ? { name: 'gg2', version: '2024.09' } : null,
        samples: [
          { export_id: 'QM1', biosample: 'SAMEA1' },
          { export_id: 'QM2', biosample: 'QB7' },
          { export_id: 'QM3', biosample: 'QB8' }
        ]
      })
    ),
    'values.arrows': ipc({
      sample: ['QM1', 'QM1', 'QM2'],
      feature: ['QF1', 'QF2', 'QF2'],
      value: Float64Array.from([5, 3, 9])
    }),
    'features.arrows': ipc({
      feature: ['QF1', 'QF2'],
      sequence: ['ACGT', 'TTGA'],
      length: Int32Array.from([4, 4]),
      md5: ['m1', 'm2']
    })
  };
  if (taxonomy)
    parts['taxonomy.arrows'] = ipc({
      feature: ['QF1', 'QF2'],
      domain: ['d__Bacteria', null],
      phylum: ['p__Firmicutes', null],
      class: [null, null],
      order: [null, null],
      family: [null, null],
      genus: [null, null],
      species: [null, null],
      strain: [null, null]
    });
  return zipSync(parts);
}

describe('parseFeatureTable', () => {
  it('reads columns in sidecar order, keeping a column with no observation', () => {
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

  it('refuses an answer missing a part', () => {
    expect(() => parseFeatureTable(zipSync({ 'samples.json': strToU8('{}') }))).toThrow(/values\.arrows/);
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
