// Client-side UI preferences, persisted to localStorage. Toggled from the Settings
// page. Mostly cosmetic; the `llm` block holds the user's own LLM endpoint (a client
// feature, like metameq — it talks to their endpoint, never to Qiita).
const KEY = 'qiita-web:settings';

/** A user-supplied, OpenAI-compatible chat endpoint (the `/chat/completions` wire
 *  shape — any provider that speaks it: OpenAI, Anthropic's compat endpoint, a local
 *  Ollama/LM Studio, a proxy). Used only to suggest value→vocabulary fixes for
 *  metadata metameq flags as unknown; off by default, and the key lives only in this
 *  browser. */
export type LlmSettings = {
  enabled: boolean;
  /** Base URL including the version segment, e.g. `https://api.openai.com/v1`. */
  baseUrl: string;
  apiKey: string;
  model: string;
};

export type Settings = {
  /** Show a principal idx (`owner_idx` 7) as the name this browser knows for it
   *  (`people.svelte.ts`). */
  namePrincipals: boolean;
  /** Record visited/created studies under "Recent studies". */
  rememberRecents: boolean;
  llm: LlmSettings;
};

const defaults: Settings = {
  namePrincipals: true,
  rememberRecents: true,
  // Default baseUrl + model to be filled in once chosen.
  llm: { enabled: false, baseUrl: '', apiKey: '', model: '' }
};

/** `base` with each field `saved` holds at the same type; anything else (a missing,
 *  renamed or mistyped field, or a saved value that isn't an object) keeps the default. */
function pick<T extends object>(base: T, saved: unknown): T {
  const o = saved && typeof saved === 'object' && !Array.isArray(saved) ? (saved as Record<string, unknown>) : {};
  return Object.fromEntries(Object.entries(base).map(([k, d]) => [k, typeof o[k] === typeof d ? o[k] : d])) as T;
}

function load(): Settings {
  if (typeof localStorage === 'undefined') return { ...defaults, llm: { ...defaults.llm } };
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { ...pick(defaults, saved), llm: pick(defaults.llm, (saved as { llm?: unknown } | null)?.llm) };
  } catch {
    return { ...defaults, llm: { ...defaults.llm } };
  }
}

export const settings = $state<Settings>(load());

/** Persist the current settings. Call after any toggle. */
export function saveSettings(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Storage unavailable or full: the settings last as long as the page.
  }
}
