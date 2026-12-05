// The LLM checks on a metadata sheet, each declared once: what it sends (its payload,
// built only from profile.ts's sendable parts), the function the model must call to
// answer (its schema), and how an answer becomes Problems with fixes. runner.ts runs
// them. A mapper reads the sheet locally to place a fix on its cells; only the payload
// leaves the browser.
//
// The checks are drawn from the judgment review in AmandaBirmingham/metadata-cleanup-skill
// (references/table_checks.md, ena_requirements.md). That repository has no licence, so
// none of its asset data is copied; the missing-value terms below are INSDC's own.

import type { Problem } from '$lib/table/model';
import type { Review } from '$lib/features/metadata/review';
import type { TypeTaxonomy } from '$lib/pyodide/types';
import {
  columnsOf,
  isDateLike,
  isLabelName,
  MAX_VALUE_LENGTH,
  profile,
  sendable,
  sendableValues,
  shapes,
  valuesOf,
  type LlmContext
} from './profile';
import type { ColumnCheck, LlmCheck, TableCheck } from './runner';
import type { JsonSchema } from './schema';

/** INSDC's missing-value reporting terms (insdc.org, "missing value reporting"). */
export const NULL_TERMS = [
  'not applicable',
  'not collected',
  'not provided',
  'restricted access',
  'missing: control sample',
  'missing: sample group',
  'missing: synthetic construct',
  'missing: lab stock',
  'missing: third party data',
  'missing: data agreement established pre-2023',
  'missing: endangered species',
  'missing: human-identifiable'
];

/** Answers below this confidence are not shown. */
export const MIN_CONFIDENCE = 0.5;
const NUMBER = /^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/;
/** A number, perhaps with a unit after it: '34', '34 yrs', '70kg'. */
const MEASURE = /^[-+]?\d+([.,]\d+)?\s*([^\d\s][^\d]{0,15})?$/;
const pct = (c: number) => `${Math.round(c * 100)}%`;
const str = (description?: string, maxLength = 200): JsonSchema => ({ type: 'string', maxLength, ...(description ? { description } : {}) });
const confidence: JsonSchema = { type: 'number', minimum: 0, maximum: 1, description: 'Your confidence, 0 to 1.' };
const reason = str('Why, in under 12 words.', 160);
const object = (properties: Record<string, JsonSchema>): JsonSchema => ({
  type: 'object',
  additionalProperties: false,
  required: Object.keys(properties),
  properties
});
const list = (items: JsonSchema, maxItems = 60): JsonSchema => ({ type: 'array', items, maxItems });

const SYSTEM =
  'You review sample metadata for a microbiome study, for a wet-lab scientist. ' +
  'You see column names and, for some columns, distinct values with counts; never rows. ' +
  'Report only what you are confident about; leave anything unclear out. Never invent values. ';

/** One suggestion per cell of `column` whose value is `value`. */
function cellFixes(
  ctx: LlmContext,
  column: string,
  value: string,
  fix: string,
  message: string,
  note: { confidence: number; reason: string }
): Problem[] {
  const names = ctx.rows.map((r) => r[0]);
  return valuesOf(ctx, column).flatMap((raw, row): Problem[] =>
    raw.trim() === value && raw !== fix
      ? [
          {
            level: 'warning',
            message,
            at: { row, column, label: names[row], value: raw },
            fix: { value: fix, label: `${fix} (AI ${pct(note.confidence)})`, source: 'llm' },
            ai: { check: '', ...note }
          }
        ]
      : []
  );
}

// --- column-level -------------------------------------------------------------

/** Values metameq refused, by field: an unknown host or sample type (to map into its
 *  vocabulary) or a value that isn't the number the field takes. */
export type MetameqTarget = { field: string; values: string[]; allowed?: string[]; number?: true };
const SCALAR_TYPE_ERROR = /must be of (integer|number|float) type|is not a number/i;

