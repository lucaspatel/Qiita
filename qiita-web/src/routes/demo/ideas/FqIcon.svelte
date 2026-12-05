<script lang="ts">
  import type { Severity } from './data';
  import { statusIcon } from './fqicon';
  let { sev }: { sev: Severity } = $props();
</script>

<!-- A raw snippet draws once; the key redraws it when the call changes. -->
{#key sev}{@render statusIcon(sev)}{/key}
