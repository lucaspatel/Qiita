<script lang="ts">
  // A principal idx shown as the name this browser knows for it (`people`), in its own
  // color, with the idx and email on hover. No route names a principal for everyone, so
  // one this browser hasn't met reads "unknown user", the idx on hover; with names
  // turned off it is the bare idx.
  import { people } from '$lib/people.svelte';
  import { settings } from '$lib/settings.svelte';

  let { idx }: { idx: number | null | undefined } = $props();

  const person = $derived(idx == null ? undefined : people.all[idx]);
  const name = $derived(idx == null || !settings.namePrincipals ? null : people.name(idx));
  const hint = $derived(
    idx == null
      ? ''
      : [`user ID ${idx}`, person?.email && person.email !== name ? person.email : null]
          .filter(Boolean)
          .join(' · ')
  );
</script>

{#if idx == null}
  —
{:else if name}
  <!-- Its own color: the name is this browser's, standing in for what the API sent. -->
  <span title={hint} class="cursor-help text-sky-700">{name}</span>
{:else if settings.namePrincipals}
  <span title="User ID {idx}. Name them under Settings → People." class="cursor-help text-gray-500">unknown user</span>
{:else}
  <span class="tabular-nums">{idx}</span>
{/if}
