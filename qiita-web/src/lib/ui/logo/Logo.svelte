<script lang="ts" module>
  import { MIINT, MIINT_ADVANCE, QIITA, Q_COUNTER, Q_OUTER } from './glyphs';
  import { LEAVES, type LeafKind } from './leaves';

  export type Theme = 'dark' | 'light';
  export type Variant = 'wordmark' | 'descriptor' | 'q';
  export type { LeafKind };

  export const PALETTE = {
    dark: { ink: '#ffffff', leaf: '#6ee7b7', tile: '#115e59' },
    light: { ink: '#134e4a', leaf: '#10b981', tile: '#ffffff' }
  };

  // Font units (see glyphs.ts), measured from the rendered art with a 30-unit margin. The
  // descriptor sets MIINT under "iita", beside the Q's tail.
  const VIEW: Record<Variant, number[]> = {
    wordmark: [0, -904, 3019, 1105],
    descriptor: [0, -904, 3019, 1279],
    q: [-3, -704, 665, 911]
  };
  // MIINT spans from the first i's stem to the end of the a, tucked just under the baseline.
  const MIINT_AT = { x: 706, y: 345, scale: 1255 / MIINT_ADVANCE };
  // Where the stem's tip rests, the leaf's length, and how far it leans right (degrees). The leaf
  // sits on the bottom of the Q's tail and stands a little taller than the Q, ~120 units clear of
  // the letter before it.
  const PLACE = {
    wordmark: { x: 2245, y: 123, len: 880, lean: 26 },
    descriptor: { x: 2245, y: 123, len: 880, lean: 26 },
    q: null
  };
</script>

<script lang="ts">
  // The Qiita logo: the wordmark, the wordmark with MIINT, or the Q alone where space is tight.
  let {
    leaf = 'mint',
    variant,
    theme,
    mono = false,
    tile = false,
    height = 40
  }: { leaf?: LeafKind; variant: Variant; theme: Theme; mono?: boolean; tile?: boolean; height?: number } = $props();
  const uid = $props.id();
  const p = $derived(PALETTE[theme]);
  const leafFill = $derived(mono ? p.ink : p.leaf);
  // A tile is square: the art's box, widened or heightened about its center.
  const view = $derived.by(() => {
    const [x, y, w, h] = VIEW[variant];
    if (!tile) return [x, y, w, h];
    const side = Math.max(w, h);
    return [x + w / 2 - side / 2, y + h / 2 - side / 2, side, side];
  });
  const at = $derived(PLACE[variant]);
  const shape = $derived(LEAVES[leaf]);
  // Offset the leaf's origin so its stem tip lands on the resting point.
  const origin = $derived.by(() => {
    if (!at) return [0, 0];
    const [ex, ey] = shape.stemEnd, a = (at.lean * Math.PI) / 180;
    return [at.x - at.len * (ex * Math.cos(a) - ey * Math.sin(a)), at.y - at.len * (ex * Math.sin(a) + ey * Math.cos(a))];
  });
  // On a tile the mark shrinks to leave a margin; the groove needs ~12px of leaf to stay crisp.
  const inset = $derived(tile ? 0.74 : 1);
  const groove = $derived(!!at && (height * at.len * inset) / view[3] >= 12);
  const cx = $derived(view[0] + view[2] / 2), cy = $derived(view[1] + view[3] / 2);
</script>

<svg viewBox={view.join(' ')} height={height} width={(height * view[2]) / view[3]} aria-label="Qiita" role="img" class="shrink-0">
  {#if tile}
    <rect x={view[0]} y={view[1]} width={view[2]} height={view[3]} rx={view[2] * 0.22} fill={p.tile} />
  {/if}
  <g transform="translate({cx} {cy}) scale({inset}) translate({-cx} {-cy})">
    <path d={variant === 'q' ? Q_OUTER + Q_COUNTER : QIITA} fill={p.ink} />
    {#if variant === 'descriptor'}
      <path d={MIINT} fill={leafFill} transform="translate({MIINT_AT.x} {MIINT_AT.y}) scale({MIINT_AT.scale})" />
    {/if}
    {#if at}
    <g transform="translate({origin[0]} {origin[1]}) rotate({at.lean}) scale({at.len})">
      {#if groove}
        <mask id="{uid}-v" maskUnits="userSpaceOnUse" x="-1" y="-1.2" width="2" height="1.5">
          <rect x="-1" y="-1.2" width="2" height="1.5" fill="white" />
          <path d={shape.midrib} fill="black" />
        </mask>
      {/if}
      <path d={shape.stem} fill={leafFill} />
      <circle cx={shape.stemEnd[0]} cy={shape.stemEnd[1]} r="0.018" fill={leafFill} />
      <path d={shape.blade} fill={leafFill} mask={groove ? `url(#${uid}-v)` : undefined} />
    </g>
    {/if}
  </g>
</svg>
