<script lang="ts">
  // A dropdown: `trigger` is the always-visible button content, `children` the panel.
  // Closes on a click outside, on Escape, and when a MenuItem is chosen.
  import type { Snippet } from 'svelte';
  import { setContext } from 'svelte';
  import { cn } from '$lib/utils';
  import { POPOVER } from './styles';

  let {
    open = $bindable(false),
    align = 'right',
    width = 'w-56',
    triggerClass = 'flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm text-gray-700 hover:bg-gray-100',
    class: className = '',
    label,
    trigger,
    children
  }: {
    open?: boolean;
    align?: 'left' | 'right';
    width?: string;
    triggerClass?: string;
    class?: string;
    /** The trigger's accessible name, when its content is only an icon. */
    label?: string;
    trigger: Snippet;
    children: Snippet;
  } = $props();

  let root = $state<HTMLDetailsElement>();
  setContext('menu-close', () => (open = false));

  function outside(e: MouseEvent) {
    if (open && root && !root.contains(e.target as Node)) open = false;
  }
</script>

<svelte:window onclick={outside} onkeydown={(e) => e.key === 'Escape' && (open = false)} />

<details bind:this={root} bind:open class={cn('relative', className)}>
  <summary aria-label={label} class={cn('cursor-pointer list-none [&::-webkit-details-marker]:hidden', triggerClass)}>{@render trigger()}</summary>
  <div class={cn('absolute z-30 mt-2 py-1', POPOVER, width, align === 'right' ? 'right-0' : 'left-0')}>
    {@render children()}
  </div>
</details>
