// A stand-in for metameq's Pyodide worker (static/pyodide-worker.js), so the metadata
// flows run in a second with no CDN: the page's worker script is answered with a small
// rule engine speaking the same messages. It follows static/validation.py's type
// resolution (a value, a column, or a column inferred from its values) and restates
// findings the way static/metadata_review.py does, over a few of the standard's rules:
//
//   human, mouse            host_taxid (filled in by the extension), collection_timestamp
//                           (a date), latitude / longitude (numbers in range), host_age
//                           (a number above 0); each also takes a missing-value term.
//                           When the sheet has them: host_height_units (only cm),
//                           host_weight_units (only kg), host_life_stage (a list)
//   sterile water blank     collection_timestamp
//
// A message with `typesOnly` resolves the types and stops, as validation.py does.
//
// The real metameq is exercised by metadata-check.spec.ts; this one tests what the page
// does with findings, not which findings the standard makes.

import type { Locator, Page } from '@playwright/test';

export type FakeMetameqOptions = {
  /** Milliseconds each check takes, so a test can see the spinner. */
  delayMs?: number;
  /** Every check fails with this message (an infrastructure failure, not a finding). */
  fail?: string;
};

/** Every full check the page asks for (Validate, and the rechecks after it), with the
 *  resolution it sent; the types-only read on load is not one. */
export async function checks(page: Page): Promise<{ resolution: unknown; rows: number; headers: string[] }[]> {
  return page.evaluate(() => (window as unknown as { __metameqChecks?: [] }).__metameqChecks ?? []);
}

