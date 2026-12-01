// What the top bar's search finds. The studies the caller can see are loaded once and
// matched as the query is typed: by handle, accession, title or alias, so a partial
// "QS1" or "PRJEB" finds them. A query shaped like another identifier is resolved
// exactly: a biosample handle (QB) or accession, a matrix tube id, an instrument run id
// (with the run's pools), a job number. Text also goes to the server's full-text study
// search, and is matched against references and the app's pages.
import { api, type BiosampleLookupKey, type StudySummary, type StudyLookupKey } from './api';

export type HitGroup = 'Studies' | 'Samples' | 'Runs and pools' | 'Jobs' | 'References' | 'Pages';
export type Hit = { group: HitGroup; label: string; detail?: string; href: string };
export type Page = { label: string; href: string };

// The order groups are listed in.
export const GROUPS: HitGroup[] = ['Studies', 'Samples', 'Runs and pools', 'Jobs', 'References', 'Pages'];

const STUDY_IDS: [RegExp, StudyLookupKey][] = [
  [/^QS\d+$/, 'export_entity_id'],
  [/^PRJ[A-Z]{2}\d+$/, 'bioproject_accession'],
  [/^[EDS]RP\d+$/, 'ena_study_accession']
];
// An accession is tried under both accession keys: which column holds a SAM… or an ERS…
// value depends on how the sample came in.
const ACCESSION_KEYS: BiosampleLookupKey[] = ['biosample_accession', 'ena_sample_accession'];
const SAMPLE_IDS: [RegExp, BiosampleLookupKey[]][] = [
  [/^QB\d+$/, ['export_entity_id']],
  [/^SAM[A-Z]{0,2}\d+$/, ACCESSION_KEYS],
  [/^[EDS]RS\d+$/, ACCESSION_KEYS],
  [/^\d{10}$/, ['matrix_tube_id']]
];
// Illumina's `YYMMDD_INSTRUMENT_RUN_FLOWCELL`, PacBio's `r84050_20231012_...`, and an ENA
// import's `PRJDB42707:illumina`.
const RUN_ID = /^[A-Za-z0-9-]+[_:][A-Za-z0-9_:.-]+$/;
const JOB = /^#?(\d{1,9})$/;

/** What `q` would be looked up as, if it is shaped like an identifier. */
export function classify(
  q: string
):
  | { kind: 'study'; key: StudyLookupKey; value: string }
  | { kind: 'sample'; keys: BiosampleLookupKey[]; value: string }
  | { kind: 'run'; value: string }
  | { kind: 'job'; idx: number }
  | { kind: 'text'; value: string } {
  const value = q.trim();
  const upper = value.toUpperCase();
  for (const [re, key] of STUDY_IDS) if (re.test(upper)) return { kind: 'study', key, value: upper };
  for (const [re, keys] of SAMPLE_IDS) if (re.test(upper)) return { kind: 'sample', keys, value: upper };
  if (RUN_ID.test(value)) return { kind: 'run', value };
  const job = JOB.exec(value);
  if (job) return { kind: 'job', idx: Number(job[1]) };
  return { kind: 'text', value };
}

const STUDY_PAGE = 500;
// 20,000 studies; past that the index stops and the server's text search still answers.
const MAX_STUDY_PAGES = 40;

let studies: Promise<StudySummary[]> | null = null;
/** Every study the caller can see, loaded once per page load. */
function studyIndex(): Promise<StudySummary[]> {
  return (studies ??= (async () => {
    const all: StudySummary[] = [];
    let after: number | undefined;
    for (let page = 0; page < MAX_STUDY_PAGES; page++) {
      const r = await api.studies({ limit: STUDY_PAGE, after_study_idx: after });
      if (!r.ok) {
        studies = null;
        return all;
      }
      all.push(...r.data.studies);
      if (r.data.next_after_study_idx == null) break;
      after = r.data.next_after_study_idx;
    }
    return all;
  })());
}

const handleNumber = (s: StudySummary) => Number(s.export_entity_id.slice(2));

/** The studies in `list` that `q` names, best first: a handle or accession it starts
 *  (digits alone are a handle's number), then a title or alias holding every word. */
