<script lang="ts">
  // One row of a DescList. In `rows` layout the label column is `labelWidth` wide.
  import type { Snippet } from 'svelte';
  import { getContext } from 'svelte';
  import { cn } from '$lib/utils';
  let {
    label,
    labelWidth = 'sm:w-40',
    mono = false,
    title,
    children
  }: { label: string; labelWidth?: string; mono?: boolean; title?: string; children: Snippet } = $props();
  const layout = getContext<(() => 'rows' | 'grid') | undefined>('desc-layout');
  const rows = $derived((layout?.() ?? 'rows') === 'rows');
</script>

<div class={rows ? 'flex flex-col gap-1 py-2 sm:flex-row sm:gap-4' : 'contents'}>
  <dt {title} class={cn('shrink-0 text-gray-500', rows && labelWidth)}>{label}</dt>
  <dd class={cn('min-w-0 text-gray-900', mono && 'font-mono text-xs break-all')}>{@render children()}</dd>
</div>
