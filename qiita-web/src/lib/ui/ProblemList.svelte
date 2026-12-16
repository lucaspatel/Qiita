<script lang="ts" module>
  export type { Problem } from '$lib/table/model';
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Problem } from '$lib/table/model';
  import Button from './Button.svelte';
  import { CHECK } from './styles';
  import { cn } from '$lib/utils';
  // The problems in a set of tables, grouped so a hundred of one mistake read as one
  // line, with every instance a click away from its cell. With `onfix`, the cells that
  // carry a fix list one per line with their own Apply; cells with the same change
  // (same old value, same new one) run together, and the first of a run applies it to
  // the whole run at once. An LLM check's findings (`ai`) group apart, tagged AI, and
  // with `ondismiss` each group of them can be dismissed.
  let {
    problems,
    sheetTitle = (k: string) => k,
    columnLabel = (c: string) => c,
    onpick,
    onfix,
    note,
    actions,
    ondismiss,
    onai
  }: {
    problems: Problem[];
    sheetTitle?: (key: string) => string;
    /** A column's name as the reader knows it (the grid's header). */
    columnLabel?: (column: string) => string;
    onpick?: (p: Problem) => void;
    onfix?: (fixable: Problem[]) => void;
    /** Dismiss a group of AI findings. */
    ondismiss?: (ps: Problem[]) => void;
    /** The AI tag of a check's finding was clicked: show what that check sent. */
    onai?: (check: string) => void;
    /** A short line at the right of the header (e.g. what the check ran against). */
    note?: string | null;
    /** Buttons at the right of the header. */
    actions?: Snippet;
  } = $props();

  const FIX_VARIANT = { auto: 'primary', suggested: 'outline', llm: 'outline' } as const;

  const SHOWN = 8; // chips, or fix lines, shown per group before "+N more"
  type Run = { key: string; items: Problem[] };
  type Group = { key: string; level: Problem['level']; column?: string; message: string; items: Problem[]; ai?: Problem['ai']; source?: Problem['source'] };

  let show = $state<Record<Problem['level'], boolean>>({ error: true, warning: true });
  let open = $state<Record<string, boolean>>({});

  const groups = $derived.by(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to the derived, rebuilt on each run and never mutated after
    const by = new Map<string, Group>();
    for (const p of problems) {
      const column = p.at?.column ?? p.column;
      const key = `${p.level}|${column ?? ''}|${p.message}|${p.ai?.check ?? ''}|${p.source ?? ''}`;
      const g = by.get(key) ?? { key, level: p.level, column, message: p.message, items: [], ai: p.ai, source: p.source };
      g.items.push(p);
      by.set(key, g);
    }
    // Errors first, then the biggest groups: the fix that clears the most goes on top.
    return [...by.values()].sort(
      (a, b) => (a.level === b.level ? b.items.length - a.items.length : a.level === 'error' ? -1 : 1)
    );
  });
  /** A group's fixable cells as runs of one change, biggest first. */
  function runsOf(fixable: Problem[]): Run[] {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local, rebuilt on each call
    const by = new Map<string, Run>();
    for (const p of fixable) {
      const key = `${p.at!.column}\u0000${p.at!.value ?? ''}\u0000${p.fix!.value}`;
      const r = by.get(key) ?? { key, items: [] };
      r.items.push(p);
      by.set(key, r);
    }
    return [...by.values()].sort((a, b) => b.items.length - a.items.length);
  }
  const counts = $derived({
    error: problems.filter((p) => p.level === 'error').length,
    warning: problems.filter((p) => p.level === 'warning').length
  });
  const visible = $derived(groups.filter((g) => show[g.level]));
  const multiSheet = $derived(new Set(problems.map((p) => p.at?.sheet).filter(Boolean)).size > 1);
  const quote = (v: string | undefined) => (v ? `'${v}'` : '(empty)');
</script>

