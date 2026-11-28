<script lang="ts">
  // A text input in the app's field style (shared with Select and Textarea).
  import type { HTMLInputAttributes } from 'svelte/elements';
  import { cn } from '$lib/utils';
  import { FIELD, FIELD_INVALID, FIELD_XS } from './styles';

  let {
    value = $bindable(),
    size = 'sm',
    mono = false,
    invalid = false,
    class: className = '',
    ref = $bindable(),
    ...rest
  }: Omit<HTMLInputAttributes, 'size'> & {
    value?: string | number | null;
    size?: 'xs' | 'sm';
    mono?: boolean;
    invalid?: boolean;
    ref?: HTMLInputElement;
  } = $props();
</script>

<input
  bind:this={ref}
  bind:value
  aria-invalid={invalid || undefined}
  class={cn(FIELD, size === 'xs' && FIELD_XS, mono && 'font-mono', invalid && FIELD_INVALID, className)}
  {...rest}
/>
