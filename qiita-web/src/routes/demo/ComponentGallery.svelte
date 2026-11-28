<script lang="ts">
  // Every shared UI component in its states, to review the set as one system.
  import Alert from '$lib/ui/Alert.svelte';
  import Badge, { BADGE_TONE, type BadgeTone } from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Card from '$lib/ui/Card.svelte';
  import ChartTooltip from '$lib/ui/ChartTooltip.svelte';
  import Checkbox from '$lib/ui/Checkbox.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import CopyButton from '$lib/ui/CopyButton.svelte';
  import DescItem from '$lib/ui/DescItem.svelte';
  import DescList from '$lib/ui/DescList.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import LoginPrompt from '$lib/ui/LoginPrompt.svelte';
  import Menu from '$lib/ui/Menu.svelte';
  import MenuItem from '$lib/ui/MenuItem.svelte';
  import Pager from '$lib/ui/Pager.svelte';
  import PanelMessage from '$lib/ui/PanelMessage.svelte';
  import SegmentedControl from '$lib/ui/SegmentedControl.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Spinner from '$lib/ui/Spinner.svelte';
  import TextInput from '$lib/ui/TextInput.svelte';
  import TextLink from '$lib/ui/TextLink.svelte';
  import Textarea from '$lib/ui/Textarea.svelte';
  import Toggle from '$lib/ui/Toggle.svelte';

  let seg = $state('steps');
  let text = $state('QS25000');
  let pick = $state('a');
  let on = $state(true);
  let checked = $state(true);
  let confirm = $state(false);
  let page = $state(0);
</script>

{#snippet row(title: string)}<h3 class="mb-2 text-sm font-semibold text-gray-900">{title}</h3>{/snippet}

<div class="space-y-8">
  <section>
    {@render row('Button')}
    <div class="flex flex-wrap items-center gap-2">
      {#each ['primary', 'secondary', 'outline', 'danger', 'ghost'] as const as v (v)}<Button variant={v}>{v}</Button>{/each}
      <Button variant="primary" loading>Saving…</Button>
      <Button disabled>Disabled</Button>
      <Button size="xs">Extra small</Button>
      <Button size="md" variant="primary">Medium</Button>
      <Button href="/demo" variant="outline">A link</Button>
    </div>
  </section>

  <section>
    {@render row('Fields')}
    <div class="grid max-w-xl gap-3 sm:grid-cols-2">
      <TextInput bind:value={text} placeholder="QS…" aria-label="Study ID" />
      <TextInput value="bad value" invalid aria-label="An invalid field" />
      <TextInput value="mono, extra small" size="xs" mono aria-label="A mono, extra-small field" />
      <Select bind:value={pick} aria-label="Identifier type"><option value="a">Qiita study ID</option><option value="b">BioProject</option></Select>
      <Textarea rows={2} placeholder="A description" aria-label="Description" class="sm:col-span-2" />
    </div>
    <div class="mt-3 flex flex-wrap items-center gap-6">
      <Checkbox bind:checked label="Show local fields" />
      <Checkbox checked={false} label="With a description" description="A second line saying what it does." />
      <Toggle bind:checked={on} label="Edit sheet" />
      <SegmentedControl label="View" bind:value={seg} options={[{ value: 'steps', label: 'Steps' }, { value: 'sheet', label: 'Sample sheet', count: 3 }]} />
    </div>
  </section>

  <section>
    {@render row('Badge')}
    <div class="flex flex-wrap gap-2">
      {#each Object.keys(BADGE_TONE) as t (t)}<Badge tone={t as BadgeTone}>{t}</Badge>{/each}
      <Badge tone="teal" shape="full">full</Badge>
    </div>
  </section>

  <section>
    {@render row('Alert')}
    <div class="grid max-w-2xl gap-2">
      <Alert tone="info">Reads are still arriving for 3 pools.</Alert>
      <Alert tone="warn" title="Check the sheet">2 samples have no TubeCode.</Alert>
      <Alert tone="error" onretry={() => {}}>Could not load the run: HTTP 502 — Bad Gateway</Alert>
      <Alert tone="success">Registered pool 25004.</Alert>
      <Card bodyClass="p-0"><Alert tone="warn" variant="banner">A banner across the top of a card.</Alert><p class="p-4 text-sm text-gray-500">Card body.</p></Card>
    </div>
  </section>

  <section>
    {@render row('Panel messages')}
    <div class="grid max-w-2xl gap-3 sm:grid-cols-2">
      <Card><PanelMessage>No studies yet.</PanelMessage></Card>
      <Card><PanelMessage error={{ status: 503, detail: 'Service Unavailable' }} retry={() => {}}>Could not load jobs</PanelMessage></Card>
      <LoginPrompt what="see your jobs and studies" />
      <Card><Spinner label="Loading studies…" /></Card>
    </div>
  </section>

  <section>
    {@render row('Menu, links, copy, dialog')}
    <div class="flex flex-wrap items-center gap-4">
      <Menu align="left">
        {#snippet trigger()}<span class="font-medium">Download</span><Icon name="chevron-down" class="size-4 text-gray-400" />{/snippet}
        <MenuItem onclick={() => {}}>Sample sheet (.csv)</MenuItem>
        <MenuItem onclick={() => {}} active>Preflight (.db)</MenuItem>
        <MenuItem onclick={() => {}} tone="danger">Discard</MenuItem>
      </Menu>
      <TextLink href="/demo">A link</TextLink>
      <TextLink href="https://github.com/the-miint" external>External</TextLink>
      <TextLink tone="muted" onclick={() => {}}>Muted action</TextLink>
      <CopyButton text="QS25000" />
      <Button variant="danger" onclick={() => (confirm = true)}>Revoke all tokens…</Button>
      <ConfirmDialog bind:open={confirm} title="Revoke all tokens?" confirmLabel="Revoke" onconfirm={() => (confirm = false)}>
        Every CLI session for this person stops working.
      </ConfirmDialog>
    </div>
  </section>

  <section>
    {@render row('Description list, pager, tooltip')}
    <div class="grid max-w-3xl gap-4 sm:grid-cols-2">
      <Card>
        <DescList>
          <DescItem label="Study">QS1</DescItem>
          <DescItem label="BioProject" mono>PRJDB42707</DescItem>
          <DescItem label="Samples">518</DescItem>
        </DescList>
      </Card>
      <Card bodyClass="p-0">
        <p class="p-4 text-sm text-gray-500">A paged list.</p>
        <Pager {page} pages={5} summary="{page * 25 + 1}–{page * 25 + 25} of 112" onpage={(p) => (page = p)} />
      </Card>
      <ChartTooltip class="w-fit">2026-11-27 · 94.1% passing</ChartTooltip>
    </div>
  </section>
</div>
