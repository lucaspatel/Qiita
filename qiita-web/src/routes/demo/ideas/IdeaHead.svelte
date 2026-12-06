<script lang="ts">
  // A mockup's header: the one question the view answers, and the endpoints behind it.
  let { title, feeds }: { title: string; feeds: string } = $props();
</script>

<div class="mb-4">
  <h2 class="text-base font-semibold text-gray-900">{title}</h2>
  <p class="mt-0.5 font-mono text-[11px] break-all text-gray-400">{feeds}</p>
</div>
