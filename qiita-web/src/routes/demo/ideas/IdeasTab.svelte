<script lang="ts">
  // Static mockups of proposed features on fake data, to choose what to build.
  import type { Component } from 'svelte';
  import { cn } from '$lib/utils';
  import Select from '$lib/ui/Select.svelte';
  import AlphaDiversity from './AlphaDiversity.svelte';
  import Attrition from './Attrition.svelte';
  import Extras from './Extras.svelte';
  import FailureTriage from './FailureTriage.svelte';
  import PlateHeatmap from './PlateHeatmap.svelte';
  import PoolQc from './PoolQc.svelte';
  import QcVerdict from './QcVerdict.svelte';
  import Resequenced from './Resequenced.svelte';
  import RunBarcodes from './RunBarcodes.svelte';
  import RunDashboard from './RunDashboard.svelte';
  import RunNextSteps from './RunNextSteps.svelte';
  import FastQc from './FastQc.svelte';
  import MissingMetadata from './MissingMetadata.svelte';
  import EnaStatus from './EnaStatus.svelte';
  import RackLookup from './RackLookup.svelte';
  import StudyDownloads from './StudyDownloads.svelte';

  const IDEAS: { id: string; label: string; view: Component }[] = [
    { id: 'pool-qc', label: 'Pool QC', view: PoolQc },
    { id: 'run', label: 'Run summary', view: RunDashboard },
    { id: 'next', label: 'Next steps', view: RunNextSteps },
    { id: 'barcodes', label: 'Barcodes', view: RunBarcodes },
    { id: 'failures', label: 'Failure triage', view: FailureTriage },
    { id: 'verdict', label: 'Sample QC', view: QcVerdict },
    { id: 'fastqc', label: 'FastQC', view: FastQc },
    { id: 'attrition', label: 'Attrition', view: Attrition },
    { id: 'plate', label: 'Plate heatmap', view: PlateHeatmap },
    { id: 'diversity', label: 'Diversity', view: AlphaDiversity },
    { id: 'reseq', label: 'Resequenced', view: Resequenced },
    { id: 'extras', label: 'Extras', view: Extras },
    { id: 'missing-metadata', label: 'Missing metadata', view: MissingMetadata },
    { id: 'ena-status', label: 'ENA status', view: EnaStatus },
    { id: 'rack', label: 'Rack lookup', view: RackLookup },
    { id: 'downloads', label: 'Downloads', view: StudyDownloads }
  ];
  let active = $state(IDEAS[0].id);
  const View = $derived(IDEAS.find((i) => i.id === active)!.view);
</script>

<div class="grid gap-6 lg:grid-cols-[11rem_minmax(0,1fr)]">
  <Select bind:value={active} aria-label="Idea" class="lg:hidden">
    {#each IDEAS as idea, i (idea.id)}<option value={idea.id}>{i + 1}. {idea.label}</option>{/each}
  </Select>
  <nav aria-label="Ideas" class="hidden lg:block">
    <ul class="space-y-0.5">
      {#each IDEAS as idea, i (idea.id)}
        <li>
          <button
            type="button"
            aria-current={active === idea.id ? 'page' : undefined}
            onclick={() => (active = idea.id)}
            class={cn(
              'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm font-medium',
              active === idea.id ? 'bg-gray-100 text-teal-700' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
            )}
          >
            <span class="w-4 text-right text-xs text-gray-400 tabular-nums">{i + 1}</span>{idea.label}
          </button>
        </li>
      {/each}
    </ul>
  </nav>
  <div class="min-w-0"><View /></div>
</div>
