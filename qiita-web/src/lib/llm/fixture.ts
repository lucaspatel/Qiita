// A messy sheet for the LLM tests, as metameq's input: `sample_name` first. Every
// sample name is also hidden in a column, so a test can show it never leaves.

import type { Review } from '$lib/features/metadata/review';
import type { LlmContext } from './profile';

export const NAMES = ['gut.1', 'gut.2', 'gut.3', 'gut.4', 'BLANK.1'];

export const ROWS: Record<string, string>[] = [
  { sex: 'F', age: '34 yrs', host: 'human', diet: 'vegan', notes: 'Jane Doe, came in late', phone: '(858) 534-2230', tube: 'gut.1', when: '2026-01-05', ctry: 'USA' },
  { sex: 'female', age: '6 months', host: 'Humen', diet: 'n/a', notes: 'fine', phone: '858-534-2231', tube: 'gut.2', when: '2026-01-06', ctry: 'USA' },
  { sex: 'Female', age: '41', host: 'human', diet: 'unknwn', notes: 'hemolysed?', phone: '', tube: 'gut.3', when: '2026-01-07', ctry: 'USA' },
  { sex: 'M', age: '29 years', host: 'human', diet: 'omnivore', notes: 'spun twice', phone: '', tube: 'gut.4', when: '2026-01-08', ctry: 'Mexico' },
  { sex: 'not applicable', age: 'not applicable', host: 'sterile water blank', diet: 'gut.1', notes: '', phone: '', tube: 'BLANK.1', when: '2026-01-08', ctry: 'USA' }
];

export const HEADERS = ['sample_name', ...Object.keys(ROWS[0])];

export function ctx(review: Review | null = null, rows = ROWS, names = NAMES): LlmContext {
  const headers = ['sample_name', ...Object.keys(rows[0])];
  return {
    headers,
    rows: rows.map((r, i) => [names[i], ...headers.slice(1).map((h) => r[h] ?? '')]),
    identifiers: new Set(names),
    review,
    taxonomy: { hostTypes: ['human', 'mouse', 'sterile water blank'], sampleTypesByHost: {}, hostOfSampleType: { feces: ['human'], 'control blank': ['sterile water blank'] }, hostColumn: 'host', sampleColumn: 'sample_type' }
  } as LlmContext;
}

/** metameq's review of the sheet: an unknown host, and two ages that aren't numbers. */
export const REVIEW: Review = {
  processed: true,
  errors: [],
  hostColumn: 'host',
  sampleTypeColumn: 'sample_type',
  issues: [
    { sample: 'gut.2', field: 'host', value: 'Humen', kind: 'type', message: 'Unknown host type', suggestions: [] },
    { sample: 'gut.1', field: 'age', value: '34 yrs', kind: 'error', message: "'34 yrs' is not a number.", suggestions: [] },
    { sample: 'gut.4', field: 'age', value: '29 years', kind: 'error', message: "'29 years' is not a number.", suggestions: [] },
    { sample: 'gut.3', field: 'age', value: 'forty-one', kind: 'error', message: "'forty-one' is not a number.", suggestions: [] },
    { sample: 'gut.1', field: 'collection_timestamp', value: null, kind: 'error', message: 'required field', suggestions: [] },
    { sample: 'gut.1', field: 'geo_loc_name', value: '', kind: 'error', message: 'required field', suggestions: [] }
  ]
};

/** Every string that must never appear in a payload. */
export const SECRETS = [...NAMES, 'Jane Doe, came in late', '(858) 534-2230', '858-534-2231'];
