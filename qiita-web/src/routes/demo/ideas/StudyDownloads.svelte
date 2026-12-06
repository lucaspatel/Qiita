<script lang="ts">
  // Downloads: each thing a study's samples have been turned into, how many samples
  // it covers, and the one way to get it. Pick one to see who is left out, and why.
  import Badge from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import CopyButton from '$lib/ui/CopyButton.svelte';
  import { cn } from '$lib/utils';
  import BackendTag from './BackendTag.svelte';
  import IdeaHead from './IdeaHead.svelte';
  import { PRODUCTS, SAMPLE_COUNT, STUDY } from './studyideas.data';

  let open = $state(PRODUCTS[0].id);
  const sel = $derived(PRODUCTS.find((p) => p.id === open)!);
  const left = $derived(sel.missing.reduce((n, m) => n + m.ids.length, 0));
  const idList = (ids: string[]) => (ids.length > 6 ? `${ids.slice(0, 5).join(', ')} +${ids.length - 5}` : ids.join(', '));
</script>

<IdeaHead title="What can I download?" feeds="GET /study/{'{s}'}/sequenced-pool · pool …/alignment · /processing · POST /feature-table" />

<p class="mb-3 text-sm text-gray-700"><span class="font-semibold text-gray-900">{STUDY.name}</span> · {SAMPLE_COUNT} samples</p>

<Card bodyClass="">
  <ul class="divide-y divide-gray-100">
    {#each PRODUCTS as p (p.id)}
      <li class={cn('relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_10rem_10rem] sm:px-6', open === p.id && 'bg-teal-50/60')}>
        <button type="button" onclick={() => (open = p.id)} aria-pressed={open === p.id} class="min-w-0 text-left after:absolute after:inset-0">
          <span class="block text-sm font-medium text-gray-900">{p.name}</span>
          <span class="block truncate text-xs text-gray-500">{p.detail}</span>
        </button>
        <span class="order-3 col-span-2 flex items-center gap-2 sm:order-2 sm:col-span-1 sm:block">
          <span class="order-2 shrink-0 text-right text-xs text-gray-600 tabular-nums sm:block"><span class="font-semibold text-gray-900">{p.done}</span> / {SAMPLE_COUNT}</span>
          <span class="block h-1.5 flex-1 overflow-hidden rounded-full bg-gray-200 sm:mt-1"><span class="block h-full rounded-full bg-teal-600" style="width:{(p.done / SAMPLE_COUNT) * 100}%"></span></span>
        </span>
        <span class="relative order-2 flex shrink-0 items-center justify-end gap-2 sm:order-3">
          {#if p.state === 'running'}<Badge tone="sky">Running</Badge>{/if}
          {#if p.get === 'tsv'}<Button size="xs">TSV</Button>
          {:else if p.get === 'cli'}<CopyButton text={p.cli ?? ''} label="Copy command" />
          {:else}<BackendTag note="No reads export a user can call" /><Button size="xs" disabled>FASTQ</Button>{/if}
        </span>
      </li>
    {/each}
  </ul>
</Card>

<h3 class="mt-6 mb-2 text-sm font-semibold text-gray-900">Not in {sel.name.toLowerCase()} · {sel.detail} <span class="font-normal text-gray-500">({left})</span></h3>
<Card bodyClass="">
  <ul class="divide-y divide-gray-100">
    {#each sel.missing as m (m.why)}
      <li class="flex items-start gap-3 px-4 py-2.5 sm:px-6">
        <span class="w-6 shrink-0 text-right text-sm font-semibold text-gray-900 tabular-nums">{m.ids.length}</span>
        <div class="min-w-0 flex-1">
          <p class="text-sm text-gray-800">{m.why}</p>
          <p class="truncate font-mono text-[11px] text-gray-500">{idList(m.ids)}</p>
        </div>
      </li>
    {/each}
  </ul>
</Card>
