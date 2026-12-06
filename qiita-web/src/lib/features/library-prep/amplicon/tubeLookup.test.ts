import { describe, expect, it } from 'vitest';
import { lookupTubes, type TubeApi } from './tubeLookup';

// tube → [biosample idx, QB, study idxs]
const DB: Record<string, [number, string, number[]]> = {
  '0000000001': [11, 'QB11', [5]],
  '0000000002': [12, 'QB12', [5, 6]],
  '0000000003': [13, 'QB13', []]
};
const TITLES: Record<number, string> = { 5: 'Infant gut', 6: 'Soil' };

function fake(over: Partial<TubeApi> = {}): TubeApi & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    lookup: async (tubes, key) => {
      calls.push(`lookup ${key} ${tubes.length}`);
      const resolved = Object.fromEntries(tubes.filter((t) => DB[t]).map((t) => [t, key === 'idx' ? DB[t][0] : DB[t][1]]));
      return { ok: true, status: 200, data: { resolved, missing: tubes.filter((t) => !DB[t]) } };
    },
    studiesOf: async (b) => {
      calls.push(`studies ${b}`);
      const row = Object.values(DB).find((r) => r[0] === b)!;
      return { ok: true, status: 200, data: { studies: row[2].map((study_idx) => ({ study_idx })) } };
    },
    study: async (s) => {
      calls.push(`study ${s}`);
      return { ok: true, status: 200, data: { title: TITLES[s], export_entity_id: `QS${s}` } };
    },
    ...over
  };
}

describe('lookupTubes', () => {
  it('resolves each tube to one study, several, none, or nothing', async () => {
    const api = fake();
    const { registry, studies } = await lookupTubes(api, ['0000000001', '0000000002', '0000000003', '0000000009']);
    expect(Object.fromEntries(registry)).toEqual({
      '0000000001': { kind: 'ok', qb: 'QB11', study_idx: 5 },
      '0000000002': { kind: 'multi', qb: 'QB12', studies: [5, 6] },
      '0000000003': { kind: 'unlinked', qb: 'QB13' }
    });
    expect(Object.fromEntries(studies)).toEqual({ '5': { title: 'Infant gut', handle: 'QS5' }, '6': { title: 'Soil', handle: 'QS6' } });
  });

  it('does not fetch studies it already knows, nor anything when no tube is found', async () => {
    const api = fake();
    await lookupTubes(api, ['0000000001'], new Set(['5']));
    expect(api.calls.filter((c) => c.startsWith('study '))).toEqual([]);
    const none = fake();
    expect((await lookupTubes(none, ['0000000009'])).registry.size).toBe(0);
    expect(none.calls).toEqual(['lookup idx 1']);
  });

  it('a failed call fails the whole lookup, naming it', async () => {
    const api = fake({ studiesOf: async () => ({ ok: false, status: 403, detail: 'wet_lab_admin required' }) });
    await expect(lookupTubes(api, ['0000000001'])).rejects.toThrow('studies of tube 0000000001: wet_lab_admin required');
    const down = fake({ lookup: async () => ({ ok: false, status: 503, detail: '' }) });
    await expect(lookupTubes(down, ['0000000001'])).rejects.toThrow('tube lookup: HTTP 503');
  });
});
