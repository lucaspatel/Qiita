<script lang="ts">
  // Fix a Qiita-classic study's sample metadata and amplicon pre-prep sheets together
  // (static/classic_convert.py, in the Pyodide worker) and hand back a zip of the
  // fixed files with an audit. Nothing is sent to the server; the fixed files then go
  // through Add samples and Load a run by hand.
  import type { Snippet } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { pyworker, type ClassicConvert } from '$lib/pyodide/pyodide.svelte';
  import Grid, { type Col } from '$lib/ui/grid/Grid.svelte';
  import DropZone from '$lib/ui/DropZone.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Spinner from '$lib/ui/Spinner.svelte';

  type Flag = { file: string; line: number | ''; sample: string; problem: string };
  type Change = { file: string; line: number; sample: string; column: string; old: string; new: string };
  type Fill = { what: string; filled: number; total: number };

  // What changed first; the long file names last, where they can run off the edge.
  const flagCols = (varied: boolean): Col<Flag>[] => [
    { name: 'sample', label: 'Sample', mono: true },
    ...(varied ? [{ name: 'problem', label: 'Problem', wrap: true }] : []),
    { name: 'line', label: 'Line', align: 'right' },
    { name: 'file', label: 'File', mono: true, filter: 'select' }
  ];
  const changeCols: Col<Change>[] = [
    { name: 'sample', label: 'Sample', mono: true },
    { name: 'column', label: 'Column', mono: true },
    { name: 'old', label: 'Was', mono: true },
    { name: 'new', label: 'Now', mono: true },
    { name: 'line', label: 'Line', align: 'right' },
    { name: 'file', label: 'File', mono: true, filter: 'select' }
  ];

  let files = $state.raw<{ name: string; data: Uint8Array }[]>([]);
  let out = $state.raw<ClassicConvert | null>(null);
  let error = $state('');
  let busy = $state(false);
  /** The rows opened to show what is under them, by section and key. */
  const open = new SvelteSet<string>();
  const toggle = (k: string) => (open.has(k) ? open.delete(k) : open.add(k));

  const n = (x: number) => x.toLocaleString();
  function groupBy<T>(items: T[], key: (t: T) => string): [string, T[]][] {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to groupBy, never state
    const m = new Map<string, T[]>();
    for (const t of items) m.set(key(t), [...(m.get(key(t)) ?? []), t]);
    return [...m];
  }

  // A problem's numbers (a tube, a study, a sample) differ from row to row; without them
  // the same problem reads as one group. A number that only takes a few values across
  // many rows (a study) is named in the label; one that is per row (a tube) is not.
  const NUM = /\d[\d.]*\d|\d/g;
  function labelOf(rows: Flag[]): string {
    const values = rows.map((r) => r.problem.match(NUM) ?? []);
    let i = 0;
    return rows[0].problem.replace(NUM, () => {
      const seen = [...new Set(values.map((v) => v[i]))];
      i++;
      return seen.length === 1 || (seen.length <= 3 && seen.length < rows.length) ? seen.join(' / ') : '…';
    });
  }
  const flagGroups = $derived(
    groupBy(
      (out?.flags ?? []).map(([file, line, sample, problem]) => ({ file, line, sample, problem })),
      (f) => f.problem.replace(NUM, '#')
    )
      .sort((a, b) => b[1].length - a[1].length)
      .map(([kind, rows]) => {
        const varied = rows.some((r) => r.problem !== rows[0].problem);
        return { kind, label: labelOf(rows), varied, rows };
      })
  );

  const changeGroups = $derived(
    groupBy(
      (out?.changes ?? []).map(([file, line, sample, column, old, now, rule]) => ({ file, line, sample, column, old, new: now, rule })),
      (c) => c.rule
    ).sort((a, b) => b[1].length - a[1].length)
  );

  // Labels short enough for a chip; the opened row shows them in full.
  const SHORT: Record<string, string> = {
    'rows in the metadata': 'in metadata',
    'run date as YYYY-MM-DD': 'run date',
    'columns with any value': 'columns used',
    'latitude / longitude': 'lat/long'
  };
  const tone = (f: Fill) => (f.filled === f.total ? 'green' : f.filled * 2 >= f.total ? 'amber' : 'red');
  const BAR = { green: 'bg-teal-500', amber: 'bg-amber-500', red: 'bg-red-500' } as const;

  /** Each fixed file's fields, grouped by kind. A combined metadata file has a name of
   *  its own, so a file that is not a pre-prep is metadata. */
  const fill = $derived.by(() => {
    const all = groupBy(out?.completeness ?? [], ([file]) => file).map(([file, rows]) => {
      const fields = rows.map(([, what, filled, total]) => ({ what, filled, total }));
      return { file, fields, weak: fields.filter((f) => f.filled < f.total) };
    });
    const pre = (f: string) => out?.kinds[f] === 'preprep';
    return [
      { title: 'Metadata', rows: all.filter((r) => !pre(r.file)) },
      { title: 'Pre-prep', rows: all.filter((r) => pre(r.file)) }
    ].filter((g) => g.rows.length);
  });

  const kindCount = (k: string) => Object.values(out?.kinds ?? {}).filter((v) => v === k).length;

  // A Python error arrives as its traceback; its last line is the message.
  const lastLine = (m: string) => m.trim().split('\n').at(-1)!.replace(/^\w+Error: /, '');

  // A dropped file joins the set (replacing one of the same name), so files from
  // several folders can be added in turns.
  async function add(fs: File[]) {
    const added = await Promise.all(fs.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) })));
    files = [...files.filter((f) => !added.some((a) => a.name === f.name)), ...added];
    await convert();
  }

  async function convert() {
    out = null;
    error = '';
    busy = true;
    open.clear();
    try {
      out = await pyworker.classicConvert(files);
    } catch (e) {
      error = lastLine(e instanceof Error ? e.message : String(e));
    } finally {
      busy = false;
    }
  }

  function clear() {
    files = [];
    out = null;
    error = '';
    open.clear();
  }

  function download() {
    if (!out) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([out.zip.slice().buffer as ArrayBuffer], { type: 'application/zip' }));
    a.download = `${out.studies.join('-') || 'classic'}-fixed.zip`;
    a.click();
  }
