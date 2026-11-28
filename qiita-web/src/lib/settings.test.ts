import { afterEach, describe, expect, it, vi } from 'vitest';

const KEY = 'qiita-web:settings';
const DEFAULTS = {
  namePrincipals: true,
  rememberRecents: true,
  llm: { enabled: false, baseUrl: '', apiKey: '', model: '' }
};

// The settings are read from storage once, when the module loads.
async function load(saved?: string, storage: Partial<Storage> | undefined = undefined) {
  const store = new Map<string, string>(saved === undefined ? [] : [[KEY, saved]]);
  vi.stubGlobal(
    'localStorage',
    storage ?? {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k)
    }
  );
  vi.resetModules();
  return { ...(await import('./settings.svelte')), store };
}

afterEach(() => vi.unstubAllGlobals());

describe('settings', () => {
  it('starts from the defaults with nothing saved', async () => {
    expect((await load()).settings).toEqual(DEFAULTS);
  });

  it('saves a change and reads it back on the next load', async () => {
    const first = await load();
    first.settings.namePrincipals = false;
    first.settings.llm.model = 'gpt';
    first.saveSettings();
    const second = await load(first.store.get(KEY));
    expect(second.settings.namePrincipals).toBe(false);
    expect(second.settings.llm).toEqual({ ...DEFAULTS.llm, model: 'gpt' });
  });

  it('fills fields an older saved blob lacks from the defaults, the LLM block included', async () => {
    const { settings } = await load(JSON.stringify({ rememberRecents: false }));
    expect(settings).toEqual({ ...DEFAULTS, rememberRecents: false });
  });

  it('reads corrupt storage as the defaults', async () => {
    for (const raw of ['{not json', 'null', '[true]', '"text"', '7']) expect((await load(raw)).settings).toEqual(DEFAULTS);
  });

  it('keeps the default for a field saved with the wrong type, or no longer known', async () => {
    const raw = JSON.stringify({ namePrincipals: 'no', humanizeLabels: true, llm: { enabled: 'yes', baseUrl: 'https://x', model: 5 } });
    expect((await load(raw)).settings).toEqual({ ...DEFAULTS, llm: { ...DEFAULTS.llm, baseUrl: 'https://x' } });
    expect((await load(JSON.stringify({ llm: 'x' }))).settings).toEqual(DEFAULTS);
  });

  it('works without storage: the defaults, and saving does nothing', async () => {
    const fail = () => {
      throw new Error('blocked');
    };
    const { settings, saveSettings } = await load(undefined, { getItem: fail, setItem: fail, removeItem: fail });
    expect(settings).toEqual(DEFAULTS);
    expect(() => saveSettings()).not.toThrow();
  });
});
