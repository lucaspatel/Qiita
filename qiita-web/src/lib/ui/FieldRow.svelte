<script lang="ts">
  // One `name: value` row of a field list (the study's Details tab, a lineage node's
  // settings): labels humanized when the setting is on, timestamps formatted, a
  // nested object as its own list, and `link` turning a value into an outside link.
  import { settings } from '$lib/settings.svelte';
  import { fmtDate } from '$lib/utils';
  import { isPrincipalField, principalFieldLabel } from '$lib/people.svelte';
  import PrincipalName from './PrincipalName.svelte';
  import Icon from './Icon.svelte';

  let {
    name,
    value,
    link
  }: { name: string; value: unknown; link?: (name: string, value: unknown) => string | null } = $props();

  const href = $derived(value == null || value === '' ? null : (link?.(name, value) ?? null));
  // A principal idx reads as a person: "Owner", not "Owner Index".
  const person = $derived(settings.namePrincipals && isPrincipalField(name));
</script>

<div class="flex gap-2 text-sm">
  <dt class="w-44 shrink-0 font-medium text-gray-500">{person ? principalFieldLabel(name) : name}</dt>
  <dd class="min-w-0 break-words text-gray-900">
    {#if value == null || value === ''}
      —
    {:else if person && typeof value === 'number'}
      <PrincipalName idx={value} />
    {:else if href}
      <a href={href} target="_blank" rel="noopener" class="text-teal-700 hover:underline"
        >{value}<Icon name="external-link" class="ml-0.5 inline size-3 align-[-1px]" /></a
      >
    {:else if name.endsWith('_at')}
      {fmtDate(value)}
    {:else if typeof value === 'object'}
      {@const entries = Object.entries(value as Record<string, unknown>)}
      {#if entries.length}
        <dl class="space-y-0.5">
          {#each entries as [sk, sv] (sk)}
            <div class="flex gap-2">
              <dt class="w-40 shrink-0 text-gray-400">{sk}</dt>
              <dd class="min-w-0 break-words text-gray-700">{sv == null || sv === '' ? '—' : String(sv)}</dd>
            </div>
          {/each}
        </dl>
      {:else}
        <span class="text-gray-400">(empty)</span>
      {/if}
    {:else}
      {String(value)}
    {/if}
  </dd>
</div>
