<script lang="ts">
  // Copies text to the clipboard and says "Copied" for a moment.
  import Button from './Button.svelte';
  import Icon from './Icon.svelte';

  let { text, label = 'Copy', size = 'xs' }: { text: string | (() => string); label?: string; size?: 'xs' | 'sm' } = $props();
  let copied = $state(false);
  let failed = $state(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(typeof text === 'function' ? text() : text);
      copied = true;
      setTimeout(() => (copied = false), 1200);
    } catch {
      failed = true;
      setTimeout(() => (failed = false), 2000);
    }
  }
</script>

<Button {size} onclick={copy}><Icon name="clipboard" class="size-3.5" />{copied ? 'Copied' : failed ? 'Copy failed' : label}</Button>
