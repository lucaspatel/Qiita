import { describe, expect, it } from 'vitest';
import { assemblyStats, buildLineage, canRerun, liveOnly, READS_NODE, tableKey, tableRef, type LineageInputs, type PoolTicket } from './model';
import type { Processing } from './sources';

const amplicon = { processing_idx: 5, workflow: 'amplicon', version: '1.1.0', status: 'active', params: { trim: 150, nested: { a: 1 } } } as unknown as Processing;
const assembly = { processing_idx: 6, workflow: 'long-read-assembly', version: '1.0.2', status: 'active', params: { mask_idx: 3, assembler: 'flye' } } as unknown as Processing;

const MASKED = {
  raw_read_count_r1r2: 9000,
  spikein_read_count_r1r2: 100,
  biological_read_count_r1r2: 8000,
  quality_filtered_read_count_r1r2: 7000
};

function inputs(over: Partial<LineageInputs> = {}): LineageInputs {
  return {
    protocols: new Map([
      [1, 'rapid_16s'],
      [2, 'long_read_metagenomics']
    ]),
    poolRuns: new Map([
      [10, 100],
      [20, 200]
    ]),
    samples: [
      { prep_sample_idx: 1, biosample_idx: 11, prep_protocol_idx: 1, sequenced_pool_idx: 10, range: { reads: 500, ticket: 7, ticket_state: 'completed' }, masked: null },
      { prep_sample_idx: 2, biosample_idx: 12, prep_protocol_idx: 1, sequenced_pool_idx: 10, range: { reads: 400, ticket: 7, ticket_state: 'completed' }, masked: null },
      { prep_sample_idx: 3, biosample_idx: 13, prep_protocol_idx: 1, sequenced_pool_idx: 10, range: null, masked: null },
      { prep_sample_idx: 4, biosample_idx: 14, prep_protocol_idx: 2, sequenced_pool_idx: 20, range: { reads: 9000, ticket: 8, ticket_state: 'completed' }, masked: MASKED }
    ],
    names: new Map([
      [11, { label: 'SAMEA1', label_source: 'biosample_accession' as const }],
      [12, { label: 'QB12', label_source: 'export_entity_id' as const }],
      [13, { label: 'QB13', label_source: 'export_entity_id' as const }],
      [14, { label: 'QB14', label_source: 'export_entity_id' as const }]
    ]),
    demux: new Map([[10, 'completed' as const]]),
    poolTickets: new Map(),
    masks: [
      {
        pool: 20,
        mask: { mask_idx: 3, status: 'active', filter_workflow: 'host-filter', filter_version: '1.0.0' } as never,
        samples: [{ prep_sample_idx: 4, mask_state: 'completed', source: 'mask_sample' }]
      }
    ],
    processing: [{ pool: 20, run: assembly, samples: [{ prep_sample_idx: 4, assembly_state: 'pending' }] }],
    tableRuns: [amplicon],
    alignments: [],
    tables: new Map(),
    ...over
  };
}

const group = (gs: ReturnType<typeof buildLineage>, p: string) => gs.find((g) => g.prep_protocol === p)!;

