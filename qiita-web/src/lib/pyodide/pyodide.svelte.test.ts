// The worker client never leaves a call waiting: an insecure page refuses up front,
// and a worker that dies fails every call in flight.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeWorker {
  static made: FakeWorker[] = [];
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  posted: { type: string; id?: string }[] = [];
  terminated = false;
  constructor() {
    FakeWorker.made.push(this);
  }
  postMessage(m: { type: string; id?: string }) {
    this.posted.push(m);
    if (m.type === 'init') queueMicrotask(() => this.onmessage?.({ data: { type: 'initialized', success: true } } as MessageEvent));
  }
  terminate() {
    this.terminated = true;
  }
}

const TABLE = { samples: ['a', 'b', 'c'], features: ['f'], s: new Int32Array(), f: new Int32Array(), c: new Float64Array() };

async function load() {
  vi.resetModules();
  return (await import('./pyodide.svelte')).pyworker;
}

beforeEach(() => {
  FakeWorker.made = [];
  vi.stubGlobal('Worker', FakeWorker);
});
afterEach(() => vi.unstubAllGlobals());

describe('pyworker', () => {
  it('refuses on an insecure page, saying why, without starting a worker', async () => {
    vi.stubGlobal('isSecureContext', false);
    const py = await load();
    await expect(py.pcoa(TABLE)).rejects.toThrow(/secure page.*npm run dev:https/);
    expect(FakeWorker.made).toHaveLength(0);
    expect(py.loadState).toBe('error');
  });

  it('fails a PCoA in flight when the worker dies, and boots a new one next time', async () => {
    vi.stubGlobal('isSecureContext', true);
    const py = await load();
    const call = py.pcoa(TABLE);
    await vi.waitFor(() => expect(FakeWorker.made[0].posted.some((m) => m.type === 'pcoa')).toBe(true));
    const [w] = FakeWorker.made;
    w.onerror?.({ message: 'out of memory' } as ErrorEvent);
    await expect(call).rejects.toThrow('Worker error: out of memory');
    expect(w.terminated).toBe(true);

    void py.pcoa(TABLE).catch(() => {});
    await vi.waitFor(() => expect(FakeWorker.made).toHaveLength(2));
  });
});
