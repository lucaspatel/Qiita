// Stateless papers feed: query Europe PMC from the browser, cache the response for an
// hour in localStorage, and shape results into the dashboard's Paper. No backend, no key.
// This is phase 1 of PAPERS_FEED.md — the real "new since last check" needs the service.
//
// "Available data" here is detected by scanning title+abstract for ENA/BioProject study
// accessions (the regex fallback). That misses accessions that live only in a paper's
// data-availability section; the real version reads Europe PMC's accession annotations.

import { scopedKey } from '$lib/environment';

export type Paper = {
  id: string;
  source: string; // MED (PubMed), PPR (preprint), PMC…
  pmid?: string;
  pmcid?: string;
  doi?: string;
  title: string;
  /** Comma-joined author string from Europe PMC (shown on expand). */
  authors: string;
  abstract: string;
  journal: string;
  journalNorm: string;
  date: string; // YYYY-MM-DD, index date (fallback publication date)
  isOpenAccess: boolean;
  isPreprint: boolean;
  /** Europe PMC's own flag that the paper has associated data (the reliable "has data"
   *  signal; text-mined accessions lag indexing and are often absent on fresh records). */
  hasData: boolean;
  /** ENA/BioProject study accessions found in title+abstract — what ENA import takes.
   *  Best-effort: present only when the accession appears in the abstract. */
  accessions: string[];
  /** Link to read: the DOI resolver, else Europe PMC. */
  url: string;
};

const SEARCH = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search';
const FOCUS =
  '(metagenomic* OR microbiome OR metagenome OR "shotgun metagenomic*" OR "microbial community" OR metatranscriptom* OR "16S rRNA" OR "amplicon sequencing" OR metabarcoding)';
// ENA study (ERP/SRP/DRP) and BioProject (PRJNA/PRJEB/PRJDB) accessions.
const ACCESSION_RE = /\b(PRJ(?:NA|EB|DB)\d+|[EDS]RP\d{6,})\b/g;

const CACHE_TTL_MS = 60 * 60 * 1000; // an hour

/** A journal string reduced to a comparable key: lowercase, &→and, non-alphanumerics to
 *  spaces. Europe PMC uses ISO abbreviations ("Nat Microbiol"), so filters match loosely. */
export function normJournal(j: string): string {
  return j
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Europe PMC titles/abstracts carry inline formatting (<i>, <sup>, …). Render it
 *  safely: escape everything, then restore only a whitelist of BARE formatting tags —
 *  so no attributes, scripts, or other markup can survive (XSS-safe for `{@html}`). */
export function richText(s: string): string {
  const esc = s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return esc.replace(/&lt;(\/?)(i|em|sup|sub|b|strong|u)&gt;/gi, '<$1$2>');
}

/** A journal filter chip: a label and a test over the normalized journal key. */
export type JournalFilter = { label: string; test: (norm: string) => boolean };

/** The default set, all on: the Nature sub-family plus a few microbiome/genomics venues.
 *  Tests are loose because Europe PMC abbreviates ("Nat Microbiol", "ISME J"). */
const nat = (kw: RegExp) => (n: string) => /^nat(ure)?\b/.test(n) && kw.test(n);
export const JOURNAL_FILTERS: JournalFilter[] = [
  // The Nature sub-family, split out (Europe PMC abbreviates: "Nat Microbiol" etc.).
  { label: 'Nature', test: (n) => n === 'nature' },
  { label: 'Nature Microbiology', test: nat(/microbiol/) },
  { label: 'Nature Communications', test: nat(/commun/) },
  { label: 'Nature Methods', test: nat(/method/) },
  { label: 'Nature Biotechnology', test: nat(/biotechnol/) },
  { label: 'Nature Genetics', test: nat(/genet/) },
  { label: 'Nature Medicine', test: nat(/\bmed(icine)?\b/) },
  { label: 'Nature Ecology & Evolution', test: nat(/ecol/) },
  // Other microbiome / genomics venues.
  { label: 'Microbiome', test: (n) => n === 'microbiome' },
  { label: 'Cell Host & Microbe', test: (n) => n.includes('cell host') },
  { label: 'Cell Genomics', test: (n) => n.includes('cell genom') },
  { label: 'Genome Biology', test: (n) => n.includes('genome biol') },
  { label: 'Genome Medicine', test: (n) => n.includes('genome med') },
  { label: 'mSystems', test: (n) => n.includes('msystem') },
  { label: 'ISME J', test: (n) => n.includes('isme') },
  { label: 'Nucleic Acids Research', test: (n) => n.includes('nucleic acids res') },
  { label: 'Gut', test: (n) => n === 'gut' }
];

type RawResult = Record<string, unknown>;

function parseItem(r: RawResult): Paper {
  const s = (k: string) => (r[k] == null ? undefined : String(r[k]));
  const source = s('source') ?? '';
  const title = (s('title') ?? '').replace(/\.$/, '');
  const abstract = s('abstractText') ?? '';
  // The journal is nested (journalInfo.journal.title); the top-level journalTitle is null
  // in core results. ISO/MEDLINE abbreviations are the fallback.
  const j = (r.journalInfo as { journal?: { title?: string; isoabbreviation?: string; medlineAbbreviation?: string } } | undefined)?.journal;
  const journal = j?.title || j?.isoabbreviation || j?.medlineAbbreviation || (source === 'PPR' ? 'Preprint' : '—');
  const doi = s('doi');
  const pmid = s('pmid');
  const accessions = [...new Set(`${title}\n${abstract}`.match(ACCESSION_RE) ?? [])];
  const url = doi
    ? `https://doi.org/${doi}`
    : pmid
      ? `https://europepmc.org/article/MED/${pmid}`
      : `https://europepmc.org/article/${source}/${s('id')}`;
  return {
    id: s('id') ?? '',
    source,
    pmid,
    pmcid: s('pmcid'),
    doi,
    title,
    authors: s('authorString') ?? '',
    abstract,
    journal,
    journalNorm: normJournal(journal),
    date: s('firstIndexDate') ?? s('firstPublicationDate') ?? '',
    isOpenAccess: r.isOpenAccess === 'Y',
    isPreprint: source === 'PPR',
    hasData: r.hasData === 'Y',
    accessions,
    url
  };
}

function readCache(key: string, anyAge = false): Paper[] | null {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null') as { t: number; papers: Paper[] } | null;
    return v && (anyAge || Date.now() - v.t < CACHE_TTL_MS) ? v.papers : null;
  } catch {
    return null;
  }
}
function writeCache(key: string, papers: Paper[]) {
  try {
    localStorage.setItem(key, JSON.stringify({ t: Date.now(), papers }));
  } catch {
    // storage full/unavailable: just skip caching
  }
}

