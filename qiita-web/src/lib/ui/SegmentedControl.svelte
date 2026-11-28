<script lang="ts" generics="T">
  // A small set of mutually exclusive choices as joined buttons (Tailwind UI: button groups),
  // for switching a view or a scope in place. Pages use Tabs instead.
  import { cn } from '$lib/utils';

  /** `count`, when set and non-zero, shows as a red chip after the label (things to fix). */
  type Option = { value: T; label: string; count?: number; disabled?: boolean; title?: string };
  let {
    options,
    value = $bindable(),
    label,
    size = 'sm',
    class: className = ''
  }: { options: Option[]; value: T; label: string; size?: 'sm' | 'xs'; class?: string } = $props();
</script>

<span class={cn('isolate inline-flex shrink-0 rounded-md shadow-xs', className)} role="group" aria-label={label}>
  {#each options as o, i (o.label)}
    <button
      type="button"
      aria-pressed={value === o.value}
      disabled={o.disabled}
      title={o.title}
      class={cn(
        'relative inline-flex items-center gap-x-1.5 font-semibold whitespace-nowrap ring-1 ring-inset focus:z-10 disabled:cursor-not-allowed disabled:opacity-40',
        size === 'sm' ? 'px-3 py-1.5 text-sm' : 'px-2.5 py-1 text-xs',
        i === 0 ? 'rounded-l-md' : '-ml-px',
        i === options.length - 1 && 'rounded-r-md',
        value === o.value
          ? 'z-10 bg-teal-50 text-teal-800 ring-teal-600/40'
          : 'bg-white text-gray-600 ring-gray-300 enabled:hover:bg-gray-50'
      )}
      onclick={() => (value = o.value)}
    >
      {o.label}
      {#if o.count}<span class="rounded-full bg-red-100 px-1.5 text-xs font-medium text-red-700">{o.count}</span>{/if}
    </button>
  {/each}
</span>
