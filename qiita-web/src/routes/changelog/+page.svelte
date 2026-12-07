<script lang="ts">
  // Not in the navigation: reached by URL.
  import { parseChangelog, type Inline } from '$lib/changelog';
  import Card from '$lib/ui/Card.svelte';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import { changelog, version } from '$lib/version';

  const blocks = parseChangelog(changelog).filter((b) => !(b.kind === 'heading' && b.level === 1));
</script>

<svelte:head><title>Changelog · Qiita</title></svelte:head>

{#snippet text(parts: Inline[])}
  {#each parts as p, i (i)}
    {#if p.kind === 'bold'}<strong class="font-semibold text-gray-900">{p.text}</strong>
    {:else if p.kind === 'code'}<code class="rounded bg-gray-100 px-1 text-[0.9em]">{p.text}</code>
    {:else if p.kind === 'link'}<a href={p.href} class="text-teal-700 underline hover:text-teal-900">{p.text}</a>
    {:else}{p.text}{/if}
  {/each}
{/snippet}

<PageHeading title="Changelog" subtitle="Running {version}" />
<div class="mt-6">
<Card>
  <div class="max-w-3xl space-y-3 p-6 text-sm text-gray-700">
    {#each blocks as b, i (i)}
      {#if b.kind === 'heading' && b.level === 2}
        <h2 class="border-t border-gray-200 pt-6 text-lg font-semibold text-gray-900 first:border-0 first:pt-0">{@render text(b.text)}</h2>
      {:else if b.kind === 'heading'}
        <h3 class="pt-2 font-semibold text-gray-900">{@render text(b.text)}</h3>
      {:else if b.kind === 'para'}
        <p>{@render text(b.text)}</p>
      {:else if b.kind === 'list'}
        <ul class="list-disc space-y-1.5 pl-5">
          {#each b.items as item, j (j)}<li>{@render text(item)}</li>{/each}
        </ul>
      {/if}
    {/each}
  </div>
</Card>
</div>
