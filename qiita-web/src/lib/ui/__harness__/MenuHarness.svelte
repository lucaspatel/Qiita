<script lang="ts">
  import Menu from '../Menu.svelte';
  import MenuItem from '../MenuItem.svelte';

  let { onpick }: { onpick: () => void } = $props();
</script>

<Menu label="Account">
  {#snippet trigger()}<span aria-hidden="true">☰</span>{/snippet}
  <MenuItem onclick={onpick}>Sign out</MenuItem>
  <MenuItem href="#settings">Settings</MenuItem>
</Menu>
<button type="button">Elsewhere</button>
