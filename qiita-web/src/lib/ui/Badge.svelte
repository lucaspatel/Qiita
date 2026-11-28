<script lang="ts" module>
  // Colours by meaning, so a status map says `failed → 'red'` and every badge in that
  // colour looks the same.
  export const BADGE_TONE = {
    gray: 'bg-gray-50 text-gray-600 ring-gray-500/10',
    green: 'bg-green-50 text-green-700 ring-green-600/20',
    amber: 'bg-amber-50 text-amber-800 ring-amber-600/20',
    red: 'bg-red-50 text-red-700 ring-red-600/20',
    blue: 'bg-blue-50 text-blue-700 ring-blue-700/10',
    indigo: 'bg-indigo-50 text-indigo-700 ring-indigo-700/10',
    sky: 'bg-sky-50 text-sky-700 ring-sky-600/20',
    teal: 'bg-teal-50 text-teal-700 ring-teal-600/20',
    purple: 'bg-purple-50 text-purple-700 ring-purple-700/10',
    violet: 'bg-violet-50 text-violet-700 ring-violet-700/10'
  } as const;
  export type BadgeTone = keyof typeof BADGE_TONE;
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import { cn } from '$lib/utils';

  let {
    tone = 'gray',
    shape = 'md',
    title,
    class: className = '',
    children
  }: { tone?: BadgeTone; shape?: 'md' | 'full'; title?: string; class?: string; children: Snippet } = $props();
</script>

<span
  {title}
  class={cn(
    'inline-flex items-center px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset',
    shape === 'full' ? 'rounded-full' : 'rounded-md',
    BADGE_TONE[tone],
    className
  )}>{@render children()}</span
>
