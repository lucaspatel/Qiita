<script lang="ts">
  // The admin console: system-admin actions that otherwise mean dropping to the
  // qiita-admin CLI — change a user's role, revoke their tokens, and retune the
  // dispatch throttle (fan-out). The server enforces every gate (system_admin +
  // scope); this page only shows the controls to a system_admin and reports what
  // the server did. Markup follows Tailwind Plus "Application UI" (action panels,
  // alerts, badges, tables), in the app's teal.
  import { auth } from '$lib/auth.svelte';
  import {
    api,
    SYSTEM_ROLES,
    type FanoutCohort,
    type PrincipalLookup,
    type SystemRole,
    type Whoami
  } from '$lib/api';
  import { isSystemAdmin } from '$lib/roles';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import Card from '$lib/ui/Card.svelte';
  import Select from '$lib/ui/Select.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import Button from '$lib/ui/Button.svelte';
  import TextInput from '$lib/ui/TextInput.svelte';
  import Badge, { type BadgeTone } from '$lib/ui/Badge.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import LoginPrompt from '$lib/ui/LoginPrompt.svelte';
  import PanelMessage, { errorText } from '$lib/ui/PanelMessage.svelte';
  import Spinner from '$lib/ui/Spinner.svelte';
  import Grid, { type Col } from '$lib/ui/grid/Grid.svelte';

  const roleBadge: Record<SystemRole, BadgeTone> = {
    user: 'gray',
    wet_lab_admin: 'blue',
    system_admin: 'indigo'
  };

  let me = $state<Whoami | null>(null);
  let meErr = $state('');
  const authorized = $derived(!!me && isSystemAdmin(me.system_role));
  $effect(() => {
    if (auth.isSet && me === null && !meErr) {
      api.whoami().then((r) => (r.ok ? (me = r.data) : (meErr = errorText(r))));
    } else if (!auth.isSet) {
      me = null;
    }
  });
  $effect(() => {
    if (authorized && cohorts === null) loadFanout();
  });

  // --- principals ------------------------------------------------------------
  let email = $state('');
  let principal = $state<PrincipalLookup | null>(null);
  let lookupErr = $state('');
  let lookingUp = $state(false);
  let roleChoice = $state<SystemRole>('user');
  let reason = $state('');
  let roleBusy = $state(false);
  let roleMsg = $state('');
  let roleErr = $state('');
  let revokeOpen = $state(false);
  let revokeBusy = $state(false);
  let revokeMsg = $state('');

  function resetPrincipalMessages() {
    roleMsg = '';
    roleErr = '';
    revokeMsg = '';
  }

  async function lookup() {
    if (!email.trim() || lookingUp) return;
    lookingUp = true;
    lookupErr = '';
    principal = null;
    resetPrincipalMessages();
    const r = await api.lookupPrincipalByEmail(email.trim());
    if (r.ok) {
      principal = r.data;
      roleChoice = r.data.system_role;
    } else {
      lookupErr = r.status === 404 ? 'No principal with that email (they may not have logged in yet).' : errorText(r);
    }
    lookingUp = false;
  }

  async function changeRole() {
    if (!principal || roleBusy) return;
    roleBusy = true;
    resetPrincipalMessages();
    const r = await api.setPrincipalSystemRole(principal.principal_idx, roleChoice, reason);
    if (r.ok) {
      principal = { ...principal, system_role: roleChoice };
      reason = '';
      roleMsg = `Role set to ${roleChoice}.`;
    } else {
      roleErr = errorText(r);
    }
    roleBusy = false;
  }

  async function revokeAll() {
    if (!principal || revokeBusy) return;
    revokeBusy = true;
    resetPrincipalMessages();
    const r = await api.revokeAllPrincipalTokens(principal.principal_idx);
    revokeOpen = false;
    if (r.ok) {
      revokeMsg = `Revoked ${r.data.revoked_token_idxs.length} token(s)${r.data.already_revoked_count ? ` (${r.data.already_revoked_count} already revoked)` : ''}.`;
    } else {
      roleErr = `Revoke failed: ${errorText(r)}`;
    }
    revokeBusy = false;
  }

  // --- fan-out (dispatch throttle) -------------------------------------------
  let cohorts = $state<FanoutCohort[] | null>(null);
  let fanoutErr = $state('');
  let fanoutMsg = $state('');
  let caps = $state<Record<string, string>>({});
  // A cap or pump in flight: the cohort buttons send nothing more until it answers.
  let fanoutBusy = $state(false);
  const ckey = (c: FanoutCohort) => `${c.kind}:${c.key}`;
  const cohortCols: Col<FanoutCohort>[] = [
    { name: 'label', label: 'Cohort', cell: cohortCell },
    { name: 'held', label: 'Held', align: 'right' },
    { name: 'running', label: 'Running', align: 'right' },
    { name: 'failed', label: 'Failed', align: 'right', cell: failedCell },
    { name: 'max_inflight', label: 'Cap', cell: capCell },
    { name: 'new_cap', label: 'New cap', sortable: false, cell: newCapCell },
    { name: 'actions', label: '', sortable: false, cell: cohortActionsCell }
  ];

  async function loadFanout() {
    fanoutErr = '';
    const r = await api.fanoutCohorts();
    if (r.ok) cohorts = r.data.cohorts;
    else {
      cohorts = [];
      fanoutErr = errorText(r);
    }
  }

  async function setCap(c: FanoutCohort, clear = false) {
    if (fanoutBusy) return;
    fanoutMsg = '';
    fanoutErr = '';
    const raw = caps[ckey(c)];
    const value = clear ? null : Number(raw);
    if (!clear && (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 100)) {
      fanoutErr = 'Cap must be a whole number from 1 to 100.';
      return;
    }
    fanoutBusy = true;
    const r = await api.setFanoutOverride(c.kind, c.key, value);
    fanoutBusy = false;
    if (r.ok) {
      fanoutMsg = `${c.label}: ${clear ? 'override cleared' : `cap ${value}`}, released ${r.data.released.length} ticket(s).`;
      caps = { ...caps, [ckey(c)]: '' };
      await loadFanout();
    } else fanoutErr = errorText(r);
  }

  async function pump(c: FanoutCohort) {
    if (fanoutBusy) return;
    fanoutMsg = '';
    fanoutErr = '';
    fanoutBusy = true;
    const r = await api.pumpFanout(c.kind, c.key);
    fanoutBusy = false;
    if (r.ok) {
      fanoutMsg = `${c.label}: pumped, released ${r.data.released.length} ticket(s).`;
      await loadFanout();
    } else fanoutErr = errorText(r);
  }
