<script lang="ts">
  import Modal from '../Modal.svelte';

  let open = $state(true);
</script>

<Modal bind:open title="Edit study">
  <p>Body text</p>
  {#snippet footer()}<button type="button">Save</button>{/snippet}
</Modal>
<output>{open ? 'open' : 'closed'}</output>