export function metameqTargets(review: Review | null, taxonomy: TypeTaxonomy | null): MetameqTarget[] {
  const by = new Map<string, MetameqTarget>();
  for (const issue of review?.issues ?? []) {
    const v = issue.value?.trim();
    if (!v) continue;
    let t: Omit<MetameqTarget, 'values'> | null = null;
    if (issue.kind === 'type' && taxonomy) {
      const allowed =
        issue.field === review!.hostColumn
          ? taxonomy.hostTypes
          : issue.field === review!.sampleTypeColumn
            ? Object.keys(taxonomy.hostOfSampleType).sort()
            : null;
      if (allowed?.length) t = { field: issue.field, allowed };
    } else if (issue.kind === 'error' && SCALAR_TYPE_ERROR.test(issue.message)) t = { field: issue.field, number: true };
    if (!t) continue;
    const target = by.get(issue.field) ?? { ...t, values: [] };
    if (!target.values.includes(v)) target.values.push(v);
    by.set(issue.field, target);
  }
  return [...by.values()];
}

type Mapping = { value: string; suggestion: string | null; confidence: number; reason: string };
type VocabPayload = { column: string; values: string[]; allowed?: string[]; want?: 'number' };

export const vocab: ColumnCheck<VocabPayload, { mappings: Mapping[] }> = {
  id: 'vocab',
  scope: 'column',
  title: 'Terms metameq refused',
  description: "Map each value metameq refused to an allowed term, or to a number when the field takes one.",
  system:
    SYSTEM +
    'Each column lists values a validator refused. With `allowed`, map each value to the single allowed term it means. ' +
    'With `want: "number"`, give the number it means (e.g. the NCBI Taxonomy id for a taxon name). Use null when unsure.',
  answer: object({
    mappings: list(object({ value: str(), suggestion: { type: ['string', 'null'], maxLength: 120 }, confidence, reason }))
  }),
  payload(ctx, column) {
    const t = metameqTargets(ctx.review, ctx.taxonomy).find((x) => x.field === column);
    if (!t || profile(ctx, column).withheld) return null;
    // A number with its unit ('34 yrs') is the units check's to convert.
    const values = t.values.filter((v) => v.length <= MAX_VALUE_LENGTH && !ctx.identifiers.has(v) && !(t.number && MEASURE.test(v))).slice(0, 40);
    if (!values.length) return null;
    return t.number ? { column, values, want: 'number' } : { column, values, allowed: t.allowed!.slice(0, 400) };
  },
  map(ctx, column, a, p, drop) {
    return a.mappings.flatMap((m) => {
      if (!m.suggestion || m.confidence < MIN_CONFIDENCE) return [];
      if (!p.values.includes(m.value)) return (drop(`vocab: '${m.value}' was not asked about`), []);
      if (p.allowed && !p.allowed.includes(m.suggestion)) return (drop(`vocab: '${m.suggestion}' is not an allowed term`), []);
      if (p.want === 'number' && !NUMBER.test(m.suggestion)) return (drop(`vocab: '${m.suggestion}' is not a number`), []);
      return cellFixes(ctx, column, m.value, m.suggestion, p.want ? 'not a number' : 'not a known term', m);
    });
  }
};

type Values = { value: string; n: number }[];