describe('buildLineage', () => {
  it('groups samples by protocol and names them by accession, else QB', () => {
    const gs = buildLineage(inputs());
    expect(gs.map((g) => g.prep_protocol)).toEqual(['long_read_metagenomics', 'rapid_16s']);
    expect(group(gs, 'rapid_16s').samples.map((s) => s.label)).toEqual(['QB12', 'QB13', 'SAMEA1']);
  });

  it('counts the reads a range holds, in flight until its ticket completes', () => {
    const base = inputs();
    const g = group(
      buildLineage({
        ...base,
        samples: [{ ...base.samples[0], range: { reads: 70, ticket: 7, ticket_state: 'processing' } }]
      }),
      'rapid_16s'
    );
    expect(g.samples[0].cells[READS_NODE]).toEqual({ state: 'processing', value: 70, ticket: 7 });
  });

  it("explains a sample's missing reads by its pool's demux, when readable", () => {
    const g = group(buildLineage(inputs()), 'rapid_16s');
    const reads = g.nodes.find((n) => n.id === READS_NODE)!;
    // A finished demux that gave it nothing: completed, with 0 reads.
    expect(reads.counts).toEqual({ completed: 3 });
    expect(g.samples.find((s) => s.label === 'QB13')!.cells[READS_NODE]).toEqual({ state: 'completed', value: 0, note: '0 reads after demux' });
    // Alone in its pool, with no demux state or ticket to read: unknown.
    const base = inputs();
    const alone = group(buildLineage({ ...base, samples: [base.samples[2]], demux: new Map() }), 'rapid_16s');
    expect(alone.samples[0].cells[READS_NODE].state).toBe('not_started');
  });

  it('reads a pool with no demux state (golay) by its tickets and its landed samples', () => {
    const base = inputs();
    const at = (over: Partial<LineageInputs>) =>
      group(buildLineage({ ...base, demux: new Map([[10, 'not_submitted' as const]]), ...over }), 'rapid_16s').samples.find(
        (s) => s.label === 'QB13'
      )!.cells[READS_NODE];
    // Its pool-mates' reads landed: the demux gave it none.
    expect(at({})).toEqual({ state: 'completed', value: 0, note: '0 reads after demux' });
    const only = { samples: [base.samples[2]] };
    const t = (work_ticket_idx: number, state: PoolTicket['state']) => ({ work_ticket_idx, action_id: 'golay-demux', state });
    // A later refused ticket doesn't undo the one that completed.
    expect(at({ ...only, poolTickets: new Map([[10, [t(11, 'completed'), t(12, 'failed')]]]) })).toEqual({
      state: 'completed',
      value: 0,
      note: '0 reads after demux',
      ticket: 11
    });
    expect(at({ ...only, poolTickets: new Map([[10, [t(12, 'failed')]]]) })).toEqual({ state: 'failed', value: null, ticket: 12 });
    expect(at({ ...only, poolTickets: new Map([[10, [t(12, 'queued')]]]) }).state).toBe('processing');
    expect(at(only).state).toBe('not_started');
  });

  it('feeds an assembly from the mask its params name', () => {
    const g = group(buildLineage(inputs()), 'long_read_metagenomics');
    expect(g.edges).toEqual(
      expect.arrayContaining([
        { source: READS_NODE, target: 'mask:3' },
        { source: 'mask:3', target: 'processing:6' }
      ])
    );
    expect(g.samples[0].cells['processing:6'].state).toBe('pending');
  });

  it("reads a table method's samples off its table: in it, waiting, or never", () => {
    const ref = tableRef(amplicon);
    expect(ref).toEqual({ method: 'amplicon', parameters: { trim: 150 } });
    const key = tableKey(ref);
    expect(key).toBe('amplicon:trim=150');
    // Not drawn until its table is in.
    expect(group(buildLineage(inputs()), 'rapid_16s').nodes.map((n) => n.id)).toEqual([READS_NODE]);

    const g = group(buildLineage(inputs({ tables: new Map([[key, new Map([['SAMEA1', 42]])]]) })), 'rapid_16s');
    expect(g.nodes.find((n) => n.id === `table:${key}`)!.table).toEqual(ref);
    const cell = (label: string) => g.samples.find((s) => s.label === label)!.cells[`asvs:${key}`];
    expect(cell('SAMEA1')).toEqual({ state: 'completed', value: 42 });
    // Reads but no column: the pool's run is done (it reached the table), and made none.
    expect(cell('QB12')).toEqual({ state: 'completed', value: 0, note: 'No ASVs from 400 reads' });
    expect(cell('QB13')).toEqual({ state: 'completed', value: 0, note: 'No reads' });
    // Unless the pool's run is still going, or failed.
    const run = (state: PoolTicket['state']) =>
      group(
        buildLineage(
          inputs({
            tables: new Map([[key, new Map([['SAMEA1', 42]])]]),
            poolTickets: new Map([[10, [{ work_ticket_idx: 13, action_id: 'amplicon', state }]]])
          })
        ),
        'rapid_16s'
      ).samples.find((s) => s.label === 'QB12')!.cells[`asvs:${key}`];
    expect(run('processing')).toEqual({ state: 'pending', value: null, ticket: 13 });
    expect(run('failed')).toEqual({ state: 'failed', value: null, ticket: 13 });
    expect(run('completed')).toEqual({ state: 'completed', value: 0, note: 'No ASVs from 400 reads', ticket: 13 });
    // A sample whose reads aren't in hasn't started there.
    const waiting = group(
      buildLineage(
        inputs({
          tables: new Map([[key, new Map([['SAMEA1', 42]])]]),
          poolTickets: new Map([[10, [{ work_ticket_idx: 14, action_id: 'golay-demux', state: 'processing' }]]])
        })
      ),
      'rapid_16s'
    );
    expect(waiting.samples.find((s) => s.label === 'QB13')!.cells[`asvs:${key}`]).toEqual({ state: 'not_started', value: null, note: 'Reads not in' });
    expect(g.nodes.find((n) => n.id === `table:${key}`)!.counts).toEqual({ completed: 1 });
    // A group none of whose samples are in the table gets no node.
    expect(group(buildLineage(inputs({ tables: new Map([[key, new Map([['SAMEA1', 42]])]]) })), 'long_read_metagenomics').nodes.some((n) => n.kind === 'product')).toBe(false);
  });

  it("stands an ASVs node in for a pool's run until its table is in: in flight or failed", () => {
    const run = (state: PoolTicket['state'], tables = new Map()) =>
      group(buildLineage(inputs({ tables, poolTickets: new Map([[10, [{ work_ticket_idx: 13, action_id: 'amplicon', state }]]]) })), 'rapid_16s');
    const g = run('processing');
    expect(g.nodes.find((n) => n.id === 'asvs:amplicon')).toMatchObject({ label: 'ASVs', action: 'amplicon', counts: { pending: 2, completed: 1 } });
    expect(g.edges).toContainEqual({ source: READS_NODE, target: 'asvs:amplicon' });
    const cell = (gr: typeof g, label: string) => gr.samples.find((s) => s.label === label)!.cells['asvs:amplicon'];
    expect(cell(g, 'SAMEA1')).toEqual({ state: 'pending', value: null, ticket: 13 });
    expect(cell(g, 'QB13')).toEqual({ state: 'completed', value: 0, note: 'No reads' });
    expect(cell(run('failed'), 'SAMEA1')).toEqual({ state: 'failed', value: null, ticket: 13 });
    // A completed run is drawn from its table, and a running one over a pool a table
    // already holds adds no second node.
    expect(run('completed').nodes.some((n) => n.id === 'asvs:amplicon')).toBe(false);
    const key = tableKey(tableRef(amplicon));
    expect(run('processing', new Map([[key, new Map([['SAMEA1', 42]])]])).nodes.some((n) => n.id === 'asvs:amplicon')).toBe(false);
  });

  it('marks a deprecated run and everything built on it superseded, and hides them on request', () => {
    const base = inputs();
    const g = group(
      buildLineage({
        ...base,
        masks: [{ ...base.masks[0], mask: { ...base.masks[0].mask, status: 'deprecated', deprecation_reason: 'Superseded by mask 4.' } }],
        alignments: [
          { pool: 20, alignment: { alignment_idx: 8, status: 'active', params: { mask_idx: 3, processing_idx: 6 }, samples_completed: 1, samples_total: 1 } as never, cohort: null }
        ]
      }),
      'long_read_metagenomics'
    );
    const sup = (id: string) => g.nodes.find((n) => n.id === id)!.superseded;
    expect(sup('mask:3')).toBe('Superseded by mask 4.');
    expect(sup('processing:6')).toBe('Built on superseded masked reads.');
    // An alignment against an assembly hangs off the assembly, not its mask.
    expect(g.edges).toContainEqual({ source: 'processing:6', target: 'alignment:8' });
    expect(sup('alignment:8')).toBe('Built on superseded long read assembly.');
    expect(sup(READS_NODE)).toBeNull();
    const live = liveOnly(g);
    expect(live.nodes.map((n) => n.id)).toEqual([READS_NODE]);
    expect(live.edges).toEqual([]);
  });

  it("keeps an alignment's summary counts when its cohort can't be listed", () => {
    const g = group(
      buildLineage(
        inputs({
          alignments: [
            { pool: 20, alignment: { alignment_idx: 8, params: { mask_idx: 3 }, samples_completed: 3, samples_total: 5 } as never, cohort: null }
          ]
        })
      ),
      'long_read_metagenomics'
    );
    expect(g.nodes.find((n) => n.id === 'alignment:8')!.counts).toEqual({ completed: 3, pending: 2 });
    expect(g.edges).toContainEqual({ source: 'mask:3', target: 'alignment:8' });
  });

  it("puts a sample's mask counts on its one live completed mask, and nowhere when two could claim them", () => {
    const g = group(buildLineage(inputs()), 'long_read_metagenomics');
    expect(g.samples[0].cells['mask:3'].stats).toEqual(MASKED);
    const base = inputs();
    const two = group(
      buildLineage({
        ...base,
        masks: [...base.masks, { ...base.masks[0], mask: { ...base.masks[0].mask, mask_idx: 4 } }]
      }),
      'long_read_metagenomics'
    );
    expect(two.samples[0].cells['mask:3'].stats).toBeUndefined();
    expect(two.samples[0].cells['mask:4'].stats).toBeUndefined();
  });
});

