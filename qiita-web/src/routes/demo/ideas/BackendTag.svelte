<script lang="ts">
  // Marks a control that would need a new backend route.
  let { note = '' }: { note?: string } = $props();
</script>

<span title={note} class="inline-flex shrink-0 items-center rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap text-gray-500">needs backend</span>
