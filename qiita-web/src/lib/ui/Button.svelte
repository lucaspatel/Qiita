<script lang="ts">
  // The app's buttons. `href` renders a link styled as a button. `loading` disables it and
  // shows a spinner; the label stays the caller's ("Saving…" or not).
  import type { Snippet } from 'svelte';
  import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '$lib/utils';

  type Variant = 'primary' | 'secondary' | 'outline' | 'danger' | 'ghost';
  let {
    variant = 'secondary',
    size = 'sm',
    href,
    loading = false,
    disabled = false,
    type = 'button',
    class: className = '',
    children,
    ...rest
  }: HTMLButtonAttributes & {
    variant?: Variant;
    size?: 'xs' | 'sm' | 'md';
    href?: string;
    loading?: boolean;
    children: Snippet;
  } = $props();

  const VARIANT: Record<Variant, string> = {
    primary: 'bg-teal-700 text-white shadow-xs hover:bg-teal-800 focus-visible:outline-teal-700',
    secondary: 'bg-white text-gray-900 shadow-xs ring-1 ring-gray-300 ring-inset hover:bg-gray-50',
    outline: 'bg-white text-teal-700 shadow-xs ring-1 ring-teal-600/30 ring-inset hover:bg-teal-50',
    danger: 'bg-red-600 text-white shadow-xs hover:bg-red-500 focus-visible:outline-red-600',
    ghost: 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
  };
  const SIZE = { xs: 'gap-1 px-2 py-1 text-xs', sm: 'gap-1.5 px-3 py-1.5 text-sm', md: 'gap-2 px-3.5 py-2 text-sm' };
  const cls = $derived(
    cn(
      'inline-flex shrink-0 items-center justify-center rounded-md font-semibold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50',
      VARIANT[variant],
      SIZE[size],
      className
    )
  );
</script>

{#snippet body()}
  {#if loading}
    <svg class="size-3.5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3" class="opacity-25" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
    </svg>
  {/if}
  {@render children()}
{/snippet}

{#if href}
  <!-- A disabled link drops its href so Enter can't follow it either; role keeps it a link. -->
  <a
    {...rest as HTMLAnchorAttributes}
    href={disabled || loading ? undefined : href}
    role={disabled || loading ? 'link' : undefined}
    class={cls}
    aria-disabled={disabled || loading || undefined}>{@render body()}</a
  >
{:else}
  <button {type} class={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>{@render body()}</button>
{/if}
