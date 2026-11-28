<script lang="ts">
  // The hover box over a chart's mark.
  import type { Snippet } from 'svelte';
  import { cn } from '$lib/utils';
  let { mono = false, class: className = '', children }: { mono?: boolean; class?: string; children: Snippet } = $props();
</script>

<div class={cn('rounded bg-white px-2 py-1 text-xs whitespace-nowrap text-gray-700 shadow ring-1 ring-gray-200', mono && 'font-mono', className)}>
  {@render children()}
</div>
