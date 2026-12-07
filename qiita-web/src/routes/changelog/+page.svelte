<script lang="ts">
  // Not in the navigation: reached by URL. A version after the one running is unreleased, in gray.
  import { isAfter, releases, type Inline } from '$lib/changelog';
  import Card from '$lib/ui/Card.svelte';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import { changelog, running, version } from '$lib/release';

  const list = releases(changelog).map((r) => ({ ...r, unreleased: isAfter(r.version, version) }));
</script>

<svelte:head><title>Changelog · Qiita</title></svelte:head>

{#snippet text(parts: Inline[])}
  {#each parts as p, i (i)}
    {#if p.kind === 'bold'}<strong class="font-semibold">{p.text}</strong>
    {:else if p.kind === 'code'}<code class="rounded bg-gray-50 px-1 text-[0.9em]">{p.text}</code>
    {:else if p.kind === 'link'}<a href={p.href} class="underline">{p.text}</a>
    {:else}{p.text}{/if}
  {/each}
{/snippet}

<PageHeading title="Changelog" subtitle={running()} />
<div class="mt-6">
  <Card>
    <div class="max-w-3xl divide-y divide-gray-200 px-6 text-sm">
      {#each list as r (r.version)}
        <section class="space-y-3 py-6 {r.unreleased ? 'text-gray-500' : 'text-gray-700'}">
          <h2 class="text-lg font-semibold {r.unreleased ? '' : 'text-gray-900'}">Version {r.version}</h2>
          {#each r.blocks as b, i (i)}
            {#if b.kind === 'heading'}
              <h3 class="pt-2 font-semibold {r.unreleased ? '' : 'text-gray-900'}">{@render text(b.text)}</h3>
            {:else if b.kind === 'para'}
              <p>{@render text(b.text)}</p>
            {:else}
              <ul class="list-disc space-y-1.5 pl-5">
                {#each b.items as item, j (j)}<li>{@render text(item)}</li>{/each}
              </ul>
            {/if}
          {/each}
        </section>
      {/each}
    </div>
  </Card>
</div>
