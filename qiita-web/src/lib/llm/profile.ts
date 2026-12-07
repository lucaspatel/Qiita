// What a check may know about a sheet, and the one place that decides which of it may
// leave the browser.
//
// The rule: a payload holds column names, counts, a column's kind, and distinct values
// (capped, sampled) of columns that are neither identifiers, free text, nor withheld.
// It never holds a sample identifier or a row. A column is withheld when it may be about
// a person: PII by its name or a value's pattern, a person-ish name (`participant`,
// `donor`), or flagged by the LLM's own PII check, which the runner runs first. A
// withheld column is described by the shapes of its values (`(858) 534-2230` →
// `(999) 999-9999`), never the values. The runner calls `assertNoIdentifiers` on every
// payload before it is sent, so a check that breaks the rule fails loudly.

import type { Review } from '$lib/features/metadata/review';
import type { TypeTaxonomy } from '$lib/pyodide/types';

/** The sheet as the checks see it: metameq's input (`sample_name` first) plus what
 *  metameq made of it. Nothing here is sent; payload builders pick from it. */
export type LlmContext = {
  headers: string[];
  rows: string[][];
  /** Every string that names a sample: never sent, whatever column it turns up in. */
  identifiers: Set<string>;
  review: Review | null;
  taxonomy: TypeTaxonomy | null;
  /** Columns no value may be sent from, beyond those the profile withholds itself. */
  withheld?: Set<string>;
};

export type Kind = 'empty' | 'numeric' | 'date' | 'categorical' | 'identifier' | 'free text';

export type ColumnProfile = {
  column: string;
  filled: number;
  distinct: number;
  kind: Kind;
  /** Why the column may hold PII (by its name or a value's pattern); empty if not. */
  pii: string[];
  /** No value of it may be sent: `pii`, a person-ish name, or `LlmContext.withheld`. */
  withheld: boolean;
  /** Distinct trimmed values → count, most frequent first. */
  counts: [string, number][];
};

/** Values sent per column, at most. */
export const MAX_VALUES = 40;
/** A value longer than this is not sent at all (cutting it would still leak its start). */
export const MAX_VALUE_LENGTH = 60;
/** Shapes sent per PII-looking column. */
export const MAX_SHAPES = 5;

const KEY = 'sample_name';
const LABEL_WORDS = new Set(['id', 'ids', 'identifier', 'uuid', 'guid', 'uid', 'barcode', 'accession', 'code', 'lot', 'number']);
const PII_NAME =
  /(^|[_\s.-])(first_?name|last_?name|full_?name|surname|given_?name|patient_?name|participant_?name|initials|ssn|social_?security|mrn|medical_?record|dob|birth_?date|date_?of_?birth|birthday|street|address|zip(_?code)?|postal_?code|phone|telephone|mobile|fax|e_?mail|passport|driver|licen[cs]e|insurance|account_?number|ip_?address)($|[_\s.-])/i;
const PII_VALUE: [string, RegExp][] = [
  ['SSN-like', /\b\d{3}-\d{2}-\d{4}\b/],
  ['phone-like', /\(\d{3}\)\s*\d{3}-\d{4}|\b\d{3}[-.]\d{3}[-.]\d{4}\b/],
  ['email-like', /[\w.+-]+@[\w-]+\.[\w.-]+/]
];
const FREE_NAME = /note|comment|remark|descr|memo|observ|text|detail/i;
/** A column about a person, whose values are kept back though not flagged as PII. */
const PERSONAL = /participant|subject|patient|donor|person|individual|initials|owner|collector|contact|volunteer/i;
const NUMBER = /^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/;
const DATE = /^(\d{4}(-\d{1,2}(-\d{1,2}([ T]\d{1,2}:\d{2}(:\d{2})?)?)?)?|\d{1,2}[/.]\d{1,2}[/.]\d{2,4})$/;

/** A column name that marks it as a label (an id, a code), never a measurement. */
export const isLabelName = (name: string) =>
  name.split(/[\s_.-]+|(?<=[a-z])(?=[A-Z])/).some((p) => LABEL_WORDS.has(p.toLowerCase()));

/** A value with its digits as 9 and letters as a, cut to 24 characters: what a PII
 *  check may see of it. */
export const shape = (v: string) => v.replace(/\d/g, '9').replace(/\p{L}/gu, 'a').slice(0, 24);

/** The PII patterns a value matches, by label. */
export const piiPatterns = (v: string) => PII_VALUE.filter(([, re]) => re.test(v)).map(([l]) => l);
export const piiName = (column: string) => PII_NAME.test(column);
export const isDateLike = (v: string) => DATE.test(v);

