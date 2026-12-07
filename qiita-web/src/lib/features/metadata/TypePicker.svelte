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
  const shown = $derived(current ? `${label}: ${current}` : `${label}…`);
  const title = $derived(
    [
      current
        ? `${label}${context?.mode === 'value' ? '' : ' from column'}: ${current}${guess ? ' (guess)' : ''}`
        : `${label}: pick one`,
      untyped.length && `${untyped.length} ${untyped.length === 1 ? 'row' : 'rows'} untyped`,
      nRows && `${nRows} set by row`
    ]
      .filter(Boolean)
      .join(' · ')
  );

  const MAX_TEXT = 176; // px of shown text before it ends in an ellipsis
  let natural = $state(0);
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

<!-- As wide as what it shows (to a cap), not as its longest option: the shown text is
     laid over a transparent select, so a long one ends in an ellipsis. -->
<span class={cn('relative inline-flex', className)}>
  <span bind:offsetWidth={natural} class="invisible absolute text-sm whitespace-nowrap" aria-hidden="true">{shown}</span>
  <Select
    bind:value={choice}
    aria-label={label}
    {title}
    style="width: calc({Math.min(natural, MAX_TEXT)}px + 2.75rem)"
    class="[&_option]:text-gray-900 [&>select]:pr-8 [&>select]:pl-2.5 [&>select]:text-transparent"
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
  <span
    class={cn(
      'pointer-events-none absolute inset-0 flex items-center pr-8 pl-2.5 text-sm text-gray-900',
      guess && current && 'text-gray-500 italic',
      !current && 'text-amber-700'
    )}
    aria-hidden="true"><span class="truncate">{shown}</span></span
  >
</span>
