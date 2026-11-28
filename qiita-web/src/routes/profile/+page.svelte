<script lang="ts">
  import { auth } from '$lib/auth.svelte';
  import { api, type ApiResult, type UserProfile, type ApiToken } from '$lib/api';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Checkbox from '$lib/ui/Checkbox.svelte';
  import LoginPrompt from '$lib/ui/LoginPrompt.svelte';
  import PanelMessage, { errorText } from '$lib/ui/PanelMessage.svelte';
  import TextInput from '$lib/ui/TextInput.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';
  import EnvironmentCard from '$lib/ui/EnvironmentCard.svelte';
  import Grid, { type Col } from '$lib/ui/grid/Grid.svelte';

  let profile = $state<ApiResult<UserProfile> | null>(null);
  let tokens = $state<ApiResult<ApiToken[]> | null>(null);
  const tokenCols: Col<ApiToken>[] = [
    { name: 'label', label: 'Label', cell: labelCell },
    { name: 'scopes', label: 'Scopes', value: (t) => t.scopes.length, cell: scopesCell },
    { name: 'created_at', label: 'Created', value: (t) => t.created_at.slice(0, 10) },
    { name: 'last_used_at', label: 'Last used', value: (t) => t.last_used_at?.slice(0, 10) },
    { name: 'expires_at', label: 'Expires', value: (t) => (t.expires_at ? t.expires_at.slice(0, 10) : 'never') },
    { name: 'revoke', label: '', sortable: false, cell: revokeCell }
  ];
  let saving = $state(false);
  let saveMsg = $state('');
  let saveErr = $state('');

  // editable form (seeded from the loaded profile)
  let form = $state({ affiliation: '', address: '', phone: '', orcid: '', receive_processing_emails: true });

  async function loadAll() {
    if (!auth.isSet) return;
    [profile, tokens] = await Promise.all([api.getProfile(), api.listTokens()]);
    if (profile.ok) {
      const p = profile.data;
      form = {
        affiliation: p.affiliation ?? '',
        address: p.address ?? '',
        phone: p.phone ?? '',
        orcid: p.orcid ?? '',
        receive_processing_emails: p.receive_processing_emails
      };
    }
  }
  $effect(() => {
    if (auth.isSet && profile === null) loadAll();
    else if (!auth.isSet) {
      profile = null;
      tokens = null;
    }
  });

  async function save() {
    saving = true;
    saveMsg = '';
    saveErr = '';
    const r = await api.updateProfile({
      affiliation: form.affiliation,
      address: form.address,
      phone: form.phone,
      orcid: form.orcid.trim() === '' ? null : form.orcid.trim(),
      receive_processing_emails: form.receive_processing_emails
    });
    if (r.ok) {
      profile = { ok: true, status: r.status, data: r.data };
      saveMsg = 'Saved.';
    } else {
      saveErr = errorText(r);
    }
    saving = false;
  }

  // The token being revoked: a second click while it is in flight sends nothing.
  let revoking = $state<number | null>(null);
  async function revoke(idx: number) {
    if (revoking !== null) return;
    revoking = idx;
    const r = await api.revokeToken(idx);
    if (r.ok) tokens = await api.listTokens();
    else saveErr = `revoke failed: ${errorText(r)}`;
    revoking = null;
  }

  const complete = $derived(profile?.ok ? profile.data.profile_complete : false);
</script>

{#snippet labelCell(t: ApiToken)}<span class="font-medium text-gray-900">{t.label}</span>{/snippet}
{#snippet scopesCell(t: ApiToken)}<span class="text-xs text-gray-500">{t.scopes.length} scopes</span>{/snippet}
{#snippet revokeCell(t: ApiToken)}
  <div class="text-right">
    {#if t.revoked_at}
      <span class="text-xs text-gray-500">revoked</span>
    {:else}
      <TextLink tone="danger" class="text-xs" onclick={() => revoke(t.token_idx)}>{revoking === t.token_idx ? 'Revoking…' : 'Revoke'}</TextLink>
    {/if}
  </div>
{/snippet}

<PageHeading title="Profile" subtitle="Your environment, profile, and API tokens." />

{#if !auth.isSet}
  <div class="space-y-6">
    <LoginPrompt what="manage your account" />
    <EnvironmentCard />
  </div>
{:else if profile && !profile.ok}
  <div class="space-y-6">
    <Card><PanelMessage error={profile} /></Card>
    <EnvironmentCard />
  </div>
{:else if profile?.ok}
  <div class="space-y-6">
    <Card title="Profile">
      <div class="grid grid-cols-1 gap-x-8 gap-y-6 md:grid-cols-3">
        <div class="md:col-span-1">
          <p class="text-sm text-gray-500">Signed in as</p>
          <p class="text-sm font-medium text-gray-900">{profile.data.email}</p>
          <p class="mt-1 text-xs text-gray-500">principal #{profile.data.principal_idx}</p>
          <div class="mt-3">
            {#if complete}
              <Badge tone="green">profile complete</Badge>
            {:else}
              <Badge tone="amber">profile incomplete</Badge>
              <p class="mt-2 text-xs text-gray-500">Fill affiliation, address, and phone to enable creating studies & biosamples.</p>
            {/if}
          </div>
        </div>

        <div class="space-y-4 md:col-span-2">
          {#each [['affiliation', 'Affiliation'], ['address', 'Address'], ['phone', 'Phone'], ['orcid', 'ORCID (optional)']] as [key, label] (key)}
            <div>
              <label class="mb-1 block text-sm font-medium text-gray-700" for={key}>{label}</label>
              <TextInput id={key} bind:value={form[key as 'affiliation' | 'address' | 'phone' | 'orcid']} />
            </div>
          {/each}
          <Checkbox bind:checked={form.receive_processing_emails} label="Receive processing emails" />

          <div class="flex items-center gap-3 pt-2">
            <Button variant="primary" onclick={save} disabled={saving}>{saving ? 'Saving…' : 'Save profile'}</Button>
            {#if saveMsg}<span class="text-sm text-green-700">{saveMsg}</span>{/if}
            {#if saveErr}<span class="text-sm text-red-700">{saveErr}</span>{/if}
          </div>
        </div>
      </div>
    </Card>

    <EnvironmentCard />

    <Card title="API tokens" bodyClass="">
      {#if tokens && !tokens.ok}
        <PanelMessage error={tokens} />
      {:else if tokens?.ok}
        <Grid
          columns={tokenCols}
          rows={tokens.data}
          search={false}
          count={false}
          columnMenu={false}
          empty="No tokens."
          rowClass={(t) => (t.revoked_at ? 'bg-gray-50 text-gray-500' : '')}
        />
        <p class="border-t border-gray-100 px-4 py-2 text-xs text-gray-500">
          Revoking the token this session is using will sign you out.
        </p>
      {/if}
    </Card>
  </div>
{/if}
