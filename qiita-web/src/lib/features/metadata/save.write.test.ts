// save() and the field helpers against a stand-in API: the order of the calls, and
// which refusals stop what.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '$lib/api';
import { save, type Patch } from './save';
import type { Changes } from './validate';

const world = vi.hoisted(() => ({
  calls: [] as unknown[][],
  refuse: new Map<string, { status: number; detail: string }>()
}));

vi.mock('$lib/api', () => {
  const answer = (name: string, data: unknown, ...args: unknown[]): ApiResult<unknown> => {
    world.calls.push([name, ...args]);
    const no = world.refuse.get(`${name}:${String(args[1] ?? '')}`) ?? world.refuse.get(name);
    return no ? { ok: false, ...no } : { ok: true, status: 200, data };
  };
  return {
    api: {
      biosampleFields: async (s: number) => answer('biosampleFields', [{ display_name: 'diet' }], s),
      biosampleGlobalFields: async () =>
        answer('biosampleGlobalFields', [{ biosample_global_field_idx: 4, internal_name: 'host_taxid', display_name: 'Host taxid' }]),
      createBiosampleField: async (s: number, body: unknown) => answer('createBiosampleField', {}, s, body),
      patchBiosampleMetadata: async (s: number, b: number, metadata: unknown) => answer('patchBiosampleMetadata', {}, s, b, metadata)
    }
  };
});

const patch = (biosample_idx: number, metadata: Record<string, string>): Patch => ({
  biosample_idx,
  label: `QB${biosample_idx}`,
  metadata,
  keys: Object.keys(metadata).map((k) => `${biosample_idx}:${k}`)
});
const columns = [{ key: 'diet', label: 'diet', scope: 'local' as const }];

beforeEach(() => {
  world.calls = [];
  world.refuse = new Map();
});

describe('save', () => {
  it('creates the fields a fix added, then writes each sample', async () => {
    const changes: Changes = new Map([['0:host_taxid', { from: '', to: '9606', why: '' }]]);
    const r = await save(7, columns, changes, [patch(1, { host_taxid: '9606' })]);
    expect(r).toEqual({ ok: true, status: 200, data: { saved: [patch(1, { host_taxid: '9606' })], failed: [] } });
    expect(world.calls.filter(([n]) => n !== 'biosampleFields' && n !== 'biosampleGlobalFields')).toEqual([
      ['createBiosampleField', 7, { display_name: 'host_taxid', biosample_global_field_idx: 4 }],
      ['patchBiosampleMetadata', 7, 1, { host_taxid: '9606' }]
    ]);
  });

  it('writes nothing when a field is refused', async () => {
    world.refuse.set('createBiosampleField', { status: 403, detail: 'no' });
    const changes: Changes = new Map([['0:depth', { from: '', to: '3', why: '' }]]);
    const r = await save(7, columns, changes, [patch(1, { depth: '3' })]);
    expect(r).toEqual({ ok: false, status: 403, detail: 'creating field depth: no' });
    expect(world.calls.some(([n]) => n === 'patchBiosampleMetadata')).toBe(false);
  });

  it('stops before creating anything when the fields cannot be read', async () => {
    world.refuse.set('biosampleGlobalFields', { status: 500, detail: 'down' });
    const changes: Changes = new Map([['0:depth', { from: '', to: '3', why: '' }]]);
    expect(await save(7, columns, changes, [])).toEqual({ ok: false, status: 500, detail: 'down' });
  });

  it('fails only the sample a write refuses', async () => {
    world.refuse.set('patchBiosampleMetadata:2', { status: 422, detail: 'diet: bad' });
    const changes: Changes = new Map([['0:diet', { from: 'a', to: 'b', why: '' }]]);
    const r = await save(7, columns, changes, [patch(1, { diet: 'b' }), patch(2, { diet: 'c' })]);
    expect(r.ok && r.data).toEqual({ saved: [patch(1, { diet: 'b' })], failed: [{ patch: patch(2, { diet: 'c' }), detail: 'diet: bad' }] });
    expect(world.calls.some(([n]) => n === 'biosampleFields')).toBe(false);
  });
});
