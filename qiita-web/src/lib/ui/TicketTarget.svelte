<script lang="ts">
  // A ticket's target: its idxs until the name resolves, then the name over them.
  // The swap is one group sinking out and the new one rising in, inside a box
  // of fixed height, so nothing around it moves. Names land in batches
  // (`ticketTargets`); a batch that was quick lands without animating.
  import { cubicIn, cubicOut } from 'svelte/easing';
  import { fly } from 'svelte/transition';
  import type { ScopeTarget } from '$lib/api';
  import { scopeLabel } from '$lib/tickets';
  import { ticketTargets } from '$lib/ticketTargets.svelte';
  import TextLink from './TextLink.svelte';

  /** `extra`: a public handle to show beside the idxs (e.g. an ENA accession). */
  let { target, extra = null }: { target: ScopeTarget; extra?: string | null } = $props();

  const n = $derived(ticketTargets.name(target));
  const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const still = () => reduced || !ticketTargets.animate;
  const OUT = 140;
</script>

<span class="grid h-9 overflow-hidden">
  {#if n}
    <span class="min-w-0 [grid-area:1/1]" in:fly={{ y: 6, duration: still() ? 0 : 200, delay: still() ? 0 : OUT, easing: cubicOut }}>
      <span class="block h-5 max-w-[20rem] truncate" title={n.label}>
        {#if n.href}<TextLink href={n.href} class="inline">{n.label}</TextLink>{:else}{n.label}{/if}
      </span>
      <span class="block h-4 truncate text-xs text-gray-500">{[extra, scopeLabel(target)].filter(Boolean).join(' · ')}</span>
    </span>
  {:else}
    <span class="min-w-0 [grid-area:1/1]" out:fly={{ y: 6, duration: still() ? 0 : OUT, easing: cubicIn }}>
      <span class="block h-5 truncate">{scopeLabel(target)}</span>
      {#if extra}<span class="block h-4 truncate text-xs text-gray-500">{extra}</span>{/if}
    </span>
  {/if}
</span>
