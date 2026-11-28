<script lang="ts">
  // A multi-line text field in the app's field style.
  import type { HTMLTextareaAttributes } from 'svelte/elements';
  import { cn } from '$lib/utils';
  import { FIELD, FIELD_INVALID, FIELD_XS } from './styles';

  let {
    value = $bindable(),
    size = 'sm',
    mono = false,
    invalid = false,
    class: className = '',
    ...rest
  }: HTMLTextareaAttributes & { value?: string | null; size?: 'xs' | 'sm'; mono?: boolean; invalid?: boolean } = $props();
</script>

<textarea
  bind:value
  aria-invalid={invalid || undefined}
  class={cn(FIELD, size === 'xs' && FIELD_XS, mono && 'font-mono', invalid && FIELD_INVALID, className)}
  {...rest}
></textarea>
