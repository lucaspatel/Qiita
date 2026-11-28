<script lang="ts">
  // Binds TextInput, Textarea and Select to state the test can read and set.
  import Select from '../Select.svelte';
  import TextInput from '../TextInput.svelte';
  import Textarea from '../Textarea.svelte';

  let { kind }: { kind: 'input' | 'textarea' | 'select' } = $props();
  let text = $state<string | null>('first');
  let choice = $state<string | null>(null);
</script>

{#if kind === 'input'}
  <TextInput bind:value={text} aria-label="Field" />
{:else if kind === 'textarea'}
  <Textarea bind:value={text} aria-label="Field" />
{:else}
  <Select bind:value={choice} aria-label="Field">
    <option value={null}>Choose…</option>
    <option value="a">Apple</option>
    <option value="b">Banana</option>
  </Select>
{/if}
<output>{kind === 'select' ? String(choice) : text}</output>
<button type="button" onclick={() => (kind === 'select' ? (choice = 'b') : (text = 'from outside'))}>Set</button>
