<script lang="ts">
  import type { Sev } from './report';
  import { statusIcon } from './fqicon';
  let { sev }: { sev: Sev } = $props();
</script>

<!-- A raw snippet draws once; the key redraws it when the call changes. -->
{#key sev}{@render statusIcon(sev)}{/key}
