<script lang="ts">
  // Whether a pool's (or a run's) samples have usable reads; the reason on hover.
  import { READS_STATE_LABEL, type ReadsState } from '$lib/runs';
  import Badge, { type BadgeTone } from './Badge.svelte';

  let { state, reason = '' }: { state: ReadsState | null; reason?: string } = $props();

  const TONE: Record<ReadsState, BadgeTone> = {
    ready: 'green',
    in_progress: 'amber',
    attention: 'red',
    not_started: 'gray',
    empty: 'gray'
  };
</script>

{#if state}
  <Badge tone={TONE[state]} title={reason} class={state === 'empty' ? 'text-gray-500' : ''}>{READS_STATE_LABEL[state]}</Badge>
{:else}
  <span class="text-xs text-gray-500" title={reason}>—</span>
{/if}
