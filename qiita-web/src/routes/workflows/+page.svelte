<script lang="ts">
  import { auth } from '$lib/auth.svelte';
  import { api } from '$lib/api';
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import LoginPrompt from '$lib/ui/LoginPrompt.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';
  import EnaImportModal from '$lib/ui/EnaImportModal.svelte';
  import LoadRunModal from '$lib/ui/LoadRunModal.svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { isAdminRole } from '$lib/roles';

  // --- ENA import (admin-only; opens the batch submit/status modal) ---
  let enaOpen = $state(false);

  // --- Load a run: open while the URL says `?load=run`, so a reload reopens it at the
  // load it follows; closing drops the load's params. ---
  const loadOpen = $derived(page.url.searchParams.get('load') === 'run');
  function setLoad(on: boolean) {
    const u = new URL(page.url);
    if (on) u.searchParams.set('load', 'run');
    else for (const k of ['load', 'run', 'pool', 'study']) u.searchParams.delete(k);
    goto(u.pathname + u.search, { replaceState: true, keepFocus: true, noScroll: true });
  }

  // Always show the card (like the CLI's visible-but-403'd verb); disable it with a
  // reason, distinguishing "not admin" from "backend unreachable".
  let adminState = $state<'loading' | 'admin' | 'denied' | 'unreachable'>('loading');
  $effect(() => {
    if (!auth.isSet) {
      adminState = 'loading';
      return;
    }
    adminState = 'loading';
    api.whoami().then((r) => {
      adminState = r.ok ? (isAdminRole(r.data.system_role) ? 'admin' : 'denied') : 'unreachable';
    });
  });
  const enaGateReason = $derived(
    adminState === 'loading'
      ? 'Checking your access…'
      : adminState === 'denied'
        ? 'Requires wet-lab admin.'
        : adminState === 'unreachable'
          ? 'Admin status unavailable — backend unreachable.'
          : ''
  );

  // Not wired up yet: shown so the page names every processing step.
  const PROCESSING = [
    { title: 'Mask reads', text: 'Filter host reads and count spike-ins over a pool’s loaded reads.' },
    { title: 'Denoise ASVs', text: 'Denoise an amplicon pool’s reads into ASVs.' },
    { title: 'Assemble long reads', text: 'Assemble and bin masked long reads into genomes.' },
    { title: 'Align reads', text: 'Align masked reads to a reference, or to a sample’s own assembly.' }
  ];
</script>

<PageHeading title="Workflows" subtitle="Trigger a workflow to add or process data within Qiita-MIINT.">
  {#snippet actions()}
    <TextLink href="/references" class="py-1 text-sm">References</TextLink>
    <span class="text-gray-300" aria-hidden="true">·</span>
    <TextLink href="/prep-protocols" class="py-1 text-sm">Prep protocols</TextLink>
  {/snippet}
</PageHeading>

{#if !auth.isSet}
  <LoginPrompt what="submit workflows" />
{:else}
  {#snippet gated(label: string, onclick: () => void)}
    <Button variant="primary" {onclick} disabled={adminState !== 'admin'} title={enaGateReason}>{label}</Button>
  {/snippet}
  {#snippet gateNote()}
    {#if adminState !== 'admin'}
      <p class="mt-1 text-xs {adminState === 'unreachable' ? 'text-amber-700' : 'text-gray-500'}">{enaGateReason}</p>
    {/if}
  {/snippet}

  <h2 class="mb-2 text-sm font-semibold text-gray-900">Ingestion</h2>
  <div class="mb-8 grid gap-4 sm:grid-cols-2">
    <Card title="Import from ENA">
      {#snippet actions()}{@render gated('Import', () => (enaOpen = true))}{/snippet}
      <p class="text-sm text-gray-600">Pull a public INSDC study into Qiita by accession — reads plus harmonized metadata.</p>
      {@render gateNote()}
    </Card>
    <Card title="Load a run">
      {#snippet actions()}{@render gated('Load', () => setLoad(true))}{/snippet}
      <p class="text-sm text-gray-600">Register a sequenced run's samples from its pre-prep sheet and load their reads.</p>
      {@render gateNote()}
    </Card>
  </div>

  <h2 class="mb-2 text-sm font-semibold text-gray-900">Processing</h2>
  <div class="grid gap-4 sm:grid-cols-2">
    {#each PROCESSING as w (w.title)}
      <div class="opacity-50" aria-disabled="true">
        <Card title={w.title}>
          {#snippet actions()}
            <Button disabled>Run</Button>
          {/snippet}
          <p class="text-sm text-gray-600">{w.text}</p>
        </Card>
      </div>
    {/each}
  </div>
{/if}

<EnaImportModal bind:open={enaOpen} />
{#if loadOpen}<LoadRunModal bind:open={() => loadOpen, setLoad} />{/if}
