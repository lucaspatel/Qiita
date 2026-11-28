// Leaf geometry for the logo candidates. Each leaf is drawn base at the origin, tip at y = -1:
// a smooth outline from a width profile around a midline that bends right toward the tip, then,
// for mint, saw teeth laid along that outline by arc length. The midrib is one tapered groove
// knocked out of the blade.

export type Pt = readonly [number, number];
export type LeafKind = 'leaf' | 'mint';
export type LeafShape = { blade: string; midrib: string; stem: string; stemEnd: Pt };

const f = (n: number) => n.toFixed(3);
const poly = (pts: Pt[]) => 'M' + pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L') + 'Z';

type Spec = {
  width: (t: number) => number;
  bend: number;
  lean: [number, number]; // right/left side scale, for a little asymmetry
  // Teeth over [from, to] of each side's length; `size` is the tooth height as a fraction of
  // the tooth's own length along the edge.
  teeth?: { from: number; to: number; count: number; size: number; hook: number };
  groove: number;
};

const SPECS: Record<LeafKind, Spec> = {
  // Lanceolate, pointed at both ends.
  leaf: {
    width: (t) => 0.25 * Math.sin(Math.PI * Math.pow(t, 0.78)),
    bend: 0.07,
    lean: [1.06, 0.94],
    groove: 0.062
  },
  // Mint, after a photographed leaf: broad ovate blade widest a third of the way up, rounded
  // base, gently convex sides to an acute tip; regular saw teeth from a fifth of the way up to
  // short of the tip, each a straight-to-convex outer edge leaning tipward and a short back-cut.
  mint: {
    width: (t) => 0.76 * Math.pow(t, 0.45) * Math.pow(1 - t, 0.96),
    bend: 0.04,
    lean: [1.04, 0.96],
    teeth: { from: 0.17, to: 0.95, count: 9.5, size: 0.32, hook: 0.22 },
    groove: 0.034
  }
};

const mid = (s: Spec, t: number) => s.bend * t * t;

// One side of the outline, base to tip, before teeth.
function smoothSide(s: Spec, sign: 1 | -1, n: number): Pt[] {
  return Array.from({ length: n + 1 }, (_, i): Pt => {
    const t = i / n;
    return [mid(s, t) + sign * s.width(t) * s.lean[sign > 0 ? 0 : 1], -t];
  });
}

function toothed(s: Spec, side: Pt[], sign: 1 | -1): Pt[] {
  const k = s.teeth;
  if (!k) return side;
  const cum = [0];
  for (let i = 1; i < side.length; i++)
    cum.push(cum[i - 1] + Math.hypot(side[i][0] - side[i - 1][0], side[i][1] - side[i - 1][1]));
  const L = cum[cum.length - 1];
  const s0 = k.from * L, s1 = k.to * L, step = (s1 - s0) / k.count;
  return side.map(([x, y], i) => {
    const a = cum[i];
    if (a <= s0 || a >= s1) return [x, y];
    const u = (a - s0) / step;
    const tooth = Math.floor(u), ph = u - tooth;
    // Teeth shrink toward the tip: the last few taper away so the point stays clean.
    const scale = Math.min(1, (k.count - tooth - ph) / 3.5) * Math.min(1, (tooth + ph) / 1.4);
    // Outer edge: between straight and convex, ending in a sharp point.
    const h = (0.5 * ph + 0.5 * (1 - (1 - ph) ** 2)) * scale;
    const j = Math.min(i + 1, side.length - 1), b = Math.max(i - 1, 0);
    const tx = side[j][0] - side[b][0], ty = side[j][1] - side[b][1];
    const tl = Math.hypot(tx, ty) || 1;
    // Outward normal: right of the direction of travel on the right side, left on the left.
    const nx = (sign * -ty) / tl, ny = (sign * tx) / tl;
    // The teeth sit 0.4 of their height inside the smooth outline, but that inset grows as the
    // square of the ramp: where the teeth start, they rise out of the base curve with no dip.
    const out = step * k.size * (h - 0.4 * scale * scale);
    // Pushing the point forward along the edge makes the back-cut lean back: a hooked saw tooth.
    const fwd = step * k.hook * h;
    return [x + nx * out + (tx / tl) * fwd, y + ny * out + (ty / tl) * fwd];
  });
}

function blade(s: Spec): string {
  const n = s.teeth ? 480 : 96;
  const right = toothed(s, smoothSide(s, 1, n), 1);
  const left = toothed(s, smoothSide(s, -1, n), -1);
  return poly([...right, ...left.reverse()]);
}

// A band along a quadratic curve, width(t) wide at each point.
function taper(p0: Pt, p1: Pt, p2: Pt, width: (t: number) => number, n = 24): string {
  const at = (t: number): Pt => [
    (1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0],
    (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1]
  ];
  const a: Pt[] = [], b: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const [x, y] = at(t);
    const [x2, y2] = at(Math.min(1, t + 0.01));
    const [x1, y1] = at(Math.max(0, t - 0.01));
    const len = Math.hypot(x2 - x1, y2 - y1) || 1;
    const nx = -(y2 - y1) / len, ny = (x2 - x1) / len;
    const w = width(t) / 2;
    a.push([x + nx * w, y + ny * w]);
    b.push([x - nx * w, y - ny * w]);
  }
  return poly([...a, ...b.reverse()]);
}

function build(kind: LeafKind): LeafShape {
  const s = SPECS[kind];
  // The groove follows the midline from inside the base, pointed at both ends, so the base stays
  // solid where the stem joins.
  const g = s.groove;
  const midrib =
    kind === 'mint'
      ? taper([mid(s, 0.08), -0.08], [mid(s, 0.48) - 0.03, -0.48], [mid(s, 0.88), -0.88], (t) =>
          g * Math.sin(Math.PI * Math.min(1, t / 0.3) / 2) * (1 - 0.8 * t)
        )
      : taper([mid(s, 0.1), -0.1], [mid(s, 0.4) - 0.012, -0.4], [mid(s, 0.78), -0.78], (t) =>
          g * Math.sin((Math.PI / 2) * Math.min(1, t / 0.18)) * (1 - 0.82 * t)
        );
  // The stem grows out of the base, continuing the midline and curling back a little; it tapers
  // from the blade to a rounded tip.
  const stemEnd: Pt = [-0.04, 0.13];
  const stem = taper([0, -0.08], [0, 0.04], stemEnd, (t) => 0.062 - 0.026 * t);
  return { blade: blade(s), midrib, stem, stemEnd };
}

export const LEAVES: Record<LeafKind, LeafShape> = { leaf: build('leaf'), mint: build('mint') };