// Europe PMC's search takes anywhere from 2 to 25 s, whatever the page size. So a
// load shows what it can as soon as it can: the last list this browser saw (however
// old), then a first page, while the full fetch runs alongside.
const FIRST_PAGE = 100;
const FULL_PAGE = 1000;

async function search(query: string, pageSize: number): Promise<Paper[]> {
  const params = new URLSearchParams({
    query,
    format: 'json',
    resultType: 'core',
    pageSize: String(pageSize),
    sort: 'FIRST_PDATE_D desc'
  });
  const res = await fetch(`${SEARCH}?${params}`);
  if (!res.ok) throw new Error(`Europe PMC HTTP ${res.status}`);
  const data = (await res.json()) as { resultList?: { result?: RawResult[] } };
  const papers = (data.resultList?.result ?? []).map(parseItem).filter((p) => p.title);
  return papers.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)); // recency desc
}

/** Recent metagenomics papers, newest first. Cached per day-window for an hour. `force`
 *  skips the cache (the Refresh button). `onPartial` gets a list to show while the full
 *  one loads: the last one seen, then the first page. */
export async function fetchRecentPapers(days: number, force = false, onPartial?: (papers: Paper[]) => void): Promise<Paper[]> {
  const to = new Date();
  const from = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  // A window can hold thousands of hits; the full fetch takes Europe PMC's max page so
  // client-side journal/data filtering has real coverage (30 days is ~5k, ~400 with data).
  const query = `${FOCUS} AND (FIRST_IDATE:[${iso(from)} TO ${iso(to)}])`;
  const key = scopedKey(`qiita-web:papers:v5:${days}:${iso(to)}`);
  const last = scopedKey(`qiita-web:papers:v5:${days}:last`);
  if (!force) {
    const cached = readCache(key);
    if (cached) return cached;
  }
  const stale = readCache(last, true);
  if (stale) onPartial?.(stale);
  let done = false;
  const full = search(query, FULL_PAGE).finally(() => (done = true));
  if (!stale)
    search(query, FIRST_PAGE)
      .then((first) => !done && onPartial?.(first))
      .catch(() => {});
  const papers = await full;
  writeCache(key, papers);
  writeCache(last, papers);
  return papers;
}

// --- accessions beyond the abstract -------------------------------------------
// The abstract rarely carries the PRJ/ERP. Two other sources, merged:
// - Europe PMC's text-mined annotations (batched, ≤8 article ids/call). They lag, and
//   capped at ten per paper they are often all DOIs mined from the reference list.
// - The open-access full text, read for its data-availability section — where
//   papers state their deposits. Only papers with a PMC id have one.
// Each paper is checked when it is shown; cached per paper id for a week.

const ANNOTATIONS = 'https://www.ebi.ac.uk/europepmc/annotations_api/annotationsByArticleIds';
// The same JATS full text from two places: NCBI answers in under a second; Europe
// PMC's copy can take half a minute, so it is only the fallback.
const FULL_TEXT = [
  (pmcid: string) => `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=${pmcid.replace(/^PMC/, '')}`,
  (pmcid: string) => `https://www.ebi.ac.uk/europepmc/webservices/rest/${pmcid}/fullTextXML`
];
const ANNO_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// Read at most this many full texts at a time: NCBI allows a caller without an API key
// three requests a second, and each takes about half a second.
const FULL_TEXT_CONC = 2;