describe('assemblyStats', () => {
  it('counts contigs, and distinct genomes by kind', () => {
    expect(
      assemblyStats([
        { kind: 'MAG', bin_id: 'b1' },
        { kind: 'MAG', bin_id: 'b1' },
        { kind: 'MAG', bin_id: 'b2' },
        { kind: 'LCG', bin_id: 'c1' },
        { kind: 'UNBINNED', bin_id: 'u1' },
        { kind: 'UNBINNED', bin_id: 'u2' }
      ])
    ).toEqual({ contigs: 6, mags: 2, lcgs: 1, unbinned: 2 });
  });
});

describe('canRerun', () => {
  const node = { id: 'reads' } as never;
  const at = (cell: object | undefined) => ({ cells: cell ? { reads: cell } : {} }) as never;
  it('re-runs a failed sample by its ticket, when the caller can see it', () => {
    expect(canRerun(at({ state: 'failed', value: null, ticket: 12 }), node, new Set([12]))).toEqual({ ok: true, ticket: 12 });
    expect(canRerun(at({ state: 'failed', value: null, ticket: 12 }), node, new Set())).toEqual({ ok: false, why: 'Not your ticket' });
    expect(canRerun(at({ state: 'failed', value: null }), node, new Set())).toEqual({ ok: false, why: 'No ticket to re-run' });
  });
  it("says a never-started sample starts with its pool, and passes over the rest", () => {
    expect(canRerun(at(undefined), node, new Set())).toEqual({ ok: false, why: "Starts with its pool's run" });
    expect(canRerun(at({ state: 'completed', value: 0 }), node, new Set())).toBeNull();
  });
});
