import { describe, expect, it, vi } from 'vitest';
import type { ApiResult, StudySummary } from './api';
import { detectSampleKey } from './sample';
import { classify, matchStudies, search } from './search';

// A fake control plane for the sample hits: which biosample each identifier names, its
// handle, and the studies it is linked to (or the HTTP status that read answers).
const world = vi.hoisted(() => ({
  lookup: {} as Record<string, Record<string, number>>, // key -> value -> biosample idx
  handles: {} as Record<number, string>,
  links: {} as Record<number, number[] | number>,
  studies: {} as Record<number, string>
}));
const ok = <T>(data: T): ApiResult<T> => ({ ok: true, status: 200, data });
const err = (status: number): ApiResult<never> => ({ ok: false, status, detail: `HTTP ${status}` });
vi.mock('./api', () => ({
  api: {
    studies: async () => ok({ studies: [], next_after_study_idx: null }),
    references: async () => ok([]),
    lookupBiosamples: async (key: string, values: string[]) =>
      ok({ resolved: Object.fromEntries(values.flatMap((v) => (world.lookup[key]?.[v] ? [[v, world.lookup[key][v]]] : []))), missing: [] }),
    biosample: async (idx: number) => (world.handles[idx] ? ok({ export_entity_id: world.handles[idx] }) : err(403)),
    biosampleStudies: async (idx: number) => {
      const l = world.links[idx] ?? [];
      return typeof l === 'number' ? err(l) : ok({ studies: l.map((study_idx) => ({ study_idx, export_entity_id: world.studies[study_idx], title: `Study ${world.studies[study_idx]}` })) });
    },
    studyRecord: async (idx: number) => ok({ export_entity_id: world.studies[idx], title: `Study ${world.studies[idx]}` })
  }
}));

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

describe('detectSampleKey', () => {
  it.each([
    [['QB1', 'qb2'], 'export_entity_id'],
    [['SAMEA3604232'], 'biosample_accession'],
    [['ERS1234567'], 'ena_sample_accession'],
    [['0363132553', '0363132554'], 'matrix_tube_id'],
    [['QB1', 'SAMEA3604232'], 'mixed'],
    [['QB1', 'what'], 'mixed'],
    [['what'], null],
    [[], null]
  ])('%j', (values, expected) => expect(detectSampleKey(values)).toBe(expected));
});

describe('search: samples', () => {
  Object.assign(world, {
    lookup: {
      export_entity_id: { QB5: 5, QB6: 6, QB8: 8, QB9: 9 },
      biosample_accession: { SAMEA3604232: 5 },
      ena_sample_accession: { SAMEA3604232: 5 },
      matrix_tube_id: { '0363132553': 6 }
    },
    handles: { 5: 'QB5', 6: 'QB6', 8: 'QB8' },
    links: { 5: [7, 12], 6: [], 8: 403 },
    studies: { 7: 'QS7', 12: 'QSa1' }
  });
  const samples = async (q: string) => (await search(q, [])).filter((h) => h.group === 'Samples');

  it('lists one hit per sample, opening its page, with the studies it is in', async () => {
    expect(await samples('QB5')).toEqual([{ group: 'Samples', label: 'QB5', detail: 'in QS7, QSa1', href: '/samples/QB5' }]);
  });
  it('names the sample by its handle when found by another identifier, under both accession keys once', async () => {
    expect(await samples('SAMEA3604232')).toEqual([{ group: 'Samples', label: 'QB5', detail: 'SAMEA3604232 · in QS7, QSa1', href: '/samples/QB5' }]);
  });
  it('still lists a sample in no study', async () => {
    expect(await samples('0363132553')).toEqual([{ group: 'Samples', label: 'QB6', detail: '0363132553 · in no study', href: '/samples/QB6' }]);
  });
  it('leaves the studies out when the caller may not list them', async () => {
    expect(await samples('QB8')).toEqual([{ group: 'Samples', label: 'QB8', detail: undefined, href: '/samples/QB8' }]);
  });
  it('drops a sample the caller may not read, and finds nothing for an unknown one', async () => {
    expect(await samples('QB9')).toEqual([]);
    expect(await samples('QB404')).toEqual([]);
  });
});
