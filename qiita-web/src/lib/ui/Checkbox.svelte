<script lang="ts">
  // A checkbox with its label, and an optional description under it.
  import type { HTMLInputAttributes } from 'svelte/elements';
  import { cn } from '$lib/utils';
  import { CHECK } from './styles';

  let {
    checked = $bindable(false),
    label,
    description,
    size = 'sm',
    class: className = '',
    title,
    ...rest
  }: Omit<HTMLInputAttributes, 'size'> & { checked?: boolean; label?: string; description?: string; size?: 'xs' | 'sm' } = $props();
</script>

<label {title} class={cn('flex cursor-pointer gap-2', description ? 'items-start' : 'items-center', size === 'xs' ? 'text-xs' : 'text-sm', className)}>
  <input type="checkbox" bind:checked class={cn(CHECK, size === 'xs' && 'size-3.5', description && 'mt-0.5')} {...rest} />
  {#if label}
    <span>
      <span class="text-gray-900">{label}</span>
      {#if description}<span class="block text-gray-500">{description}</span>{/if}
    </span>
  {/if}
</label>
