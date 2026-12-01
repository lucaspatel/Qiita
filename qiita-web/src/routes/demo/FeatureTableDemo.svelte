<script lang="ts">
  // A mock feature-table answer, parsed as the study page parses the control plane's,
  // in the study page's grid. Download BIOM writes it with miint in the browser.
  import { parseFeatureTable } from '$lib/featureTable';
  import { featureTableAnswer, type AnswerRow } from '$lib/featureTable.fixture';
  import FeatureTableGrid from '$lib/ui/FeatureTableGrid.svelte';

  const N_SAMPLES = 8;
  const N_FEATURES = 40;
  const BASES = 'ACGT';
  const GENERA = ['Bacteroides', 'Prevotella', 'Faecalibacterium', 'Blautia', 'Ruminococcus', null];

  // Deterministic, so the demo looks the same on every load.
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  const samples = Array.from({ length: N_SAMPLES }, (_, i) => ({ export_id: `QM${i + 1}`, biosample: `SAMD0000${101 + i}` }));
  const sequences = Array.from({ length: N_FEATURES }, () => Array.from({ length: 150 }, () => BASES[Math.floor(rand() * 4)]).join(''));
  const rows: AnswerRow[] = [];
  for (const s of samples)
    sequences.forEach((sequence, f) => {
      // Fewer reads for the rarer features, and some features absent from a sample.
      if (rand() < 0.3) return;
      const genus = GENERA[f % GENERA.length];
      rows.push({
        sample: s.export_id,
        feature: `QF${f + 1}`,
        value: Math.max(1, Math.round(rand() * 400 * Math.exp(-f / 12))),
        sequence,
        md5: null,
        ranks: genus ? { domain: 'Bacteria', genus } : {}
      });
    });

  const table = parseFeatureTable(
    featureTableAnswer({ samples, taxonomy: { name: 'mock', version: '1' }, parameters: { trim: 150 } }, rows)
  );
</script>

<FeatureTableGrid {table} idHeader="Biosample" name="DEMO.short_read_amplicon" />
