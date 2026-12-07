<script lang="ts">
  import type { Snippet } from 'svelte';
  let {
    open = $bindable(false),
    title = '',
    size = 'md',
    flush = false,
    beforeclose,
    children,
    footer
  }: {
    open?: boolean;
    title?: string;
    /** `sm` is a standard dialog; `full` fills the viewport, for a dialog whose
     *  content is a table, and drops the body padding so the table runs edge to
     *  edge as in a Card. A change of size animates, so a dialog can open small and
     *  grow once it has something wide to show. */
    size?: 'sm' | 'md' | 'full';
    /** No body padding at any size, for content that pads itself. */
    flush?: boolean;
    /** Asked before ✕, Escape or the backdrop closes the dialog; false keeps it open. */
    beforeclose?: () => boolean;
    children: Snippet;
    /** The dialog's actions, right-aligned under the body: Cancel, then the action. */
    footer?: Snippet;
  } = $props();

  // A change of size grows the panel from the height it had: the new content
  // renders at once, so without this the height would jump and only the width ease.
  let panel = $state<HTMLDivElement>();
  const titleId = $props.id();
  let from = 0;
  $effect.pre(() => {
    void size;
    from = panel?.offsetHeight ?? 0;
  });
  $effect(() => {
    void size;
    const el = panel;
    const to = el?.offsetHeight ?? 0;
    if (el && from && to !== from)
      el.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: 300, easing: 'ease-out' });
  });

  function close() {
    if (beforeclose?.() !== false) open = false;
  }
  function onkey(e: KeyboardEvent) {
    if (open && e.key === 'Escape') close();
  }
</script>

<svelte:window onkeydown={onkey} />

{#if open}
  <div class="fixed inset-0 z-50 flex items-center justify-center p-4">
    <button
      type="button"
      class="absolute inset-0 bg-gray-900/50"
      aria-label="Close"
      onclick={close}
    ></button>
    <div
      bind:this={panel}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      class="relative z-10 flex w-full flex-col overflow-hidden rounded-lg bg-white shadow-xl transition-[max-width] duration-300 ease-out {size ===
      'full'
        ? 'h-[calc(100vh-2rem)] max-h-[calc(100vh-2rem)] max-w-[calc(100vw-2rem)]'
        : `h-auto max-h-[85vh] ${size === 'sm' ? 'max-w-2xl' : 'max-w-5xl'}`}"
    >
      <div class="flex items-center justify-between border-b border-gray-200 px-4 py-3">
        <h3 id={titleId} class="text-sm font-semibold text-gray-900">{title}</h3>
        <button
          class="inline-flex size-8 items-center justify-center rounded text-gray-400 hover:bg-gray-100 hover:text-gray-600"
          onclick={close}
          aria-label="Close">✕</button
        >
      </div>
      <div class="min-h-0 flex-1 overflow-auto {size === 'full' || flush ? '' : 'p-4'}">
        {@render children()}
      </div>
      {#if footer}
        <div class="flex shrink-0 justify-end gap-2 border-t border-gray-200 px-4 py-3">{@render footer()}</div>
      {/if}
    </div>
  </div>
{/if}
