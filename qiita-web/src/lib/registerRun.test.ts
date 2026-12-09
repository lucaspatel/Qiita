import { describe, expect, it } from 'vitest';
import {
  barcodeProblems,
  base64,
  failureText,
  firstSentence,
  legacyStudyId,
  loadTickets,
  matchBiosamples,
  missingScopes,
  pairBams,
  poolOutcomes,
  poolVerdict,
  runFolderErrorText,
  sampleLabels,
  sharedTubes,
  sheetErrorText,
  unprefixed,
  type ExistingPool
} from './registerRun';

describe('legacyStudyId', () => {
  it('reads a reserved-range idx, else the record’s old id', () => {
    expect(legacyStudyId({ study_idx: 15663 })).toBe('15663');
    expect(legacyStudyId({ study_idx: 25007, extra_metadata: { old_qiita_study_id: '16541' } })).toBe('16541');
    expect(legacyStudyId({ study_idx: 25007, extra_metadata: {} })).toBeNull();
  });
});

describe('matchBiosamples', () => {
  let next = 0;
  const s = (name: string, ids: { acc?: string; tube?: string; qb?: string; idx?: number } = {}) => ({
    item_id: name,
    input_sample_idx: ids.idx ?? ++next,
    sample_name: name,
    biosample_accession: ids.acc ?? null,
    matrix_tube_id: ids.tube ?? null,
    export_entity_id: ids.qb ?? null
  });
  const known = [
    { export_entity_id: 'QB1', sample_name: 'BLANK.1.E12' },
    { export_entity_id: 'QB2', sample_name: 'mouse.2' },
    { export_entity_id: 'QB4', sample_name: 'dup' },
    { export_entity_id: 'QB5', sample_name: 'dup' }
  ];
  it('matches by name without the legacy prefix', () => {
    const m = matchBiosamples(
      [s('16541.BLANK.1.E12', { idx: 1 }), s('mouse.2', { idx: 2 }), s('dup', { idx: 3 }), s('nope', { idx: 4 })],
      known,
      '16541'
    );
    expect(m.fills).toEqual([
      [1, 'QB1'],
      [2, 'QB2']
    ]);
    expect(m.ambiguous).toEqual(['dup']);
    expect(m.unmatched).toEqual(['nope']);
  });
  it('leaves a sample the pre-flight already names', () => {
    expect(matchBiosamples([s('mouse.2', { tube: 'T1' }), s('mouse.2', { acc: 'SAMEA1' })], known, null).fills).toEqual(
      []
    );
  });
  it('fills a replicated input sample once', () => {
    expect(matchBiosamples([s('mouse.2', { idx: 7 }), s('mouse.2', { idx: 7 })], known, null).fills).toEqual([[7, 'QB2']]);
  });
  it('fills each input sample a name stands for, and names a miss once', () => {
    const m = matchBiosamples([s('mouse.2', { idx: 1 }), s('mouse.2', { idx: 2 }), s('nope', { idx: 3 }), s('nope', { idx: 4 })], known, null);
    expect(m.fills).toEqual([
      [1, 'QB2'],
      [2, 'QB2']
    ]);
    expect(m.unmatched).toEqual(['nope']);
    expect(matchBiosamples([s('dup', { idx: 1 }), s('dup', { idx: 2 })], known, null).ambiguous).toEqual(['dup']);
  });
  it('names each tube the study holds no biosample for, zero-padded or not', () => {
    const k = [
      { export_entity_id: 'QB1', sample_name: 'a', matrix_tube_id: '0363156740' },
      { export_entity_id: 'QB2', sample_name: 'b', matrix_tube_id: null }
    ];
    const m = matchBiosamples([s('a', { tube: '363156740' }), s('x', { tube: '363999999' }), s('nope')], k, null);
    expect(m.tubes).toEqual([['x', '363999999']]);
    expect(m.unmatched).toEqual(['nope']);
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
  const pool = (o: Partial<ExistingPool>): ExistingPool => ({ sequenced_pool_idx: 5, filename: 'a.db', items: new Map(), ...o });
  it('is new when the run holds none of the biosamples', () => {
    expect(poolVerdict(items, 'a.db', [pool({ filename: 'b.db', items: new Map([['1', 99]]) })])).toEqual({ kind: 'new' });
  });
  it('converges on the same file stopped part-way', () => {
    const p = pool({ items: new Map([['1', 10]]) });
    expect(poolVerdict(items, 'a.db', [p])).toEqual({ kind: 'same', pool: p });
  });
  it('converges on a pool of exactly these samples from another file', () => {
    const p = pool({ filename: 'from_the_cli.db', items: new Map(items) });
    expect(poolVerdict(items, 'a.db', [p])).toEqual({ kind: 'same', pool: p });
  });
  it('refuses a second pool of some of the same biosamples', () => {
    const p = pool({ items: new Map([['1', 10]]) });
    expect(poolVerdict(items, 'a-fixed.db', [p])).toEqual({ kind: 'overlap', pools: [{ pool: p, biosamples: 1 }] });
  });
  it('refuses a pool that names an item as another biosample', () => {
    const p = pool({ items: new Map([['1', 11]]) });
    expect(poolVerdict(items, 'a.db', [p]).kind).toBe('overlap');
  });
});

describe('plain-language refusals', () => {
  it('turns a converter traceback into what to do', () => {
    const tb = "Traceback (most recent call last):\n  File x\nValueError: No registered amplicon format matches this prep template's header; columns were: ['a b']";
    expect(sheetErrorText(tb)).toMatch(/^This isn’t a pre-prep sheet Qiita recognizes/);
    expect(sheetErrorText('ValueError: prep template line 4 has 22 columns, expected 41')).toBe(
      'Row 4 has 22 columns but the header has 41. The file may be cut short or have stray tabs; export it again from Excel.'
    );
  });
  it('names the columns a sheet lacks, and only suggests tab-delimited when it isn’t', () => {
    expect(sheetErrorText('ValueError: missing required column(s): barcode')).toBe(
      'The sheet has no barcode column. Add it and drop the sheet again.'
    );
    expect(sheetErrorText('ValueError: missing required column(s): barcode, primer')).toMatch(/no barcode, primer columns\. Add them/);
    const nf = "ValueError: No registered amplicon format matches this prep template's header; columns were: ['a']";
    expect(sheetErrorText(nf, true)).not.toContain('Tab delimited');
    expect(sheetErrorText(nf, false)).toContain('Tab delimited');
  });
  it('says a validation error as a sentence', () => {
    const tb =
      "Traceback (most recent call last):\nValueError: Validation errors:\n  [Data] 1 row(s) whose control_description disagrees with the sample name: 'BLANK.IBD.5.Z9' says '' but its name implies 'negative_control'";
    expect(sheetErrorText(tb)).toBe(
      'BLANK.IBD.5.Z9 is named as a negative control but its control_description is blank. Fix the sheet and drop it again.'
    );
    expect(sheetErrorText('ValueError: Validation errors:\n  [Data] something else\n  [Run] and more.')).toBe(
      'something else. and more. Fix the sheet and drop it again.'
    );
  });
  it('says what a missing run folder means, without host paths', () => {
    const t = runFolderErrorText('X1', { status: 422, detail: 'no run folder matches this run id — path: X1, ingest_roots: ["/secret"]' });
    expect(t).toMatch(/^No run folder named “X1”/);
    expect(t).not.toContain('/secret');
  });
  it('keeps a server message’s first sentence', () => {
    expect(firstSentence('the step stopped; ticket 11 may have stored the reads. Run qiita ticket run 11.')).toBe('the step stopped.');
  });
});

describe('failureText', () => {
  it('takes a tool’s error line from its stderr tail', () => {
    const r =
      "container exited 1; stderr tail:\nSample Sheet Warning: no Sample_Project.\nWARNING: Sample Sheet Warning: No per-sample subdirectories.\nERROR: Could not detect input BCL file format based upon files present";
    expect(failureText(r)).toBe('Could not detect input BCL file format based upon files present.');
  });
  it('takes a traceback’s exception line, else the last line that isn’t a warning', () => {
    expect(failureText('step exited 1; stderr tail:\n  File "x.py"\nValueError: bad sheet')).toBe('ValueError: bad sheet.');
    expect(failureText('container exited 2; stderr tail:\nreading run\nno tiles found\nWARNING: slow disk')).toBe('no tiles found.');
  });
  it('keeps a one-line reason’s first sentence, and says a missing one', () => {
    expect(failureText('BCL Convert exited 1. See the log.')).toBe('BCL Convert exited 1.');
    expect(failureText('container exited 1; stderr tail:\n')).toBe('container exited 1.');
    expect(failureText(null)).toBe('The job failed.');
  });
});

describe('barcodeProblems', () => {
  const b = (name: string, barcode: string | null, rc = false) => ({ item_id: name, sample_name: name, barcode, barcodes_are_rc: rc });
  it('names samples sharing a barcode, after reverse-complementing', () => {
    expect(barcodeProblems([b('a', 'AATAACTAGGGT'), b('b', 'aataactagggt'), b('c', 'ACGT')]).shared).toEqual([['AATAACTAGGGT', ['a', 'b']]]);
    // ACCT is AGGT reverse-complemented: one read index.
    expect(barcodeProblems([b('a', 'AGGT', true), b('b', 'ACCT')]).shared).toEqual([['AGGT', ['a', 'b']]]);
    expect(barcodeProblems([b('a', 'AGGT', true), b('b', 'AGGT', false)]).shared).toEqual([]);
  });
  it('names a blank barcode and one with an N', () => {
    expect(barcodeProblems([b('a', null), b('b', ' '), b('c', 'ACNT'), b('d', 'ACGT')]).bad).toEqual([
      ['a', null],
      ['b', null],
      ['c', 'ACNT']
    ]);
  });
});

describe('sampleLabels', () => {
  it('tells same-named samples apart by tube, else by row', () => {
    const l = sampleLabels([
      { key: '1', name: 'BLANK.A1', tube: '364353076' },
      { key: '7', name: 'BLANK.A1', tube: null },
      { key: '2', name: 's.2', tube: '1' }
    ]);
    expect([...l.values()]).toEqual(['BLANK.A1 (tube 364353076)', 'BLANK.A1 (row 7)', 's.2']);
  });
});

describe('poolOutcomes', () => {
  it('says no reads from this run’s own prep sample, not another run’s column', () => {
    const o = poolOutcomes(
      [
        { label: 'a', biosample: 'QB1', reads: 300 },
        { label: 'b', biosample: 'QB2', reads: 0 },
        { label: 'c', biosample: 'QB3', reads: 40 }
      ],
      [
        { biosample: 'QB1', reads: 280, asvs: 12 },
        // QB2's column is an earlier run's: b had no reads in this one.
        { biosample: 'QB2', reads: 290, asvs: 9 }
      ]
    );
    expect(o.rows.map((r) => [r.sample, r.outcome, r.reads, r.inAsvs, r.asvs])).toEqual([
      ['b', 'no reads', 0, null, null],
      ['c', 'no ASVs', 40, null, null],
      ['a', 'ASVs', 300, 280, 12]
    ]);
    expect([o.withAsvs, o.noAsvs, o.noReads]).toEqual([1, 1, 1]);
  });
  it('takes a resequenced biosample’s column only when its reads could fill just one', () => {
    const cols = [
      { biosample: 'QB1', reads: 900, asvs: 30 },
      { biosample: 'QB1', reads: 250, asvs: 8 },
      { biosample: 'QB1', reads: 260, asvs: 7 }
    ];
    expect(poolOutcomes([{ label: 'a', biosample: 'QB1', reads: 255 }], cols).rows[0]).toMatchObject({ inAsvs: 250, asvs: 8 });
    expect(poolOutcomes([{ label: 'a', biosample: 'QB1', reads: 300 }], cols).rows[0]).toMatchObject({ outcome: 'ASVs', inAsvs: null, asvs: null });
  });
});

describe('sharedTubes', () => {
  it('names a tube typed under two sample names, not a replicate', () => {
    expect(
      sharedTubes([
        { sample_name: 'a', matrix_tube_id: '1' },
        { sample_name: 'a', matrix_tube_id: '1' },
        { sample_name: 'b', matrix_tube_id: '2' },
        { sample_name: 'c', matrix_tube_id: '2' }
      ])
    ).toEqual([['2', 'b', 'c']]);
  });
});

describe('missingScopes', () => {
  it('lists the load-run scopes a token lacks', () => {
    expect(missingScopes(['study:read', 'biosample:read', 'prep_sample:read'])).toEqual(['prep_sample:write', 'reference:read']);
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
