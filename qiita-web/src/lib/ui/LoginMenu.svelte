<script lang="ts">
  // Signed-out control: AuthRocket as the primary action, with a dropdown to
  // log in with a PAT — pasted, or (dev builds) loaded from the qiita CLI's
  // token file for this environment.
  import { auth } from '$lib/auth.svelte';
  import { beginLogin, loginIsSeamless } from '$lib/api';
  import { cliTokenExists, current, fetchCliToken } from '$lib/environment';
  import Button from './Button.svelte';
  import Icon from './Icon.svelte';
  import Menu from './Menu.svelte';
  import TextInput from './TextInput.svelte';

  let open = $state(false);
  let draft = $state('');
  let cliError = $state('');
  // Whether the CLI has a token file for this environment; the Load button
  // shows only when it does. Re-checked on each open, so a `qiita login` in
  // another terminal shows up without a reload.
  let onDisk = $state(false);

  $effect(() => {
    if (open && current) cliTokenExists(current.name).then((v) => (onDisk = v));
  });

  async function loadFromDisk() {
    if (!current) return;
    cliError = '';
    const r = await fetchCliToken(current.name);
    if (r.ok) draft = r.token;
    else cliError = r.detail;
  }
</script>

<div class="inline-flex rounded-md shadow-xs">
  <Button
    variant="primary"
    class="rounded-r-none shadow-none"
    onclick={(e) => {
      beginLogin();
      // A non-loopback origin can't receive the login back; offer the PAT box. The menu
      // closes on a click outside it, so this click must not reach the window.
      if (!loginIsSeamless()) {
        e.stopPropagation();
        open = true;
      }
    }}>Log in<span class="hidden sm:inline">&nbsp;with AuthRocket</span></Button
  >
  <Menu
    bind:open
    width="w-96"
    panelClass="top-full max-sm:w-[calc(100vw-2rem)]"
    class="flex"
    triggerClass="flex items-center rounded-r-md border-l border-teal-600 bg-teal-700 px-2 text-white hover:bg-teal-600"
  >
    {#snippet trigger()}
      <Icon name="chevron-down" class="size-4" />
      <span class="sr-only">Other ways to sign in</span>
    {/snippet}
    <div class="px-3 py-2">
      <label for="pat" class="mb-1 block text-xs font-medium text-gray-500">Log in with a personal access token</label>
      <div class="flex gap-2">
        {#if current && onDisk}
          <!-- The CLI's token file answers loopback only, so a phone on the LAN never has it. -->
          <Button size="xs" class="max-sm:hidden" title="~/.qiita/tokens/{current.name}" onclick={loadFromDisk}>Load from disk</Button>
          <span class="self-center text-xs text-gray-400 max-sm:hidden">or</span>
        {/if}
        <TextInput
          id="pat"
          type="password"
          placeholder="qk_…"
          size="xs"
          class="min-w-0 flex-1 max-sm:text-base"
          bind:value={draft}
          onkeydown={(e: KeyboardEvent) => e.key === 'Enter' && draft && auth.set(draft)}
        />
        <Button variant="primary" size="xs" disabled={!draft} onclick={() => auth.set(draft)}>Log in</Button>
      </div>
      {#if cliError}<p class="mt-1.5 text-xs text-red-700">{cliError}</p>{/if}
    </div>
  </Menu>
</div>
