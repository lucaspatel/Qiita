import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./environment', () => ({ scopedKey: (k: string) => k }));

import { addRecent, getRecents, removeRecent, type RecentStudy } from './recents';

const KEY = 'qiita_recent_studies';
let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k)
  });
});
afterEach(() => vi.unstubAllGlobals());

const study = (idx: number, lastOpened = idx): RecentStudy => ({ idx, accessible: true, biosampleCount: null, lastOpened });

describe('recent studies', () => {
  it('keeps the newest first, a re-opened study moved to the front, not repeated', () => {
    addRecent(study(1));
    addRecent(study(2));
    addRecent(study(1, 9));
    expect(getRecents().map((r) => [r.idx, r.lastOpened])).toEqual([
      [1, 9],
      [2, 2]
    ]);
  });

  it('keeps at most 30', () => {
    for (let i = 0; i < 35; i++) addRecent(study(i));
    const list = getRecents();
    expect(list).toHaveLength(30);
    expect(list[0].idx).toBe(34);
  });

  it('removes a study', () => {
    addRecent(study(1));
    addRecent(study(2));
    removeRecent(1);
    expect(getRecents().map((r) => r.idx)).toEqual([2]);
  });

  it('reads corrupt or old-format storage as no recents, and adding still works', () => {
    for (const raw of ['{not json', '{"idx":1}', '"text"', 'null', '7']) {
      store.set(KEY, raw);
      expect(getRecents()).toEqual([]);
      addRecent(study(3));
      expect(getRecents().map((r) => r.idx)).toEqual([3]);
    }
  });

  it('drops entries that are not studies', () => {
    store.set(KEY, JSON.stringify([null, 'x', { idx: '4' }, study(5)]));
    expect(getRecents().map((r) => r.idx)).toEqual([5]);
  });

  it('works without storage: nothing recent, and opening a study does not crash', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(getRecents()).toEqual([]);
    const fail = () => {
      throw new Error('quota');
    };
    vi.stubGlobal('localStorage', { getItem: fail, setItem: fail, removeItem: fail });
    expect(getRecents()).toEqual([]);
    expect(() => addRecent(study(1))).not.toThrow();
    expect(() => removeRecent(1)).not.toThrow();
  });
});