export function matchStudies(list: StudySummary[], q: string, limit = 8): StudySummary[] {
  const query = q.trim().toLowerCase();
  if (!query) return [];
  const words = query.split(/\s+/);
  const ids = /^\d+$/.test(query) ? [query, `qs${query}`] : [query];
  const rank = (s: StudySummary): number => {
    const handle = s.export_entity_id.toLowerCase();
    if (ids.includes(handle)) return 0;
    if (ids.some((id) => handle.startsWith(id))) return 1;
    const accessions = [s.bioproject_accession, s.ena_study_accession].filter(Boolean).map((a) => a!.toLowerCase());
    if (accessions.some((a) => a.startsWith(query))) return 2;
    const text = `${s.title} ${s.alias ?? ''}`.toLowerCase();
    return words.every((w) => text.includes(w)) ? 3 : -1;
  };
  return list
    .map((s) => ({ s, r: rank(s) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || handleNumber(a.s) - handleNumber(b.s))
    .slice(0, limit)
    .map((x) => x.s);
}

const studyHit = (s: StudySummary): Hit => ({ group: 'Studies', label: s.title, detail: s.export_entity_id, href: `/studies/${s.export_entity_id}` });

let references: Promise<{ reference_idx: number; name: string; version: string }[]> | null = null;
const referenceList = () =>
  (references ??= api.references().then((r) => {
    if (r.ok) return r.data;
    references = null;
    return [];
  }));

/** The hits for an identifier `q` is shaped like (beyond a study, which the index finds). */
async function exact(c: ReturnType<typeof classify>): Promise<Hit[]> {
  if (c.kind === 'sample') {
    const found = await Promise.all(c.keys.map((key) => api.lookupBiosamples(key, [c.value], 'idx')));
    const idxs = new Set(found.flatMap((r) => (r.ok && typeof r.data.resolved[c.value] === 'number' ? [r.data.resolved[c.value] as number] : [])));
    const linked = await Promise.all([...idxs].map((idx) => api.biosampleStudies(idx)));
    // A biosample has no page of its own; it opens in each study it belongs to.
    const byIdx = new Map((await studyIndex()).flatMap((s) => ('study_idx' in s ? [[s.study_idx, s] as const] : [])));
    return linked.flatMap((r) =>
      r.ok
        ? r.data.studies.map((s): Hit => {
            const study = byIdx.get(s.study_idx);
            return study
              ? { group: 'Samples', label: c.value, detail: `in ${study.export_entity_id} · ${study.title}`, href: `/studies/${study.export_entity_id}` }
              : { group: 'Samples', label: c.value, detail: 'in a study', href: `/studies/${s.study_idx}` };
          })
        : []
    );
  }
  if (c.kind === 'run') {
    const r = await api.lookupRuns([c.value]);
    const run = r.ok ? r.data.resolved[c.value] : undefined;
    if (typeof run !== 'number') return [];
    const pools = await api.runPools(run);
    return [
      { group: 'Runs and pools', label: c.value, detail: 'run', href: `/sequencing/run/${run}` },
      ...(pools.ok ? pools.data.sequenced_pool : []).map(
        (p): Hit => ({
          group: 'Runs and pools',
          label: p.run_preflight_filename ?? `Pool ${p.sequenced_pool_idx}`,
          detail: 'pool',
          href: `/sequencing/pool/${run}/${p.sequenced_pool_idx}`
        })
      )
    ];
  }
  if (c.kind === 'job') {
    const r = await api.ticket(c.idx);
    return r.ok ? [{ group: 'Jobs', label: `Job ${c.idx}`, detail: r.data.state, href: `/tickets/${c.idx}` }] : [];
  }
  return [];
}

/** Every hit for `q`; `pages` are the app pages the caller may open. */
export async function search(q: string, pages: Page[]): Promise<Hit[]> {
  const c = classify(q);
  const text = c.kind === 'text' ? c.value.toLowerCase() : '';
  const [index, found, fullText, refs] = await Promise.all([
    studyIndex(),
    exact(c),
    text.length >= 3 ? api.studies({ q: text, limit: 8 }) : null,
    text ? referenceList() : []
  ]);
  const local = matchStudies(index, q);
  const seen = new Set(local.map((s) => s.export_entity_id));
  const remote = (fullText?.ok ? fullText.data.studies : []).filter((s) => !seen.has(s.export_entity_id));
  return [
    ...[...local, ...remote].slice(0, 8).map(studyHit),
    ...found,
    ...refs
      .filter((r) => r.name.toLowerCase().includes(text))
      .slice(0, 6)
      .map((r): Hit => ({ group: 'References', label: r.name, detail: r.version, href: `/references/${r.reference_idx}` })),
    ...(text ? pages.filter((p) => p.label.toLowerCase().includes(text)).map((p): Hit => ({ group: 'Pages', ...p })) : [])
  ];
}
