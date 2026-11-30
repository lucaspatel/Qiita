import { describe, expect, it } from 'vitest';
import type { ScopeTarget, WorkTicket, WorkTicketState } from './api';
import { actionLabel, classifyLog, contextFields, duration, scopeLabel, STATE_TONE, stepReceipt, ticketSubject, when } from './tickets';

const ticket = (action_context: Record<string, unknown> | null): WorkTicket =>
  ({ action_context }) as unknown as WorkTicket;

describe('scopeLabel', () => {
  it('names each scope kind by its idx fields', () => {
    const cases: [ScopeTarget, string][] = [
      [{ kind: 'study_prep', study_idx: 3, prep_idx: 9 } as ScopeTarget, 'study 3 · prep 9'],
      [{ kind: 'reference', reference_idx: 4 } as ScopeTarget, 'reference 4'],
      [{ kind: 'prep_sample', prep_sample_idx: 11 } as ScopeTarget, 'prep_sample 11'],
      [{ kind: 'sequenced_pool', sequenced_pool_idx: 2, sequencing_run_idx: 7 } as ScopeTarget, 'pool 2 · run 7'],
      [{ kind: 'block', block_idx: 5 } as ScopeTarget, 'block 5']
    ];
    for (const [t, want] of cases) expect(scopeLabel(t)).toBe(want);
  });

  it('shows an unknown scope kind as its JSON rather than dropping it', () => {
    const t = { kind: 'galaxy', galaxy_idx: 1 } as unknown as ScopeTarget;
    expect(scopeLabel(t)).toBe('{"kind":"galaxy","galaxy_idx":1}');
  });
});

describe('ticketSubject', () => {
  it('is the ENA study accession a download ticket names', () => {
    expect(ticketSubject(ticket({ ena_study_accession: 'PRJEB12345' }))).toBe('PRJEB12345');
  });

  it('is the sylph database a profile was run against', () => {
    expect(ticketSubject(ticket({ sylph_index_idx: 3 }))).toBe('sylph · database 3');
  });

  it('prefers the accession when both are present', () => {
    expect(ticketSubject(ticket({ ena_study_accession: 'ERP1', sylph_index_idx: 3 }))).toBe('ERP1');
  });

  it('is null for an empty accession, a non-number database, or no context at all', () => {
    expect(ticketSubject(ticket({ ena_study_accession: '' }))).toBeNull();
    expect(ticketSubject(ticket({ sylph_index_idx: '3' }))).toBeNull();
    expect(ticketSubject(ticket(null))).toBeNull();
  });
});

describe('STATE_TONE', () => {
  it('reads the three terminal outcomes distinctly', () => {
    expect(STATE_TONE.completed).toBe('green');
    expect(STATE_TONE.failed).toBe('red');
    expect(STATE_TONE.cancelled).toBe('gray');
    expect(STATE_TONE.no_data).toBe('gray');
  });

  it('gives every live state a non-terminal tone', () => {
    const live: WorkTicketState[] = ['pending', 'queued', 'processing'];
    for (const s of live) expect(['amber', 'blue']).toContain(STATE_TONE[s]);
  });
});

describe('actionLabel', () => {
  it('names a known action for people', () => {
    expect(actionLabel('download-ena-study')).toBe('Download from ENA');
  });

  it('falls back to the id for an action it does not know', () => {
    expect(actionLabel('some-new-action')).toBe('some-new-action');
  });
});

describe('when', () => {
  it('formats a timestamp in local time', () => {
    const iso = '2026-03-04T05:06:07Z';
    expect(when(iso)).toBe(new Date(iso).toLocaleString());
  });

  it('hands back an unreadable timestamp unchanged instead of "Invalid Date"', () => {
    expect(when('not a date')).toBe('not a date');
    expect(when('')).toBe('');
  });
});

