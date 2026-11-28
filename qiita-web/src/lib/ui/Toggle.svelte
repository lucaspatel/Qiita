<script lang="ts">
  // An on/off switch (Tailwind UI: toggles), for a setting that applies at once.
  import { cn } from '$lib/utils';

  let {
    checked = $bindable(false),
    label,
    disabled = false,
    onchange,
    class: className = ''
  }: { checked?: boolean; label: string; disabled?: boolean; onchange?: (checked: boolean) => void; class?: string } = $props();
</script>

<label class={cn('inline-flex items-center gap-2 text-sm text-gray-700', disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer', className)}>
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    {disabled}
    class="relative inline-flex h-5 w-9 shrink-0 rounded-full p-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 {checked ? 'bg-teal-600' : 'bg-gray-200'}"
    onclick={() => {
      checked = !checked;
      onchange?.(checked);
    }}
  >
    <span class="size-4 rounded-full bg-white shadow-xs ring-1 ring-gray-900/5 transition-transform {checked ? 'translate-x-4' : ''}"></span>
  </button>
  <span aria-hidden="true">{label}</span>
</label>