const WORKER = String.raw`
const OPTS = __OPTS__;
const TERMS = ['not collected', 'not provided', 'restricted access', 'not applicable'];
const HOSTS = {
  human: { names: ['human', 'homo sapiens', '9606'], sampleTypes: ['blood', 'feces', 'saliva', 'skin'], taxid: '9606' },
  mouse: { names: ['mouse', 'mus musculus', '10090'], sampleTypes: ['blood', 'feces'], taxid: '10090' },
  'sterile water blank': { names: ['sterile water blank'], sampleTypes: ['control blank', 'control blank DNA extraction'] },
  'water saline': { names: ['water saline'], sampleTypes: ['sea water'] }
};
const HOST_FIELDS = ['host_taxid', 'collection_timestamp', 'latitude', 'longitude', 'host_age'];
// Fields taking only listed values, checked on a row that has the column.
const ONE_OF = { host_height_units: ['cm'], host_weight_units: ['kg'], host_life_stage: ['adult', 'child', 'not applicable'] };
const MISSINGISH = new Set(['', 'na', 'n/a', 'nan', 'none', 'null', 'unknown', 'not provided', 'not applicable', 'tbd', '?', '-', '--']);
const DATE = /^([0-9]{4})(?:-([0-1][0-9])(?:-([0-3][0-9])(?: ([0-2][0-9])(?::([0-5][0-9])(?::([0-5][0-9]))?)?)?)?)?$/;

const taxonomy = {
  hostTypes: Object.keys(HOSTS).sort(),
  sampleTypesByHost: Object.fromEntries(Object.entries(HOSTS).map(([h, c]) => [h, c.sampleTypes])),
  hostOfSampleType: {},
  hostColumn: 'host_common_name',
  sampleColumn: 'sample_type'
};
for (const [h, c] of Object.entries(HOSTS)) for (const s of c.sampleTypes) (taxonomy.hostOfSampleType[s] ??= []).push(h);
const names = {
  host: Object.fromEntries(Object.entries(HOSTS).flatMap(([h, c]) => c.names.map((n) => [n, h]))),
  sample: Object.fromEntries(Object.keys(taxonomy.hostOfSampleType).map((s) => [s.toLowerCase(), s]))
};
const asType = (axis, v) => names[axis][String(v ?? '').trim().toLowerCase()] ?? null;

function parse(buf) {
  const lines = new TextDecoder().decode(buf).split('\n').filter((l) => l !== '');
  const headers = lines[0].split('\t');
  const rows = lines.slice(1).map((l) => {
    const cells = l.split('\t');
    return Object.fromEntries(headers.map((h, i) => [h, cells[i] ?? '']));
  });
  return { headers, rows };
}

function matches(sheet, axis) {
  const out = [];
  for (const col of sheet.headers) {
    if (col === 'sample_name') continue;
    const vals = sheet.rows.map((r) => r[col]).filter((v) => !MISSINGISH.has(v.trim().toLowerCase()));
    const recognized = vals.filter((v) => asType(axis, v)).length;
    if (recognized) out.push({ column: col, recognized, total: sheet.rows.length });
  }
  return out.sort((a, b) => b.recognized - a.recognized);
}

function resolveAxis(sheet, axis, res, found) {
  res = res ?? {};
  let series, raw, ctx;
  if (res.value) {
    series = raw = sheet.rows.map(() => res.value);
    ctx = { mode: 'value', value: res.value };
  } else {
    let column = res.column;
    if (column) {
      if (!sheet.headers.includes(column)) throw new Error('resolution named ' + axis + " column '" + column + "', not in the metadata");
      ctx = { mode: 'column', column };
    } else {
      const known = axis === 'host' ? ['host_common_name', 'host_type', 'host'] : ['sample_type', 'sampletype'];
      let best = null, bestKey = null;
      for (const m of found) {
        const filled = sheet.rows.map((r) => r[m.column]).filter((v) => !MISSINGISH.has(v.trim().toLowerCase()));
        const frac = filled.length ? m.recognized / filled.length : 0;
        if (frac < 0.6) continue;
        const key = [frac, known.includes(m.column.toLowerCase()) ? 1 : 0];
        if (!bestKey || key[0] > bestKey[0] || (key[0] === bestKey[0] && key[1] > bestKey[1])) (best = m.column), (bestKey = key);
      }
      if (!best) return [null, null];
      column = best;
      ctx = { mode: 'inferred', column };
    }
    raw = sheet.rows.map((r) => r[column] ?? '');
    series = raw.map((v) => asType(axis, v));
  }
  const rows = res.rows ?? {};
  const unrecognized = [];
  const out = sheet.rows.map((r, i) => {
    const t = rows[r.sample_name] || series[i];
    if (!t) unrecognized.push(r.sample_name);
    return t ?? raw[i];
  });
  ctx.unrecognized = unrecognized;
  if (Object.keys(rows).length) ctx.rows = rows;
  return [out, ctx];
}

function check(value, field) {
  const v = (value ?? '').trim();
  const tail = ' Or one of: ' + TERMS.join(', ') + '.';
  if (TERMS.includes(v)) return null;
  if (!v) return 'Required, but empty.';
  if (field === 'collection_timestamp') return DATE.test(v) ? null : "'" + v + "' is not a date. Use YYYY-MM-DD, optionally with HH:MM." + tail;
  const n = Number(v);
  const isNum = v !== '' && Number.isFinite(n);
  if (field === 'latitude' || field === 'longitude') {
    const lim = field === 'latitude' ? 90 : 180;
    if (!isNum) return "'" + v + "' is not a number." + tail;
    return Math.abs(n) <= lim ? null : 'max value is ' + lim + '.0';
  }
  if (field === 'host_age') {
    if (!isNum) return "'" + v + "' is not a number." + tail;
    return n > 0 ? null : 'min value is 0';
  }
  return null;
}

function validate(sheet, resolution, typesOnly) {
  const result = {
    success: false, processed: false, errors: [], extendedMetadata: null, validationErrors: null,
    originalColumns: sheet.headers, needsTypeResolution: false, unresolved: [], taxonomy,
    typeColumns: null, resolvedContext: null,
    summary: { totalRows: 0, validRows: 0, errorCount: 0 }
  };
  const found = { host: matches(sheet, 'host'), sample: matches(sheet, 'sample') };
  result.typeColumns = found;
  const [hosts, hostCtx] = resolveAxis(sheet, 'host', resolution?.host, found.host);
  const [types, sampleCtx] = resolveAxis(sheet, 'sample', resolution?.sample, found.sample);
  if (hosts && types)
    sheet.rows.forEach((r, i) => {
      const h = HOSTS[hosts[i]];
      if (h && !h.sampleTypes.includes(types[i]) && !sampleCtx.unrecognized.includes(r.sample_name)) sampleCtx.unrecognized.push(r.sample_name);
    });
  result.resolvedContext = { host: hostCtx, sample: sampleCtx };
  result.unresolved = [!hosts && 'host', !types && 'sample'].filter(Boolean);
  if (typesOnly) return result;
  if (result.unresolved.length) {
    result.needsTypeResolution = true;
    return result;
  }
  result.processed = true;
  const issues = [];
  const extended = sheet.rows.map((r, i) => {
    const out = { ...r };
    const h = HOSTS[hosts[i]];
    if (!h || !h.sampleTypes.includes(types[i])) {
      if (!h) issues.push({ sample: r.sample_name, field: 'host_common_name', value: r.host_common_name ?? null, kind: 'type',
        message: "Unknown host type '" + hosts[i] + "': metameq has no rules for it, so this row was not checked.", suggestions: [] });
      return out;
    }
    if (h.taxid && !(r.host_taxid ?? '').trim()) out.host_taxid = h.taxid;
    const fields = h.taxid ? HOST_FIELDS : ['collection_timestamp'];
    for (const f of fields) {
      const value = out[f];
      const msg = check(value, f);
      if (msg) issues.push({ sample: r.sample_name, field: f, value: value ?? null, kind: 'error', message: msg, allowed: [], suggestions: [] });
    }
    for (const [f, allowed] of Object.entries(h.taxid ? ONE_OF : {})) {
      const v = out[f];
      if (v === undefined || allowed.includes(v)) continue;
      const bad = v.trim() !== '';
      issues.push({ sample: r.sample_name, field: f, value: v, kind: 'error',
        message: bad ? "'" + v + "' is not an allowed value. Allowed: " + allowed.join(', ') + '.' : 'Required, but empty.',
        allowed: bad ? allowed : [], suggestions: [] });
    }
    return out;
  });
  issues.sort((a, b) => (a.field + a.value + a.sample).localeCompare(b.field + b.value + b.sample));
  result.extendedMetadata = extended;
  result.review = { processed: true, errors: [], issues, hostColumn: 'host_common_name', sampleTypeColumn: 'sample_type' };
  result.summary = { totalRows: extended.length, validRows: extended.length, errorCount: issues.length };
  result.success = !issues.length;
  return result;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
self.onmessage = async (event) => {
  const { type, id, ...data } = event.data;
  if (type === 'init') {
    self.postMessage({ type: 'progress', state: 'loading-core', progress: 50 });
    self.postMessage({ type: 'initialized', success: true });
    return;
  }
  if (type !== 'validate') return self.postMessage({ type: 'error', id, message: 'Unknown message type: ' + type });
  self.postMessage({ type: 'set-ready', set: 'validation' });
  self.postMessage({ type: 'progress', state: 'ready', progress: 100 });
  if (OPTS.delayMs) await sleep(OPTS.delayMs);
  const sheet = parse(data.fileData);
  const resolution = data.resolution ? JSON.parse(data.resolution) : null;
  // A types-only read (on load, before any Validate) is not a check: it isn't logged
  // and never fails, so checks(page) and OPTS.fail speak of full checks only.
  if (!data.typesOnly) {
    self.postMessage({ type: '__check', resolution, rows: sheet.rows.length, headers: sheet.headers });
    if (OPTS.fail) return self.postMessage({ type: 'error', id, message: OPTS.fail });
  }
  try {
    self.postMessage({ type: 'validation-result', id, result: validate(sheet, resolution, data.typesOnly) });
  } catch (e) {
    self.postMessage({ type: 'error', id, message: e.message });
  }
};
`;

/** Answer the page's metameq worker with the stand-in. Call before `page.goto`. */
export async function fakeMetameq(page: Page, opts: FakeMetameqOptions = {}) {
  await page.context().route('**/pyodide-worker.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: WORKER.replace('__OPTS__', JSON.stringify(opts)) })
  );
  // Record each check the worker reports, so a test can read what the page asked for.
  await page.addInitScript(() => {
    const W = window.Worker;
    const log: unknown[] = [];
    (window as unknown as { __metameqChecks: unknown[] }).__metameqChecks = log;
    window.Worker = class extends W {
      constructor(url: string | URL, o?: WorkerOptions) {
        super(url, o);
        this.addEventListener('message', (e: MessageEvent) => {
          if (e.data?.type === '__check') log.push({ resolution: e.data.resolution, rows: e.data.rows, headers: e.data.headers });
        });
      }
    } as typeof Worker;
  });
}

/** Run the check: nothing is checked until Validate is clicked. `scope` is the dialog or
 *  page holding one metadata sheet. */
export async function runCheck(scope: Locator | Page) {
  await scope.getByRole('group', { name: 'Validator' }).getByRole('button', { name: /^(Validate|Revalidate)$/ }).click();
}
