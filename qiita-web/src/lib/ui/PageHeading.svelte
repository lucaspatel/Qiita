<script lang="ts">
  // A page's title, an optional subtitle and badge ("Mockup"), extra lines under it
  // (`children`), and its actions on the right. A long title wraps in its own column
  // so the actions stay right.
  import type { Snippet } from 'svelte';
  import Badge, { type BadgeTone } from './Badge.svelte';
  let {
    title,
    subtitle = '',
    badge,
    badgeTone = 'amber',
    actions,
    children
  }: { title: string; subtitle?: string; badge?: string; badgeTone?: BadgeTone; actions?: Snippet; children?: Snippet } = $props();
</script>

<div class="mb-6 flex items-start justify-between gap-3">
  <div class="min-w-0 flex-1">
    <div class="flex items-center gap-3">
      <h1 class="text-2xl font-semibold tracking-tight [overflow-wrap:anywhere] text-gray-900">{title}</h1>
      {#if badge}<Badge tone={badgeTone}>{badge}</Badge>{/if}
    </div>
    {#if subtitle}<p class="mt-1 text-sm text-gray-500">{subtitle}</p>{/if}
    {#if children}{@render children()}{/if}
  </div>
  {#if actions}<div class="flex shrink-0 flex-wrap items-center justify-end gap-2">{@render actions()}</div>{/if}
</div>
