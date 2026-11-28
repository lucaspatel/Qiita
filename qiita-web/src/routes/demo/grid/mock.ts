// Seeded fake data for the grid demo, so every reload shows the same tables.

export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(r: () => number, xs: readonly T[]) => xs[Math.floor(r() * xs.length)];

export type Run = {
  date: string;
  run: string;
  status: 'Reads ready' | 'Processing' | 'Failed' | 'No data';
  passing: number | null;
  samples: number;
  zero: number;
  reads: number;
  platform: string;
  instrument: string;
  studies: string[];
};

const PLATFORMS = ['Illumina', 'PacBio', 'Illumina', 'Illumina'] as const;
const MODELS: Record<string, string[]> = { Illumina: ['NovaSeq X Plus', 'MiSeq', 'iSeq 100'], PacBio: ['Revio', 'Sequel IIe'] };
const STUDIES = ['IBD CCFA', 'Earth Microbiome', 'Home Microbiome', 'Mother-Infant', 'American Gut', 'Soil Warming', 'Coral Holobiont'];

export function runs(n: number): Run[] {
  const r = rng(7);
  return Array.from({ length: n }, (_, i) => {
    const platform = pick(r, PLATFORMS);
    const d = new Date(Date.UTC(2026, 10, 27) - i * 86400000 * (1 + Math.floor(r() * 4)));
    const samples = 24 + Math.floor(r() * 360);
    return {
      date: d.toISOString().slice(0, 10),
      run: platform === 'PacBio' ? `r84${String(100 + i).padStart(3, '0')}_${d.toISOString().slice(0, 10).replace(/-/g, '')}` : `${d.toISOString().slice(2, 10).replace(/-/g, '')}_LH00${400 + i}_0${100 + i}_A22${i}XYZ`,
      status: pick(r, ['Reads ready', 'Reads ready', 'Reads ready', 'Processing', 'Failed', 'No data'] as const),
      passing: r() < 0.1 ? null : 0.6 + r() * 0.39,
      samples,
      zero: r() < 0.3 ? Math.floor(r() * 6) : 0,
      reads: Math.floor(samples * (2e5 + r() * 3e6)),
      platform,
      instrument: pick(r, MODELS[platform]),
      studies: Array.from(new Set(Array.from({ length: 1 + Math.floor(r() * 3) }, () => pick(r, STUDIES))))
    };
  });
}

const SAMPLE_TYPES = ['stool', 'saliva', 'skin', 'soil', 'seawater', 'blank', ''];
const HOSTS = ['Homo sapiens', 'Mus musculus', 'Canis lupus familiaris', 'not applicable', ''];
const COUNTRIES = ['USA', 'Mexico', 'Japan', 'Kenya', 'Brazil', 'Germany', 'missing: not collected'];

/** A study's metadata: one row per sample, `extra` free-text columns past the common ones. */
export function samples(n: number, extra = 0, seed = 11): { columns: string[]; rows: Record<string, string>[] } {
  const r = rng(seed);
  const extraCols = Array.from({ length: extra }, (_, i) => `field_${String(i + 1).padStart(2, '0')}`);
  const columns = ['sample_name', 'sample_type', 'host_scientific_name', 'collection_timestamp', 'country', 'latitude', 'longitude', 'elevation', 'description', ...extraCols];
  const rows = Array.from({ length: n }, (_, i) => {
    const row: Record<string, string> = {
      sample_name: `QS7.${String(i + 1).padStart(5, '0')}`,
      sample_type: pick(r, SAMPLE_TYPES),
      host_scientific_name: pick(r, HOSTS),
      collection_timestamp: r() < 0.05 ? '2026-13-40' : `202${Math.floor(r() * 6)}-${String(1 + Math.floor(r() * 12)).padStart(2, '0')}-${String(1 + Math.floor(r() * 28)).padStart(2, '0')}`,
      country: pick(r, COUNTRIES),
      latitude: (r() * 180 - 90).toFixed(4),
      longitude: (r() * 360 - 180).toFixed(4),
      elevation: String(Math.floor(r() * 3000)),
      description: r() < 0.1 ? 'A deliberately long description that runs well past the width of its column, to show how overflow is handled' : pick(r, ['', 'baseline', 'week 4', 'follow-up', 'control'])
    };
    for (const c of extraCols) row[c] = r() < 0.2 ? '' : (r() * 100).toFixed(2);
    return row;
  });
  return { columns, rows };
}

/** A dense view of a sparse feature table: samples × features, mostly zero. */
export function featureTable(nSamples: number, nFeatures: number) {
  const r = rng(3);
  const bases = 'ACGT';
  const features = Array.from({ length: nFeatures }, () => Array.from({ length: 12 }, () => bases[Math.floor(r() * 4)]).join(''));
  const rows = Array.from({ length: nSamples }, (_, i) => {
    const row: Record<string, string | number> = { sample: `QS1.${String(i + 1).padStart(4, '0')}` };
    features.forEach((f, j) => {
      const p = Math.exp(-j / 80);
      if (r() < p) row[f] = Math.floor(r() * 5000 * p) + 1;
    });
    return row;
  });
  return { features, rows };
}
