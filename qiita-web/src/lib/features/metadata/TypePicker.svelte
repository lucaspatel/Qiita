<script lang="ts">
  // One axis (host or sample type) of what metameq validates each row against, as one
  // dropdown: a column that holds it, one type for every row, a type for the rows that
  // choice leaves untyped (metameq skips those), or clearing the types set by row.
  // The closed dropdown names what the last check used; `guess` marks it as detected,
  // not picked. Choosing any option, the current one included, is a pick.
  import type { AxisResolution, ResolvedAxisContext, TypeColumn } from '$lib/pyodide/types';
  import { tick } from 'svelte';
  import Select from '$lib/ui/Select.svelte';
  import { cn } from '$lib/utils';

  let {
    label,
    columns,
    types,
    context,
    rows,
    guess = false,
    class: className = '',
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
    /** What `context` names was detected, not picked. */
    guess?: boolean;
    class?: string;
    onchange: (r: AxisResolution) => void;
  } = $props();

  const current = $derived(context?.mode === 'value' ? context.value : context?.column);
  const untyped = $derived(context?.unrecognized ?? []);
  const nRows = $derived(Object.keys(rows).length);
  const base = (): AxisResolution =>
    context?.mode === 'value' ? { value: context.value } : context?.column ? { column: context.column } : {};
  const shown = $derived(
    !current ? `${label}: pick…` : `${label}: ${context?.mode === 'value' ? current : `from ${current}`}${guess ? ' (guess)' : ''}`
  );
  const title = $derived(
    [
      shown,
      untyped.length && `${untyped.length} ${untyped.length === 1 ? 'row' : 'rows'} untyped`,
      nRows && `${nRows} set by row`
    ]
      .filter(Boolean)
      .join(' · ')
  );

  // The closed dropdown always shows `shown`, so a pick of the current option fires too.
  let choice = $state('');
  async function pick(e: Event) {
    const v = (e.currentTarget as HTMLSelectElement).value;
    await tick();
    choice = '';
    if (v === 'x') return onchange(base());
    const keep = nRows ? { rows } : {};
    if (v.startsWith('u:'))
      return onchange({ ...base(), rows: { ...rows, ...Object.fromEntries(untyped.map((s) => [s, v.slice(2)])) } });
    onchange(v.startsWith('v:') ? { value: v.slice(2), ...keep } : { column: v.slice(2), ...keep });
  }
</script>

<Select
  bind:value={choice}
  aria-label={label}
  {title}
  class={cn(
    'max-w-72 [&_option]:text-gray-900 [&_option]:not-italic [&>select]:truncate',
    guess && '[&>select]:text-gray-500 [&>select]:italic',
    !current && '[&>select]:text-amber-700',
    className
  )}
  onchange={pick}
>
  <option value="" disabled hidden>{shown}</option>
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
  {#if untyped.length}
    <optgroup label="{untyped.length} untyped as">
      {#each types as t (t)}<option value="u:{t}">{t}</option>{/each}
    </optgroup>
  {/if}
  {#if nRows}
    <optgroup label="Set by row">
      <option value="x">Clear {nRows}</option>
    </optgroup>
  {/if}
</Select>
