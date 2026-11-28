// TanStack Virtual's core, driven by runes. The published Svelte adapter is a store
// that doesn't follow getter options; this takes its options as a function, re-reads
// them in an effect, and copies the visible range into state on every change.
import { untrack } from 'svelte';
import {
  Virtualizer,
  elementScroll,
  measureElement,
  observeElementOffset,
  observeElementRect,
  type VirtualItem
} from '@tanstack/virtual-core';

export type VirtualOptions = {
  count: number;
  enabled: boolean;
  horizontal?: boolean;
  estimateSize: (index: number) => number;
  /** Read in the options function, so the virtualizer re-attaches once it is bound. */
  scrollElement: HTMLElement | null;
  overscan?: number;
  /** Indexes always rendered (a pinned column). */
  keep?: number[];
};

export type Virtual = {
  readonly items: VirtualItem[];
  readonly total: number;
  measure: (node: Element) => void;
  scrollToIndex: (index: number) => void;
};

export function createVirtual(opts: () => VirtualOptions): Virtual {
  let items = $state.raw<VirtualItem[]>([]);
  let total = $state(0);
  const sync = () => {
    items = v.getVirtualItems();
    total = v.getTotalSize();
  };
  const build = (o: VirtualOptions) => ({
    count: o.count,
    enabled: o.enabled,
    horizontal: o.horizontal ?? false,
    estimateSize: o.estimateSize,
    getScrollElement: () => o.scrollElement,
    overscan: o.overscan ?? 8,
    scrollToFn: elementScroll,
    observeElementRect,
    observeElementOffset,
    measureElement,
    rangeExtractor: o.keep?.length
      ? (r: { startIndex: number; endIndex: number }) => {
          // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local to the range extractor, never state
          const out = new Set(o.keep);
          const lo = Math.max(0, r.startIndex - (o.overscan ?? 8));
          const hi = Math.min(o.count - 1, r.endIndex + (o.overscan ?? 8));
          for (let i = lo; i <= hi; i++) out.add(i);
          return [...out].filter((i) => i < o.count).sort((a, b) => a - b);
        }
      : undefined,
    onChange: () => sync()
  });
  const v = new Virtualizer<HTMLElement, Element>(build(opts()) as never);

  $effect(() => {
    v.setOptions(build(opts()) as never);
    v._willUpdate();
    untrack(sync);
  });
  $effect(() => v._didMount());

  return {
    get items() {
      return items;
    },
    get total() {
      return total;
    },
    measure: (node) => v.measureElement(node),
    scrollToIndex: (i) => v.scrollToIndex(i, { align: 'auto' })
  };
}
