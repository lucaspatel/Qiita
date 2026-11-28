<script lang="ts">
  // A small ring with an optional caption, for a pane whose data is loading. Given
  // `progress` (0–1) the ring fills as the work completes; without it, it spins.
  // `inline` sits in a line of text or a toolbar instead of filling the pane.
  let { label = '', progress, inline = false }: { label?: string; progress?: number; inline?: boolean } = $props();

  const R = 10;
  const C = 2 * Math.PI * R;
  const done = $derived(progress == null ? null : Math.min(1, Math.max(0, progress)));
</script>

<div class={inline ? 'inline-flex items-center gap-1.5 text-xs text-gray-500 [&_svg]:size-3.5' : 'flex flex-col items-center justify-center gap-3 py-12 text-sm text-gray-500'}>
  {#if done == null}
    <svg class="size-6 animate-spin" viewBox="0 0 24 24" fill="none" role="status" aria-label={label || 'Loading'}>
      <circle cx="12" cy="12" r={R} stroke="currentColor" stroke-width="3" class="opacity-25" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
    </svg>
  {:else}
    <svg
      class="size-6 -rotate-90"
      viewBox="0 0 24 24"
      fill="none"
      role="progressbar"
      aria-label={label || 'Loading'}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(done * 100)}
    >
      <circle cx="12" cy="12" r={R} stroke="currentColor" stroke-width="3" class="opacity-25" />
      <circle
        cx="12"
        cy="12"
        r={R}
        stroke-width="3"
        stroke-linecap="round"
        class="stroke-teal-600 transition-[stroke-dashoffset] duration-300"
        stroke-dasharray={C}
        stroke-dashoffset={C * (1 - done)}
      />
    </svg>
  {/if}
  {#if label}<span>{label}</span>{/if}
</div>
