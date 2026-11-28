<script lang="ts">
  import FieldRow from '$lib/ui/FieldRow.svelte';
  import { page } from '$app/state';
  import { auth } from '$lib/auth.svelte';
  import {
    api,
    type ApiResult,
    type Reference,
    type ReferenceIndex,
    type ReferenceExclusion
  } from '$lib/api';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Spinner from '$lib/ui/Spinner.svelte';
  import LoginPrompt from '$lib/ui/LoginPrompt.svelte';
  import PanelMessage, { errorText } from '$lib/ui/PanelMessage.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';
  import StatusPill from '$lib/ui/StatusPill.svelte';
  import Grid, { type Col } from '$lib/ui/grid/Grid.svelte';

  const idx = $derived(Number(page.params.reference_idx));

  let rec = $state<ApiResult<Reference> | null>(null);
  let indices = $state<ApiResult<ReferenceIndex[]> | null>(null);
  let excl = $state<ApiResult<ReferenceExclusion[]> | null>(null);
  let gmap = $state<ApiResult<{ entries: unknown[]; count?: number }> | null>(null);
  let loadedFor = -1;

  $effect(() => {
    const i = idx;
    if (!auth.isSet || !i || loadedFor === i) return;
    loadedFor = i;
    rec = indices = excl = gmap = null;
    api.reference(i).then((r) => (rec = r));
    api.referenceIndices(i).then((r) => (indices = r));
    api.referenceExclusions(i).then((r) => (excl = r));
    api.referenceGenomeMap(i).then((r) => (gmap = r));
  });

  const n = (v: unknown) => Number(v ?? 0);
  const summary = $derived.by(() => {
    const rows = indices?.ok ? indices.data : [];
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to the derived, rebuilt on each run and never mutated after
    const m = new Map<string, { count: number; sharded: number; subjects: number; features: number }>();
    for (const r of rows) {
      const g = m.get(r.index_type) ?? { count: 0, sharded: 0, subjects: 0, features: 0 };
      g.count++;
      if (r.shard_id != null) g.sharded++;
      g.subjects += n(r.params?.num_subjects);
      g.features += n(r.params?.feature_count);
      m.set(r.index_type, g);
    }
    return [...m.entries()].map(([type, g]) => ({ type, ...g }));
  });
  const sylphFiles = $derived(indices?.ok ? indices.data.filter((r) => r.index_type === 'sylph') : []);
  const gmapCount = $derived(gmap?.ok ? (gmap.data.count ?? gmap.data.entries?.length ?? 0) : 0);
  const fmt = (x: number) => x.toLocaleString();
  type Summary = (typeof summary)[number];
  type IndexRow = (typeof sylphFiles)[number];
  const summaryCols: Col<Summary>[] = [
    { name: 'type', label: 'Type' },
    { name: 'count', label: 'Indices', align: 'right' },
    { name: 'sharded', label: 'Sharded', align: 'right', value: (s) => s.sharded || null, cell: shardCell },
    { name: 'subjects', label: 'Subjects', align: 'right', value: (s) => s.subjects || null },
    { name: 'features', label: 'Features', align: 'right', value: (s) => s.features || null }
  ];
  const sylphCols: Col<IndexRow>[] = [
    { name: 'label', label: 'Label', value: (f) => f.params?.label, cell: sylphLabelCell },
    { name: 'fs_path', label: 'Path', mono: true, wrap: true },
    { name: 'size', label: 'Size', align: 'right', value: (f) => n(f.params?.size_bytes) || null, cell: sizeCell },
    { name: 'sha256', label: 'sha256', mono: true, value: (f) => (f.params?.sha256 ? String(f.params.sha256) : null), cell: shaCell, title: (f) => String(f.params?.sha256 ?? '') },
    { name: 'created_at', label: 'Registered', cell: registeredCell }
  ];
  const bytes = (x: number) => {
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    while (x >= 1024 && i < units.length - 1) {
      x /= 1024;
      i++;
    }
    return `${x.toFixed(i ? 1 : 0)} ${units[i]}`;
  };
</script>

{#snippet shardCell(s: Summary)}{s.sharded ? `${fmt(s.sharded)} shards` : '—'}{/snippet}
{#snippet sylphLabelCell(f: IndexRow)}<span class="font-medium text-gray-900">{f.params?.label ?? '—'}{#if f.params?.format} · {f.params.format}{/if}</span>{/snippet}
{#snippet sizeCell(f: IndexRow)}{f.params?.size_bytes ? bytes(n(f.params.size_bytes)) : '—'}{/snippet}
{#snippet shaCell(f: IndexRow)}{String(f.params?.sha256 ?? '—').slice(0, 12)}{/snippet}
{#snippet registeredCell(f: IndexRow)}{new Date(f.created_at).toLocaleString()}{/snippet}

<div class="mb-3">
  <TextLink href="/references" class="min-h-6 text-sm">← References</TextLink>
</div>

{#if !auth.isSet}
  <LoginPrompt what="view a reference" />
{:else if rec && !rec.ok}
  <Card><PanelMessage error={rec} /></Card>
{:else if rec?.ok}
  <PageHeading title="{rec.data.name} · v{rec.data.version}">
    {#snippet actions()}
      {#if rec?.ok}
        <StatusPill status={rec.data.status} />
        {#if rec.data.is_host}<Badge>host</Badge>{/if}
      {/if}
    {/snippet}
  </PageHeading>

  <div class="space-y-6">
    <Card title="Overview">
      <dl class="grid grid-cols-1 gap-x-8 gap-y-2 sm:grid-cols-2">
        {#each Object.entries(rec.data) as [k, v] (k)}<FieldRow name={k} value={v} />{/each}
      </dl>
    </Card>

    <Card title="Built indices" bodyClass="">
      {#if indices && !indices.ok}
        <PanelMessage error={indices} />
      {:else if indices?.ok}
        <Grid columns={summaryCols} rows={summary} search={false} count={false} columnMenu={false} empty="No indices built." />
      {:else}
        <Spinner />
      {/if}
    </Card>

    {#if sylphFiles.length}
    <!-- Sylph databases sketched from this reference's genomes, registered where
         they sit; a profile names one of them. -->
    <Card title="Sylph databases" bodyClass="">
      <Grid columns={sylphCols} rows={sylphFiles} search={false} count={false} columnMenu={false} />
    </Card>
    {/if}

    <div class="grid grid-cols-1 gap-6 md:grid-cols-2">
      <Card title="Exclusions">
        {#if excl?.ok}
          {#if excl.data.length}
            <p class="text-sm text-gray-700">{fmt(excl.data.length)} excluded features.</p>
          {:else}
            <p class="text-sm text-gray-500">No exclusions.</p>
          {/if}
        {:else if excl && !excl.ok}
          <p class="text-sm text-red-700">{errorText(excl)}</p>
        {:else}
          <Spinner />
        {/if}
      </Card>

      <Card title="Genome map">
        {#if gmap?.ok}
          <p class="text-sm text-gray-700">
            {gmapCount ? `${fmt(gmapCount)} genome entries.` : 'No genome map for this reference.'}
          </p>
        {:else if gmap && !gmap.ok}
          <p class="text-sm text-gray-500">Not available (HTTP {gmap.status}).</p>
        {:else}
          <Spinner />
        {/if}
      </Card>
    </div>
  </div>
{/if}
