// A study page is addressed by the study's public handle (QS<n>), which every
// row of GET /study carries, the public view included. An idx in the URL still
// opens it, for links made before handles.
import { api, type ApiResult } from './api';

export const studyHref = (s: { export_entity_id: string }) => `/studies/${s.export_entity_id}`;

/** The study idx a page's `[study]` parameter names: the idx itself, or the one its handle resolves to. */
export async function resolveStudy(param: string): Promise<ApiResult<number>> {
  if (/^\d+$/.test(param)) return { ok: true, status: 200, data: Number(param) };
  const r = await api.lookupStudies('export_entity_id', [param], 'idx');
  if (!r.ok) return r;
  const idx = r.data.resolved[param];
  return typeof idx === 'number' ? { ok: true, status: 200, data: idx } : { ok: false, status: 404, detail: `no study ${param}` };
}
