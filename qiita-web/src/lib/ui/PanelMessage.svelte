<script lang="ts" module>
  /** The one way a failed API read is worded. */
  export const errorText = (res: { status: number; detail: string }) => `HTTP ${res.status} — ${res.detail}`;
</script>

<script lang="ts">
  // A centered line standing in for a panel's content: nothing to show yet, or the read
  // failed (`error`, with a Retry when `retry` is given).
  import type { Snippet } from 'svelte';
  import { cn } from '$lib/utils';
  import Button from './Button.svelte';

  let {
    tone = 'muted',
    error,
    retry,
    class: className = '',
    children
  }: {
    tone?: 'muted' | 'error';
    error?: { status: number; detail: string };
    retry?: () => void;
    class?: string;
    children?: Snippet;
  } = $props();
  const isError = $derived(tone === 'error' || !!error);
</script>

<div class={cn('flex flex-col items-center gap-3 px-4 py-8 text-center text-sm', isError ? 'text-red-700' : 'text-gray-500', className)} role={isError ? 'alert' : undefined}>
  <p>{#if children}{@render children()}{/if}{#if children && error}:{/if} {#if error}{errorText(error)}{/if}</p>
  {#if retry}<Button size="xs" onclick={retry}>Retry</Button>{/if}
</div>