export const missing: ColumnCheck<{ column: string; values: Values }, { missing: { value: string; term: string; confidence: number; reason: string }[] }> = {
  id: 'missing',
  scope: 'column',
  title: 'Missing-value spellings',
  description: 'Name the values written to mean "missing", each with the INSDC missing-value term it should be.',
  system:
    SYSTEM +
    `Find values meant as missing or unknown (e.g. "NA", "-", "unknwn", "nicht angegeben", "tbd"). ` +
    'For each, choose the INSDC term that fits: "not provided" when it exists but was not given, "not collected" when never recorded, ' +
    '"not applicable" when the field does not apply. List only such values.',
  answer: object({ missing: list(object({ value: str(), term: { type: 'string', enum: NULL_TERMS }, confidence, reason })) }),
  payload(ctx, column) {
    const p = profile(ctx, column);
    if (!sendable(p) || p.kind === 'numeric') return null;
    const values = sendableValues(ctx, p).filter((v) => v.value.length <= 30 && !NUMBER.test(v.value) && !isDateLike(v.value) && !NULL_TERMS.includes(v.value));
    return values.length ? { column, values } : null;
  },
  map(ctx, column, a, p, drop) {
    return a.missing.flatMap((m) => {
      if (m.confidence < MIN_CONFIDENCE) return [];
      if (!p.values.some((v) => v.value === m.value)) return (drop(`missing: '${m.value}' was not asked about`), []);
      return cellFixes(ctx, column, m.value, m.term, 'means missing?', m);
    });
  }
};

type Group = { canonical: string; variants: string[]; confidence: number; reason: string };

export const synonyms: ColumnCheck<{ column: string; values: Values }, { groups: Group[] }> = {
  id: 'synonyms',
  scope: 'column',
  title: 'One value, spelled several ways',
  description: 'Group values of a column that mean the same thing, each group with the one spelling to keep.',
  system:
    SYSTEM +
    'Group values that mean the same thing written differently (case, abbreviation, synonym, typo: "F", "fem", "Female"; "stool", "feces"). ' +
    'Prefer a spelling already in use as `canonical`. Beware real distinctions that look like typos (IIB vs IIIB). ' +
    'Leave missing-value spellings out. Skip columns with nothing to group.',
  answer: object({ groups: list(object({ canonical: str(undefined, 120), variants: list(str(undefined, 120), 40), confidence, reason }), 20) }),
  payload(ctx, column) {
    const p = profile(ctx, column);
    if (p.kind !== 'categorical' || !sendable(p) || p.distinct < 2) return null;
    const values = sendableValues(ctx, p);
    return values.length >= 2 ? { column, values } : null;
  },
  map(ctx, column, a, p, drop) {
    const sent = new Set(p.values.map((v) => v.value));
    return a.groups.flatMap((g) => {
      if (g.confidence < MIN_CONFIDENCE || !g.canonical.trim()) return [];
      return g.variants.flatMap((v) => {
        if (v === g.canonical) return [];
        if (!sent.has(v)) return (drop(`synonyms: '${v}' was not asked about`), []);
        return cellFixes(ctx, column, v, g.canonical, 'same value, spelled differently?', g);
      });
    });
  }
};

const unitOf = (v: string) => v.match(MEASURE)?.[2]?.trim().toLowerCase() ?? '';

export const units: ColumnCheck<{ column: string; values: Values }, { unit: string; conversions: { value: string; converted: string; confidence: number; reason: string }[] }> = {
  id: 'units',
  scope: 'column',
  title: 'Mixed units',
  description: "Choose a column's unit, and convert each value written in another unit (or with its unit in the cell) to a bare number in it.",
  system:
    SYSTEM +
    'Each column holds measurements written with mixed units or units inside the cells ("34 yrs", "6 months", "70kg"). ' +
    'Pick the unit most values use, and convert every value that is not a bare number in that unit to a bare number in it. ' +
    'Do not convert a value whose unit you cannot tell.',
  answer: object({
    unit: str('The unit the column should hold.', 40),
    conversions: list(object({ value: str(), converted: str('A bare number.', 40), confidence, reason }))
  }),
  payload(ctx, column) {
    const p = profile(ctx, column);
    if (p.withheld || p.kind === 'identifier' || isLabelName(column) || !p.filled) return null;
    const measured = p.counts.filter(([v]) => MEASURE.test(v));
    if (measured.length < 0.8 * p.counts.length) return null;
    const kinds = new Set(measured.map(([v]) => unitOf(v)));
    if (kinds.size < 2 && !(kinds.size === 1 && !kinds.has(''))) return null;
    const values = p.counts
      .filter(([v]) => v.length <= MAX_VALUE_LENGTH && !ctx.identifiers.has(v))
      .slice(0, 40)
      .map(([value, n]) => ({ value, n }));
    return values.length ? { column, values } : null;
  },
  map(ctx, column, a, p, drop) {
    return a.conversions.flatMap((c) => {
      if (c.confidence < MIN_CONFIDENCE || c.converted === c.value) return [];
      if (!p.values.some((v) => v.value === c.value)) return (drop(`units: '${c.value}' was not asked about`), []);
      if (!NUMBER.test(c.converted.trim())) return (drop(`units: '${c.converted}' is not a number`), []);
      return cellFixes(ctx, column, c.value, c.converted.trim(), `mixed units; as ${a.unit}?`, c);
    });
  }
};

