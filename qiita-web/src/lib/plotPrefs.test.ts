import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearPlotPrefs, loadPlotPrefs, savePlotPrefs } from './plotPrefs';

const KEY = 'qiita-web:plot-prefs:7:amplicon';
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

describe('plot preferences', () => {
  it('merges each change into what was saved, per study and protocol', () => {
    savePlotPrefs(7, 'amplicon', { colorVar: 'body_site', pcoaDepth: 1000 });
    savePlotPrefs(7, 'amplicon', { shapeVar: 'host', pcoaDepth: null });
    expect(loadPlotPrefs(7, 'amplicon')).toEqual({ colorVar: 'body_site', shapeVar: 'host', pcoaDepth: null });
    expect(loadPlotPrefs(7, 'shotgun')).toEqual({});
  });

  it('keeps only well-formed values from an old or hand-edited entry', () => {
    store.set(
      KEY,
      JSON.stringify({ colorVar: 3, shapeVar: 'host', continuous: 'yes', pcoaDepth: 0, asvDepth: 2.5, xLog: true, yLog: 'no', extra: 1 })
    );
    expect(loadPlotPrefs(7, 'amplicon')).toEqual({ shapeVar: 'host', xLog: true });
  });

  it('reads a corrupt entry as no preferences, and clears it', () => {
    for (const raw of ['{not json', '[1,2]', 'null', '"text"']) {
      store.set(KEY, raw);
      expect(loadPlotPrefs(7, 'amplicon')).toEqual({});
      expect(store.has(KEY)).toBe(false);
    }
  });

  it('saving over a corrupt entry starts from nothing', () => {
    store.set(KEY, '{not json');
    savePlotPrefs(7, 'amplicon', { continuous: true });
    expect(loadPlotPrefs(7, 'amplicon')).toEqual({ continuous: true });
  });

  it('clears the saved preferences', () => {
    savePlotPrefs(7, 'amplicon', { colorVar: 'x' });
    clearPlotPrefs(7, 'amplicon');
    expect(loadPlotPrefs(7, 'amplicon')).toEqual({});
  });

  it('works without storage', () => {
    const fail = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', { getItem: fail, setItem: fail, removeItem: fail });
    expect(loadPlotPrefs(7, 'amplicon')).toEqual({});
    expect(() => savePlotPrefs(7, 'amplicon', { colorVar: 'x' })).not.toThrow();
    expect(() => clearPlotPrefs(7, 'amplicon')).not.toThrow();
  });
});