</script>

{#snippet heading(title: string, note: string)}
  <div class="flex items-baseline justify-between gap-3 border-b border-gray-200 px-3 py-2.5 sm:px-4">
    <h3 class="text-sm font-semibold text-gray-900">{title}</h3>
    <span class="text-xs text-gray-500">{note}</span>
  </div>
{/snippet}

<!-- A row that opens to show what is under it. -->
{#snippet row(key: string, head: Snippet, body: Snippet)}
  <li>
    <button
      type="button"
      data-expand
      aria-expanded={open.has(key)}
      class="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-gray-50 sm:px-4"
      onclick={() => toggle(key)}
    >
      <Icon name="chevron-right" class="size-4 shrink-0 text-gray-400 transition-transform {open.has(key) ? 'rotate-90' : ''}" />
      {@render head()}
    </button>
    {#if open.has(key)}
      <div class="border-t border-gray-100 bg-gray-50/60 p-2 sm:p-3">{@render body()}</div>
    {/if}
  </li>
{/snippet}

{#snippet drop()}
  <DropZone multiple accept=".txt,.tsv" hint={files.length ? 'Drop more files to add' : 'Drop metadata and pre-prep files'} onfiles={add} />
{/snippet}

<div class="space-y-4">
  {#if !out}{@render drop()}{/if}

  {#if !out}
    {#if files.length}
      <div class="flex items-start gap-3">
        <ul role="list" class="min-w-0 flex-1 space-y-1">
          {#each files as f (f.name)}<li class="truncate font-mono text-xs text-gray-700">{f.name}</li>{/each}
        </ul>
        <Button size="xs" onclick={clear}>Clear</Button>
      </div>
    {/if}
    {#if busy}
      <Spinner label={pyworker.isReady ? 'Fixing…' : `Loading… ${pyworker.loadProgress}%`} />
    {:else if error}
      <Alert tone="error">{error}</Alert>
    {/if}
  {:else}
    <!-- What was read, and the verdict -->
    <div class="rounded-lg bg-white shadow-sm ring-1 ring-gray-200">
      <div class="flex flex-wrap items-center gap-x-8 gap-y-4 px-4 py-4 sm:px-5">
        <div class="w-full min-w-0 sm:w-auto sm:flex-1">
          <p class="text-base font-semibold text-gray-900">
            {out.studies.length === 1 ? 'Study' : 'Studies'}
            {out.studies.join(', ') || '—'}
          </p>
          <div class="mt-1.5 flex flex-wrap gap-1.5">
            <Badge tone="indigo">{kindCount('metadata')} metadata</Badge>
            <Badge tone="teal">{kindCount('preprep')} pre-prep</Badge>
          </div>
        </div>
        <dl class="flex gap-8">
          <div>
            <dt class="text-xs text-gray-500">Changes</dt>
            <dd class="text-2xl font-semibold text-gray-900 tabular-nums">{n(out.changes.length)}</dd>
          </div>
          <div>
            <dt class="text-xs text-gray-500">Need a look</dt>
            <dd class="text-2xl font-semibold tabular-nums {out.flags.length ? 'text-amber-700' : 'text-teal-700'}">{n(out.flags.length)}</dd>
          </div>
        </dl>
        <div class="flex w-full items-center gap-2 sm:w-auto">
          <Button variant="primary" size="md" class="flex-1 sm:flex-none" onclick={download}>Download zip</Button>
          <Button size="md" onclick={clear}>Clear</Button>
        </div>
      </div>
      <details class="border-t border-gray-100 text-xs">
        <summary class="cursor-pointer px-4 py-2 text-gray-500 hover:text-gray-700 sm:px-5">{files.length} files</summary>
        <ul role="list" class="space-y-1 px-4 pb-3 sm:px-5">
          {#each files as f (f.name)}
            {@const pre = out.kinds[f.name] === 'preprep'}
            <li class="flex min-w-0 items-center gap-2">
              <span class="size-1.5 shrink-0 rounded-full {pre ? 'bg-teal-500' : 'bg-indigo-500'}" title={pre ? 'pre-prep' : 'metadata'}></span>
              <span class="truncate font-mono text-gray-700">{f.name}</span>
            </li>
          {/each}
        </ul>
      </details>
    </div>

    {#if flagGroups.length}
      <section class="overflow-hidden rounded-lg bg-white shadow-sm ring-1 ring-gray-200">
        {@render heading('Needs a look', 'not fixed')}
        <ul role="list" class="divide-y divide-gray-100">
          {#each flagGroups as g (g.kind)}
            {#snippet head()}
              <span class="min-w-0 flex-1 text-gray-800">{g.label}</span>
              <Badge tone="amber" class="tabular-nums">{n(g.rows.length)}</Badge>
            {/snippet}
            {#snippet body()}
              <div class="max-w-full overflow-hidden rounded-md border border-gray-200 bg-white">
                <Grid columns={flagCols(g.varied)} rows={g.rows} compact search={g.rows.length > 8} height={g.rows.length > 12 ? '22rem' : undefined} />
              </div>
            {/snippet}
            {@render row(`flag:${g.kind}`, head, body)}
          {/each}
        </ul>
      </section>
    {/if}

    {#if changeGroups.length}
      <section class="overflow-hidden rounded-lg bg-white shadow-sm ring-1 ring-gray-200">
        {@render heading('Changes', 'by rule')}
        <ul role="list" class="divide-y divide-gray-100">
          {#each changeGroups as [rule, rows] (rule)}
            {#snippet head()}
              <span class="min-w-0 flex-1 text-gray-800">{rule}</span>
              <span class="font-medium text-gray-600 tabular-nums">{n(rows.length)}</span>
            {/snippet}
            {#snippet body()}
              <div class="max-w-full overflow-hidden rounded-md border border-gray-200 bg-white">
                <Grid columns={changeCols} {rows} compact search={rows.length > 8} height={rows.length > 12 ? '22rem' : undefined} />
              </div>
            {/snippet}
            {@render row(`rule:${rule}`, head, body)}
          {/each}
        </ul>
      </section>
    {/if}

    {#if fill.length}
      <section class="overflow-hidden rounded-lg bg-white shadow-sm ring-1 ring-gray-200">
        {@render heading('Completeness', 'filled / rows')}
        {#each fill as g (g.title)}
          <h4 class="border-b border-gray-100 bg-gray-50 px-3 py-1 text-xs font-medium text-gray-500 sm:px-4">{g.title}</h4>
          <ul role="list" class="divide-y divide-gray-100">
            {#each g.rows as r (r.file)}
              {#snippet head()}
                <span class="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                  <span class="max-w-full truncate font-mono text-xs text-gray-800 sm:max-w-md" title={r.file}>{r.file}</span>
                  {#each r.weak as f (f.what)}
                    <Badge tone={tone(f)} title={f.what} class="tabular-nums">{SHORT[f.what] ?? f.what} {n(f.filled)}/{n(f.total)}</Badge>
                  {/each}
                </span>
                {#if r.weak.length}
                  <span class="shrink-0 text-xs text-gray-500 tabular-nums">{r.fields.length - r.weak.length}/{r.fields.length} full</span>
                {:else}
                  <span class="flex shrink-0 items-center gap-1 text-xs text-teal-700"><Icon name="check" class="size-3.5" />full</span>
                {/if}
              {/snippet}
              {#snippet body()}
                <ul role="list" class="grid gap-x-8 gap-y-1.5 px-2 py-1 text-xs sm:grid-cols-2 sm:pl-7">
                  {#each r.fields as f (f.what)}
                    <li class="flex items-center gap-3">
                      <span class="w-32 shrink-0 truncate text-gray-600 sm:w-40">{f.what}</span>
                      <span class="h-1.5 min-w-12 flex-1 overflow-hidden rounded-full bg-gray-200">
                        <span class="block h-full rounded-full {BAR[tone(f)]}" style:width="{(100 * f.filled) / (f.total || 1)}%"></span>
                      </span>
                      <span class="w-20 shrink-0 text-right text-gray-700 tabular-nums">{n(f.filled)}/{n(f.total)}</span>
                    </li>
                  {/each}
                </ul>
              {/snippet}
              {@render row(`fill:${r.file}`, head, body)}
            {/each}
          </ul>
        {/each}
      </section>
    {/if}
    {@render drop()}
  {/if}
</div>
