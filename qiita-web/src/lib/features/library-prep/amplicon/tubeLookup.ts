// What Qiita-miint knows about a rack's tubes: each tube code's biosample, its public
// handle, and the studies it is actively linked to. A tube it lacks (or whose biosample
// is retired: the lookup leaves those out) is absent from the answer.

import type { ApiResult } from '$lib/api';
import type { Resolution } from './resolve';

/** The calls a lookup makes; `api` in the page, a fake in the tests. */
export type TubeApi = {
  lookup: (tubes: string[], returnKey: 'idx' | 'export_entity_id') => Promise<ApiResult<{ resolved: Record<string, number | string>; missing: string[] }>>;
  studiesOf: (biosample_idx: number) => Promise<ApiResult<{ studies: { study_idx: number }[] }>>;
  study: (study_idx: number) => Promise<ApiResult<{ title: string; export_entity_id: string }>>;
};

export type StudyInfo = { title: string; handle: string };
export type Lookup = { registry: Map<string, Resolution>; studies: Map<string, StudyInfo> };

export class TubeLookupError extends Error {
  constructor(what: string, status: number, detail: string) {
    super(`${what}: ${detail || `HTTP ${status}`}`);
    this.name = 'TubeLookupError';
  }
}

const PARALLEL = 8;

async function each<T, R>(items: T[], fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, worker));
  return out;
}

function ok<T>(r: ApiResult<T>, what: string): T {
  if (!r.ok) throw new TubeLookupError(what, r.status, r.detail);
  return r.data;
}

/** Resolve `tubes` (10-digit codes); `known` studies are not fetched again. Throws
 *  TubeLookupError naming the call that failed: a half answer would show tubes Qiita
 *  has as not in it. */
export async function lookupTubes(api: TubeApi, tubes: string[], known: ReadonlySet<string> = new Set()): Promise<Lookup> {
  const registry = new Map<string, Resolution>();
  const studies = new Map<string, StudyInfo>();
  if (!tubes.length) return { registry, studies };
  const idxs = ok(await api.lookup(tubes, 'idx'), 'tube lookup').resolved;
  const found = Object.keys(idxs);
  if (!found.length) return { registry, studies };
  const handles = ok(await api.lookup(found, 'export_entity_id'), 'tube lookup').resolved;
  const links = await each(found, async (tube) => ok(await api.studiesOf(Number(idxs[tube])), `studies of tube ${tube}`).studies.map((s) => s.study_idx));
  found.forEach((tube, i) => {
    const qb = String(handles[tube] ?? '');
    const linked = links[i];
    registry.set(
      tube,
      linked.length === 0 ? { kind: 'unlinked', qb } : linked.length === 1 ? { kind: 'ok', qb, study_idx: linked[0] } : { kind: 'multi', qb, studies: linked }
    );
  });
  const fresh = [...new Set(links.flat())].filter((s) => !known.has(String(s)));
  const infos = await each(fresh, async (s) => ok(await api.study(s), `study ${s}`));
  fresh.forEach((s, i) => studies.set(String(s), { title: infos[i].title, handle: infos[i].export_entity_id }));
  return { registry, studies };
}
