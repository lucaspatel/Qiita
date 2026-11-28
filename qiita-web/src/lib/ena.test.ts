import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { EnaRunOutcome } from './api';
import {
  BATCH_STATE_TONE,
  groupRuns,
  groupWarnings,
  insdcAccessionUrl,
  isTerminal,
  parseAccessionText,
  RUN_STATUS_TONE,
  statusCounts,
  STUDY_PREFIXES,
  studyAccessionError
} from './ena';

const run = (run_accession: string, status: string, failure_reason: string | null = null, metadata_warnings: string[] = []) =>
  ({ run_accession, status, failure_reason, metadata_warnings }) as unknown as EnaRunOutcome;

describe('studyAccessionError', () => {
  it('accepts every study prefix followed by digits', () => {
    for (const p of STUDY_PREFIXES) expect(studyAccessionError(`${p}12345`), p).toBeNull();
  });

  it('accepts surrounding whitespace', () => {
    expect(studyAccessionError('  PRJEB11419\t')).toBeNull();
  });

  it('names the kind of a well-formed accession that is not a study', () => {
    expect(studyAccessionError('SRR123')).toMatch(/is a run accession/);
    expect(studyAccessionError('ERR123')).toMatch(/is a run accession/);
    expect(studyAccessionError('SAMEA123')).toMatch(/is a sample accession/);
    expect(studyAccessionError('ERX9')).toMatch(/is a experiment accession/);
  });

  it('refuses garbage, lower case, and a prefix with no digits', () => {
    for (const bad of ['hello', 'prjeb123', 'PRJEB', 'PRJEB12a', 'XRP123'])
      expect(studyAccessionError(bad), bad).toMatch(/not a known INSDC accession/);
  });

  it('calls a blank accession empty', () => {
    expect(studyAccessionError('   ')).toBe('empty accession');
  });
});

describe('parseAccessionText', () => {
  it('takes one accession per line, trimming each and skipping blanks and comments', () => {
    const r = parseAccessionText('  PRJEB1  \r\n\n# a comment\nERP2\n\t\nSRP3');
    expect(r).toEqual({ accessions: ['PRJEB1', 'ERP2', 'SRP3'], errors: [] });
  });

  it('keeps the first of a repeated accession and does not call the repeat an error', () => {
    expect(parseAccessionText('PRJNA1\nERP2\nPRJNA1')).toEqual({ accessions: ['PRJNA1', 'ERP2'], errors: [] });
  });

  it('refuses a comma- or space-separated line by line number rather than splitting it', () => {
    const r = parseAccessionText('PRJEB1\nPRJEB2, PRJEB3\nERP4 ERP5\nERP6 # note');
    expect(r.accessions).toEqual(['PRJEB1']);
    expect(r.errors).toEqual([
      'line 2: one accession per line — no whitespace, comma, or trailing comment',
      'line 3: one accession per line — no whitespace, comma, or trailing comment',
      'line 4: one accession per line — no whitespace, comma, or trailing comment'
    ]);
  });

  it('rejects run accessions and garbage among study accessions, keeping the good ones', () => {
    const r = parseAccessionText('PRJEB1\nSRR2\nERP3\nERR4\nnonsense');
    expect(r.accessions).toEqual(['PRJEB1', 'ERP3']);
    expect(r.errors).toHaveLength(3);
    expect(r.errors[0]).toMatch(/^line 2: 'SRR2' is a run accession/);
    expect(r.errors[1]).toMatch(/^line 4: 'ERR4' is a run accession/);
    expect(r.errors[2]).toMatch(/^line 5: 'nonsense' is not a known INSDC accession/);
  });

  it('every accession it keeps is a valid study accession, and none twice', () => {
    const line = fc.oneof(
      fc.constantFrom(...STUDY_PREFIXES).chain((p) => fc.nat().map((n) => `${p}${n}`)),
      fc.constantFrom('SRR1', 'ERR22', 'SAMN3', '# c', '', '  ', 'PRJEB1, PRJEB2', 'naïve', '"PRJEB9"'),
      fc.string()
    );
    fc.assert(
      fc.property(fc.array(line), fc.constantFrom('\n', '\r\n'), (lines, eol) => {
        const { accessions } = parseAccessionText(lines.join(eol));
        expect(new Set(accessions).size).toBe(accessions.length);
        for (const a of accessions) expect(studyAccessionError(a)).toBeNull();
      })
    );
  });
});

