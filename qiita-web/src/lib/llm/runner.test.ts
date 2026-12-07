import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LlmSettings } from '$lib/settings.svelte';
import { missing, pii, synonyms } from './checks';
import { resetModes } from './client';
import { ctx, REVIEW, SECRETS } from './fixture';
import type { LlmContext } from './profile';
import { clearCache, columnsSchema, runChecks, type ColumnCheck, type TableCheck } from './runner';

const llm: LlmSettings = { enabled: true, baseUrl: 'https://llm.test/v1', apiKey: '', model: 'm' };
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const toolReply = (args: unknown) => ok({ choices: [{ message: { tool_calls: [{ function: { name: 'f', arguments: JSON.stringify(args) } }] } }] });
type Req = { tools?: { function: { name: string } }[]; response_format?: unknown; messages: { content: string }[] };
/** A stand-in endpoint: `answer` gets each request's body and user payload. */
function endpoint(answer: (req: Req, user: { columns?: { column: string }[] }) => Response | Promise<Response>) {
  const sent: Req[] = [];
  const f = vi.fn(async (_url: string, init?: RequestInit) => {
    const req = JSON.parse(String(init?.body)) as Req;
    sent.push(req);
    return answer(req, JSON.parse(req.messages[1].content));
  });
  vi.stubGlobal('fetch', f);
  return { f, sent };
}

