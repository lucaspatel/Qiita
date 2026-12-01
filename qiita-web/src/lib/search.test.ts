import { describe, expect, it } from 'vitest';
import type { StudySummary } from './api';
import { classify, matchStudies } from './search';

describe('classify', () => {
  it.each([
    ['QS1', { kind: 'study', key: 'export_entity_id', value: 'QS1' }],
    ['qs12', { kind: 'study', key: 'export_entity_id', value: 'QS12' }],
    ['PRJEB11419', { kind: 'study', key: 'bioproject_accession', value: 'PRJEB11419' }],
    ['ERP012803', { kind: 'study', key: 'ena_study_accession', value: 'ERP012803' }],
    ['QB77', { kind: 'sample', keys: ['export_entity_id'], value: 'QB77' }],
    ['SAMD01939963', { kind: 'sample', keys: ['biosample_accession', 'ena_sample_accession'], value: 'SAMD01939963' }],
    ['samea3604232', { kind: 'sample', keys: ['biosample_accession', 'ena_sample_accession'], value: 'SAMEA3604232' }],
    ['ERS1234567', { kind: 'sample', keys: ['biosample_accession', 'ena_sample_accession'], value: 'ERS1234567' }],
    ['0363132553', { kind: 'sample', keys: ['matrix_tube_id'], value: '0363132553' }],
    ['231012_A01535_0412_BHKJ2LDSX7', { kind: 'run', value: '231012_A01535_0412_BHKJ2LDSX7' }],
    ['r84050_20231012_192718', { kind: 'run', value: 'r84050_20231012_192718' }],
    ['PRJDB42707:illumina', { kind: 'run', value: 'PRJDB42707:illumina' }],
    ['#4521', { kind: 'job', idx: 4521 }],
    ['4521', { kind: 'job', idx: 4521 }],
    ['  gut microbiome ', { kind: 'text', value: 'gut microbiome' }]
  ])('%s', (q, expected) => {
    expect(classify(q)).toEqual(expected);
  });
});

const study = (idx: number, title: string, extra: Partial<StudySummary> = {}) =>
  ({ study_idx: idx, export_entity_id: `QS${idx}`, title, alias: null, bioproject_accession: null, ena_study_accession: null, ...extra }) as StudySummary;

describe('matchStudies', () => {
  const list = [
    study(1, 'Gut microbiome in Iwaki', { bioproject_accession: 'PRJDB11419' }),
    study(10, 'Soil cores'),
    study(12, 'Infant gut cohort', { alias: 'baby-gut' }),
    study(1049, 'Seed: hand-typed headers')
  ];
  const handles = (q: string) => matchStudies(list, q).map((s) => s.export_entity_id);

  it('lists every handle a partial one starts, in number order', () => {
    expect(handles('QS')).toEqual(['QS1', 'QS10', 'QS12', 'QS1049']);
    expect(handles('qs1')).toEqual(['QS1', 'QS10', 'QS12', 'QS1049']);
  });
  it('puts an exact handle first', () => expect(handles('QS10')[0]).toBe('QS10'));
  it('reads digits alone as a handle number', () => expect(handles('104')).toEqual(['QS1049']));
  it('matches an accession prefix', () => expect(handles('PRJDB')).toEqual(['QS1']));
  it('needs every word in the title or alias', () => {
    expect(handles('gut')).toEqual(['QS1', 'QS12']);
    expect(handles('gut infant')).toEqual(['QS12']);
    expect(handles('baby')).toEqual(['QS12']);
  });
  it('finds nothing for a blank query', () => expect(handles('  ')).toEqual([]));
});
