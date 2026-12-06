// Fake data for the study- and bench-facing mockups (missing metadata, ENA status,
// rack lookup, downloads). Seeded, so every load draws the same thing.

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Items grouped by a key, groups in first-seen order. */
export function groupBy<T>(items: T[], key: (t: T) => string): { key: string; items: T[] }[] {
  const by = new Map<string, T[]>();
  for (const t of items) {
    const k = key(t);
    by.set(k, [...(by.get(k) ?? []), t]);
  }
  return [...by].map(([k, v]) => ({ key: k, items: v }));
}

export const STUDY = { name: 'Infant gut, Rady cohort', handle: 'qiita-st-7f3k2' };
const N = 96;
export const SAMPLES = Array.from({ length: N }, (_, i) => `IGRC.${String(i + 1).padStart(4, '0')}`);

// --- missing metadata ---------------------------------------------------------

export type CellState = 'ok' | 'term' | 'blank' | 'bad';
export type Field = { name: string; required: boolean; local: boolean; values: string[] };

// INSDC's missing-value terms: an honest "we don't have it", which ENA accepts.
const TERMS = ['not collected', 'not provided', 'not applicable', 'restricted access', 'missing: control sample'];
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export function cellState(field: string, v: string): CellState {
  const t = v.trim().toLowerCase();
  if (!t) return 'blank';
  if (TERMS.includes(t)) return 'term';
  if (field === 'collection_date') return DATE.test(v) && !v.endsWith('-02-30') ? 'ok' : 'bad';
  if (field === 'geo_loc_name') return v.includes(':') ? 'ok' : 'bad';
  if (field === 'host_age_months') return /^\d+(\.\d+)?$/.test(v) ? 'ok' : 'bad';
  if (field === 'host_sex') return ['female', 'male'].includes(v) ? 'ok' : 'bad';
  if (field === 'sample_type') return v === 'stool' ? 'ok' : 'bad';
  if (field === 'antibiotics_3mo') return ['yes', 'no'].includes(v) ? 'ok' : 'bad';
  return 'ok';
}

export const PROBLEM: Record<CellState, string> = {
  ok: '',
  term: 'Marked not collected',
  blank: 'Empty',
  bad: 'Not a valid value'
};

function field(name: string, required: boolean, local: boolean, seed: number, gen: (i: number, r: () => number) => string): Field {
  const r = rng(seed);
  return { name, required, local, values: SAMPLES.map((_, i) => gen(i, r)) };
}

const controls = new Set([11, 23, 47, 71, 95]); // blanks on the plate
export const FIELDS: Field[] = [
  field('collection_date', true, false, 1, (i, r) => {
    if (controls.has(i)) return 'missing: control sample';
    const x = r();
    if (x < 0.03) return '2023-02-30';
    if (x < 0.05) return '03/14/23';
    if (x < 0.06) return 'spring 2023';
    if (x < 0.08) return '';
    return `2023-${String(1 + Math.floor(r() * 9)).padStart(2, '0')}-${String(1 + Math.floor(r() * 27)).padStart(2, '0')}`;
  }),
  field('geo_loc_name', true, false, 2, (i, r) => (controls.has(i) ? 'not applicable' : r() < 0.06 ? 'San Diego' : 'USA:California:San Diego')),
  field('host_subject_id', true, false, 3, (i, r) => (controls.has(i) ? 'not applicable' : r() < 0.02 ? '' : `subj-${100 + Math.floor(i / 3)}`)),
  field('sample_type', true, false, 4, (_, r) => {
    const x = r();
    return x < 0.04 ? 'Stool ' : x < 0.07 ? 'feces' : 'stool';
  }),
  // Plate 2's sheet came without the env_* columns.
  field('env_medium', true, false, 5, (i) => (i >= 48 ? '' : 'feces [ENVO:00002003]')),
  field('env_broad_scale', true, false, 6, (i) => (i >= 48 ? '' : 'human-associated habitat [ENVO:00009003]')),
  field('host_age_months', false, false, 7, (i, r) => {
    if (controls.has(i)) return 'not applicable';
    const x = r();
    return x < 0.05 ? '6 mo' : x < 0.12 ? 'not provided' : String(Math.floor(r() * 24));
  }),
  field('host_sex', false, false, 8, (i, r) => {
    if (controls.has(i)) return 'not applicable';
    const x = r();
    return x < 0.05 ? 'F' : x < 0.09 ? 'not collected' : x < 0.55 ? 'female' : 'male';
  }),
  field('delivery_mode', false, true, 9, (i, r) => (i >= 60 ? '' : r() < 0.5 ? 'vaginal' : 'c-section')),
  field('antibiotics_3mo', false, true, 10, (_, r) => {
    const x = r();
    return x < 0.06 ? 'Y' : x < 0.1 ? 'unknown' : x < 0.3 ? 'yes' : x < 0.85 ? 'no' : '';
  })
];

// --- ENA status ---------------------------------------------------------------

export type EnaState = 'current' | 'changed' | 'rejected' | 'unsent';
export type EnaSample = { id: string; state: EnaState; accession: string | null; submitted: string | null; changed: string | null; error: string | null };

const ERR_DATE = "collection_date: '2023-02-30' is not a valid date";
const ERR_GEO = "geo_loc_name: country 'San Diego' is not in the INSDC list";
const ERR_ENV = 'Missing mandatory field env_medium (checklist ERC000015)';

