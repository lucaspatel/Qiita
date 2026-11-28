<script lang="ts">
  // Environment picker for /profile. Also shown signed out: the fix for "no
  // token here" is often "switch to where you have one".
  import { current, envs, switchable, switchTo } from '$lib/environment';
  import { hasTokenFor } from '$lib/auth.svelte';
  import Button from './Button.svelte';
  import Card from './Card.svelte';
</script>

<div id="environment">
  <Card title="Environment">
    {#if current === null}
      <p class="text-sm text-gray-700">
        This site talks to its own control plane at <span class="font-mono">{location.origin}</span>.
      </p>
    {:else}
      <ul class="divide-y divide-gray-100 rounded-md ring-1 ring-gray-200">
        {#each envs as env (env.name)}
          {@const active = env.name === current.name}
          {@const hasToken = hasTokenFor(env.name)}
          <li class="flex items-center justify-between gap-3 px-3 py-2 text-sm">
            <div class="min-w-0">
              <p class="font-medium text-gray-900">
                {env.name}
                {#if active}<span class="ml-1 text-xs font-normal text-teal-700">active</span>{/if}
              </p>
              <p class="truncate font-mono text-xs text-gray-500">{env.origin}</p>
            </div>
            <div class="flex shrink-0 items-center gap-3">
              <span class="text-xs {hasToken ? 'text-green-700' : 'text-gray-400'}"
                >{hasToken ? 'token set' : 'no token'}</span
              >
              {#if !active && switchable}
                <Button size="xs" onclick={() => switchTo(env.name)}>Switch</Button>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </Card>
</div>
