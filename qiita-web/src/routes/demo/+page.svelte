<script lang="ts">
  // Unlinked demos for review. The Grid's configurations live under /demo/grid, where its
  // browser tests drive them.
  import PageHeading from '$lib/ui/PageHeading.svelte';
  import Tabs from '$lib/ui/Tabs.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';
  import ComponentGallery from './ComponentGallery.svelte';
  import LogoGallery from './LogoGallery.svelte';
  import LoadingGallery from './LoadingGallery.svelte';
  import FeatureTableDemo from './FeatureTableDemo.svelte';
  import IdeasTab from './ideas/IdeasTab.svelte';

  let tab = $state('logo');
</script>

<PageHeading title="Demos" subtitle="You're not supposed to see this!" />

<p class="mb-4 text-sm"><TextLink href="/demo/load-run">Load a run, mocked</TextLink> · <TextLink href="/demo/grid">Grid</TextLink></p>

<div class="mb-6 border-b border-gray-200">
  <Tabs label="Demos" bind:active={tab} tabs={[{ id: 'logo', label: 'Logo' }, { id: 'components', label: 'Components' }, { id: 'loading', label: 'Animations' }, { id: 'feature-table', label: 'Feature table' }, { id: 'ideas', label: 'Ideas' }]} />
</div>

{#if tab === 'logo'}<LogoGallery />{:else if tab === 'ideas'}<IdeasTab />{:else if tab === 'feature-table'}<FeatureTableDemo />{:else if tab === 'loading'}<LoadingGallery />{:else}<ComponentGallery />{/if}