beforeEach(() => {
  clearCache();
  resetModes();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const c = ctx(REVIEW);

describe('runChecks', () => {
  it('asks one function per check, several columns a request, and maps the answers to AI findings', async () => {
    const { sent } = endpoint((_req, user) =>
      toolReply({ columns: user.columns!.map((x) => ({ column: x.column, groups: x.column === 'sex' ? [{ canonical: 'female', variants: ['F', 'Female'], confidence: 0.9, reason: 'case' }] : [] })) })
    );
    const { problems, reports } = await runChecks([synonyms], c, llm, { columnsPerRequest: 2 });
    expect(sent.map((r) => r.tools![0].function.name)).toEqual(['report_synonyms', 'report_synonyms', 'report_synonyms']);
    expect(problems.map((p) => [p.at!.value, p.fix!.value, p.level, p.ai!.check])).toEqual([
      ['F', 'female', 'warning', 'synonyms'],
      ['Female', 'female', 'warning', 'synonyms']
    ]);
    expect(reports[0]).toMatchObject({ status: 'ok', asked: 3, cached: 0, findings: 2, dropped: [], mode: 'tools' });
    expect(reports[0].sent.map((p) => (p as { column: string }).column)).toEqual(['sex', 'age', 'host', 'diet', 'ctry']);
  });

  it('sends exactly the payloads it reports, and nothing that names a sample', async () => {
    const { sent } = endpoint(() => toolReply({ columns: [] }));
    const { reports } = await runChecks([missing, pii], c, llm);
    const wire = sent.map((r) => r.messages[1].content).join('\n');
    for (const s of SECRETS) expect(wire).not.toContain(JSON.stringify(s));
    // The PII check goes first.
    expect(sent.map((r) => JSON.parse(r.messages[1].content))).toEqual([reports[1].sent[0], { columns: reports[0].sent }]);
  });

  it('falls back to JSON mode on an endpoint without tools, and validates the same', async () => {
    const { sent } = endpoint((req) =>
      req.tools ? new Response('{"error":"tools unsupported"}', { status: 400 }) : ok({ choices: [{ message: { content: JSON.stringify({ columns: [{ column: 'notes', category: 'name', confidence: 0.8, reason: 'a name' }] }) } }] })
    );
    const { problems, reports } = await runChecks([pii], c, llm);
    expect(sent.map((r) => !!r.tools)).toEqual([true, false]);
    expect(reports[0]).toMatchObject({ status: 'ok', mode: 'json' });
    expect(problems.map((p) => p.message)).toEqual(['notes: may identify a person (name)']);
  });

  it('drops malformed arguments and reports them, keeping the well-formed columns', async () => {
    endpoint(() =>
      toolReply({
        columns: [
          { column: 'sex', groups: [{ canonical: 'female', variants: ['F'], confidence: 2, reason: 'x' }] },
          { column: 'diet', groups: 'oops' },
          { column: 'ctry', groups: [{ canonical: 'USA', variants: ['usa'], confidence: 0.9, reason: 'x' }] },
          { column: 'invented', groups: [] }
        ]
      })
    );
    const { problems, reports } = await runChecks([synonyms], c, llm);
    expect(problems).toEqual([]);
    expect(reports[0].dropped).toEqual([
      'malformed: sex.groups[0].confidence: above 1',
      'malformed: diet.groups: expected array, got string',
      'answer 3: a column not asked about',
      "synonyms: 'usa' was not asked about"
    ]);
  });

  it('drops a table answer that breaks the schema, whole', async () => {
    endpoint(() => toolReply({ columns: [{ column: 'notes', category: 'gossip', confidence: 0.9, reason: 'x' }] }));
    const { problems, reports } = await runChecks([pii], c, llm);
    expect(problems).toEqual([]);
    expect(reports[0].dropped).toEqual(['malformed: $.columns[0].category: not one of name, contact, address or place, date of birth or age over 89, record or id number, other']);
  });

  it('answers a repeated payload from the cache, asking only about what changed', async () => {
    const { f } = endpoint((_r, user) => toolReply({ columns: user.columns!.map((x) => ({ column: x.column, groups: [] })) }));
    await runChecks([synonyms], c, llm);
    const asked = f.mock.calls.length;
    const again = await runChecks([synonyms], ctx(REVIEW), llm);
    expect(f.mock.calls.length).toBe(asked);
    expect(again.reports[0]).toMatchObject({ asked: 0, cached: 5 });

    const rows = ctx(REVIEW).rows.map((r) => [...r]);
    rows[0][1] = 'woman';
    const changed = await runChecks([synonyms], { ...c, rows } as LlmContext, llm);
    expect(changed.reports[0]).toMatchObject({ asked: 1, cached: 4 });
    expect(JSON.parse(String(f.mock.calls.at(-1)![1]?.body)).messages[1].content).toContain('woman');
  });

  it('does not share a cache between models', async () => {
    const { f } = endpoint(() => toolReply({ columns: [] }));
    await runChecks([pii], c, llm);
    await runChecks([pii], c, { ...llm, model: 'other' });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('times a request out, failing only its own check', async () => {
    // The hung request never settles on its own: the runner's timeout must end it.
    vi.stubGlobal(
      'fetch',
      vi.fn((_u: string, init?: RequestInit) => {
        const req = JSON.parse(String(init?.body)) as Req;
        if (req.tools![0].function.name !== 'report_pii') return Promise.resolve(toolReply({ columns: [] }));
        return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
      })
    );
    const { reports } = await runChecks([pii, synonyms], c, llm, { timeoutMs: 20 });
    expect(reports.map((r) => [r.id, r.status])).toEqual([
      ['pii', 'error'],
      ['synonyms', 'ok']
    ]);
    expect(reports[0].error).toMatch(/timed out/);
  });

  it("keeps one failing request from sinking the check's other columns", async () => {
    let n = 0;
    endpoint((_r, user) => (n++ === 0 ? new Response('', { status: 500 }) : toolReply({ columns: user.columns!.map((x) => ({ column: x.column, groups: [{ canonical: 'USA', variants: ['Mexico'], confidence: 0.9, reason: 'x' }] })) })));
    const { problems, reports } = await runChecks([synonyms], c, llm, { columnsPerRequest: 2, concurrency: 1 });
    expect(reports[0].status).toBe('error');
    expect(reports[0].error).toMatch(/500/);
    expect(problems.some((p) => p.at!.column === 'ctry')).toBe(true);
  });

  it('holds requests to the concurrency limit', async () => {
    let active = 0;
    let peak = 0;
    endpoint(async (_r, user) => {
      peak = Math.max(peak, ++active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return toolReply({ columns: user.columns!.map((x) => ({ column: x.column, groups: [] })) });
    });
    await runChecks([synonyms], c, llm, { columnsPerRequest: 1, concurrency: 2 });
    expect(peak).toBe(2);
  });

  it("rejects when the caller aborts, so a stale run's findings are never shown", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((_u: string, init?: RequestInit) => new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))))
    );
    const ac = new AbortController();
    const run = runChecks([pii], c, llm, { signal: ac.signal });
    ac.abort(new Error('newer check'));
    await expect(run).rejects.toThrow('newer check');
  });

  it('refuses to send a payload naming a sample, and says so', async () => {
    const { f } = endpoint(() => toolReply({}));
    const leaky = { ...pii, id: 'leaky', withhold: undefined, payload: () => ({ x: 'gut.1' }) } as unknown as TableCheck;
    const { reports } = await runChecks([leaky], c, llm);
    expect(f).not.toHaveBeenCalled();
    expect(reports[0]).toMatchObject({ status: 'error', error: expect.stringMatching(/sample identifier/) });
  });

  it('runs the PII check first, and sends no value of a column it flags', async () => {
    const order: string[] = [];
    const { sent } = endpoint((req, user) => {
      const fn = req.tools![0].function.name;
      order.push(fn);
      if (fn === 'report_pii') return toolReply({ columns: [{ column: 'diet', category: 'name', confidence: 0.9, reason: 'x' }] });
      return toolReply({ columns: user.columns!.map((x) => ({ column: x.column, groups: [] })) });
    });
    await runChecks([synonyms, pii], c, llm);
    expect(order[0]).toBe('report_pii');
    const later = sent.slice(1).map((r) => r.messages[1].content).join('\n');
    expect(later).toContain('"sex"');
    expect(later).not.toContain('"diet"');
    expect(later).not.toContain('vegan');
  });

  it('skips, asking nothing, a check with nothing to ask', async () => {
    const { f } = endpoint(() => toolReply({}));
    const idle: ColumnCheck = { ...synonyms, id: 'idle', payload: () => null } as ColumnCheck;
    const { reports } = await runChecks([idle], c, llm);
    expect(f).not.toHaveBeenCalled();
    expect(reports[0].status).toBe('skipped');
  });
});

describe('columnsSchema', () => {
  it("wraps one column's answer as a list keyed by column", () => {
    const s = columnsSchema(synonyms.answer);
    expect(s.properties!.columns.items!.required).toEqual(['column', 'groups']);
  });
});
