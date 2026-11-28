<script lang="ts">
  // Label–value rows (a description list). `grid` lines the labels up in a column;
  // `rows` stacks them with dividers, as in a Card.
  import type { Snippet } from 'svelte';
  import { setContext } from 'svelte';
  import { cn } from '$lib/utils';
  let { layout = 'rows', class: className = '', children }: { layout?: 'rows' | 'grid'; class?: string; children: Snippet } = $props();
  setContext('desc-layout', () => layout);
</script>

<dl class={cn('text-sm', layout === 'grid' ? 'grid grid-cols-[auto_1fr] gap-x-6 gap-y-2' : 'divide-y divide-gray-100', className)}>
  {@render children()}
</dl>