type AnnArticle = { source?: string; extId?: string; annotations?: { exact?: string }[] };
export type PaperRef = { source: string; id: string; pmcid?: string };

const annoKey = (id: string) => scopedKey(`qiita-web:anno:v2:${id}`);
/** A paper's accessions as last found, if that was within the week. */
export function cachedAccessions(id: string): string[] | null {
  try {
    const v = JSON.parse(localStorage.getItem(annoKey(id)) ?? 'null') as { t: number; a: string[] } | null;
    return v && Date.now() - v.t < ANNO_TTL_MS ? v.a : null;
  } catch {
    return null;
  }
}
function writeAnno(id: string, a: string[]) {
  try {
    localStorage.setItem(annoKey(id), JSON.stringify({ t: Date.now(), a }));
  } catch {
    // ignore
  }
}

/** The study accessions a JATS full text states for its own data: those in its
 *  data-availability sections, or, when it has none, anywhere outside its reference
 *  list (references name other studies' deposits). */
export function fullTextAccessions(xml: string): string[] {
  const sections = [...xml.matchAll(/<(sec|notes|fn)\b[^>]*>[\s\S]*?<\/\1>/g)]
    .map((m) => m[0])
    .filter((sec) => /data[- ]availab|availability of data|accession (number|code)s?|data deposit/i.test(sec.slice(0, 600)));
  const text = sections.length ? sections.join('\n') : xml.replace(/<ref-list\b[\s\S]*?<\/ref-list>/g, '');
  return [...new Set(text.match(ACCESSION_RE) ?? [])];
}

// Text-mined lookups asked for in the same tick go out together, ≤8 article ids a call.
type Asked = { p: PaperRef; done: (a: string[] | null) => void };
let asked: Asked[] = [];
function mined(p: PaperRef): Promise<string[] | null> {
  return new Promise((done) => {
    if (!asked.length) queueMicrotask(sendMined);
    asked.push({ p, done });
  });
}
function sendMined() {
  const all = asked;
  asked = [];
  for (let i = 0; i < all.length; i += 8) {
    const batch = all.slice(i, i + 8);
    annotated(batch.map((b) => b.p)).then((byId) => {
      for (const b of batch) b.done(byId ? (byId.get(b.p.id) ?? []) : null);
    });
  }
}

/** Text-mined accessions by paper id; null when the service didn't answer. */
async function annotated(batch: PaperRef[]): Promise<Map<string, string[]> | null> {
  const params = batch.map((p) => `articleIds=${p.source}:${p.id}`).join('&');
  try {
    const res = await fetch(`${ANNOTATIONS}?${params}&type=Accession%20Numbers&format=JSON`);
    if (!res.ok) return null;
    const data = (await res.json()) as AnnArticle[];
    const byId = new Map<string, string[]>();
    for (const art of Array.isArray(data) ? data : []) {
      const accs = new Set<string>();
      for (const a of art.annotations ?? []) for (const m of (a.exact ?? '').match(ACCESSION_RE) ?? []) accs.add(m);
      if (art.extId) byId.set(String(art.extId), [...accs]);
    }
    return byId;
  } catch {
    return null;
  }
}

let reading = 0;
const waiting: (() => void)[] = [];
/** A paper's full-text accessions; null when the full text couldn't be read. */
async function fromFullText(pmcid: string): Promise<string[] | null> {
  if (reading >= FULL_TEXT_CONC) await new Promise<void>((go) => waiting.push(go));
  reading++;
  try {
    for (const url of FULL_TEXT) {
      try {
        const res = await fetch(url(pmcid));
        const xml = res.ok ? await res.text() : '';
        if (xml.includes('<article')) return fullTextAccessions(xml);
      } catch {
        // try the next source
      }
    }
    return null;
  } finally {
    reading--;
    waiting.shift()?.();
  }
}

const inflight = new Map<string, Promise<string[]>>();

/** The ENA/BioProject study accessions found for a paper beyond its abstract: text-mined,
 *  and read from its open-access full text. Cached for a week; an answer either source
 *  failed to give is not cached, so the next check retries it. */
export function checkPaper(p: PaperRef): Promise<string[]> {
  const cached = cachedAccessions(p.id);
  if (cached) return Promise.resolve(cached);
  let run = inflight.get(p.id);
  if (!run) {
    run = Promise.all([mined(p), p.pmcid ? fromFullText(p.pmcid) : Promise.resolve([])]).then(([m, ft]) => {
      inflight.delete(p.id);
      const accs = [...new Set([...(m ?? []), ...(ft ?? [])])];
      if (m && ft) writeAnno(p.id, accs);
      return accs;
    });
    inflight.set(p.id, run);
  }
  return run;
}

/** `checkPaper` for several papers, keyed by paper id. */
export async function accessionsFor(papers: PaperRef[]): Promise<Record<string, string[]>> {
  const found = await Promise.all(papers.map(checkPaper));
  return Object.fromEntries(papers.map((p, i) => [p.id, found[i]]));
}
