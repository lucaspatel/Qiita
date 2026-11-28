import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LlmSettings } from '$lib/settings.svelte';
import { listModels, LlmError, normalizeValues, parseSuggestions } from './normalize';

const llm: LlmSettings = { enabled: true, baseUrl: 'https://llm.test/v1/', apiKey: 'k', model: 'm' };
const reply = (status: number, body: unknown) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, statusText: status === 200 ? 'OK' : 'Nope' });
const stubFetch = (impl: (url: string, init?: RequestInit) => Response | Promise<Response>) => {
  const f = vi.fn(impl);
  vi.stubGlobal('fetch', f);
  return f;
};
const chat = (content: unknown) => reply(200, { choices: [{ message: { content } }] });

afterEach(() => vi.unstubAllGlobals());

describe('listModels', () => {
  it('lists the advertised model ids sorted, de-duplicated, without blanks, sending the key', async () => {
    const f = stubFetch(() => reply(200, { data: [{ id: 'b' }, { id: 'a' }, { id: 'b' }, { id: ' ' }, { nope: 1 }] }));
    expect(await listModels(llm)).toEqual(['a', 'b']);
    expect(f.mock.calls[0][0]).toBe('https://llm.test/v1/models');
    expect(new Headers(f.mock.calls[0][1]?.headers).get('authorization')).toBe('Bearer k');
  });

  it('refuses without a base URL', async () => {
    await expect(listModels({ ...llm, baseUrl: '' })).rejects.toThrow(LlmError);
  });

  it('turns an unreachable endpoint, an error status and a body with no list into LlmError', async () => {
    stubFetch(() => Promise.reject(new TypeError('offline')));
    await expect(listModels(llm)).rejects.toThrow(/Couldn't reach the endpoint: offline/);
    stubFetch(() => reply(401, {}));
    await expect(listModels(llm)).rejects.toThrow(/401/);
    stubFetch(() => reply(200, 'not json'));
    await expect(listModels(llm)).rejects.toThrow(/No "data" array/);
  });
});

describe('normalizeValues', () => {
  it('refuses while turned off or unconfigured, without calling out', async () => {
    const f = stubFetch(() => chat('{}'));
    await expect(normalizeValues({ field: 'f', values: ['x'] }, { ...llm, enabled: false })).rejects.toThrow(/turned off/);
    await expect(normalizeValues({ field: 'f', values: ['x'] }, { ...llm, model: '' })).rejects.toThrow(/base URL and model/);
    expect(f).not.toHaveBeenCalled();
  });

  it('asks nothing when there are no values', async () => {
    const f = stubFetch(() => chat('{}'));
    expect(await normalizeValues({ field: 'f', values: [' ', ''] }, llm)).toEqual([]);
    expect(f).not.toHaveBeenCalled();
  });

  it('sends only the field, the distinct trimmed values and the vocabulary', async () => {
    const f = stubFetch(() => chat(JSON.stringify({ mappings: [{ value: 'stool', suggestion: 'feces', confidence: 0.9 }] })));
    const out = await normalizeValues({ field: 'body_site', values: ['stool', ' stool '], allowed: ['feces'] }, llm);
    expect(out).toEqual([{ value: 'stool', suggestion: 'feces', confidence: 0.9 }]);
    const body = JSON.parse(String(f.mock.calls[0][1]?.body));
    expect(JSON.parse(body.messages[1].content)).toEqual({ field: 'body_site', values: ['stool'], allowed: ['feces'] });
  });

  it('turns a failed call, an error status, a non-JSON body or no content into LlmError', async () => {
    const req = { field: 'f', values: ['x'] };
    stubFetch(() => Promise.reject(new Error('down')));
    await expect(normalizeValues(req, llm)).rejects.toThrow(LlmError);
    stubFetch(() => reply(500, {}));
    await expect(normalizeValues(req, llm)).rejects.toThrow(/500/);
    stubFetch(() => reply(200, '<html>'));
    await expect(normalizeValues(req, llm)).rejects.toThrow(LlmError);
    stubFetch(() => chat(null));
    await expect(normalizeValues(req, llm)).rejects.toThrow(/no message content/);
  });
});

describe('parseSuggestions', () => {
  it('drops malformed entries and ones not asked about', () => {
    const content = JSON.stringify({ mappings: [null, 3, { value: 1 }, { value: 'b', suggestion: 'B' }, { value: 'a', suggestion: '  ', confidence: 2 }] });
    expect(parseSuggestions(content, ['a'])).toEqual([{ value: 'a', suggestion: null, confidence: 0 }]);
  });

  it('refuses a reply with no mappings array', () => {
    expect(() => parseSuggestions('{"x": 1}', ['a'])).toThrow(/no "mappings" array/);
    expect(() => parseSuggestions('null', ['a'])).toThrow(LlmError);
  });

  it('any reply either parses or throws LlmError, never anything else', () => {
    const unit = fc.constantFrom('{', '}', '[', ']', '"', ':', ',', 'a', ' ', 'mappings', 'value', 'null', '1');
    fc.assert(
      fc.property(fc.string({ unit, maxLength: 30 }), (content) => {
        try {
          parseSuggestions(content, ['a']);
        } catch (e) {
          expect(e).toBeInstanceOf(LlmError);
        }
      })
    );
  });
});
