<script lang="ts">
  // Preflight tool — Convert fixes a classic import's files (ClassicConvert);
  // Explore opens a run-preflight .db in the browser, queries it, edits it,
  // and exports the result. Mirrors the CLI's local-file model (open a preflight,
  // read its rows, edit, then submit); nothing is fetched from or sent to the
  // server, so the service-account-only preflight GET is never involved.
  import {
    allRelations,
    changes,
    columns,
    exportBytes,
    foreignKeys,
    openPreflight,
    run,
    schemaVersion,
    tables,
    viewNames,
    type QueryResult,
    type TableInfo
  } from '$lib/preflight/db';
  import { api, type Whoami } from '$lib/api';
  import { auth } from '$lib/auth.svelte';
  import { isAdminRole } from '$lib/roles';
  import type { Database } from 'sql.js';
  import { SvelteFlow, Background, Controls, MiniMap, type Node, type Edge } from '@xyflow/svelte';
  import '@xyflow/svelte/dist/style.css';
  import TableNode, { type TableNodeData } from '$lib/ui/TableNode.svelte';
  import Grid, { type Col } from '$lib/ui/grid/Grid.svelte';
  import SegmentedControl from '$lib/ui/SegmentedControl.svelte';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import DropZone from '$lib/ui/DropZone.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Spinner from '$lib/ui/Spinner.svelte';
  import Textarea from '$lib/ui/Textarea.svelte';
  import ClassicConvert from '$lib/preflight/ClassicConvert.svelte';

  let tab = $state<'convert' | 'explore'>('convert');

  const nodeTypes = { table: TableNode };
  let flowNodes = $state.raw<Node[]>([]);
  let flowEdges = $state.raw<Edge[]>([]);

  // Lay the tables out left-to-right by FK depth (reference tables on the left,
  // the deep per-sample tables on the right); each node is draggable from there.
  function buildDiagram(d: Database) {
    const names = tables(d).map((t) => t.name);
    const refs = new Map(names.map((n) => [n, foreignKeys(d, n)]));
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to buildDiagram, never state
    const rank = new Map<string, number>();
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to buildDiagram, never state
    const stack = new Set<string>();
    const rankOf = (t: string): number => {
      if (rank.has(t)) return rank.get(t)!;
      if (stack.has(t)) return 0; // cycle guard (schema is a DAG, but be safe)
      stack.add(t);
      const parents = (refs.get(t) ?? []).map((f) => f.table).filter((p) => p !== t);
      const r = parents.length ? 1 + Math.max(...parents.map(rankOf)) : 0;
      stack.delete(t);
      rank.set(t, r);
      return r;
    };
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to buildDiagram, never state
    const yByRank = new Map<number, number>();
    flowNodes = names.map((name) => {
      const cols = columns(d, name);
      const fkCols = new Set((refs.get(name) ?? []).map((f) => f.from));
      const r = rankOf(name);
      const y = yByRank.get(r) ?? 0;
      yByRank.set(r, y + 24 + cols.length * 17 + 36); // stack by estimated height
      return {
        id: name,
        type: 'table',
        position: { x: r * 300, y },
        data: { name, columns: cols, fkCols } satisfies TableNodeData
      };
    });
    flowEdges = allRelations(d).map((e, i) => ({
      id: `e${i}`,
      source: e.from,
      target: e.to,
      label: e.fromCol,
      style: 'stroke:#94a3b8',
      labelStyle: 'font-size:10px;fill:#64748b'
    }));
  }

  // Gate to wet_lab_admin or higher — the same roles the server lets edit a
  // preflight (lane update) and submit a pool. This only hides the UI; the server
  // enforces on any action that reaches it.
  let me = $state<Whoami | null>(null);
  let meLoaded = $state(false);
  $effect(() => {
    if (auth.isSet) api.whoami().then((r) => ((me = r.ok ? r.data : null), (meLoaded = true)));
    else meLoaded = true;
  });
  const allowed = $derived(isAdminRole(me?.system_role));

  let db = $state<Database | null>(null);
  let fileName = $state('');
  let version = $state(0);
  let tableList = $state<TableInfo[]>([]);
  let edited = $state(false);
  let error = $state('');

  let sql = $state('');
  let result = $state<QueryResult | null>(null);
  // A query's columns can repeat a name, so each is keyed by its position.
  const resultCols = $derived<Col<unknown[]>[]>(
    (result?.columns ?? []).map((c, i) => ({ name: String(i), label: c, mono: true, value: (r) => (r[i] === null ? 'NULL' : r[i]) }))
  );
  let note = $state('');

  // Data mode runs SQL; Schema mode shows a table/view's columns and relations.
  let mode = $state<'data' | 'schema'>('data');
  let selected = $state<string | null>(null);
  let views = $state<string[]>([]);

  const refresh = () => {
    if (!db) return;
    version = schemaVersion(db);
    tableList = tables(db);
    views = viewNames(db);
  };

  const pick = (name: string) => {
    if (mode === 'schema') selected = name;
    else browse(name);
  };

  async function openFile(f: File) {
    error = '';
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      db = await openPreflight(bytes);
      fileName = f.name;
      edited = false;
      result = null;
      note = '';
      sql = 'SELECT * FROM processing_run;';
      refresh();
      buildDiagram(db);
    } catch (e) {
      error = `Could not open ${f.name}: ${e instanceof Error ? e.message : String(e)}`;
      db = null;
    }
  }

  const isWrite = (text: string) => /^\s*(update|insert|delete|replace|alter|drop|create)\b/i.test(text);

  function execute() {
    if (!db) return;
    error = '';
    note = '';
    try {
      result = run(db, sql);
      if (isWrite(sql)) {
        edited = true;
        note = `${changes(db)} row(s) changed`;
        refresh();
      } else {
        note = `${result.rows.length} row(s)`;
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      result = null;
    }
  }

  const browse = (t: string) => {
    sql = `SELECT * FROM "${t}" LIMIT 200;`;
    execute();
  };

  function exportDb() {
    if (!db) return;
    const bytes = exportBytes(db);
    const a = document.createElement('a');
    const base = fileName.replace(/\.db$/i, '') || 'preflight';
    // Copy into a plain ArrayBuffer so the Blob part type is unambiguous.
    const buf = bytes.slice().buffer as ArrayBuffer;
    a.href = URL.createObjectURL(new Blob([buf], { type: 'application/x-sqlite3' }));
    a.download = edited ? `${base}.edited.db` : `${base}.db`;
    a.click();
  }
</script>

<PageHeading title="Preflight tool" subtitle="Fix classic import files, or explore a preflight. All in the browser." badge="Local" />

{#if !meLoaded}
  <Spinner label="Checking access…" />
{:else if !allowed}
  <Alert tone="warn">The preflight tool requires the <span class="font-medium">wet_lab_admin</span> role or higher.</Alert>
{:else}
<SegmentedControl
  label="Tool"
  class="mb-4"
  bind:value={tab}
  options={[{ value: 'convert', label: 'Convert' }, { value: 'explore', label: 'Explore' }]}
/>
{#if tab === 'convert'}
  <ClassicConvert />
{:else if !db}
  <DropZone accept=".db,.sqlite,.sqlite3" hint="Drop a preflight .db, or click to browse" onfile={openFile} />
  {#if error}<Alert tone="error" class="mt-3">{error}</Alert>{/if}
{:else}
  <div class="grid grid-cols-1 gap-6 lg:grid-cols-[16rem_1fr]">
    <!-- left: file + tables -->
    <aside class="space-y-4">
      <div class="rounded-md border border-gray-200 p-3 text-sm">
        <div class="flex items-center gap-2">
          <span class="truncate font-mono text-xs text-gray-900">{fileName}</span>
          {#if edited}<Badge tone="amber">edited</Badge>{/if}
        </div>
        <p class="mt-1 text-xs text-gray-500">schema v{version} · {tableList.length} tables · {views.length} views</p>
        <div class="mt-2 flex gap-2">
          <Button variant="primary" size="xs" onclick={exportDb}>Export .db</Button>
          <Button size="xs" onclick={() => (db = null)}>Close</Button>
        </div>
      </div>

      <!-- Data runs SQL against a table; Schema shows its columns and relations. -->
      <SegmentedControl
        label="Show"
        size="xs"
        bind:value={mode}
        options={[{ value: 'data', label: 'Data' }, { value: 'schema', label: 'Schema' }]}
      />

      <ul role="list" class="divide-y divide-gray-100 rounded-md border border-gray-200 text-sm">
        {#each tableList as t (t.name)}
          <li>
            <button type="button" class="flex w-full items-center gap-2 px-3 py-1.5 text-left {mode === 'schema' && selected === t.name ? 'bg-teal-50' : 'hover:bg-gray-50'}" onclick={() => pick(t.name)}>
              <span class="truncate font-mono text-xs text-gray-900">{t.name}</span>
              <span class="ml-auto text-xs text-gray-500">{t.rows}</span>
            </button>
          </li>
        {/each}
      </ul>
      {#if views.length}
        <details class="rounded-md border border-gray-200 text-sm">
          <summary class="cursor-pointer px-3 py-1.5 text-xs font-medium text-gray-600">{views.length} views</summary>
          <ul role="list" class="divide-y divide-gray-100 border-t border-gray-100">
            {#each views as v (v)}
              <li>
                <button type="button" class="flex w-full items-center px-3 py-1.5 text-left {mode === 'schema' && selected === v ? 'bg-teal-50' : 'hover:bg-gray-50'}" onclick={() => pick(v)}>
                  <span class="truncate font-mono text-xs text-gray-600">{v}</span>
                </button>
              </li>
            {/each}
          </ul>
        </details>
      {/if}
    </aside>

    <!-- right: query + results (Data) or columns + relations (Schema) -->
    <section class="min-w-0 space-y-3">
      {#if mode === 'data'}
      <div>
        <Textarea size="xs" mono class="min-h-20" aria-label="SQL query" bind:value={sql} spellcheck="false" onkeydown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && execute()} />
        <div class="mt-2 flex items-center gap-3">
          <Button variant="primary" onclick={execute}>Run <span class="text-teal-200">⌘⏎</span></Button>
          {#if isWrite(sql)}<span class="text-xs text-amber-700">write — edits the in-browser copy; export to keep it</span>{/if}
          {#if note}<span class="ml-auto text-xs text-gray-500">{note}</span>{/if}
        </div>
      </div>

      {#if error}
        <Alert tone="error">{error}</Alert>
      {:else if result}
        {#if result.columns.length}
          <div class="max-w-full overflow-hidden rounded-md border border-gray-200">
            <Grid columns={resultCols} rows={result.rows} height="70vh" compact selectable searchPlaceholder="Filter results…" />
          </div>
        {:else}
          <p class="text-sm text-gray-500">No rows.</p>
        {/if}
      {/if}
      {:else}
        <!-- Interactive ER diagram: drag tables to rearrange, FK edges connect
             them (labeled with the referencing column), pan and zoom. -->
        <p class="text-xs text-gray-500">Drag tables to rearrange · scroll to zoom · edges are foreign keys (labeled with the referencing column).</p>
        <div class="h-[75vh] w-full overflow-hidden rounded-md border border-gray-200">
          <SvelteFlow bind:nodes={flowNodes} bind:edges={flowEdges} {nodeTypes} fitView>
            <Background />
            <Controls />
            <MiniMap pannable zoomable />
          </SvelteFlow>
        </div>
      {/if}
    </section>
  </div>
{/if}
{/if}
