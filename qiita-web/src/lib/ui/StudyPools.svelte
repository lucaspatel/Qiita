<script lang="ts">
  // The study's "Processing & data" section — the lineage DAG. The pools summary
  // (count · platform · samples) now lives in the study's Details tab.
  import StudyLineage from './StudyLineage.svelte';

  let { studyIdx, studyHandle }: { studyIdx: number; studyHandle: string | null } = $props();
</script>

<StudyLineage {studyIdx} {studyHandle} />