// --- table-level --------------------------------------------------------------

type PiiPayload = { columns: { column: string; kind: string; filled: number; distinct: number; shapes: string[]; patterns: string[] }[] };
const PII_CATEGORIES = ['name', 'contact', 'address or place', 'date of birth or age over 89', 'record or id number', 'other'];

export const pii: TableCheck<PiiPayload, { columns: { column: string; category: string; confidence: number; reason: string }[] }> = {
  id: 'pii',
  scope: 'table',
  title: 'Could identify a person',
  description: 'Name the columns that may identify a person (HIPAA identifiers and the like).',
  withhold: (a) => a.columns.filter((c) => c.confidence >= MIN_CONFIDENCE).map((c) => c.column),
  system:
    SYSTEM +
    'You see only each column\'s name and the shapes of its values (digits as 9, letters as a). ' +
    'Name columns that may identify a person: names, initials, contact details, addresses or places below state level, ' +
    'birth dates, ages over 89, record or account numbers. Ordinary subject metadata (age, sex, diagnosis) is not PII.',
  answer: object({ columns: list(object({ column: str(), category: { type: 'string', enum: PII_CATEGORIES }, confidence, reason }), 40) }),
  payload(ctx) {
    const columns = columnsOf(ctx).flatMap((column) => {
      const p = profile(ctx, column);
      return p.filled ? [{ column, kind: p.kind, filled: p.filled, distinct: p.distinct, shapes: shapes(p), patterns: p.pii }] : [];
    });
    return columns.length ? { columns: columns.slice(0, 300) } : null;
  },
  map(ctx, a, p, drop) {
    const known = new Set(p.columns.map((c) => c.column));
    return a.columns.flatMap((c): Problem[] => {
      if (c.confidence < MIN_CONFIDENCE) return [];
      if (!known.has(c.column)) return (drop(`pii: no column '${c.column}'`), []);
      // A column the plain PII check already flags (sheetChecks.ts) says so once.
      if (profile(ctx, c.column).pii.length) return [];
      return [{ level: 'warning', message: `${c.column}: may identify a person (${c.category})`, ai: { check: '', confidence: c.confidence, reason: c.reason } }];
    });
  }
};

type ColumnSummary = { column: string; kind: string; distinct: number; values?: string[] };
const summaries = (ctx: LlmContext, n: number): ColumnSummary[] =>
  columnsOf(ctx).flatMap((column) => {
    const p = profile(ctx, column);
    if (!p.filled) return [];
    const values = sendableValues(ctx, p, n).map((v) => v.value);
    return [{ column, kind: p.kind, distinct: p.distinct, ...(values.length ? { values } : {}) }];
  });