{#snippet chip(p: Problem)}
  <button
    type="button"
    class="max-w-56 truncate rounded bg-white px-1.5 py-0.5 font-mono text-gray-700 ring-1 ring-gray-200 ring-inset hover:text-gray-900 hover:ring-gray-400"
    title="{p.at!.value ? `${p.at!.value} — ` : ''}go to this cell"
    onclick={() => onpick?.(p)}
  >
    {p.at!.label || `row ${p.at!.row + 1}`}{#if multiSheet && p.at!.sheet}<span class="text-gray-400"> · {sheetTitle(p.at!.sheet)}</span>{/if}
  </button>
{/snippet}

<section class="min-w-0 text-xs" aria-label="Things to fix">
  <div class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-gray-200 pb-2">
    <h3 class="text-sm font-medium text-gray-700">
      {#if problems.length}
        {problems.length} {problems.length === 1 ? 'thing' : 'things'} to fix
      {:else}
        Nothing to fix
      {/if}
    </h3>
    {#if counts.error && counts.warning}
      {#each ['error', 'warning'] as const as level (level)}
        <label class="flex cursor-pointer items-center gap-1.5 text-gray-500">
          <input type="checkbox" class={cn(CHECK, 'size-3.5')} bind:checked={show[level]} />
          <span class="size-1.5 rounded-full {level === 'error' ? 'bg-red-400' : 'bg-amber-400'}"></span>
          {counts[level]} {level === 'error' ? 'must fix' : 'worth a look'}
        </label>
      {/each}
    {/if}
    {#if !problems.length}<span class="text-gray-500">every rule passes</span>{/if}
    {#if note || actions}
      <span class="ml-auto flex flex-wrap items-center gap-2">
        {#if note}<span class="text-gray-500">{note}</span>{/if}
        {@render actions?.()}
      </span>
    {/if}
  </div>

  <ul class="divide-y divide-gray-200/70">
    {#each visible as g (g.key)}
      {@const expanded = !!open[g.key]}
      {@const cells = g.items.filter((p) => p.at)}
      {@const fixable = onfix ? cells.filter((p) => p.fix) : []}
      {@const rest = fixable.length ? cells.filter((p) => !p.fix) : cells}
      {@const lines = runsOf(fixable).flatMap((r) => r.items.map((p, i) => ({ p, run: i === 0 ? r : null })))}
      {@const shownLines = expanded ? lines : lines.slice(0, SHOWN)}
      {@const chips = expanded ? rest : rest.slice(0, Math.max(0, SHOWN - shownLines.length))}
      {@const hidden = lines.length + rest.length - shownLines.length - chips.length}
      {@const many = lines.length + rest.length > SHOWN}
      <li class="flex flex-col gap-1.5 py-2 sm:flex-row sm:items-start sm:gap-4">
        <div class="flex items-baseline gap-2 {cells.length ? 'shrink-0 sm:w-72' : 'min-w-0 flex-1'}">
          <span class="relative top-[-1px] size-1.5 shrink-0 rounded-full {g.level === 'error' ? 'bg-red-400' : 'bg-amber-400'}"></span>
          <span class="min-w-0 text-gray-700">
            <!-- Who said it, each in its own color: the sheet's check, Qiita, or an LLM. -->
            {#if g.ai}<button
                type="button"
                class="mr-1 rounded bg-fuchsia-50 px-1 text-[10px] font-medium text-fuchsia-700 ring-1 ring-fuchsia-600/20 ring-inset hover:bg-fuchsia-100"
                title="AI suggestion · {Math.round(g.ai.confidence * 100)}% · {g.ai.reason}"
                onclick={() => onai?.(g.ai!.check)}>AI</button
              >{:else if g.source === 'qiita'}<span
                class="mr-1 rounded bg-violet-50 px-1 text-[10px] font-medium text-violet-700 ring-1 ring-violet-600/20 ring-inset"
                title="Qiita said this">Qiita</span
              >{:else}<span
                class="mr-1 rounded bg-sky-50 px-1 text-[10px] font-medium text-sky-700 ring-1 ring-sky-600/20 ring-inset"
                title="metameq's check of the sheet">metameq</span
              >{/if}{#if g.column}<span class="font-mono text-gray-900">{columnLabel(g.column)}</span>&nbsp;·&nbsp;{/if}<span>{g.message}</span>
          </span>
          {#if g.ai && ondismiss}
            <button type="button" class="text-gray-400 hover:text-gray-900" title="Dismiss" aria-label="Dismiss" onclick={() => ondismiss(g.items)}>×</button>
          {/if}
          {#if cells.length}<span class="ml-auto text-gray-400 tabular-nums">{g.items.length}</span>{/if}
        </div>
        {#if !cells.length && g.items.some((p) => p.action)}
          <span class="flex shrink-0 items-center gap-1.5">
            {#each g.items.filter((p) => p.action) as p, i (i)}
              <Button size="xs" variant="outline" onclick={p.action!.run}>{p.action!.label}</Button>
            {/each}
          </span>
        {/if}
        {#if cells.length}
          <div class="flex min-w-0 flex-1 flex-col gap-1">
            {#if shownLines.length}
              <div class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1">
                {#each shownLines as { p, run }, i (i)}
                  {@const f = p.fix!}
                  {@render chip(p)}
                  <span class="truncate font-mono text-gray-600" title={f.label}>
                    {quote(p.at!.value)} → <span class="text-gray-900">{quote(f.value)}</span>
                  </span>
                  <span class="flex items-center gap-1.5">
                    <Button size="xs" variant="outline" title={f.label} onclick={() => onfix?.([p])}
                      >Apply</Button
                    >
                    {#if run && run.items.length > 1}
                      <Button
                        size="xs"
                        variant={FIX_VARIANT[f.source]}
                        title="{f.label} · all {run.items.length}"
                        onclick={() => onfix?.(run.items)}>Apply to {run.items.length}</Button
                      >
                    {/if}
                    <!-- Each cell its own change (a tube ID's own zero): the group in one click,
                         on its first line, where Apply to N sits. -->
                    {#if i === 0 && fixable.length > 1 && lines.filter((l) => l.run).length > 1}
                      <Button size="xs" variant="outline" onclick={() => onfix?.(fixable)}>Apply to {fixable.length}</Button>
                    {/if}
                  </span>
                {/each}
              </div>
            {/if}
            {#if chips.length || many}
              <div class="flex min-w-0 flex-wrap gap-1">
                {#each chips as p, i (i)}{@render chip(p)}{/each}
                {#if many}
                  <button type="button" class="rounded px-1.5 py-0.5 text-gray-500 hover:text-gray-900" onclick={() => (open[g.key] = !expanded)}>
                    {expanded ? 'fewer' : `+${hidden} more`}
                  </button>
                {/if}
              </div>
            {/if}
          </div>
        {/if}
      </li>
    {/each}
  </ul>
</section>
