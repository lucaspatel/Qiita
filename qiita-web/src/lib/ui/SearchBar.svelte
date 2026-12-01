<script lang="ts">
  // The top bar's search: ⌘K (Ctrl+K) focuses it, results drop down under it, grouped
  // (see `$lib/search` for what is found), and the arrow keys and Enter open one.
  import { goto } from '$app/navigation';
  import { GROUPS, search, type Hit, type Page } from '$lib/search';
  import Icon from './Icon.svelte';

  let { pages }: { pages: Page[] } = $props();

  const DEBOUNCE_MS = 200;
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

  let input = $state<HTMLInputElement>();
  let query = $state('');
  let open = $state(false);
  let loading = $state(false);
  let hits = $state<Hit[]>([]);
  let active = $state(0);
  let seq = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const grouped = $derived(GROUPS.map((g) => ({ group: g, hits: hits.filter((h) => h.group === g) })).filter((g) => g.hits.length));
  // Hits in display order, so the arrow keys follow what is on screen.
  const ordered = $derived(grouped.flatMap((g) => g.hits));

  function run(q: string) {
    clearTimeout(timer);
    const mine = ++seq;
    if (!q.trim()) {
      hits = [];
      loading = false;
      return;
    }
    loading = true;
    timer = setTimeout(async () => {
      const found = await search(q, pages).catch(() => [] as Hit[]);
      if (mine !== seq) return;
      hits = found;
      active = 0;
      loading = false;
    }, DEBOUNCE_MS);
  }

  function choose(h: Hit | undefined) {
    if (!h) return;
    open = false;
    query = '';
    hits = [];
    input?.blur();
    goto(h.href);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!ordered.length) return;
      active = (active + (e.key === 'ArrowDown' ? 1 : ordered.length - 1)) % ordered.length;
      document.getElementById(`search-hit-${active}`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(ordered[active]);
    } else if (e.key === 'Escape') {
      open = false;
      input?.blur();
    }
  }
</script>

<svelte:window
  onkeydown={(e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      input?.focus();
      input?.select();
    }
  }}
/>

<div class="relative w-full max-w-lg">
  <div class="grid grid-cols-1">
    <input
      bind:this={input}
      bind:value={query}
      type="search"
      role="combobox"
      aria-expanded={open}
      aria-controls="search-results"
      aria-activedescendant={open && ordered.length ? `search-hit-${active}` : undefined}
      aria-label="Search"
      autocomplete="off"
      spellcheck="false"
      placeholder="Search studies, samples, runs, jobs…"
      class="col-start-1 row-start-1 block h-9 w-full rounded-md bg-gray-50 pr-14 pl-9 text-sm text-gray-900 outline-1 -outline-offset-1 outline-gray-200 placeholder:text-gray-400 focus:bg-white focus:outline-2 focus:-outline-offset-2 focus:outline-teal-600 [&::-webkit-search-cancel-button]:hidden"
      oninput={() => {
        open = true;
        run(query);
      }}
      onfocus={() => (open = true)}
      onblur={() => setTimeout(() => (open = false), 120)}
      {onkeydown}
    />
    <Icon name="search" class="pointer-events-none col-start-1 row-start-1 ml-3 size-4 self-center text-gray-400" />
    <kbd
      class="pointer-events-none col-start-1 row-start-1 mr-2 self-center justify-self-end rounded border border-gray-200 px-1.5 font-sans text-[11px] text-gray-600"
      >{mac ? '⌘' : 'Ctrl '}K</kbd
    >
  </div>

  {#if open && query.trim()}
    <div
      id="search-results"
      role="listbox"
      class="absolute inset-x-0 top-full z-50 mt-1 max-h-96 overflow-y-auto rounded-lg bg-white pb-1 shadow-lg ring-1 ring-black/5 sm:min-w-[28rem]"
    >
      {#if loading && !ordered.length}
        <p class="px-4 py-3 text-sm text-gray-500">Searching…</p>
      {:else if !ordered.length}
        <p class="px-4 py-3 text-sm text-gray-500">No results for “{query.trim()}”.</p>
      {:else}
        {#each grouped as g (g.group)}
          <div class="bg-gray-50 px-4 py-1.5 text-xs font-semibold text-gray-700">{g.group}</div>
          {#each g.hits as h (h.href + h.label)}
            {@const i = ordered.indexOf(h)}
            <!-- svelte-ignore a11y_click_events_have_key_events (the input owns the keys) -->
            <div
              id="search-hit-{i}"
              role="option"
              tabindex="-1"
              aria-selected={i === active}
              class="flex cursor-default items-baseline gap-3 px-4 py-2 text-sm select-none {i === active ? 'bg-teal-600 text-white' : 'text-gray-800'}"
              onmousemove={() => (active = i)}
              onmousedown={(e) => e.preventDefault()}
              onclick={() => choose(h)}
            >
              <span class="min-w-0 flex-1 truncate">{h.label}</span>
              {#if h.detail}<span class="shrink-0 text-xs {i === active ? 'text-teal-100' : 'text-gray-400'}">{h.detail}</span>{/if}
            </div>
          {/each}
        {/each}
      {/if}
    </div>
  {/if}
</div>
