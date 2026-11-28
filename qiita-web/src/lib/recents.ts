// Client-side "recently opened studies" — the API has no list-all-studies
// endpoint, so this is how the landing shows anything at all. Stored in
// localStorage, newest first, capped. Per environment: idxs are not shared.
import { scopedKey } from './environment';

export type RecentStudy = {
  idx: number;
  accessible: boolean;
  biosampleCount: number | null;
  lastOpened: number;
};

const KEY = scopedKey('qiita_recent_studies');
const CAP = 30;

/** The stored list, keeping only entries with a numeric idx; [] when storage is
 *  unavailable or the entry is not a list. */
export function getRecents(): RecentStudy[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x?.idx === 'number') : [];
  } catch {
    return [];
  }
}

function store(list: RecentStudy[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Storage unavailable or full: the list just isn't remembered.
  }
}

export function addRecent(r: RecentStudy): void {
  const list = getRecents().filter((x) => x.idx !== r.idx);
  list.unshift(r);
  store(list.slice(0, CAP));
}

export function removeRecent(idx: number): void {
  store(getRecents().filter((x) => x.idx !== idx));
}