export const overlap: TableCheck<{ columns: ColumnSummary[] }, { pairs: { columns: string[]; relation: 'same' | 'conflicting'; confidence: number; reason: string }[] }> = {
  id: 'overlap',
  scope: 'table',
  title: 'Columns that overlap',
  description: 'Name sets of columns that record the same thing, or whose values disagree about the same thing.',
  system:
    SYSTEM +
    'Find columns that record the same fact twice (sex and gender; collection_date and collection_timestamp; age and age_years), ' +
    'and columns about the same thing whose values disagree (host_common_name of human beside host_scientific_name of Mus musculus). ' +
    '"same": one is redundant; "conflicting": their values cannot both be right.',
  answer: object({
    pairs: list(object({ columns: { ...list(str(undefined, 120), 4), minItems: 2 }, relation: { type: 'string', enum: ['same', 'conflicting'] }, confidence, reason }), 20)
  }),
  payload(ctx) {
    const columns = summaries(ctx, 6);
    return columns.length >= 2 ? { columns: columns.slice(0, 300) } : null;
  },
  map(ctx, a, p, drop) {
    const known = new Set(p.columns.map((c) => c.column));
    const same = (x: string, y: string) => valuesOf(ctx, x).every((v, i) => v.trim().toLowerCase() === valuesOf(ctx, y)[i].trim().toLowerCase());
    return a.pairs.flatMap((x): Problem[] => {
      if (x.confidence < MIN_CONFIDENCE) return [];
      const cols = [...new Set(x.columns)];
      if (cols.length < 2) return (drop('overlap: fewer than two columns'), []);
      const unknown = cols.find((c) => !known.has(c));
      if (unknown) return (drop(`overlap: no column '${unknown}'`), []);
      // Identical columns are the plain check's to report (sheetChecks.ts).
      if (cols.length === 2 && same(cols[0], cols[1])) return [];
      return [{ level: 'warning', message: `${cols.join(', ')}: ${x.relation === 'same' ? 'same field twice?' : 'values disagree?'}`, ai: { check: '', confidence: x.confidence, reason: x.reason } }];
    });
  }
};

/** Fields metameq requires that the sheet has no column for. */
export function absentFields(ctx: LlmContext): string[] {
  const have = new Set(ctx.headers);
  return [...new Set((ctx.review?.issues ?? []).filter((i) => !have.has(i.field) && !i.value).map((i) => i.field))].sort();
}

export const renamed: TableCheck<{ missing: string[]; columns: ColumnSummary[] }, { matches: { required: string; column: string; confidence: number; reason: string }[] }> = {
  id: 'renamed',
  scope: 'table',
  title: 'Required fields under another name',
  description: 'For each required field the sheet lacks, name the column that holds it under another name, if any.',
  system:
    SYSTEM +
    'The sheet lacks the `missing` required fields. For each, name the one column that holds the same information ' +
    'under another name (collection_date for collection_timestamp; lat for latitude; country for geo_loc_name), if one does. ' +
    'Only match when the values fit the required field.',
  answer: object({ matches: list(object({ required: str(undefined, 120), column: str(undefined, 120), confidence, reason }), 40) }),
  payload(ctx) {
    const missing = absentFields(ctx);
    if (!missing.length) return null;
    const columns = summaries(ctx, 3);
    return columns.length ? { missing, columns: columns.slice(0, 300) } : null;
  },
  map(ctx, a, p, drop) {
    const known = new Set(p.columns.map((c) => c.column));
    const names = ctx.rows.map((r) => r[0]);
    return a.matches.flatMap((m) => {
      if (m.confidence < MIN_CONFIDENCE) return [];
      if (!p.missing.includes(m.required)) return (drop(`renamed: '${m.required}' is not missing`), []);
      if (!known.has(m.column)) return (drop(`renamed: no column '${m.column}'`), []);
      return valuesOf(ctx, m.column).flatMap((v, row): Problem[] =>
        v.trim()
          ? [
              {
                level: 'warning',
                message: `required; in '${m.column}'?`,
                at: { row, column: m.required, label: names[row], value: '' },
                fix: { value: v.trim(), label: `${v.trim()} (AI ${pct(m.confidence)}, from ${m.column})`, source: 'llm' },
                ai: { check: '', confidence: m.confidence, reason: m.reason }
              }
            ]
          : []
      );
    });
  }
};

/** Every check, in the order the band reports them. */
export const CHECKS: LlmCheck[] = [vocab, missing, synonyms, units, renamed, overlap, pii];
