<script lang="ts">
  // Marks a mockup element the backend can't feed yet; `what` says what's missing.
  let { what = '' }: { what?: string } = $props();
</script>

<span title={what || undefined} class="inline-flex shrink-0 items-center rounded bg-gray-100 px-1.5 py-px align-middle text-[10px] font-medium whitespace-nowrap text-gray-500">needs backend</span>
