// The user's own OpenAI-compatible endpoint (Settings → LLM), called from this browser
// and never through a Qiita backend. One call asks the model to call one function and
// returns that function's arguments, unchecked: the runner (runner.ts) validates them.
//
// Function calling goes out as `tools` + a forced `tool_choice`. An endpoint that
// refuses tools (an error status on that request) is asked again in JSON mode, with the
// schema in the system prompt, and remembered as JSON-only for the rest of the session.

import type { LlmSettings } from '$lib/settings.svelte';
import type { JsonSchema } from './schema';

export class LlmError extends Error {}

export type Tool = { name: string; description: string; parameters: JsonSchema };
export type ToolCall = { system: string; user: string; tool: Tool };
export type Mode = 'tools' | 'json';

const base = (llm: LlmSettings) => llm.baseUrl.replace(/\/$/, '');
const headers = (llm: LlmSettings) => ({
  'content-type': 'application/json',
  ...(llm.apiKey ? { authorization: `Bearer ${llm.apiKey}` } : {})
});

/** Endpoints (base URL + model) that refused `tools` once. */
const jsonOnly = new Set<string>();
/** Forget which endpoints refused tools (tests). */
export const resetModes = () => jsonOnly.clear();

async function post(llm: LlmSettings, body: object, signal?: AbortSignal): Promise<Response> {
  try {
    return await fetch(`${base(llm)}/chat/completions`, { method: 'POST', headers: headers(llm), body: JSON.stringify(body), signal });
  } catch (e) {
    if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new LlmError('Aborted');
    throw new LlmError(`Couldn't reach the endpoint: ${e instanceof Error ? e.message : String(e)}`);
  }
}

type Message = { content?: unknown; tool_calls?: { function?: { name?: unknown; arguments?: unknown } }[] };

async function messageOf(res: Response): Promise<Message> {
  if (!res.ok) throw new LlmError(`Endpoint returned ${res.status} ${res.statusText}`.trim());
  const body: unknown = await res.json().catch(() => null);
  const m = (body as { choices?: { message?: Message }[] } | null)?.choices?.[0]?.message;
  if (!m) throw new LlmError('No message in the response.');
  return m;
}

/** A JSON object out of text, tolerating prose or a code fence around it. */
export function parseObject(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    const m = text.match(/\{[\s\S]*\}/);
    try {
      return JSON.parse(m?.[0] ?? '');
    } catch {
      throw new LlmError('Reply was not JSON.');
    }
  }
}

/** Ask the model to call `call.tool`; return its arguments and how they were asked for. */
export async function callTool(llm: LlmSettings, call: ToolCall, signal?: AbortSignal): Promise<{ args: unknown; mode: Mode }> {
  if (!llm.enabled) throw new LlmError('LLM is off in Settings.');
  if (!llm.baseUrl || !llm.model) throw new LlmError('Set the LLM base URL and model in Settings.');
  const key = `${base(llm)}\u0000${llm.model}`;
  const messages = (system: string) => [
    { role: 'system', content: system },
    { role: 'user', content: call.user }
  ];

  if (!jsonOnly.has(key)) {
    const res = await post(
      llm,
      {
        model: llm.model,
        temperature: 0,
        messages: messages(call.system),
        tools: [{ type: 'function', function: call.tool }],
        tool_choice: { type: 'function', function: { name: call.tool.name } }
      },
      signal
    );
    // 400/404/422/501: the endpoint (or this model) has no function calling.
    if (![400, 404, 422, 501].includes(res.status)) {
      const m = await messageOf(res);
      const fn = m.tool_calls?.find((t) => t.function?.name === call.tool.name)?.function ?? m.tool_calls?.[0]?.function;
      if (fn) {
        if (typeof fn.arguments === 'string') return { args: parseObject(fn.arguments), mode: 'tools' };
        if (fn.arguments && typeof fn.arguments === 'object') return { args: fn.arguments, mode: 'tools' };
        throw new LlmError('Function call had no arguments.');
      }
      // Answered in prose: an object there is still checked against the schema.
      if (typeof m.content === 'string' && m.content.trim()) return { args: parseObject(m.content), mode: 'tools' };
      throw new LlmError('No function call in the reply.');
    }
    jsonOnly.add(key);
  }

  const system =
    `${call.system}\n\nReply with ONLY a JSON object: the arguments of the function \`${call.tool.name}\` ` +
    `(${call.tool.description}), matching this JSON Schema:\n${JSON.stringify(call.tool.parameters)}`;
  const m = await messageOf(
    await post(llm, { model: llm.model, temperature: 0, response_format: { type: 'json_object' }, messages: messages(system) }, signal)
  );
  if (typeof m.content !== 'string') throw new LlmError('Reply had no content.');
  return { args: parseObject(m.content), mode: 'json' };
}

/** The model ids the endpoint advertises (`GET /models`), sorted and de-duplicated. Does
 *  not require `enabled`, so Settings can list them before turning the LLM on. */
export async function listModels(llm: LlmSettings, signal?: AbortSignal): Promise<string[]> {
  if (!llm.baseUrl) throw new LlmError('Set the base URL first.');
  let res: Response;
  try {
    res = await fetch(`${base(llm)}/models`, { headers: llm.apiKey ? { authorization: `Bearer ${llm.apiKey}` } : {}, signal });
  } catch (e) {
    throw new LlmError(`Couldn't reach the endpoint: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!res.ok) throw new LlmError(`Endpoint returned ${res.status} ${res.statusText}`);
  const body: unknown = await res.json().catch(() => null);
  const data = (body as { data?: unknown })?.data;
  if (!Array.isArray(data)) throw new LlmError('No "data" array of models in the response.');
  const ids = data
    .map((m) => (m as { id?: unknown })?.id)
    .filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}
