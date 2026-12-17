<script lang="ts">
  // The Load-a-run modal before and after its redesign, side by side, each in its own
  // frame (so each has its own mocked server) and started on the same scenario.
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { ALL, GROUPS } from '../scenarios';

  const VIEWS = { both: 'Side by side', before: 'Before', after: 'After' } as const;
  type View = keyof typeof VIEWS;
  let s = $state(page.url.searchParams.get('s') ?? 'v1');
  let view = $state<View>((page.url.searchParams.get('view') as View) ?? 'both');
  let nonce = $state(0);
  const label = $derived(ALL.find((x) => x.id === s)?.label ?? s);

  function pick(id: string) {
    s = id;
    nonce++;
    goto(`?s=${id}&view=${view}`, { replaceState: true, keepFocus: true, noScroll: true });
  }
  const src = (path: string) => `${path}?frame=1&s=${s}&n=${nonce}`;
</script>

<div class="fixed inset-0 z-[60] flex bg-gray-100 text-xs">
  <aside class="w-60 shrink-0 overflow-y-auto border-r border-gray-300 bg-white px-3 py-2">
    <p class="mb-2 text-sm font-semibold text-gray-900">Load a run: before / after</p>
    {#each GROUPS as [group, list] (group)}
      <p class="mt-3 mb-1 font-semibold text-gray-500 uppercase">{group}</p>
      <div class="flex flex-wrap gap-1">
        {#each list as x (x.id)}
          <button class="rounded px-2 py-0.5 {s === x.id ? 'bg-teal-700 text-white' : 'bg-gray-100 text-gray-800 hover:bg-gray-200'}" onclick={() => pick(x.id)}
            >{x.label}</button
          >
        {/each}
      </div>
    {/each}
  </aside>
  <main class="flex min-w-0 flex-1 flex-col">
    <div class="flex items-center gap-3 border-b border-gray-300 bg-white px-3 py-2">
      <span class="text-sm font-medium text-gray-900">{label}</span>
      <button class="rounded border border-gray-300 px-2 py-0.5 hover:bg-gray-50" onclick={() => nonce++}>Replay</button>
      <div class="ml-auto flex gap-1">
        {#each Object.entries(VIEWS) as [v, l] (v)}
          <button
            class="rounded px-2 py-0.5 {view === v ? 'bg-gray-800 text-white' : 'bg-gray-100 hover:bg-gray-200'}"
            onclick={() => {
              view = v as View;
              goto(`?s=${s}&view=${v}`, { replaceState: true, keepFocus: true, noScroll: true });
            }}>{l}</button
          >
        {/each}
      </div>
    </div>
    <div class="flex min-h-0 flex-1 gap-px bg-gray-300">
      {#each [['before', '/demo/load-run'], ['after', '/demo/load-run/next']] as [side, path] (side)}
        {#if view === 'both' || view === side}
          <section class="flex min-w-0 flex-1 flex-col bg-white">
            <p class="px-3 py-1 font-semibold text-gray-500 uppercase">{side} <a class="font-normal text-teal-700 normal-case" href="{path}?s={s}">open ↗</a></p>
            {#key `${s}${nonce}`}<iframe title={side} src={src(path)} class="min-h-0 w-full flex-1"></iframe>{/key}
          </section>
        {/if}
      {/each}
    </div>
  </main>
</div>