</script>

{#snippet cohortCell(c: FanoutCohort)}
  <div class="font-medium text-gray-900">{c.label}</div>
  <div class="font-mono text-xs text-gray-500">{c.kind} · {c.key}</div>
{/snippet}
{#snippet failedCell(c: FanoutCohort)}<span class={c.failed ? 'font-medium text-red-700' : ''}>{c.failed}</span>{/snippet}
{#snippet capCell(c: FanoutCohort)}
  {c.max_inflight}{#if c.override !== null}<Badge tone="indigo" shape="full" class="ml-1">override</Badge>{/if}
{/snippet}
{#snippet newCapCell(c: FanoutCohort)}
  <TextInput type="number" size="xs" min="1" max="100" placeholder="1–100" aria-label="New cap for {c.label}" bind:value={caps[ckey(c)]} class="w-24" />
{/snippet}
{#snippet cohortActionsCell(c: FanoutCohort)}
  <div class="text-right">
    <Button size="xs" class="mr-1" onclick={() => setCap(c)} disabled={!caps[ckey(c)] || fanoutBusy}>Set</Button>
    {#if c.override !== null}<Button size="xs" class="mr-1" onclick={() => setCap(c, true)} disabled={fanoutBusy}>Clear</Button>{/if}
    <Button size="xs" onclick={() => pump(c)} disabled={fanoutBusy}>Pump</Button>
  </div>
{/snippet}

{#snippet alert(kind: 'error' | 'success', text: string)}
  <Alert tone={kind}>{text}</Alert>
{/snippet}

<PageHeading title="Admin" subtitle="System administration — users, roles, and dispatch throttle." />

{#if !auth.isSet}
  <LoginPrompt what="use the admin console" />
{:else if meErr}
  <Card><PanelMessage tone="error">{meErr}</PanelMessage></Card>
{:else if me && !authorized}
  <Card><PanelMessage>This console is for system administrators. You are signed in as <span class="font-medium">{me.system_role}</span>.</PanelMessage></Card>
{:else if authorized}
  <div class="space-y-6">
    <!-- Principals: look up by email, then change role / revoke tokens. -->
    <Card title="Principals">
      <div class="max-w-xl text-sm text-gray-500">Find a user by email to change their system role or revoke their tokens.</div>
      <form class="mt-4 sm:flex sm:items-center sm:gap-3" onsubmit={(e) => { e.preventDefault(); lookup(); }}>
        <div class="w-full sm:max-w-xs">
          <TextInput type="email" placeholder="you@example.com" aria-label="Email" bind:value={email} />
        </div>
        <Button type="submit" variant="primary" size="md" class="mt-3 w-full sm:mt-0 sm:w-auto" disabled={lookingUp || !email.trim()}>{lookingUp ? 'Looking up…' : 'Look up'}</Button>
      </form>
      {#if lookupErr}<div class="mt-3">{@render alert('error', lookupErr)}</div>{/if}

      {#if principal}
        <div class="mt-5 border-t border-gray-100 pt-5">
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span class="font-medium text-gray-900">{email.trim()}</span>
            <span class="text-gray-500">principal #{principal.principal_idx}</span>
            <Badge tone={roleBadge[principal.system_role]} shape="full">{principal.system_role}</Badge>
            {#if principal.disabled}<Badge tone="red" shape="full">disabled</Badge>{/if}
            {#if principal.retired}<Badge shape="full">retired</Badge>{/if}
          </div>

          <div class="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-[auto_1fr_auto] sm:items-center">
            <Select bind:value={roleChoice} aria-label="System role" class="w-full sm:w-48">
              {#each SYSTEM_ROLES as r (r)}<option value={r}>{r}</option>{/each}
            </Select>
            <TextInput placeholder="Reason (recorded in the audit log)" aria-label="Reason" bind:value={reason} />
            <Button variant="primary" size="md" onclick={changeRole} disabled={roleBusy || roleChoice === principal.system_role}>{roleBusy ? 'Saving…' : 'Change role'}</Button>
          </div>

          <div class="mt-4 flex flex-wrap items-center gap-3">
            <Button variant="danger" size="md" onclick={() => (revokeOpen = true)}>Revoke all tokens</Button>
            <span class="text-xs text-gray-500">Signs the user out of every session and CLI.</span>
          </div>

          {#if roleMsg}<div class="mt-3">{@render alert('success', roleMsg)}</div>{/if}
          {#if roleErr}<div class="mt-3">{@render alert('error', roleErr)}</div>{/if}
          {#if revokeMsg}<div class="mt-3">{@render alert('success', revokeMsg)}</div>{/if}
        </div>
      {/if}
    </Card>

    <!-- Dispatch throttle: per-cohort in-flight cap + pump. -->
    <Card title="Dispatch throttle" bodyClass="">
      <div class="flex items-center justify-between px-4 py-3 sm:px-6">
        <p class="max-w-xl text-sm text-gray-500">Fan-out cohorts with held or in-flight work, or a set override. Retune the in-flight cap, or pump to release more now.</p>
        <Button onclick={loadFanout}>Refresh</Button>
      </div>
      {#if fanoutErr}<div class="px-4 pb-3 sm:px-6">{@render alert('error', fanoutErr)}</div>{/if}
      {#if fanoutMsg}<div class="px-4 pb-3 sm:px-6">{@render alert('success', fanoutMsg)}</div>{/if}
      {#if cohorts === null}
        <Spinner />
      {:else if !cohorts.length}
        <PanelMessage>No cohorts are holding work. Nothing to throttle right now.</PanelMessage>
      {:else}
        <Grid
          columns={cohortCols}
          rows={cohorts}
          search={false}
          count={false}
          columnMenu={false}
          rowClass={(c) => (c.fail_stopped ? 'bg-red-50/40' : '')}
        />
      {/if}
    </Card>

    <p class="text-xs text-gray-500">
      Ticket cancellation lives on each job's page; mask deletion is a destructive CLI action. Both are gated to system_admin on the server.
    </p>
  </div>
{/if}

<ConfirmDialog
  bind:open={revokeOpen}
  title="Revoke all tokens?"
  confirmLabel={revokeBusy ? 'Revoking…' : 'Revoke all'}
  busy={revokeBusy}
  onconfirm={revokeAll}
>
  <p>Revoke every token for <span class="font-medium">{email.trim()}</span> (principal #{principal?.principal_idx}). They'll be signed out of every session and CLI and must log in again. This can't be undone.</p>
</ConfirmDialog>
