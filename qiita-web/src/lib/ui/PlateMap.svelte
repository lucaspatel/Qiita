<script lang="ts" module>
  /** `href`: the well is a link; `square`: drawn square (a control). */
  export type Well = { fill: string; ring?: string; title: string; mark?: string; href?: string; square?: boolean };
</script>

<script lang="ts">
  // A 96- or 384-well plate drawn as a grid of wells. Each filled well has a fill
  // color, an optional ring (a problem) and a tooltip; clicking one follows its `href`
  // or calls `onpick`.
  import { COLS_384, COLS_96, ROWS_384, ROWS_96 } from '$lib/plate';

  let {
    format = 96,
    wells,
    selected = null,
    fill = false,
    onpick
  }: {
    format?: 96 | 384;
    wells: Record<string, Well>;
    selected?: string | null;
    // When true, the plate stretches to fill its container width (wells become
    // 1fr / aspect-square) instead of drawing at a fixed cell size.
    fill?: boolean;
    onpick?: (well: string) => void;
  } = $props();

  const rows = $derived(format === 96 ? ROWS_96 : ROWS_384);
  const cols = $derived(format === 96 ? COLS_96 : COLS_384);
  const size = $derived(format === 96 ? 'size-7' : 'size-[15px]');
  const cellClass = $derived(fill ? 'aspect-square w-full' : size);
  const template = $derived(
    fill
      ? `auto repeat(${cols.length}, minmax(0, 1fr))`
      : `auto repeat(${cols.length}, min-content)`
  );
</script>

<div class="{fill ? 'block w-full' : 'inline-block'} rounded-xl border border-gray-300 bg-gray-50 p-2 shadow-inner">
  <div class="grid gap-[3px]" style="grid-template-columns: {template}">
    <span></span>
    {#each cols as c (c)}
      <span class="text-center text-[9px] leading-3 text-gray-500">{c}</span>
    {/each}
    {#each rows as r (r)}
      <span class="pr-1 text-right text-[9px] leading-none text-gray-500 self-center">{r}</span>
      {#each cols as c (c)}
        {@const id = `${r}${c}`}
        {@const w = wells[id]}
        {@const cls = `${cellClass} flex items-center justify-center ${w?.square ? 'rounded-[3px]' : 'rounded-full'} text-[8px] font-semibold text-white transition
          ${w ? '' : 'border border-dashed border-gray-300 bg-white'}
          ${selected === id ? 'ring-2 ring-gray-900 ring-offset-1' : w?.ring ? `ring-2 ${w.ring}` : ''}`}
        {@const title = w ? `${id} · ${w.title}` : `${id} · empty`}
        {@const label = w ? `${id} ${w.title}` : `${id} empty`}
        {#if w?.href}
          <a href={w.href} class={cls} style="background:{w.fill}" {title} aria-label={label}>{w.mark ?? ''}</a>
        {:else if onpick}
          <button type="button" class={cls} style={w ? `background:${w.fill}` : ''} {title} aria-label={label} onclick={() => onpick(id)}>{w?.mark ?? ''}</button>
        {:else}
          <span class={cls} style={w ? `background:${w.fill}` : ''} {title}>{w?.mark ?? ''}</span>
        {/if}
      {/each}
    {/each}
  </div>
</div>
