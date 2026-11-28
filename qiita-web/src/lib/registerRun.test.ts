import { describe, expect, it } from 'vitest';
import { base64, legacyStudyId, loadTickets, matchBiosamples, pairBams, poolVerdict, unprefixed } from './registerRun';

describe('legacyStudyId', () => {
  it('reads a reserved-range idx, else the record’s old id', () => {
    expect(legacyStudyId({ study_idx: 15663 })).toBe('15663');
    expect(legacyStudyId({ study_idx: 25007, extra_metadata: { old_qiita_study_id: '16541' } })).toBe('16541');
    expect(legacyStudyId({ study_idx: 25007, extra_metadata: {} })).toBeNull();
  });
});

describe('matchBiosamples', () => {
  const s = (name: string, ids: { acc?: string; tube?: string; qb?: string } = {}) => ({
    item_id: name,
    sample_name: name,
    biosample_accession: ids.acc ?? null,
    matrix_tube_id: ids.tube ?? null,
    export_entity_id: ids.qb ?? null,
    project: 'P'
  });
  const known = [
    { export_entity_id: 'QB1', sample_name: 'BLANK.1.E12' },
    { export_entity_id: 'QB2', sample_name: 'mouse.2' },
    { export_entity_id: 'QB4', sample_name: 'dup' },
    { export_entity_id: 'QB5', sample_name: 'dup' }
  ];
  it('matches by name without the legacy prefix', () => {
    const m = matchBiosamples([s('16541.BLANK.1.E12'), s('mouse.2'), s('dup'), s('nope')], known, '16541');
    expect(m.fills).toEqual([
      ['16541.BLANK.1.E12', 'QB1'],
      ['mouse.2', 'QB2']
    ]);
    expect(m.ambiguous).toEqual(['dup']);
    expect(m.unmatched).toEqual(['nope']);
  });
  it('leaves a sample the pre-flight already names', () => {
    expect(matchBiosamples([s('mouse.2', { tube: 'T1' }), s('mouse.2', { acc: 'SAMEA1' })], known, null).fills).toEqual(
      []
    );
  });
  it('fills a replicated name once', () => {
    expect(matchBiosamples([s('mouse.2'), s('mouse.2')], known, null).fills).toHaveLength(1);
  });
  it('keeps a name that only looks prefixed', () => {
    expect(unprefixed('16541.x', '1654')).toBe('16541.x');
  });
});

describe('poolVerdict', () => {
  const items = new Map([
    ['1', 10],
    ['2', 11]
  ]);
  it('is new when the run holds none of the biosamples', () => {
    expect(
      poolVerdict(items, 'a.db', [{ sequenced_pool_idx: 5, filename: 'b.db', items: new Map([['1', 99]]) }])
    ).toEqual({
      kind: 'new'
    });
  });
  it('converges on the same file', () => {
    expect(
      poolVerdict(items, 'a.db', [{ sequenced_pool_idx: 5, filename: 'a.db', items: new Map([['1', 10]]) }])
    ).toEqual({
      kind: 'same',
      sequenced_pool_idx: 5
    });
  });
  it('refuses a second pool of the same biosamples', () => {
    expect(
      poolVerdict(items, 'a-fixed.db', [{ sequenced_pool_idx: 5, filename: 'a.db', items: new Map([['1', 10]]) }])
    ).toEqual({
      kind: 'overlap',
      pools: [{ sequenced_pool_idx: 5, biosamples: 1 }]
    });
  });
});

describe('base64', () => {
  it('encodes past one chunk', () => {
    const b = new Uint8Array(70000).map((_, i) => i % 251);
    expect(atob(base64(b)).length).toBe(70000);
  });
});

describe('pairBams', () => {
  const idx = { hifi_bam_by_barcode: { bc1: '/r/1.bam', bc2: '/r/2.bam' }, duplicated_barcodes: ['bc9'] };
  it('pairs, and refuses a missing, shared or cross-cell barcode', () => {
    const p = pairBams(
      [
        { item_id: '1', barcode: 'bc1' },
        { item_id: '2', barcode: 'bc2' },
        { item_id: '3', barcode: 'bc2' },
        { item_id: '4', barcode: 'bc7' },
        { item_id: '5', barcode: 'bc9' }
      ],
      idx
    );
    expect([...p.paths]).toEqual([['1', '/r/1.bam']]);
    expect(p.ambiguous).toEqual(['2 (bc2)', '3 (bc2)', '5 (bc9)']);
    expect(p.missing).toEqual(['4 (bc7)']);
  });
});

describe('loadTickets', () => {
  const samples = [{ item_id: '7', prep_sample_idx: 70, barcode: 'ACGT', barcodes_are_rc: true }];
  it('submits bcl-convert over the pool with its sample map', () => {
    const [t] = loadTickets('illumina', { run: 1, pool: 2, folder: '/runs/x' }, samples);
    expect(t.action_id).toBe('bcl-convert');
    expect(t.scope_target).toEqual({ kind: 'sequenced_pool', sequenced_pool_idx: 2, sequencing_run_idx: 1 });
    expect(t.action_context).toEqual({
      bcl_input_dir: '/runs/x',
      sample_map: [{ prep_sample_idx: 70, pool_item_id: '7' }]
    });
  });
  it('submits golay-demux with the Golay roster', () => {
    const [t] = loadTickets('amplicon', { run: 1, pool: 2, folder: '/runs/x' }, samples);
    expect(t.action_context).toEqual({
      bcl_input_dir: '/runs/x',
      amplicon: true,
      barcode_map: [{ prep_sample_idx: 70, barcode: 'ACGT', barcodes_are_rc: true }]
    });
  });
  it('submits bam-to-parquet per PacBio sample', () => {
    const t = loadTickets('pacbio', { run: 1, pool: 2, folder: '/r', bams: new Map([['7', '/r/7.bam']]) }, samples);
    expect(t).toEqual([
      {
        action_id: 'bam-to-parquet',
        action_version: '1.0.0',
        scope_target: { kind: 'prep_sample', prep_sample_idx: 70 },
        action_context: { bam_path: '/r/7.bam', expect_unaligned: true }
      }
    ]);
  });
});
