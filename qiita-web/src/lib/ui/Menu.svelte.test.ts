import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import MenuHarness from './__harness__/MenuHarness.svelte';

const trigger = () => screen.getByLabelText('Account');

describe('Menu', () => {
  it('names an icon-only trigger by its label', () => {
    render(MenuHarness, { onpick: vi.fn() });
    expect(trigger().tagName).toBe('SUMMARY');
  });

  it('opens when the trigger is clicked', async () => {
    render(MenuHarness, { onpick: vi.fn() });
    const menu = trigger().closest('details')!;
    expect(menu.open).toBe(false);
    await userEvent.click(trigger());
    expect(menu.open).toBe(true);
  });

  it('closes on a click outside it', async () => {
    render(MenuHarness, { onpick: vi.fn() });
    const menu = trigger().closest('details')!;
    await userEvent.click(trigger());
    await userEvent.click(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(menu.open).toBe(false);
  });

  it('stays open on a click inside its panel that is not an item', async () => {
    render(MenuHarness, { onpick: vi.fn() });
    const menu = trigger().closest('details')!;
    await userEvent.click(trigger());
    await userEvent.click(menu.querySelector('div')!);
    expect(menu.open).toBe(true);
  });

  it('closes on Escape', async () => {
    render(MenuHarness, { onpick: vi.fn() });
    const menu = trigger().closest('details')!;
    await userEvent.click(trigger());
    await userEvent.keyboard('{Escape}');
    expect(menu.open).toBe(false);
  });

  it('closes and runs the action when an item is chosen', async () => {
    const onpick = vi.fn();
    render(MenuHarness, { onpick });
    const menu = trigger().closest('details')!;
    await userEvent.click(trigger());
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(onpick).toHaveBeenCalledOnce();
    expect(menu.open).toBe(false);
  });

  it('closes when a link item is chosen', async () => {
    render(MenuHarness, { onpick: vi.fn() });
    const menu = trigger().closest('details')!;
    await userEvent.click(trigger());
    await userEvent.click(screen.getByRole('link', { name: 'Settings' }));
    expect(menu.open).toBe(false);
  });
});
