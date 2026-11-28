<script lang="ts">
  import Badge, { type BadgeTone } from './Badge.svelte';
  let { status }: { status: string } = $props();
  const TONE: Record<string, BadgeTone> = { active: 'green', failed: 'red', pending: 'amber' };
</script>

<Badge tone={TONE[status] ?? 'gray'} class="capitalize">{status}</Badge>
