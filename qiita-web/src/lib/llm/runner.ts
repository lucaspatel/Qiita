// One runner for every LLM check (checks.ts): build each check's payloads, ask the
// endpoint through function calling (client.ts), validate the arguments against the
// check's schema, and map what survives to Problems carrying a fix the user may apply.
//
// - A column check is asked about several columns per request; its schema describes one
//   column's answer and the runner wraps it as `{columns: [{column, ...answer}]}`. Each
//   column's answer is validated, cached and mapped on its own.
// - Arguments that break the schema are dropped and reported, never repaired.
// - Each request has a timeout; the caller's signal aborts them all; at most
//   `concurrency` are in flight; one failing request fails only its own check's report.
// - Answers are cached by (endpoint, model, check, payload) for the session, so a
//   revalidation that sends the same payload asks nothing.
// - A table check with `withhold` (the PII check) runs before the rest; the columns it
//   names are withheld from every later payload (profile.ts).
// - Nothing is applied: every finding is a warning, its fix a suggestion.

import type { LlmSettings } from '$lib/settings.svelte';
import type { Problem } from '$lib/table/model';
import { callTool, type Mode } from './client';
import { assertNoIdentifiers, columnsOf, type LlmContext } from './profile';
import { validate, type JsonSchema } from './schema';

/** What a finding says about itself: the check, the model's confidence and reason. */
export type AiNote = { check: string; confidence: number; reason: string };
export type Drop = (why: string) => void;

type Common = {
  id: string;
  /** A few words, shown in the band. */
  title: string;
  /** The function's description, sent to the model. */
  description: string;
  /** Instructions, sent as the system message. */
  system: string;
};

export type ColumnCheck<P = unknown, A = unknown> = Common & {
  scope: 'column';
  /** One column's answer. */
  answer: JsonSchema;
  /** What is sent about `column`, or null when the check doesn't apply to it. Must
   *  include `column`. Everything returned here leaves the browser. */
  payload: (ctx: LlmContext, column: string) => (P & { column: string }) | null;
  map: (ctx: LlmContext, column: string, answer: A, payload: P, drop: Drop) => Problem[];
};

export type TableCheck<P = unknown, A = unknown> = Common & {
  scope: 'table';
  answer: JsonSchema;
  payload: (ctx: LlmContext) => P | null;
  map: (ctx: LlmContext, answer: A, payload: P, drop: Drop) => Problem[];
  /** Columns no later check may send values from, given this check's answer. */
  withhold?: (answer: A) => string[];
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a registry of checks of differing payload/answer types
export type LlmCheck = ColumnCheck<any, any> | TableCheck<any, any>;

export type CheckReport = {
  id: string;
  title: string;
  status: 'ok' | 'error' | 'skipped';
  /** Every payload this run would send: exactly what left (or, cached, had left). */
  sent: unknown[];
  asked: number;
  cached: number;
  findings: number;
  /** Answers thrown away: schema violations and answers the mapper refused. */
  dropped: string[];
  mode?: Mode;
  error?: string;
};

export type RunOptions = { signal?: AbortSignal; timeoutMs?: number; concurrency?: number; columnsPerRequest?: number };

const DEFAULTS = { timeoutMs: 60_000, concurrency: 3, columnsPerRequest: 6 };
const CACHE_MAX = 1000;
const cache = new Map<string, unknown>();
export const clearCache = () => cache.clear();

/** A stable serialization: keys sorted, so equal payloads hash equal. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  return JSON.stringify(v);
}
/** cyrb53: a 53-bit string hash, enough to key a session cache. */
export function hash(s: string): string {
  let h1 = 0xdeadbeef,
    h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
const remember = (key: string, v: unknown) => {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, v);
};

/** The schema a column check's function takes: its answer, once per column asked. */
export function columnsSchema(answer: JsonSchema): JsonSchema {
  return {
    type: 'object',
    required: ['columns'],
    additionalProperties: false,
    properties: {
      columns: {
        type: 'array',
        items: { ...answer, required: ['column', ...(answer.required ?? [])], properties: { column: { type: 'string' }, ...answer.properties } }
      }
    }
  };
}
const fnName = (id: string) => `report_${id.replace(/[^a-zA-Z0-9_]/g, '_')}`;

/** A slot-limited queue: at most `n` of the tasks run at once. */
function limiter(n: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active >= n) await new Promise<void>((r) => waiting.push(r));
    active++;
    try {
      return await task();
    } finally {
      active--;
      waiting.shift()?.();
    }
  };
}

/** `signal` aborted, or `ms` passed: whichever first. */
function withTimeout(ms: number, signal?: AbortSignal) {
  const c = new AbortController();
  const timer = setTimeout(() => c.abort(new Error(`timed out after ${Math.round(ms / 1000)}s`)), ms);
  const onAbort = () => c.abort(signal?.reason ?? new Error('aborted'));
  if (signal?.aborted) onAbort();
  else signal?.addEventListener('abort', onAbort, { once: true });
  return { signal: c.signal, done: () => (clearTimeout(timer), signal?.removeEventListener('abort', onAbort)) };
}

const tagged = (problems: Problem[], check: string): Problem[] =>
  problems.map((p) => ({ ...p, level: 'warning', ai: { check, confidence: p.ai?.confidence ?? 0, reason: p.ai?.reason ?? '' } }));

/** Run every check over the sheet. Resolves with each check's findings and report; never
 *  rejects for a check's failure (only an abort by the caller ends it early). */