export const ENA: EnaSample[] = SAMPLES.map((id, i) => {
  const acc = `SAMEA${11204300 + i}`;
  if (i >= 84) return { id, state: 'unsent', accession: null, submitted: null, changed: '2026-11-28', error: null };
  if ([5, 18, 33].includes(i)) return { id, state: 'rejected', accession: null, submitted: '2026-10-02', changed: '2026-09-30', error: ERR_DATE };
  if ([8, 27, 40, 41].includes(i)) return { id, state: 'rejected', accession: null, submitted: '2026-10-02', changed: '2026-09-30', error: ERR_GEO };
  if ([52, 66].includes(i)) return { id, state: 'rejected', accession: null, submitted: '2026-11-03', changed: '2026-11-01', error: ERR_ENV };
  if (i % 7 === 3) return { id, state: 'changed', accession: acc, submitted: '2026-10-02', changed: i < 40 ? '2026-11-19' : '2026-12-02', error: null };
  return { id, state: 'current', accession: acc, submitted: '2026-10-02', changed: '2026-09-30', error: null };
});

/** Per pool: samples whose reads still lack an ENA run accession (pool exceptions). */
export const ENA_READS = [
  { pool: 'RUN-2611 · pool 1', samples: 48, missing: 0 },
  { pool: 'RUN-2611 · pool 2', samples: 36, missing: 36 },
  { pool: 'RUN-2648 · pool 1', samples: 12, missing: 12 }
];

// --- rack lookup --------------------------------------------------------------

export type Tube =
  | { pos: string; kind: 'empty' }
  | { pos: string; kind: 'study'; tube: string; study: number; sample: string }
  | { pos: string; kind: 'problem'; tube: string; problem: string };

export const RACK = { id: 'RS-0412', scanned: 'Dec 4, 14:02', file: 'RS-0412_20261204_1402.csv' };
export const RACK_STUDIES = ['Infant gut, Rady cohort', 'Harvard Forest soil warming', 'Coral bleaching 2026'];
export const ROWS = 'ABCDEFGH'.split('');
export const COLS = Array.from({ length: 12 }, (_, i) => i + 1);

export const TUBES: Tube[] = (() => {
  const out: Tube[] = [];
  let n = 0;
  for (const c of COLS)
    for (const r of ROWS) {
      const pos = `${r}${String(c).padStart(2, '0')}`;
      const k = (c - 1) * 8 + ROWS.indexOf(r);
      const tube = `03638${String(29000 + k * 37).padStart(5, '0')}`;
      if (k >= 88) out.push({ pos, kind: 'empty' });
      else if (pos === 'A07') out.push({ pos, kind: 'problem', tube: '0363829110', problem: 'Not in Qiita' });
      else if (pos === 'E10') out.push({ pos, kind: 'problem', tube: '0363830441', problem: 'Not in Qiita' });
      else if (pos === 'C11') out.push({ pos, kind: 'problem', tube: 'NO READ', problem: 'Unreadable barcode' });
      else if (pos === 'F02' || pos === 'G02') out.push({ pos, kind: 'problem', tube: '0363801177', problem: 'Same tube ID twice' });
      else if (pos === 'D09') out.push({ pos, kind: 'problem', tube, problem: 'Sample retired' });
      else {
        const study = c <= 7 ? 0 : c <= 10 ? 1 : 2;
        out.push({ pos, kind: 'study', tube, study, sample: study === 0 ? SAMPLES[n++ % N] : study === 1 ? `HF.S${200 + k}` : `CB26.${k}` });
      }
    }
  return out;
})();

// --- downloads ----------------------------------------------------------------

export type Product = {
  id: string;
  name: string;
  detail: string;
  done: number;
  state: 'ready' | 'running' | 'none';
  get: 'tsv' | 'cli' | 'backend';
  cli?: string;
  missing: { why: string; ids: string[] }[];
};

const ids = (from: number, n: number, step = 1) => Array.from({ length: n }, (_, i) => SAMPLES[from + i * step]);

export const PRODUCTS: Product[] = [
  {
    id: 'wol2',
    name: 'Feature table',
    detail: 'WoL2 · bowtie2',
    done: 88,
    state: 'ready',
    get: 'tsv',
    missing: [
      { why: 'No reads after host filter', ids: ids(11, 3, 24) },
      { why: 'Alignment failed', ids: ids(30, 5, 9) }
    ]
  },
  {
    id: 'gg2',
    name: 'Feature table',
    detail: 'Greengenes2 2024.09',
    done: 41,
    state: 'running',
    get: 'tsv',
    missing: [
      { why: 'Aligning now', ids: ids(41, 43) },
      { why: 'No reads after host filter', ids: ids(11, 3, 24) },
      { why: 'Not submitted', ids: ids(84, 9) }
    ]
  },
  {
    id: 'asm',
    name: 'Assemblies',
    detail: 'myloasm · MAGs',
    done: 12,
    state: 'ready',
    get: 'cli',
    cli: 'qiita assembly export --processing-idx 14 --study-idx 7',
    missing: [{ why: 'Not submitted', ids: ids(12, 84) }]
  },
  {
    id: 'reads',
    name: 'Reads',
    detail: 'host-filtered FASTQ',
    done: 93,
    state: 'ready',
    get: 'backend',
    missing: [{ why: 'No reads after host filter', ids: ids(11, 3, 24) }]
  }
];
export const SAMPLE_COUNT = N;
