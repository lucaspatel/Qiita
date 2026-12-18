import { describe, expect, it } from 'vitest';
import type { Reference } from './api';
import { READS_NODE, type LineageCell, type LineageGroup, type LineageNode, type LineageSample } from './lineage/model';
import {
  fieldOk,
  NODE_WORKFLOWS,
  referenceChoices,
  targetsFor,
  ticketBodies,
  workflowsFor,
  type RunnableWorkflow
} from './nodeWorkflows';

const reads: LineageNode = { id: READS_NODE, kind: 'reads', label: 'Reads', detail: null, counts: {}, value_label: 'Reads', superseded: null };
const loaded = (value: number): LineageCell => ({ state: 'completed', value });
const sample = (n: number, pool: number, cell: LineageCell, more: Record<string, LineageCell> = {}): LineageSample => ({
  prep_sample_idx: n,
  biosample_idx: n,
  label: `QB${n}`,
  label_source: 'export_entity_id',
  sequencing_run_idx: 232,
  sequenced_pool_idx: pool,
  cells: { [READS_NODE]: cell, ...more }
});
const group = (prep_protocol: string, samples: LineageSample[], nodes: LineageNode[] = [reads]): LineageGroup => ({
  prep_protocol,
  nodes,
  edges: [],
  samples
});
const denoise = NODE_WORKFLOWS.find((w) => w.id === 'denoise-asvs') as RunnableWorkflow;

describe('workflowsFor', () => {
  it('offers Denoise ASVs off amplicon reads once a pool has them, and nothing off metagenomic reads', () => {
    const amp = group('short_read_amplicon', [sample(1, 25230, loaded(900))]);
    expect(workflowsFor(reads, amp).map((w) => w.id)).toEqual(['denoise-asvs']);
    // Mask reads is listed but not runnable, so it alone raises no launcher.
    expect(workflowsFor(reads, group('short_read_metagenomics', [sample(1, 11, loaded(900))]))).toEqual([]);
  });

  it('offers nothing while the reads are still loading or have none', () => {
    expect(workflowsFor(reads, group('short_read_amplicon', [sample(1, 1, { state: 'processing', value: null })]))).toEqual([]);
    expect(workflowsFor(reads, group('short_read_amplicon', [sample(1, 1, loaded(0))]))).toEqual([]);
  });
});

describe('targetsFor', () => {
  it('lists each pool with reads, newest first, counting its samples with reads', () => {
    const g = group('short_read_amplicon', [sample(1, 25230, loaded(900)), sample(2, 25230, loaded(0)), sample(3, 9, loaded(5))]);
    expect(targetsFor(denoise, reads, g)).toEqual([
      { key: '25230', name: 'Pool 25230', label: 'Pool 25230 · 1 samples', scope_target: { kind: 'sequenced_pool', sequencing_run_idx: 232, sequenced_pool_idx: 25230 } },
      { key: '9', name: 'Pool 9', label: 'Pool 9 · 1 samples', scope_target: { kind: 'sequenced_pool', sequencing_run_idx: 232, sequenced_pool_idx: 9 } }
    ]);
  });

  it("holds back a pool still loading, and one already holding the action's output", () => {
    const asvs: LineageNode = { ...reads, id: 'asvs:amplicon', kind: 'processing', label: 'ASVs', action: 'amplicon' };
    const g = group(
      'short_read_amplicon',
      [
        sample(1, 1, loaded(900)),
        sample(2, 1, { state: 'processing', value: null }),
        sample(3, 2, loaded(900), { 'asvs:amplicon': { state: 'pending', value: null } }),
        sample(4, 2, loaded(900)),
        sample(5, 3, loaded(900))
      ],
      [reads, asvs]
    );
    expect(targetsFor(denoise, reads, g).map((t) => t.key)).toEqual(['3']);
  });
});

describe('referenceChoices', () => {
  const ref = (reference_idx: number, o: Partial<Reference> = {}): Reference => ({
    reference_idx,
    name: 'greengenes2',
    version: '2024.09',
    kind: 'sequence_reference',
    status: 'active',
    is_host: false,
    created_by_idx: 1,
    created_at: '2026-11-20T12:00:00Z',
    ...o
  });
  const want = { kind: 'sequence_reference' as const, prefer: 'greengenes2' };

  it('lists the active non-host references of the kind and presets the newest preferred one', () => {
    const { refs, preset } = referenceChoices(
      [
        ref(3, { version: '2022.10' }),
        ref(19),
        ref(20, { status: 'pending' }),
        ref(4, { name: 'GRCh38', is_host: true }),
        ref(5, { name: 'gtdb', kind: 'taxonomy_authority' }),
        ref(6, { name: 'silva' })
      ],
      want
    );
    expect(refs.map((r) => r.reference_idx)).toEqual([3, 19, 6]);
    expect(preset?.reference_idx).toBe(19);
  });

  it('presets nothing when the preferred one is not loaded', () => {
    expect(referenceChoices([ref(6, { name: 'silva' })], want).preset).toBeNull();
  });
});

describe('fields and bodies', () => {
  it('checks an integer against its choices and requires a required field', () => {
    const trim = denoise.fields.find((f) => f.key === 'trim')!;
    expect([150, 90, 120, 6.5, null, '150'].map((v) => fieldOk(trim, v))).toEqual([true, true, false, false, false, false]);
    expect(fieldOk({ key: 'x', type: 'integer', minimum: 6 }, 5)).toBe(false);
    expect(fieldOk({ key: 'x', type: 'string', enum: ['a'] }, null)).toBe(true);
    expect(fieldOk({ key: 'x', type: 'string', enum: ['a'] }, 'b')).toBe(false);
  });

  it('submits one ticket per target with the filled fields as its context', () => {
    const g = group('short_read_amplicon', [sample(1, 25230, loaded(900))]);
    expect(ticketBodies(denoise, targetsFor(denoise, reads, g), { sortmerna_reference_idx: 19, trim: 150 })).toEqual([
      {
        action_id: 'amplicon',
        action_version: '1.1.0',
        scope_target: { kind: 'sequenced_pool', sequencing_run_idx: 232, sequenced_pool_idx: 25230 },
        action_context: { sortmerna_reference_idx: 19, trim: 150 }
      }
    ]);
  });
});
