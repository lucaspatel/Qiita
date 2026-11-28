<script lang="ts">
  // Top-bar environment control, styled like the account menu beside it.
  // A dot marks the environment (teal = prod, amber = anything else); the menu
  // switches environments in a dev build, and links to the full card on /profile.
  import {
    current,
    environmentLabel,
    envs,
    isProduction,
    PRODUCTION_NAME,
    switchable,
    switchTo
  } from '$lib/environment';
  import { cn } from '$lib/utils';
  import Icon from './Icon.svelte';
  import Menu from './Menu.svelte';
  import MenuItem from './MenuItem.svelte';

  let open = $state(false);
  const dot = (prod: boolean) => (prod ? 'bg-teal-500' : 'bg-amber-500');
</script>

<Menu bind:open width="w-64" triggerClass="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-gray-700 hover:bg-gray-100">
  {#snippet trigger()}
    <span class={cn('size-2 rounded-full', dot(isProduction()))}></span>
    <span class="font-medium">{environmentLabel()}</span>
    {#if switchable}<Icon name="chevron-down" class="size-4 text-gray-400" />{/if}
  {/snippet}
  <p class="px-3 pt-1.5 pb-1 text-xs font-medium text-gray-500">Environment</p>
  {#each envs as env (env.name)}
    {@const active = env.name === current?.name}
    <MenuItem {active} onclick={() => switchTo(env.name)}>
      <span class={cn('size-2 shrink-0 rounded-full', dot(env.name === PRODUCTION_NAME))}></span>
      <span class="min-w-0 flex-1">
        <span class="block font-medium">{env.name}</span>
        <span class="block truncate font-mono text-xs text-gray-500">{env.origin}</span>
      </span>
      {#if active}<Icon name="check" class="size-4 text-teal-600" />{/if}
    </MenuItem>
  {:else}
    <p class="px-3 py-2 font-mono text-xs text-gray-500">{location.origin}</p>
  {/each}
  <div class="my-1 border-t border-gray-100"></div>
  <MenuItem href="/profile#environment">Manage environments</MenuItem>
</Menu>
