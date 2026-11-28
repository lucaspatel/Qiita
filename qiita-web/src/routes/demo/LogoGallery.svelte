<script lang="ts">
  // The Qiita logo in each form it is used in.
  import Logo from '$lib/ui/logo/Logo.svelte';
</script>

{#snippet section(title: string, note: string)}
  <div class="mb-3">
    <h3 class="text-sm font-semibold text-gray-900">{title}</h3>
    <p class="text-sm text-gray-500">{note}</p>
  </div>
{/snippet}

<div class="space-y-10">
  <section>
    {@render section('Wordmark', 'The default wherever there is room.')}
    <div class="grid overflow-hidden rounded-lg ring-1 ring-gray-200 md:grid-cols-2">
      <div class="flex h-60 items-center justify-center bg-teal-800"><Logo variant="wordmark" theme="dark" height={120} /></div>
      <div class="flex h-60 items-center justify-center bg-white"><Logo variant="wordmark" theme="light" height={120} /></div>
    </div>
  </section>

  <section>
    {@render section('With MIINT', 'For a title slide, a poster, or anywhere the full name matters.')}
    <div class="grid overflow-hidden rounded-lg ring-1 ring-gray-200 md:grid-cols-2">
      <div class="flex h-64 items-center justify-center bg-teal-800"><Logo variant="descriptor" theme="dark" height={140} /></div>
      <div class="flex h-64 items-center justify-center bg-white"><Logo variant="descriptor" theme="light" height={140} /></div>
    </div>
  </section>

  <section>
    {@render section('Q', 'The Q alone, wherever space is tight.')}
    <div class="flex flex-wrap items-end gap-6 rounded-lg bg-white p-6 ring-1 ring-gray-200">
      {#each [128, 64, 40, 24] as h (h)}
        <div class="flex items-end gap-3 rounded bg-teal-800 p-3"><Logo variant="q" theme="dark" height={h} /></div>
      {/each}
      {#each [128, 64, 40, 24] as h (h)}<Logo variant="q" theme="light" height={h} />{/each}
    </div>
  </section>

  <section>
    {@render section('Square', 'Avatars and app icons: GitHub org, Slack, the home-screen icon.')}
    <div class="flex flex-wrap items-end gap-6 rounded-lg bg-gray-100 p-6">
      <Logo variant="q" theme="dark" tile height={160} />
      <Logo variant="q" theme="light" tile height={160} />
      <span class="overflow-hidden rounded-full"><Logo variant="q" theme="dark" tile height={96} /></span>
      <span class="overflow-hidden rounded-full ring-1 ring-gray-200"><Logo variant="q" theme="light" tile height={96} /></span>
      <Logo variant="q" theme="dark" tile height={64} />
      <Logo variant="q" theme="dark" tile height={40} />
    </div>
  </section>

  <section>
    {@render section('Favicon', 'In the browser tab at 16 and 32 pixels.')}
    <div class="flex flex-wrap items-center gap-8 rounded-lg bg-white p-6 ring-1 ring-gray-200">
      {#each [48, 32, 16] as h (h)}<Logo variant="q" theme="dark" tile height={h} />{/each}
      {#each [48, 32, 16] as h (h)}<Logo variant="q" theme="light" height={h} />{/each}
      <div class="flex w-72 flex-col overflow-hidden rounded-lg ring-1 ring-gray-300">
        <div class="flex items-end gap-1 bg-gray-200 px-2 pt-2">
          <div class="flex w-48 items-center gap-2 rounded-t-lg bg-white px-3 py-1.5 text-xs text-gray-800">
            <Logo variant="q" theme="dark" tile height={16} /><span class="truncate">Studies · Qiita</span>
          </div>
          <div class="flex w-20 items-center gap-2 px-2 py-1.5 text-xs text-gray-600">
            <span class="size-4 rounded-sm bg-gray-400"></span><span class="truncate">Inbox</span>
          </div>
        </div>
        <div class="h-8 bg-white"></div>
      </div>
      <div class="flex w-72 flex-col overflow-hidden rounded-lg bg-gray-800 ring-1 ring-gray-700">
        <div class="flex items-end gap-1 bg-gray-900 px-2 pt-2">
          <div class="flex w-48 items-center gap-2 rounded-t-lg bg-gray-800 px-3 py-1.5 text-xs text-gray-100">
            <Logo variant="q" theme="dark" tile height={16} /><span class="truncate">Studies · Qiita</span>
          </div>
        </div>
        <div class="h-8"></div>
      </div>
    </div>
  </section>

  <section>
    {@render section('In the app', 'The sidebar, and the mobile header where the Q stands alone.')}
    <div class="flex flex-wrap items-start gap-6">
      <div class="flex h-16 w-64 items-center rounded-lg bg-teal-800 px-6"><Logo variant="wordmark" theme="dark" height={36} /></div>
      <div class="flex h-16 w-80 items-center gap-3 rounded-lg bg-white px-4 ring-1 ring-gray-200">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" class="size-6 text-gray-600"><path d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" stroke-linecap="round" /></svg>
        <Logo variant="q" theme="light" height={32} />
      </div>
      <div class="flex h-64 w-16 flex-col items-center rounded-lg bg-teal-800 py-4"><Logo variant="q" theme="dark" height={32} /></div>
    </div>
  </section>

  <section>
    {@render section('Plain leaf', 'The earlier smooth leaf, kept for reference.')}
    <div class="grid overflow-hidden rounded-lg ring-1 ring-gray-200 md:grid-cols-2">
      <div class="flex h-60 items-center justify-center bg-teal-800"><Logo leaf="leaf" variant="wordmark" theme="dark" height={120} /></div>
      <div class="flex h-60 items-center justify-center bg-white"><Logo leaf="leaf" variant="wordmark" theme="light" height={120} /></div>
    </div>
  </section>

  <section>
    {@render section('One colour', 'For print, stamps, embroidery: anywhere only one ink is available.')}
    <div class="grid overflow-hidden rounded-lg ring-1 ring-gray-200 md:grid-cols-2">
      <div class="flex h-48 items-center justify-center gap-10 bg-teal-800">
        <Logo variant="wordmark" theme="dark" mono height={80} /><Logo variant="q" theme="dark" mono height={80} />
      </div>
      <div class="flex h-48 items-center justify-center gap-10 bg-white">
        <Logo variant="wordmark" theme="light" mono height={80} /><Logo variant="q" theme="light" mono height={80} />
      </div>
    </div>
  </section>
</div>
