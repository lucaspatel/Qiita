<script lang="ts">
  // metameq validates against host-type- and sample-type-specific rules, so every
  // row needs a host type and a sample type. When neither a known column nor a value
  // sniff found them (result.needsTypeResolution), this asks: for each axis, read an
  // existing column, or apply one type to every row. Its answer is a TypeResolution
  // the caller passes back to `metameq.validate`.
  import type { TypeResolution, TypeTaxonomy, ResolvedAxisContext } from '$lib/pyodide/types';
  import Modal from '$lib/ui/Modal.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Button from '$lib/ui/Button.svelte';
  import SegmentedControl from '$lib/ui/SegmentedControl.svelte';

  let {
    open = $bindable(false),
    taxonomy,
    columns,
    context = null,
    onresolve,
    oncancel
  }: {
    open?: boolean;
    taxonomy: TypeTaxonomy;
    /** The metadata's own columns, for the "read a column" option. */
    columns: string[];
    /** What inference already found, to pre-fill a detected column. */
    context?: { host: ResolvedAxisContext | null; sample: ResolvedAxisContext | null } | null;
    onresolve: (resolution: TypeResolution) => void;
    oncancel?: () => void;
  } = $props();

  type Mode = 'column' | 'value';
  type Axis = { mode: Mode; column: string; value: string };

  // A column inference detected starts in column mode; otherwise one value for all.
  function seed(ctx: ResolvedAxisContext | null | undefined): Axis {
    if (ctx && (ctx.mode === 'inferred' || ctx.mode === 'column' || ctx.mode === 'present') && ctx.column) {
      return { mode: 'column', column: ctx.column, value: '' };
    }
    return { mode: 'value', column: columns[0] ?? '', value: '' };
  }

  let host = $state<Axis>({ mode: 'value', column: '', value: '' });
  let sample = $state<Axis>({ mode: 'value', column: '', value: '' });
  // Seed from inference each time the modal opens (reading the props here, inside the
  // effect, keeps them reactive and re-seeds a reused instance on the next prompt).
  let seeded = false;
  $effect(() => {
    if (open && !seeded) {
      host = seed(context?.host);
      sample = seed(context?.sample);
      seeded = true;
    } else if (!open) {
      seeded = false;
    }
  });

  const allSampleTypes = $derived(Object.keys(taxonomy.hostOfSampleType).sort());
  // When one host value is chosen, the sample value list narrows to that host's
  // types; otherwise (a column, or no host value yet) offer every sample type.
  const sampleOptions = $derived(
    host.mode === 'value' && host.value ? (taxonomy.sampleTypesByHost[host.value] ?? []) : allSampleTypes
  );

  const axisReady = (a: Axis) => (a.mode === 'column' ? !!a.column : !!a.value);
  const ready = $derived(axisReady(host) && axisReady(sample));

  function pick(a: Axis) {
    return a.mode === 'column' ? { column: a.column } : { value: a.value };
  }

  function apply() {
    if (!ready) return;
    onresolve({ host: pick(host), sample: pick(sample) });
    open = false;
  }

  function cancel() {
    oncancel?.();
    open = false;
  }
</script>

<Modal bind:open title="What are these samples?">
  <div class="space-y-5 text-sm">
    <p class="text-gray-600">Pick the host and sample type to validate against.</p>

    {#snippet axisField(label: string, a: Axis, valueOptions: string[])}
      <div class="rounded-md border border-gray-200 p-3">
        <div class="mb-2 flex items-center justify-between">
          <span class="font-medium text-gray-900">{label}</span>
          <SegmentedControl
            size="xs"
            label="{label} from"
            bind:value={a.mode}
            options={[
              { value: 'column', label: 'A column', disabled: !columns.length },
              { value: 'value', label: 'One value for all' }
            ]}
          />
        </div>

        {#if a.mode === 'column'}
          {#if columns.length}
            <Select bind:value={a.column} class="w-full">
              {#each columns as col (col)}
                <option value={col}>{col}</option>
              {/each}
            </Select>
          {:else}
            <p class="text-xs text-gray-500">No columns.</p>
          {/if}
        {:else}
          <Select bind:value={a.value} class="w-full">
            <option value="" disabled>Select a {label.toLowerCase()}…</option>
            {#each valueOptions as opt (opt)}
              <option value={opt}>{opt}</option>
            {/each}
          </Select>
          {#if valueOptions.length === 0}
            <p class="mt-1 text-xs text-gray-500">Pick a host first.</p>
          {/if}
        {/if}
      </div>
    {/snippet}

    {@render axisField('Host type', host, taxonomy.hostTypes)}
    {@render axisField('Sample type', sample, sampleOptions)}
  </div>
  {#snippet footer()}
    <Button onclick={cancel}>Cancel</Button>
    <Button variant="primary" disabled={!ready} onclick={apply}>Validate</Button>
  {/snippet}
</Modal>
