<script lang="ts">
  import { auth } from '$lib/auth.svelte';
  import { api, type ApiResult, type Reference } from '$lib/api';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Button from '$lib/ui/Button.svelte';
  import LoginPrompt from '$lib/ui/LoginPrompt.svelte';
  import PanelMessage from '$lib/ui/PanelMessage.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';
  import StatusPill from '$lib/ui/StatusPill.svelte';
  import Grid, { type Col } from '$lib/ui/grid/Grid.svelte';

  let res = $state<ApiResult<Reference[]> | null>(null);
  let loading = $state(false);

  async function load() {
    loading = true;
    res = await api.references();
    loading = false;
  }

  // Auto-load once signed in; reset when the token is cleared.
  $effect(() => {
    if (auth.isSet && res === null && !loading) load();
    else if (!auth.isSet) res = null;
  });

  const rows = $derived(res?.ok ? res.data : []);
  const columns: Col<Reference>[] = [
    { name: 'name', label: 'Name', cell: nameCell },
    { name: 'version', label: 'Version' },
    { name: 'kind', label: 'Kind', value: (r) => r.kind.replace(/_/g, ' ') },
    { name: 'status', label: 'Status', cell: statusCell, filter: 'select' },
    { name: 'is_host', label: 'Host', value: (r) => (r.is_host ? 'host' : null) },
    { name: 'created_at', label: 'Created', value: (r) => r.created_at.slice(0, 10) }
  ];
</script>

{#snippet nameCell(r: Reference)}<TextLink href="/references/{r.reference_idx}">{r.name}</TextLink>{/snippet}
{#snippet statusCell(r: Reference)}<StatusPill status={r.status} />{/snippet}

<PageHeading title="References" subtitle="Loaded reference databases and artifact sequence sets.">
  {#snippet actions()}
    <Button onclick={load} disabled={!auth.isSet} {loading}>{loading ? 'Loading…' : 'Reload'}</Button>
  {/snippet}
</PageHeading>

{#if !auth.isSet}
  <LoginPrompt what="browse references" />
{:else if res && !res.ok}
  <Card><PanelMessage error={res} retry={load} /></Card>
{:else}
  <Card bodyClass="">
    <Grid {columns} {rows} searchPlaceholder="Filter references…" columnMenu={false} empty={loading ? 'Loading…' : 'No references.'} />
  </Card>
{/if}
