<script lang="ts">
  // The line above each mockup: what it is, and what would feed it.
  let { what, feeds }: { what: string; feeds: string } = $props();
</script>

<p class="mb-4 text-xs text-gray-500">{what} <span class="text-gray-300">·</span> Feeds: <span class="font-mono text-[11px] break-all">{feeds}</span></p>
