// Fake data for the rack-lookup mockup.

/** Items grouped by a key, groups in first-seen order. */
export function groupBy<T>(
  items: T[],
  key: (t: T) => string,
): { key: string; items: T[] }[] {
  const by = new Map<string, T[]>();
  for (const t of items) {
    const k = key(t);
    by.set(k, [...(by.get(k) ?? []), t]);
  }
  return [...by].map(([k, v]) => ({ key: k, items: v }));
}

const N = 96;
const SAMPLES = Array.from(
  { length: N },
  (_, i) => `IGRC.${String(i + 1).padStart(4, "0")}`,
);

export type Tube =
  | { pos: string; kind: "empty" }
  | { pos: string; kind: "study"; tube: string; study: number; sample: string }
  | { pos: string; kind: "problem"; tube: string; problem: string };

export const RACK = {
  id: "RS-0412",
  scanned: "Dec 4, 14:02",
  file: "RS-0412_20261204_1402.csv",
};
export const RACK_STUDIES = [
  "Infant gut, Rady cohort",
  "Harvard Forest soil warming",
  "Coral bleaching 2026",
];
export const ROWS = "ABCDEFGH".split("");
export const COLS = Array.from({ length: 12 }, (_, i) => i + 1);

export const TUBES: Tube[] = (() => {
  const out: Tube[] = [];
  let n = 0;
  for (const c of COLS)
    for (const r of ROWS) {
      const pos = `${r}${String(c).padStart(2, "0")}`;
      const k = (c - 1) * 8 + ROWS.indexOf(r);
      const tube = `03638${String(29000 + k * 37).padStart(5, "0")}`;
      if (k >= 88) out.push({ pos, kind: "empty" });
      else if (pos === "A07")
        out.push({
          pos,
          kind: "problem",
          tube: "0363829110",
          problem: "Not in Qiita",
        });
      else if (pos === "E10")
        out.push({
          pos,
          kind: "problem",
          tube: "0363830441",
          problem: "Not in Qiita",
        });
      else if (pos === "C11")
        out.push({
          pos,
          kind: "problem",
          tube: "NO READ",
          problem: "Unreadable barcode",
        });
      else if (pos === "F02" || pos === "G02")
        out.push({
          pos,
          kind: "problem",
          tube: "0363801177",
          problem: "Same tube ID twice",
        });
      else if (pos === "D09")
        out.push({ pos, kind: "problem", tube, problem: "Sample retired" });
      else {
        const study = c <= 7 ? 0 : c <= 10 ? 1 : 2;
        out.push({
          pos,
          kind: "study",
          tube,
          study,
          sample:
            study === 0
              ? SAMPLES[n++ % N]
              : study === 1
                ? `HF.S${200 + k}`
                : `CB26.${k}`,
        });
      }
    }
  return out;
})();
