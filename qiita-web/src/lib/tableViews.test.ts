import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./environment', () => ({ scopedKey: (k: string) => k }));

import type { LineageGroup, LineageNode } from './lineage/model';
import { isViewId, loadViews, saveViews, viewId, viewLabel, withViews, type TableView } from './tableViews';

const KEY = 'qiita-web:table-views:7:amplicon';
let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k)
  });
});
afterEach(() => vi.unstubAllGlobals());

const view: TableView = { from: 'asv', taxonomy: { name: 'gg2', version: '2024.09' } };

describe('saved feature-table views', () => {
  it('saves views per study and protocol and loads them back', () => {
    saveViews(7, 'amplicon', [view]);
    expect(loadViews(7, 'amplicon')).toEqual([view]);
    expect(loadViews(8, 'amplicon')).toEqual([]);
  });

  it('saving no views clears the entry', () => {
    saveViews(7, 'amplicon', [view]);
    saveViews(7, 'amplicon', []);
    expect(store.has(KEY)).toBe(false);
  });

  it('keeps only well-formed views from an old or hand-edited entry', () => {
    store.set(KEY, JSON.stringify([view, null, { from: 'x' }, { from: 'y', taxonomy: { name: 'n', version: 2 } }]));
    expect(loadViews(7, 'amplicon')).toEqual([view]);
  });

  it('reads a corrupt entry as no views, and clears it', () => {
    for (const raw of ['{not json', '{"from":"asv"}', '"text"']) {
      store.set(KEY, raw);
      expect(loadViews(7, 'amplicon')).toEqual([]);
      expect(store.has(KEY)).toBe(false);
    }
  });

  it('works without storage', () => {
    const fail = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', { getItem: fail, setItem: fail, removeItem: fail });
    expect(loadViews(7, 'amplicon')).toEqual([]);
    expect(() => saveViews(7, 'amplicon', [view])).not.toThrow();
  });
});

describe('withViews', () => {
  const node = (id: string, kind: LineageNode['kind']): LineageNode => ({
    id,
    kind,
    label: id,
    detail: null,
    counts: {},
    value_label: null,
    superseded: null
  });
  const group: LineageGroup = {
    prep_protocol: 'amplicon',
    nodes: [node('reads', 'reads'), node('asv', 'product')],
    edges: [{ source: 'reads', target: 'asv' }],
    samples: [
      {
        prep_sample_idx: 1,
        biosample_idx: 1,
        label: 'S1',
        label_source: 'export_entity_id',
        sequencing_run_idx: null,
        sequenced_pool_idx: null,
        cells: { asv: { state: 'completed', value: 10 } }
      }
    ]
  };

  it('names a view by its reference', () => {
    expect(viewId(view)).toBe('view:asv@gg2/2024.09');
    expect(isViewId(viewId(view))).toBe(true);
    expect(isViewId('asv')).toBe(false);
    expect(viewLabel(view)).toBe('gg2 2024.09');
  });

  it('adds a view as a node off the table it reads, each sample carrying that table\'s cell', () => {
    const g = withViews(group, [view]);
    const id = viewId(view);
    expect(g.nodes.at(-1)).toMatchObject({ id, kind: 'product', label: 'Feature table', detail: 'classified by gg2 2024.09' });
    expect(g.edges.at(-1)).toEqual({ source: 'asv', target: id });
    expect(g.samples[0].cells[id]).toEqual(group.samples[0].cells.asv);
  });

  it('leaves out a view whose table is gone or is not a product', () => {
    expect(withViews(group, [{ ...view, from: 'gone' }, { ...view, from: 'reads' }])).toBe(group);
  });
});