function kindOf(column: string, counts: [string, number][], filled: number): Kind {
  if (!filled) return 'empty';
  if (isLabelName(column)) return 'identifier';
  const values = counts.map(([v]) => v);
  if (values.every((v) => NUMBER.test(v))) return 'numeric';
  if (values.filter((v) => DATE.test(v)).length >= 0.8 * values.length) return 'date';
  // Prose whatever its count: a note-like name, or any value of a sentence's shape.
  if (FREE_NAME.test(column) || values.some((v) => v.length > 40 || v.split(/\s+/).length > 3 || /[,;:] /.test(v))) return 'free text';
  if (counts.length <= 20 || counts.length <= 0.5 * filled) return 'categorical';
  if (counts.length === filled && values.every((v) => v.length <= 40 && !/\s/.test(v))) return 'identifier';
  return 'free text';
}

const profiles = new WeakMap<LlmContext, Map<string, ColumnProfile>>();

/** The sheet's checked columns: every one but `sample_name`. */
export const columnsOf = (ctx: LlmContext) => ctx.headers.filter((h) => h !== KEY);

/** A column's values, row by row (local only). */
export function valuesOf(ctx: LlmContext, column: string): string[] {
  const c = ctx.headers.indexOf(column);
  return c < 0 ? [] : ctx.rows.map((r) => r[c] ?? '');
}

export function profile(ctx: LlmContext, column: string): ColumnProfile {
  let byColumn = profiles.get(ctx);
  if (!byColumn) profiles.set(ctx, (byColumn = new Map()));
  const hit = byColumn.get(column);
  if (hit) return hit;
  const m = new Map<string, number>();
  for (const raw of valuesOf(ctx, column)) {
    const v = raw.trim();
    if (v) m.set(v, (m.get(v) ?? 0) + 1);
  }
  const counts = [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const filled = counts.reduce((n, [, k]) => n + k, 0);
  const pii = [...new Set([...(piiName(column) ? ['name'] : []), ...counts.flatMap(([v]) => piiPatterns(v))])];
  const withheld = pii.length > 0 || PERSONAL.test(column) || !!ctx.withheld?.has(column);
  const p: ColumnProfile = { column, filled, distinct: counts.length, kind: kindOf(column, counts, filled), pii, withheld, counts };
  byColumn.set(column, p);
  return p;
}

/** Whether a column's values may be sent at all. */
export const sendable = (p: ColumnProfile) => !p.withheld && (p.kind === 'categorical' || p.kind === 'numeric' || p.kind === 'date');

/** The distinct values of a column that may leave the browser, with counts: none for a
 *  column `sendable` refuses, never an identifier or an over-long value, and at most
 *  `max`, the most frequent half then an even spread of the rest (stable, so the same
 *  sheet sends the same payload). `only` narrows to values the caller asks about. */
export function sendableValues(ctx: LlmContext, p: ColumnProfile, max = MAX_VALUES, only?: Set<string>): { value: string; n: number }[] {
  if (!sendable(p)) return [];
  const ok = p.counts.filter(([v]) => v.length <= MAX_VALUE_LENGTH && !ctx.identifiers.has(v) && (!only || only.has(v)));
  let picked = ok;
  if (ok.length > max) {
    const head = ok.slice(0, Math.ceil(max / 2));
    const rest = ok.slice(head.length);
    const step = rest.length / (max - head.length);
    picked = [...head, ...Array.from({ length: max - head.length }, (_, i) => rest[Math.floor(i * step)])];
  }
  return picked.map(([value, n]) => ({ value, n }));
}

/** The most common shapes of a column's values, for a PII judgment without the values. */
export function shapes(p: ColumnProfile, max = MAX_SHAPES): string[] {
  const m = new Map<string, number>();
  for (const [v, n] of p.counts) m.set(shape(v), (m.get(shape(v)) ?? 0) + n);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max).map(([s]) => s);
}

/** Throws if any string anywhere in `payload` (key or value) names a sample. Called on
 *  every payload before it leaves the browser. */
export function assertNoIdentifiers(payload: unknown, identifiers: Set<string>): void {
  const walk = (v: unknown): void => {
    if (typeof v === 'string') {
      if (identifiers.has(v.trim())) throw new Error('payload holds a sample identifier; not sent');
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v)) {
        walk(k);
        walk(x);
      }
  };
  walk(payload);
}
