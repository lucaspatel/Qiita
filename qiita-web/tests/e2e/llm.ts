// A stand-in for the user's OpenAI-compatible LLM endpoint (Settings → LLM): requests
// to it are answered here by a few rules a model might follow, so the metadata page's
// LLM checks run with no model. Every request is recorded, so a test can read exactly
// what left the browser.

import type { Page } from '@playwright/test';

export const LLM_BASE = 'https://llm.test/v1';

export type FakeLlmOptions = {
  /** Refuse `tools` with a 400, as an endpoint without function calling does. */
  noTools?: boolean;
  /** Answer every request with this status. */
  status?: number;
  /** Replace the rules' arguments for a function (by name, e.g. `report_synonyms`). */
  override?: Record<string, (user: Payload) => unknown>;
};

type Value = { value: string; n: number };
type Column = { column: string; values?: Value[] | string[]; allowed?: string[]; want?: string; shapes?: string[]; kind?: string };
export type Payload = { columns?: Column[]; missing?: string[] };
export type Sent = { fn: string; mode: 'tools' | 'json'; payload: Payload; raw: string };

/** Turn the LLM on in Settings, pointing at the stand-in. Call before `page.goto`. */
export async function enableLlm(page: Page) {
  await page.addInitScript((base) => {
    localStorage.setItem('qiita-web:settings', JSON.stringify({ llm: { enabled: true, baseUrl: base, apiKey: 'sk-test', model: 'fake-1' } }));
  }, LLM_BASE);
}

const vals = (c: Column) => (c.values ?? []).map((v) => (typeof v === 'string' ? v : v.value));
const SAME: Record<string, string> = { f: 'female', fem: 'female', female: 'female', m: 'male', male: 'male', stool: 'feces', feces: 'feces' };
const MISSING = new Set(['na', 'n/a', 'unknown', 'unknwn', '-', '--', 'none', '?', 'tbd', 'nicht angegeben']);
const YEARS: Record<string, number> = { yrs: 1, yr: 1, years: 1, y: 1, months: 1 / 12, mo: 1 / 12, weeks: 1 / 52 };
const hit = { confidence: 0.9, reason: 'test rule' };

/** What the stand-in model answers for each function. */
const RULES: Record<string, (p: Payload) => unknown> = {
  report_synonyms: (p) => ({
    columns: p.columns!.map((c) => {
      const by = new Map<string, string[]>();
      for (const v of vals(c)) {
        const canon = SAME[v.toLowerCase()];
        if (canon) by.set(canon, [...(by.get(canon) ?? []), v]);
      }
      return { column: c.column, groups: [...by].filter(([k, vs]) => vs.some((v) => v !== k)).map(([canonical, variants]) => ({ canonical, variants, ...hit })) };
    })
  }),
  report_missing: (p) => ({
    columns: p.columns!.map((c) => ({ column: c.column, missing: vals(c).filter((v) => MISSING.has(v.toLowerCase())).map((value) => ({ value, term: 'not provided', ...hit })) }))
  }),
  report_units: (p) => ({
    columns: p.columns!.map((c) => ({
      column: c.column,
      unit: 'years',
      conversions: vals(c).flatMap((value) => {
        const m = value.match(/^(\d+(?:\.\d+)?)\s*([a-z]+)$/i);
        const f = m && YEARS[m[2].toLowerCase()];
        return f ? [{ value, converted: String(Math.round(Number(m[1]) * f * 100) / 100), ...hit }] : [];
      })
    }))
  }),
  report_vocab: (p) => ({
    columns: p.columns!.map((c) => ({
      column: c.column,
      mappings: vals(c).map((value) => ({
        value,
        suggestion: c.want === 'number' ? (value.match(/^\d+/)?.[0] ?? null) : (c.allowed!.find((a) => a[0] === value.toLowerCase()[0]) ?? null),
        ...hit
      }))
    }))
  }),
  report_pii: (p) => ({
    // Initials: every value two or three letters.
    columns: p.columns!.filter((c) => c.shapes?.length && c.shapes.every((x) => /^a{2,3}$/.test(x))).map((c) => ({ column: c.column, category: 'name', ...hit }))
  }),
  report_overlap: (p) => {
    const names = p.columns!.map((c) => c.column);
    return { pairs: names.includes('sex') && names.includes('gender') ? [{ columns: ['sex', 'gender'], relation: 'same', ...hit }] : [] };
  },
  report_renamed: (p) => ({
    matches: (p.missing ?? []).flatMap((required) => {
      const column = p.columns!.find((c) => c.column === required.replace('_timestamp', '_date'))?.column;
      return column ? [{ required, column, ...hit }] : [];
    })
  })
};

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS' };

/** Answer the LLM endpoint. Returns the list each request is recorded in. */
export async function fakeLlm(page: Page, opts: FakeLlmOptions = {}): Promise<Sent[]> {
  const sent: Sent[] = [];
  await page.context().route(`${LLM_BASE}/**`, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (req.url().endsWith('/models')) return route.fulfill({ headers: CORS, json: { data: [{ id: 'fake-1' }] } });
    const body = req.postDataJSON() as { tools?: { function: { name: string } }[]; messages: { content: string }[] };
    if (opts.status) return route.fulfill({ status: opts.status, headers: CORS, body: '{"error":"down"}' });
    if (body.tools && opts.noTools) return route.fulfill({ status: 400, headers: CORS, json: { error: { message: 'tools are not supported' } } });
    const fn = body.tools?.[0].function.name ?? body.messages[0].content.match(/`(report_\w+)`/)![1];
    const raw = body.messages[1].content;
    const payload = JSON.parse(raw) as Payload;
    sent.push({ fn, mode: body.tools ? 'tools' : 'json', payload, raw });
    const args = (opts.override?.[fn] ?? RULES[fn])(payload);
    const message = body.tools
      ? { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: fn, arguments: JSON.stringify(args) } }] }
      : { role: 'assistant', content: JSON.stringify(args) };
    return route.fulfill({ headers: CORS, json: { choices: [{ index: 0, message }] } });
  });
  return sent;
}
