// A biosample's page is addressed by its public handle (QB<n>). It lists the studies the
// sample is in, each opening that study's Samples tab with the sample's row in view.
import { api, type ApiResult, type BiosampleLookupKey } from './api';

export type SampleStudy = { handle: string; title: string };

export const sampleHref = (handle: string) => `/samples/${handle}`;
export const sampleInStudyHref = (study: string, sample: string) => `/studies/${study}?sample=${encodeURIComponent(sample)}`;

// What each kind of sample identifier looks like. Which column holds a SAM… or an ERS…
// accession depends on how the sample came in, so search tries both; a link request
// takes the one each is usually in, and the caller can pick the other.
const SHAPES: [RegExp, BiosampleLookupKey][] = [
  [/^QB\d+$/, 'export_entity_id'],
  [/^SAM[A-Z]{0,2}\d+$/, 'biosample_accession'],
  [/^[EDS]RS\d+$/, 'ena_sample_accession'],
  [/^\d{10}$/, 'matrix_tube_id']
];

/** The identifier kind `value` (upper-cased) is shaped like, if any. */
export const sampleKey = (value: string): BiosampleLookupKey | null => SHAPES.find(([re]) => re.test(value))?.[1] ?? null;

/** The one kind every value is shaped like: null when none is, `mixed` when they differ. */
export function detectSampleKey(values: string[]): BiosampleLookupKey | 'mixed' | null {
  const keys = new Set(values.map((v) => sampleKey(v.toUpperCase())));
  if (keys.size !== 1) return values.length ? 'mixed' : null;
  return [...keys][0];
}

/** The biosample idx a handle names. */
export async function resolveSample(handle: string): Promise<ApiResult<number>> {
  const r = await api.lookupBiosamples('export_entity_id', [handle], 'idx');
  if (!r.ok) return r;
  const idx = r.data.resolved[handle];
  return typeof idx === 'number' ? { ok: true, status: 200, data: idx } : { ok: false, status: 404, detail: `no sample ${handle}` };
}

/** The studies a biosample is linked to, by handle and title. */
export async function sampleStudies(biosample_idx: number): Promise<ApiResult<SampleStudy[]>> {
  const r = await api.biosampleStudies(biosample_idx);
  if (!r.ok) return r;
  // Every view of a study record (full, summary, public) carries its handle and title.
  const recs = await Promise.all(r.data.studies.map((s) => api.studyRecord(s.study_idx)));
  const studies: SampleStudy[] = [];
  for (const x of recs) {
    if (!x.ok) return x;
    studies.push({ handle: x.data.export_entity_id, title: x.data.title });
  }
  return { ok: true, status: 200, data: studies };
}
