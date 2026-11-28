import { afterEach, describe, expect, it, vi } from 'vitest';

type Env = typeof import('./environment');

// The module reads the build's environments and the saved choice once, at load.
async function load(envs: { name: string; origin: string }[], saved: string | null = null, fallback = 'prod'): Promise<Env> {
  const store = new Map<string, string>(saved === null ? [] : [['qiita-web:env', saved]]);
  vi.stubGlobal('__QIITA_DEV_ENVS__', envs);
  vi.stubGlobal('__QIITA_DEV_DEFAULT_ENV__', fallback);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k)
  });
  vi.stubGlobal('location', { host: 'qiita.example.org', reload: vi.fn() });
  vi.resetModules();
  return import('./environment');
}

const DEV = { name: 'dev', origin: 'http://localhost:18080' };
const PROD = { name: 'prod', origin: 'https://qiita.example.org' };

afterEach(() => vi.unstubAllGlobals());

describe('a production build', () => {
  it('has no environment, talks to its own origin, and is never flagged', async () => {
    const env = await load([]);
    expect(env.current).toBeNull();
    expect(env.switchable).toBe(false);
    expect(env.apiBase).toBe('/api/v1');
    expect(env.isProduction()).toBe(true);
    expect(env.environmentLabel()).toBe('qiita.example.org');
    expect(env.scopedKey('k')).toBe('k');
  });
});

describe('a dev build', () => {
  it('starts on the saved environment, proxied under its name', async () => {
    const env = await load([DEV, PROD], 'dev');
    expect(env.current).toEqual(DEV);
    expect(env.apiBase).toBe('/_env/dev/api/v1');
    expect(env.cpOrigin).toBe(DEV.origin);
    expect(env.isProduction()).toBe(false);
    expect(env.environmentLabel()).toBe('dev');
    expect(env.scopedKey('k')).toBe('k:dev');
  });

  it('falls back to the default, then the first, when the saved one is gone', async () => {
    expect((await load([DEV, PROD], 'gone')).current).toEqual(PROD);
    expect((await load([DEV, PROD], 'gone', 'also-gone')).current).toEqual(DEV);
  });

  it('switches by saving the choice and reloading, and ignores an unknown or current name', async () => {
    const env = await load([DEV, PROD], 'dev');
    env.switchTo('nope');
    env.switchTo('dev');
    expect(location.reload).not.toHaveBeenCalled();
    env.switchTo('prod');
    expect(localStorage.getItem('qiita-web:env')).toBe('prod');
    expect(location.reload).toHaveBeenCalledOnce();
  });
});

describe('the CLI token route', () => {
  it('hands back the stored token, or why there is none', async () => {
    const env = await load([DEV]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ token: 't' }))));
    expect(await env.fetchCliToken('dev')).toEqual({ ok: true, token: 't' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ detail: 'no token' }), { status: 404 })));
    expect(await env.fetchCliToken('dev')).toEqual({ ok: false, detail: 'no token' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('oops', { status: 500 })));
    expect(await env.fetchCliToken('dev')).toEqual({ ok: false, detail: 'HTTP 500' });
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('down'))));
    expect(await env.fetchCliToken('dev')).toEqual({ ok: false, detail: 'Error: down' });
  });

  it('says whether a token exists, and no when the route fails', async () => {
    const env = await load([DEV]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ exists: true }))));
    expect(await env.cliTokenExists('dev')).toBe(true);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 500 })));
    expect(await env.cliTokenExists('dev')).toBe(false);
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('down'))));
    expect(await env.cliTokenExists('dev')).toBe(false);
  });
});
