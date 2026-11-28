<script lang="ts">
  // One axis (host or sample type) of what metameq validates each row against: a
  // column that holds it, or one type for every row; and a type for the rows that
  // choice leaves untyped (metameq skips those rows).
  import type { AxisResolution, ResolvedAxisContext, TypeColumn } from '$lib/pyodide/types';
  import Select from '$lib/ui/Select.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';

  let {
    label,
    columns,
    types,
    context,
    rows,
    onchange
  }: {
    label: string;
    /** Columns with values that name a type, best first. */
    columns: TypeColumn[];
    types: string[];
    /** How the last check resolved this axis; null when it couldn't. */
    context: ResolvedAxisContext | null;
    /** Types set on single rows, by sample name. */
    rows: Record<string, string>;
    onchange: (r: AxisResolution) => void;
  } = $props();

  const selected = $derived(
    context?.mode === 'value' ? `v:${context.value}` : context?.column ? `c:${context.column}` : ''
  );
  const untyped = $derived(context?.unrecognized ?? []);
  const base = (): AxisResolution =>
    selected.startsWith('v:') ? { value: selected.slice(2) } : selected ? { column: selected.slice(2) } : {};

  function pick(v: string) {
    const r: AxisResolution = v.startsWith('v:') ? { value: v.slice(2) } : { column: v.slice(2) };
    onchange(Object.keys(rows).length ? { ...r, rows } : r);
  }
  function setUntyped(type: string) {
    if (!type) return;
    onchange({ ...base(), rows: { ...rows, ...Object.fromEntries(untyped.map((s) => [s, type])) } });
  }
  function clearRows() {
    onchange(base());
  }
  const nRows = $derived(Object.keys(rows).length);
</script>

<div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
  <span class="inline-flex items-center gap-1.5 text-gray-500">
    {label}
    {#if !selected}<span class="size-1.5 rounded-full bg-amber-500" title="Pick one: no row is checked until you do"></span>{/if}
  </span>
  <Select value={selected} class="w-56" onchange={(e: Event) => pick((e.currentTarget as HTMLSelectElement).value)}>
    {#if !selected}<option value="" disabled>Pick…</option>{/if}
    {#if columns.length}
      <optgroup label="From a column">
        {#each columns as c (c.column)}
          <option value="c:{c.column}">{c.column} · {c.recognized}/{c.total}</option>
        {/each}
      </optgroup>
    {/if}
    <optgroup label="Same for all">
      {#each types as t (t)}<option value="v:{t}">{t}</option>{/each}
    </optgroup>
  </Select>
  {#if untyped.length}
    <span class="text-amber-700" title={untyped.join(', ')}>{untyped.length} untyped</span>
    <Select value="" class="w-40" onchange={(e: Event) => setUntyped((e.currentTarget as HTMLSelectElement).value)}>
      <option value="" disabled>Set to…</option>
      {#each types as t (t)}<option value={t}>{t}</option>{/each}
    </Select>
  {/if}
  {#if nRows}
    <span class="text-gray-500" title={Object.entries(rows).map(([s, t]) => `${s}: ${t}`).join('\n')}>
      {nRows} set by row
      <TextLink tone="muted" onclick={clearRows}>clear</TextLink>
    </span>
  {/if}
</div>