describe('insdcAccessionUrl', () => {
  it('sends a PRJNA to NCBI BioProject and everything else to the ENA browser', () => {
    expect(insdcAccessionUrl('PRJNA42')).toBe('https://www.ncbi.nlm.nih.gov/bioproject/PRJNA42');
    expect(insdcAccessionUrl(' ERP7 ')).toBe('https://www.ebi.ac.uk/ena/browser/view/ERP7');
  });
});

describe('status tones', () => {
  it('reads a batch item done green, failed red, and in-flight states as live', () => {
    expect(BATCH_STATE_TONE.done).toBe('green');
    expect(BATCH_STATE_TONE.failed).toBe('red');
    for (const s of ['pending', 'resolving', 'registered', 'downloading'] as const) expect(['amber', 'blue']).toContain(BATCH_STATE_TONE[s]);
    expect(BATCH_STATE_TONE.completed_partial).toBe('amber');
  });

  it('reads a registered run green, a failed one red, and an unavailable one as a warning', () => {
    expect(RUN_STATUS_TONE.registered).toBe('green');
    expect(RUN_STATUS_TONE.failed).toBe('red');
    expect(RUN_STATUS_TONE.flagged_unavailable).toBe('amber');
  });

  it('stops polling only on done or failed', () => {
    expect(['done', 'completed_partial', 'failed'].map(isTerminal)).toEqual([true, true, true]);
    expect(['pending', 'downloading', 'registered'].map(isTerminal)).toEqual([false, false, false]);
  });
});

describe('groupRuns', () => {
  it('folds runs sharing a status and reason into one group, problems first', () => {
    const groups = groupRuns([
      run('ERR1', 'registered'),
      run('ERR2', 'failed', 'md5 mismatch'),
      run('ERR3', 'registered'),
      run('ERR4', 'failed', 'md5 mismatch'),
      run('ERR5', 'failed', 'timeout')
    ]);
    expect(groups).toEqual([
      { status: 'failed', reason: 'md5 mismatch', accessions: ['ERR2', 'ERR4'] },
      { status: 'failed', reason: 'timeout', accessions: ['ERR5'] },
      { status: 'registered', reason: null, accessions: ['ERR1', 'ERR3'] }
    ]);
  });

  it('puts a status it does not know after the known ones', () => {
    expect(groupRuns([run('A', 'mystery'), run('B', 'registered')]).map((g) => g.status)).toEqual(['registered', 'mystery']);
  });
});

describe('statusCounts', () => {
  it('counts runs per status, problems first', () => {
    expect(statusCounts([run('a', 'registered'), run('b', 'failed'), run('c', 'registered')])).toEqual([
      ['failed', 1],
      ['registered', 2]
    ]);
  });
});

describe('groupWarnings', () => {
  it('groups identical warnings across samples, splitting off the sample prefix', () => {
    const groups = groupWarnings([
      run('a', 'registered', null, ['S1: missing collection_date', 'S1: odd host']),
      run('b', 'registered', null, ['S2: missing collection_date', 'S1: missing collection_date'])
    ]);
    expect(groups).toEqual([
      { message: 'missing collection_date', samples: ['S1', 'S2'] },
      { message: 'odd host', samples: ['S1'] }
    ]);
  });

  it('keeps a warning with no sample prefix whole, with no samples', () => {
    expect(groupWarnings([run('a', 'registered', null, ['no prefix here'])])).toEqual([{ message: 'no prefix here', samples: [] }]);
  });
});
