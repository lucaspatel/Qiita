<script lang="ts">
  // Asks before something that cannot be undone. The confirm button names the action.
  import type { Snippet } from 'svelte';
  import Button from './Button.svelte';
  import Modal from './Modal.svelte';

  let {
    open = $bindable(false),
    title,
    confirmLabel,
    tone = 'danger',
    busy = false,
    onconfirm,
    children
  }: {
    open?: boolean;
    title: string;
    confirmLabel: string;
    tone?: 'danger' | 'primary';
    busy?: boolean;
    onconfirm: () => void;
    children?: Snippet;
  } = $props();
</script>

<Modal bind:open {title} size="sm">
  {#if children}<div class="text-sm text-gray-700">{@render children()}</div>{/if}
  {#snippet footer()}
    <Button onclick={() => (open = false)}>Cancel</Button>
    <Button variant={tone} loading={busy} onclick={onconfirm}>{confirmLabel}</Button>
  {/snippet}
</Modal>
