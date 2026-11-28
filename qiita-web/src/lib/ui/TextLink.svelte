<script lang="ts">
  // Inline text that links or acts: `href` for a link, `onclick` for an action.
  // `external` opens in a new tab with the external-link icon.
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import { cn } from '$lib/utils';
  import Icon from './Icon.svelte';

  let {
    href,
    onclick,
    tone = 'teal',
    external = false,
    title,
    class: className = '',
    disabled = false,
    children,
    ...rest
  }: HTMLAttributes<HTMLElement> & {
    href?: string;
    onclick?: (e: MouseEvent) => void;
    tone?: 'teal' | 'muted' | 'danger';
    external?: boolean;
    title?: string;
    class?: string;
    disabled?: boolean;
    children: Snippet;
  } = $props();

  const TONE = {
    teal: 'text-teal-700 hover:text-teal-900',
    muted: 'text-gray-500 hover:text-gray-800',
    danger: 'text-red-700 hover:text-red-900'
  };
  const cls = $derived(cn('inline-flex items-center gap-0.5 font-medium hover:underline', TONE[tone], className));
</script>

{#if href}
  <a {...rest} {href} {title} class={cls} target={external ? '_blank' : undefined} rel={external ? 'noopener noreferrer' : undefined}
    >{@render children()}{#if external}<Icon name="external-link" class="size-3.5" label="opens in a new tab" />{/if}</a
  >
{:else}
  <button {...rest} type="button" {title} {disabled} class={cn(cls, 'disabled:pointer-events-none disabled:opacity-50')} {onclick}>{@render children()}</button>
{/if}
