<script lang="ts">
  import { auth } from '$lib/auth.svelte';
  import { api, type ApiResult, type PrepProtocol } from '$lib/api';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import Card from '$lib/ui/Card.svelte';
  import LoginPrompt from '$lib/ui/LoginPrompt.svelte';
  import PanelMessage from '$lib/ui/PanelMessage.svelte';
  import Grid, { type Col } from '$lib/ui/grid/Grid.svelte';

  let res = $state<ApiResult<PrepProtocol[]> | null>(null);
  let loading = $state(false);

  async function load() {
    loading = true;
    res = await api.prepProtocols();
    loading = false;
  }
  $effect(() => {
    if (auth.isSet && res === null && !loading) load();
    else if (!auth.isSet) res = null;
  });

  const rows = $derived(res?.ok ? res.data : []);
  const columns: Col<PrepProtocol>[] = [
    { name: 'prep_protocol_idx', label: '#', align: 'right' },
    { name: 'name', label: 'Name' },
    { name: 'description', label: 'Description', wrap: true },
    { name: 'retired', label: 'Retired', value: (p) => (p.retired ? 'yes' : 'no') }
  ];
</script>

<PageHeading title="Prep protocols" subtitle="Library-preparation protocols configured on this deployment." />

{#if !auth.isSet}
  <LoginPrompt what="view prep protocols" />
{:else if res && !res.ok}
  <Card><PanelMessage error={res} retry={load} /></Card>
{:else}
  <Card bodyClass="">
    <Grid {columns} {rows} search={false} count={false} columnMenu={false} empty={loading ? 'Loading…' : 'No prep protocols.'} />
  </Card>
{/if}
