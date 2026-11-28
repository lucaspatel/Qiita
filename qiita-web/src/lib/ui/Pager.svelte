<script lang="ts">
  // Previous / Next for a paged list, with an optional summary ("26–50 of 112").
  // Give `pages` when the total is known, or `hasNext` when it is not. `page` is 0-based.
  import Button from './Button.svelte';

  let {
    page,
    pages,
    hasNext,
    summary,
    loading = false,
    label = 'Pagination',
    onpage
  }: {
    page: number;
    pages?: number;
    hasNext?: boolean;
    summary?: string;
    loading?: boolean;
    label?: string;
    onpage: (page: number) => void;
  } = $props();
  const more = $derived(hasNext ?? (pages != null && page < pages - 1));
</script>

<nav class="flex items-center justify-between gap-3 border-t border-gray-200 px-4 py-2 text-sm text-gray-500 sm:px-6" aria-label={label}>
  <span class="tabular-nums">{summary ?? (pages != null ? `Page ${page + 1} of ${pages}` : `Page ${page + 1}`)}</span>
  <span class="flex gap-2">
    <Button size="xs" disabled={page === 0 || loading} onclick={() => onpage(page - 1)}>Previous</Button>
    <Button size="xs" disabled={!more || loading} onclick={() => onpage(page + 1)}>Next</Button>
  </span>
</nav>
