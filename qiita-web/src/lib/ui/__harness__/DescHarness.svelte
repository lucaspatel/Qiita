<script lang="ts">
  import DescItem from '../DescItem.svelte';
  import DescList from '../DescList.svelte';

  let { layout }: { layout?: 'rows' | 'grid' } = $props();
</script>

<DescList {layout}>
  <DescItem label="Title" title="The study's title">Gut study</DescItem>
  <DescItem label="Owner">Ada</DescItem>
</DescList>
