// What the spike-in view reads: the SynDNA masks over a study's (or one pool's)
// samples, each sample's per-insert reads under one, and its biological read count
// to set them against. Counts the caller already holds are used as given; otherwise
// they come from the pools' sample lists (wet_lab_admin+, one read a pool), falling
// back to a read per sample.
import { api, type MaskDefinition } from './api';
import { fitLadder, inferLevels, spikeFlags, type Fit, type SpikeFlag } from './spikein';

export type PoolRef = { run: number; pool: number };

export type SpikeRow = {
  prep_sample_idx: number;
  biosample: string;
  pool: number | null;
  reads: number[];
  syndna: number;
  biological: number | null;
  fit: Fit | null;
  flags: SpikeFlag[];
  /** Biological reads per SynDNA read. */
  load: number | null;
};

export type SpikeData = { mask_idx: number; levels: (number | null)[]; rows: SpikeRow[] };

const CONC = 8;
async function inBatches<T, R>(items: T[], f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let k = 0; k < items.length; k += CONC) out.push(...(await Promise.all(items.slice(k, k + CONC).map(f))));
  return out;
}

/** Live masks that counted SynDNA, over any of `pools`. */
export async function syndnaMasks(pools: PoolRef[]): Promise<MaskDefinition[]> {
  const found = new Map<number, MaskDefinition>();
  await inBatches(pools, async (p) => {
    const r = await api.masks(p.pool);
    if (!r.ok) return;
    for (const m of r.data.masks)
      if (m.status !== 'deprecated' && m.params?.resolved_syndna != null) found.set(m.mask_idx, m);
  });
  return [...found.values()].sort((a, b) => b.mask_idx - a.mask_idx);
}

export async function loadSpikeIn(
  mask_idx: number,
  scope: { studyIdx?: number; pools: PoolRef[]; biological?: Map<number, number | null> },
  onProgress?: (p: number) => void
): Promise<SpikeData> {
  const one = scope.studyIdx == null && scope.pools.length === 1;
  const r = await api.syndnaReadCounts(
    mask_idx,
    one ? { sequenced_pool_idx: scope.pools[0].pool } : { study_idx: scope.studyIdx }
  );
  if (!r.ok) throw new Error(`SynDNA counts: HTTP ${r.status} — ${r.detail}`);
  onProgress?.(0.3);

  const bio = scope.biological ?? (await biologicalCounts(scope, onProgress));
  const levels = inferLevels(r.data.samples.map((s) => s.read_counts));
  const rows = r.data.samples.map((s): SpikeRow => {
    const syndna = s.read_counts.reduce((a, b) => a + b, 0);
    const fit = fitLadder(s.read_counts, levels);
    const biological = bio.get(s.prep_sample_idx) ?? null;
    return {
      prep_sample_idx: s.prep_sample_idx,
      biosample: s.biosample_accession ?? `prep sample ${s.prep_sample_idx}`,
      pool: s.sequenced_pool_idx ?? null,
      reads: s.read_counts,
      syndna,
      biological,
      fit,
      flags: spikeFlags(s.read_counts, fit),
      load: biological != null && syndna > 0 ? biological / syndna : null
    };
  });
  onProgress?.(1);
  return { mask_idx, levels, rows };
}

// Biological reads by prep_sample: per pool when allowed, else per sample.
async function biologicalCounts(
  scope: { studyIdx?: number; pools: PoolRef[] },
  onProgress?: (p: number) => void
): Promise<Map<number, number | null>> {
  const bio = new Map<number, number | null>();
  let done = 0;
  const lists = await inBatches(scope.pools, async (p) => {
    const l = await api.poolSamples(p.run, p.pool);
    onProgress?.(0.3 + (0.7 * ++done) / Math.max(1, scope.pools.length));
    return l;
  });
  if (lists.every((l) => l.ok)) {
    for (const l of lists)
      if (l.ok) for (const s of l.data.samples) bio.set(s.prep_sample_idx, s.biological_read_count_r1r2);
  } else if (scope.studyIdx != null) {
    const idxs = await api.sequencedSampleIdxs(scope.studyIdx);
    if (!idxs.ok) throw new Error(`Sample list: HTTP ${idxs.status} — ${idxs.detail}`);
    done = 0;
    await inBatches(idxs.data.idxs, async (ss) => {
      const s = await api.studySequencedSample(scope.studyIdx!, ss);
      if (s.ok) bio.set(s.data.prep_sample_idx, s.data.biological_read_count_r1r2);
      onProgress?.(0.3 + (0.7 * ++done) / idxs.data.idxs.length);
    });
  }
  return bio;
}
