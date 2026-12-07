// The workflows a lineage node can be run through. The DAG offers a "Run workflow"
// launcher off every node that at least one of these applies to; picking one shows
// its form, and, for one that `takes` samples, the node's table becomes a checklist
// of the samples it can take. A workflow with no `form` is listed but not yet
// submittable. Not every entry submits a ticket: a view (a filtered feature table)
// is read on demand and only adds a dashed node.
import type { Component } from 'svelte';
import type { LineageGroup, LineageNode, LineageSample } from './lineage/model';
import { isViewId, type TableView } from './tableViews';
import ClassifyForm from './ui/ClassifyForm.svelte';

export type WorkflowFormProps = {
  /** The node's group's samples. */
  samples: LineageSample[];
  /** The prep_samples ticked in the node's table: what a submission covers. */
  chosen: number[];
  /** The node it runs from. */
  node: LineageNode;
  /** Called once a submission is in, to reload the lineage. */
  onSubmitted: () => void;
  /** Adds a view of the node's table (for a workflow that makes one), or opens the
   *  one already there. */
  onView: (view: Omit<TableView, 'from'>) => void;
  /** The views of the node's table already in the graph. */
  views: TableView[];
};

export type NodeWorkflow = {
  id: string;
  label: string;
  /** Why it can't be run yet, when it has no form. */
  note?: string;
  appliesTo: (node: LineageNode, group: LineageGroup) => boolean;
  /** Whether a sample can be submitted from this node, the rest unticked; absent
   *  for a workflow that doesn't run per sample, whose table stays as it is. */
  takes?: (sample: LineageSample, node: LineageNode) => boolean;
  form?: Component<WorkflowFormProps>;
};

// A feature table's own node (not a view of one).
const featureTable = (n: LineageNode) => n.kind === 'product' && !isViewId(n.id);

export const NODE_WORKFLOWS: NodeWorkflow[] = [
  {
    id: 'classify',
    label: "Filter by a reference's taxonomy",
    appliesTo: featureTable,
    form: ClassifyForm
  }
];

export const workflowsFor = (n: LineageNode, g: LineageGroup) =>
  NODE_WORKFLOWS.filter((w) => w.appliesTo(n, g));