export async function runChecks(
  checks: LlmCheck[],
  ctx: LlmContext,
  llm: LlmSettings,
  opts: RunOptions = {}
): Promise<{ problems: Problem[]; reports: CheckReport[] }> {
  const o = { ...DEFAULTS, ...opts };
  const slot = limiter(o.concurrency);
  const endpoint = `${llm.baseUrl.replace(/\/$/, '')}\u0000${llm.model}`;

  async function ask(ctx: LlmContext, check: LlmCheck, user: unknown, parameters: JsonSchema, report: CheckReport): Promise<unknown> {
    assertNoIdentifiers(user, ctx.identifiers);
    return slot(async () => {
      const t = withTimeout(o.timeoutMs, o.signal);
      try {
        const tool = { name: fnName(check.id), description: check.description, parameters };
        const { args, mode } = await callTool(llm, { system: check.system, user: JSON.stringify(user), tool }, t.signal);
        report.mode = mode;
        report.asked++;
        return args;
      } finally {
        t.done();
      }
    });
  }

  async function runOne(check: LlmCheck, ctx: LlmContext): Promise<{ problems: Problem[]; report: CheckReport; withheld?: string[] }> {
    const report: CheckReport = { id: check.id, title: check.title, status: 'ok', sent: [], asked: 0, cached: 0, findings: 0, dropped: [] };
    const drop: Drop = (why) => report.dropped.push(why);
    const problems: Problem[] = [];
    try {
      if (check.scope === 'table') {
        const payload = check.payload(ctx);
        if (payload == null) return { problems, report: { ...report, status: 'skipped' } };
        report.sent.push(payload);
        const key = `${endpoint}\u0000${check.id}\u0000${hash(stableJson(payload))}`;
        let answer = cache.get(key);
        if (answer !== undefined) report.cached++;
        else {
          const args = await ask(ctx, check, payload, check.answer, report);
          const errors = validate(check.answer, args);
          if (errors.length) {
            drop(`malformed: ${errors.slice(0, 3).join('; ')}`);
            return { problems, report };
          }
          remember(key, (answer = args));
        }
        problems.push(...tagged(check.map(ctx, answer, payload, drop), check.id));
        report.findings = problems.length;
        return { problems, report, withheld: check.withhold?.(answer) };
      } else {
        const payloads = columnsOf(ctx).flatMap((c) => {
          const p = check.payload(ctx, c);
          return p ? [p] : [];
        });
        if (!payloads.length) return { problems, report: { ...report, status: 'skipped' } };
        report.sent.push(...payloads);
        const keyOf = (p: unknown) => `${endpoint}\u0000${check.id}\u0000${hash(stableJson(p))}`;
        const answers = new Map<string, unknown>();
        const todo: typeof payloads = [];
        for (const p of payloads) {
          const hit = cache.get(keyOf(p));
          if (hit !== undefined) {
            answers.set(p.column, hit);
            report.cached++;
          } else todo.push(p);
        }
        const batches = Array.from({ length: Math.ceil(todo.length / o.columnsPerRequest) }, (_, i) =>
          todo.slice(i * o.columnsPerRequest, (i + 1) * o.columnsPerRequest)
        );
        const parameters = columnsSchema(check.answer);
        const failures: string[] = [];
        await Promise.all(
          batches.map(async (batch) => {
            let args: unknown;
            try {
              args = await ask(ctx, check, { columns: batch }, parameters, report);
            } catch (e) {
              if (o.signal?.aborted) throw e;
              failures.push(e instanceof Error ? e.message : String(e));
              return;
            }
            const items = (args as { columns?: unknown })?.columns;
            if (!Array.isArray(items)) return drop(`malformed: ${validate(parameters, args).slice(0, 3).join('; ') || 'no columns'}`);
            const asked = new Map(batch.map((p) => [p.column, p]));
            for (const [i, item] of items.entries()) {
              const column = (item as { column?: unknown })?.column;
              const p = typeof column === 'string' ? asked.get(column) : undefined;
              if (!p) {
                drop(`answer ${i}: a column not asked about`);
                continue;
              }
              const errors = validate(parameters.properties!.columns.items!, item, `${column}`);
              if (errors.length) {
                drop(`malformed: ${errors.slice(0, 3).join('; ')}`);
                continue;
              }
              answers.set(column as string, item);
              remember(keyOf(p), item);
            }
          })
        );
        for (const p of payloads) {
          const a = answers.get(p.column);
          if (a !== undefined) problems.push(...tagged(check.map(ctx, p.column, a, p, drop), check.id));
        }
        if (failures.length) Object.assign(report, { status: 'error', error: failures[0] });
      }
    } catch (e) {
      if (o.signal?.aborted) throw e;
      Object.assign(report, { status: 'error', error: e instanceof Error ? e.message : String(e) });
    }
    report.findings = problems.length;
    return { problems, report };
  }

  const gates = checks.filter((c) => c.scope === 'table' && c.withhold);
  const first = await Promise.all(gates.map((c) => runOne(c, ctx)));
  const later = { ...ctx, withheld: new Set([...(ctx.withheld ?? []), ...first.flatMap((r) => r.withheld ?? [])]) };
  const rest = await Promise.all(checks.filter((c) => !gates.includes(c)).map((c) => runOne(c, later)));
  const by = new Map([...first, ...rest].map((r) => [r.report.id, r]));
  const results = checks.map((c) => by.get(c.id)!);
  return { problems: results.flatMap((r) => r.problems), reports: results.map((r) => r.report) };
}
