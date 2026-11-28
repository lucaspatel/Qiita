<script lang="ts">
  // What a page shows a signed-out visitor in place of its content.
  import Card from './Card.svelte';
  import PanelMessage from './PanelMessage.svelte';
  let { what }: { what: string } = $props();
</script>

<Card><PanelMessage>Log in to {what}.</PanelMessage></Card>
