<script lang="ts">
  // A stat tile: label, headline number, a note under it. `tone` colors the number
  // for a state (with the note saying which), never for identity.
  let { label, value, note = '', tone }: { label: string; value: string; note?: string; tone?: 'warn' | 'fail' | 'ok' } = $props();
  const TONE = { warn: 'text-amber-700', fail: 'text-red-700', ok: 'text-green-700' };
</script>

<div class="rounded-lg bg-white px-4 py-3 shadow-sm ring-1 ring-gray-200">
  <p class="truncate text-xs font-medium text-gray-500">{label}</p>
  <p class="mt-1 text-2xl font-semibold tracking-tight tabular-nums {tone ? TONE[tone] : 'text-gray-900'}">{value}</p>
  {#if note}<p class="truncate text-xs text-gray-500">{note}</p>{/if}
</div>
