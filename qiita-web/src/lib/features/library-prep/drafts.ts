// In-progress library preps, cached in the browser so a prep survives a refresh
// and several can be worked in parallel. Each draft is one localStorage entry
// `<ns>:<id>` holding { meta, snapshot }: meta is the cheap summary the main-page
// list renders; snapshot is the full wizard state. A prep is scratch until it is
// submitted — on submit the draft is deleted (the server's run/pool become the
// truth, and are content-addressed, so a stale resumed draft re-submits to the
// same entities).

import { scopedKey } from '$lib/environment';

const NS = scopedKey('qiita-web:library-prep:draft');
const keyOf = (id: string) => `${NS}:${id}`;

export type DraftMeta = {
  id: string;
  protocol: string;
  label: string;
  step: number;
  updatedAt: number;
};
type Stored = { meta: DraftMeta; snapshot: unknown };

export function newDraftId(): string {
  return crypto?.randomUUID?.() ?? `d${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
}

/** Every stored draft's summary, newest first. An unreadable entry is skipped, not
 *  allowed to hide the others. */
export function listDrafts(): DraftMeta[] {
  const out: DraftMeta[] = [];
  let keys: string[];
  try {
    keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '');
  } catch {
    return []; // Storage unavailable: no drafts to list.
  }
  for (const k of keys) {
    if (!k.startsWith(`${NS}:`)) continue;
    try {
      const v = JSON.parse(localStorage.getItem(k) ?? 'null') as Stored | null;
      if (typeof v?.meta?.id === 'string') out.push({ ...v.meta, updatedAt: Number(v.meta.updatedAt) || 0 });
    } catch {
      // Not JSON: skip it.
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** The full wizard snapshot for a draft, or null if it's gone/unreadable. */
export function loadDraft(id: string): unknown | null {
  try {
    const v = JSON.parse(localStorage.getItem(keyOf(id)) ?? 'null') as Stored | null;
    return v?.snapshot ?? null;
  } catch {
    return null;
  }
}

export function saveDraft(meta: DraftMeta, snapshot: unknown): void {
  try {
    localStorage.setItem(keyOf(meta.id), JSON.stringify({ meta, snapshot }));
  } catch {
    // Storage unavailable or full: the prep just won't survive a refresh.
  }
}

export function deleteDraft(id: string): void {
  try {
    localStorage.removeItem(keyOf(id));
  } catch {
    // ignore
  }
}
