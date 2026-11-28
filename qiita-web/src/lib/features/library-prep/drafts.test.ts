import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/environment', () => ({ scopedKey: (k: string) => k }));

import { deleteDraft, listDrafts, loadDraft, newDraftId, saveDraft, type DraftMeta } from './drafts';

const NS = 'qiita-web:library-prep:draft';
let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    get length() {
      return store.size;
    },
    key: (i: number) => [...store.keys()][i] ?? null,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k)
  });
});
afterEach(() => vi.unstubAllGlobals());

const meta = (id: string, updatedAt: number): DraftMeta => ({ id, protocol: 'amplicon', label: id, step: 1, updatedAt });

describe('library-prep drafts', () => {
  it('saves a draft and loads its snapshot back', () => {
    saveDraft(meta('a', 1), { plates: [1, 2] });
    expect(loadDraft('a')).toEqual({ plates: [1, 2] });
    expect(loadDraft('missing')).toBeNull();
  });

  it('lists drafts newest first, ignoring other keys', () => {
    saveDraft(meta('old', 1), {});
    saveDraft(meta('new', 5), {});
    store.set('something-else', '{"meta":{"id":"x"}}');
    expect(listDrafts().map((d) => d.id)).toEqual(['new', 'old']);
  });

  it('deletes a draft', () => {
    saveDraft(meta('a', 1), {});
    deleteDraft('a');
    expect(listDrafts()).toEqual([]);
  });

  it('a corrupt entry is skipped, not allowed to hide the other drafts', () => {
    saveDraft(meta('good', 2), {});
    store.set(`${NS}:bad`, '{not json');
    store.set(`${NS}:old-format`, '"just a string"');
    store.set(`${NS}:no-id`, '{"meta":{"label":"x"},"snapshot":{}}');
    saveDraft(meta('also-good', 1), {});
    expect(listDrafts().map((d) => d.id)).toEqual(['good', 'also-good']);
    expect(loadDraft('bad')).toBeNull();
  });

  it('a draft with no time saved sorts last instead of scrambling the list', () => {
    saveDraft(meta('b', 3), {});
    store.set(`${NS}:undated`, JSON.stringify({ meta: { id: 'undated', protocol: 'amplicon', label: '', step: 0 }, snapshot: {} }));
    saveDraft(meta('a', 7), {});
    expect(listDrafts().map((d) => d.id)).toEqual(['a', 'b', 'undated']);
  });

  it('works without storage: nothing listed, saving and deleting do nothing', () => {
    const fail = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', { get length(): number { return fail(); }, key: fail, getItem: fail, setItem: fail, removeItem: fail });
    expect(listDrafts()).toEqual([]);
    expect(loadDraft('a')).toBeNull();
    expect(() => saveDraft(meta('a', 1), {})).not.toThrow();
    expect(() => deleteDraft('a')).not.toThrow();
  });

  it('mints a different id each time', () => {
    expect(newDraftId()).not.toBe(newDraftId());
  });
});