describe('duration', () => {
  const t0 = '2026-01-01T00:00:00Z';
  const at = (ms: number) => new Date(Date.parse(t0) + ms).toISOString();

  it('reads seconds, minutes, hours and days at each scale', () => {
    expect(duration(t0, at(42_000))).toBe('42s');
    expect(duration(t0, at(192_000))).toBe('3m 12s');
    expect(duration(t0, at((2 * 3600 + 5 * 60) * 1000))).toBe('2h 5m');
    expect(duration(t0, at((47 * 3600 + 59 * 60) * 1000))).toBe('47h 59m');
    expect(duration(t0, at((3 * 24 + 4) * 3600 * 1000))).toBe('3d 4h');
  });

  it('rounds to the nearest second, so 59.6s reads as a minute', () => {
    expect(duration(t0, at(59_600))).toBe('1m 0s');
  });

  it('is empty when either end is unreadable or the end precedes the start', () => {
    expect(duration('garbage', t0)).toBe('');
    expect(duration(t0, 'garbage')).toBe('');
    expect(duration(at(1000), t0)).toBe('');
  });
});

describe('contextFields', () => {
  it('turns a *_reference_idx number into a reference to resolve', () => {
    expect(contextFields({ sortmerna_reference_idx: 7 })).toEqual([
      { key: 'sortmerna_reference_idx', label: 'rRNA reference', kind: 'reference', referenceIdx: 7 }
    ]);
  });

  it('links a well-formed accession to the ENA browser, but leaves a malformed one as text', () => {
    const [good, bad] = contextFields({ ena_study_accession: 'PRJEB123', other_accession: 'not-one' });
    expect(good).toMatchObject({ kind: 'link', href: 'https://www.ebi.ac.uk/ena/browser/view/PRJEB123' });
    expect(bad).toMatchObject({ kind: 'text', text: 'not-one' });
  });

  it('labels an unlisted key from its name, dropping _idx', () => {
    expect(contextFields({ host_genome_idx: 2 })[0].label).toBe('Host genome');
  });

  it('reads booleans, null and scalar lists as text', () => {
    const f = contextFields({ a: true, b: false, c: null, d: ['x', 1] });
    expect(f.map((x) => (x.kind === 'text' ? x.text : x.kind))).toEqual(['Yes', 'No', '—', 'x, 1']);
  });

  it('shows a list of objects as rows and anything else as folded JSON', () => {
    const f = contextFields({ barcode_map: [{ s: 'a' }], nested: { deep: 1 } });
    expect(f[0].kind).toBe('rows');
    expect(f[1]).toMatchObject({ kind: 'json', value: { deep: 1 } });
  });

  it('keeps the order the server sent', () => {
    expect(contextFields({ z: 1, a: 2, m: 3 }).map((f) => f.key)).toEqual(['z', 'a', 'm']);
  });
});

describe('classifyLog', () => {
  it('turns a structured outcome line into an outcome', () => {
    const [l] = classifyLog('{"kind": "no_data", "reason": "empty well", "step_name": "mask"}');
    expect(l).toMatchObject({ kind: 'outcome', outcome: 'no_data', reason: 'empty well', step: 'mask' });
  });

  it('colours error and warning lines, and leaves the rest as info', () => {
    const levels = classifyLog('ERROR boom\nWARNING careful\nall fine\nTraceback (most recent call last):').map((l) =>
      l.kind === 'line' ? l.level : l.kind
    );
    expect(levels).toEqual(['error', 'warning', 'info', 'error']);
  });

  it('treats brace-wrapped text that is not JSON, or JSON without kind and reason, as a plain line', () => {
    const lines = classifyLog('{not json}\n{"kind": "x"}');
    expect(lines.every((l) => l.kind === 'line')).toBe(true);
  });
});

describe('stepReceipt', () => {
  it('reads the last JSON line with a kind, summarizing its counts', () => {
    const out = 'starting\n{"kind": "completed", "step_name": "mask", "summary": {"reads_in": 1200, "by_state": {"ok": 3}}}\n';
    expect(stepReceipt(out)).toEqual({
      outcome: 'completed',
      step: 'mask',
      reason: undefined,
      summary: [
        { label: 'reads in', value: (1200).toLocaleString() },
        { label: 'by state', value: 'ok 3' }
      ]
    });
  });

  it('skips trailing non-receipt lines to find the receipt', () => {
    expect(stepReceipt('{"kind": "no_data", "reason": "r"}\n{broken\nplain')?.outcome).toBe('no_data');
  });

  it('is null for a step that wrote no receipt', () => {
    expect(stepReceipt('just\nlogs\n{"no": "kind"}')).toBeNull();
    expect(stepReceipt('')).toBeNull();
  });
});
