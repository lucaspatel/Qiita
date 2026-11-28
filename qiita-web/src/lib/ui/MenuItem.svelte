<script lang="ts">
  // One row in a Menu: a link (`href`) or an action (`onclick`). Choosing it closes the menu.
  import type { Snippet } from 'svelte';
  import { getContext } from 'svelte';
  import { cn } from '$lib/utils';

  let {
    href,
    onclick,
    active = false,
    tone = 'default',
    class: className = '',
    children
  }: {
    href?: string;
    onclick?: () => void;
    active?: boolean;
    tone?: 'default' | 'danger';
    class?: string;
    children: Snippet;
  } = $props();
  const close = getContext<(() => void) | undefined>('menu-close');
  const cls = $derived(
    cn(
      'flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-gray-50',
      tone === 'danger' ? 'text-red-700' : active ? 'font-medium text-gray-900' : 'text-gray-700',
      className
    )
  );
</script>

{#if href}
  <a {href} class={cls} onclick={() => close?.()}>{@render children()}</a>
{:else}
  <button type="button" class={cls} onclick={() => { close?.(); onclick?.(); }}>{@render children()}</button>
{/if}
