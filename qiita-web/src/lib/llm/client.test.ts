import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LlmSettings } from '$lib/settings.svelte';
import { callTool, listModels, LlmError, resetModes, type ToolCall } from './client';

const llm: LlmSettings = { enabled: true, baseUrl: 'https://llm.test/v1/', apiKey: 'k', model: 'm' };
const reply = (status: number, body: unknown) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, statusText: status === 200 ? 'OK' : 'Nope' });
const stubFetch = (impl: (url: string, init?: RequestInit) => Response | Promise<Response>) => {
  const f = vi.fn(impl);
  vi.stubGlobal('fetch', f);
  return f;
};
const toolReply = (args: unknown, name = 'report_x') =>
  reply(200, { choices: [{ message: { tool_calls: [{ function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } }] } }] });
const contentReply = (content: unknown) => reply(200, { choices: [{ message: { content } }] });
const call: ToolCall = { system: 'sys', user: '{"a":1}', tool: { name: 'report_x', description: 'd', parameters: { type: 'object' } } };
const bodyOf = (f: ReturnType<typeof stubFetch>, i: number) => JSON.parse(String(f.mock.calls[i][1]?.body));

beforeEach(resetModes);
afterEach(() => vi.unstubAllGlobals());

describe('callTool', () => {
  it('forces the one function and returns its parsed arguments', async () => {
    const f = stubFetch(() => toolReply({ ok: 1 }));
    expect(await callTool(llm, call)).toEqual({ args: { ok: 1 }, mode: 'tools' });
    expect(f.mock.calls[0][0]).toBe('https://llm.test/v1/chat/completions');
    const body = bodyOf(f, 0);
    expect(body.tool_choice).toEqual({ type: 'function', function: { name: 'report_x' } });
    expect(body.tools[0].function.parameters).toEqual({ type: 'object' });
    expect(body.messages).toEqual([{ role: 'system', content: 'sys' }, { role: 'user', content: '{"a":1}' }]);
    expect(new Headers(f.mock.calls[0][1]?.headers).get('authorization')).toBe('Bearer k');
  });

  it('falls back to JSON mode when the endpoint refuses tools, and stays there', async () => {
    const f = stubFetch((_, init) => (JSON.parse(String(init?.body)).tools ? reply(400, { error: 'tools not supported' }) : contentReply('```json\n{"ok":2}\n```')));
    expect(await callTool(llm, call)).toEqual({ args: { ok: 2 }, mode: 'json' });
    const json = bodyOf(f, 1);
    expect(json.response_format).toEqual({ type: 'json_object' });
    expect(json.tools).toBeUndefined();
    expect(json.messages[0].content).toContain('report_x');
    expect(json.messages[0].content).toContain('{"type":"object"}');
    await callTool(llm, call);
    expect(f).toHaveBeenCalledTimes(3);
  });

  it('reads arguments a model put in its content instead of a call', async () => {
    stubFetch(() => contentReply('Sure: {"ok":3}'));
    expect((await callTool(llm, call)).args).toEqual({ ok: 3 });
  });

  it('refuses, without calling out, while off or unconfigured', async () => {
    const f = stubFetch(() => toolReply({}));
    await expect(callTool({ ...llm, enabled: false }, call)).rejects.toThrow(/off/);
    await expect(callTool({ ...llm, model: '' }, call)).rejects.toThrow(/base URL and model/);
    expect(f).not.toHaveBeenCalled();
  });

  it('turns an unreachable endpoint, a server error, no message and non-JSON into LlmError', async () => {
    stubFetch(() => Promise.reject(new TypeError('offline')));
    await expect(callTool(llm, call)).rejects.toThrow(/Couldn't reach the endpoint: offline/);
    stubFetch(() => reply(500, {}));
    await expect(callTool(llm, call)).rejects.toThrow(LlmError);
    stubFetch(() => reply(200, { choices: [] }));
    await expect(callTool(llm, call)).rejects.toThrow(/No message/);
    stubFetch(() => toolReply('{not json'));
    await expect(callTool(llm, call)).rejects.toThrow(/not JSON/);
  });
});

describe('listModels', () => {
  it('lists the advertised model ids sorted, de-duplicated, without blanks', async () => {
    const f = stubFetch(() => reply(200, { data: [{ id: 'b' }, { id: 'a' }, { id: 'b' }, { id: ' ' }, { nope: 1 }] }));
    expect(await listModels(llm)).toEqual(['a', 'b']);
    expect(f.mock.calls[0][0]).toBe('https://llm.test/v1/models');
  });

  it('refuses without a base URL, and reports failures', async () => {
    await expect(listModels({ ...llm, baseUrl: '' })).rejects.toThrow(LlmError);
    stubFetch(() => reply(401, {}));
    await expect(listModels(llm)).rejects.toThrow(/401/);
    stubFetch(() => reply(200, 'not json'));
    await expect(listModels(llm)).rejects.toThrow(/No "data" array/);
  });
});
