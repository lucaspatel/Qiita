<script lang="ts">
  // A notice: a boxed message, or a `banner` running across the top edge of a card.
  import type { Snippet } from 'svelte';
  import { cn } from '$lib/utils';
  import Button from './Button.svelte';

  type Tone = 'neutral' | 'info' | 'warn' | 'error' | 'success';
  let {
    tone = 'info',
    variant = 'box',
    title,
    onretry,
    actions,
    class: className = '',
    children
  }: {
    tone?: Tone;
    variant?: 'box' | 'banner';
    title?: string;
    onretry?: () => void;
    actions?: Snippet;
    class?: string;
    children?: Snippet;
  } = $props();

  const TONE: Record<Tone, string> = {
    neutral: 'bg-gray-50 text-gray-700 ring-gray-500/20',
    info: 'bg-sky-50 text-sky-800 ring-sky-600/20',
    warn: 'bg-amber-50 text-amber-800 ring-amber-600/20',
    error: 'bg-red-50 text-red-800 ring-red-600/20',
    success: 'bg-green-50 text-green-800 ring-green-600/20'
  };
</script>

<div
  role={tone === 'error' || tone === 'warn' ? 'alert' : 'status'}
  class={cn(
    'flex flex-wrap items-start gap-x-3 gap-y-1 text-sm',
    variant === 'box' ? 'rounded-md px-3 py-2 ring-1 ring-inset' : 'border-b border-current/10 px-4 py-2 sm:px-6',
    TONE[tone],
    className
  )}
>
  <div class="min-w-0 flex-1">
    {#if title}<p class="font-semibold">{title}</p>{/if}
    {#if children}<div>{@render children()}</div>{/if}
  </div>
  {#if onretry || actions}
    <div class="flex shrink-0 items-center gap-2">
      {#if actions}{@render actions()}{/if}
      {#if onretry}<Button size="xs" onclick={onretry}>Retry</Button>{/if}
    </div>
  {/if}
</div>
