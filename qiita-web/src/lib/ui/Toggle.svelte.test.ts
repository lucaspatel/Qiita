import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import Toggle from './Toggle.svelte';

describe('Toggle', () => {
  it('is a switch named by its label', () => {
    render(Toggle, { label: 'Show controls' });
    expect(screen.getByRole('switch', { name: 'Show controls' })).toHaveAttribute('aria-checked', 'false');
  });

  it('flips aria-checked and reports the new state on each press', async () => {
    const onchange = vi.fn();
    render(Toggle, { label: 'Show controls', onchange });
    const sw = screen.getByRole('switch', { name: 'Show controls' });
    await userEvent.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'true');
    expect(onchange).toHaveBeenLastCalledWith(true);
    await userEvent.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(onchange).toHaveBeenLastCalledWith(false);
  });

  it('clicking the visible label text flips it', async () => {
    render(Toggle, { label: 'Show controls' });
    await userEvent.click(screen.getByText('Show controls'));
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  });

  it('when disabled ignores presses', async () => {
    const onchange = vi.fn();
    render(Toggle, { label: 'Show controls', disabled: true, onchange });
    const sw = screen.getByRole('switch');
    await userEvent.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(onchange).not.toHaveBeenCalled();
  });
});
