<script lang="ts" generics="T">
  // Native <select> styled to match the app's text inputs (same border, radius,
  // padding, focus ring) with a custom chevron, so dropdowns don't fall back to
  // the OS look. Generic over T so bind:value type-checks for any option values,
  // a null placeholder included. Native attributes (id, name, aria-*) pass through.
  import type { Snippet } from 'svelte';
  import type { HTMLSelectAttributes } from 'svelte/elements';
  import { cn } from '$lib/utils';
  import Icon from './Icon.svelte';
  import { FIELD, FIELD_INVALID, FIELD_XS } from './styles';

  let {
    value = $bindable(),
    children,
    class: extra = '',
    size = 'sm',
    invalid = false,
    ...rest
  }: Omit<HTMLSelectAttributes, 'value' | 'size' | 'class'> & {
    value?: T;
    children: Snippet;
    class?: string;
    size?: 'xs' | 'sm';
    invalid?: boolean;
  } = $props();
</script>

<div class="relative inline-block {extra}">
  <select
    bind:value
    aria-invalid={invalid || undefined}
    class={cn(FIELD, size === 'xs' && FIELD_XS, invalid && FIELD_INVALID, 'appearance-none pr-9')}
    {...rest}
  >
    {@render children()}
  </select>
  <Icon name="chevron-down" class="pointer-events-none absolute top-1/2 right-2 size-4 -translate-y-1/2 text-gray-400" />
</div>
