<script lang="ts">
  // A status glyph that reads without color: tick, "!", cross, or a spinner arc.
  import { STATUS, type Sev } from './run.data';
  let { sev, size = 16, label }: { sev: Sev; size?: number; label?: string } = $props();
  const NAME = { pass: 'OK', warn: 'Warning', fail: 'Failed', run: 'Running' };
</script>

<svg width={size} height={size} viewBox="0 0 16 16" role="img" aria-label={label ?? NAME[sev]} class="shrink-0">
  <circle cx="8" cy="8" r="8" fill={STATUS[sev]} />
  <g stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none">
    {#if sev === 'pass'}<path d="M4.6 8.4 7 10.7 11.4 5.6" />
    {:else if sev === 'warn'}<path d="M8 4.2v4.6M8 11.7v.1" />
    {:else if sev === 'fail'}<path d="M5.4 5.4l5.2 5.2M10.6 5.4l-5.2 5.2" />
    {:else}<path d="M8 4.5a3.5 3.5 0 1 1-3.5 3.5" />{/if}
  </g>
</svg>
