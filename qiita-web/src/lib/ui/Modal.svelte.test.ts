import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import ModalHarness from './__harness__/ModalHarness.svelte';

describe('Modal', () => {
  it('is a modal dialog named by its title', () => {
    render(ModalHarness);
    const dialog = screen.getByRole('dialog', { name: 'Edit study' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveTextContent('Body text');
  });

  it('renders its footer', () => {
    render(ModalHarness);
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
  });

  it('Escape closes it', async () => {
    render(ModalHarness);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('closed');
  });

  it('a click on the backdrop closes it', async () => {
    render(ModalHarness);
    const [backdrop] = screen.getAllByRole('button', { name: 'Close' });
    expect(screen.getByRole('dialog').contains(backdrop)).toBe(false);
    await userEvent.click(backdrop);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('the close button in the header closes it', async () => {
    render(ModalHarness);
    const dialog = screen.getByRole('dialog');
    const close = screen.getAllByRole('button', { name: 'Close' }).find((b) => dialog.contains(b))!;
    await userEvent.click(close);
    expect(screen.getByRole('status')).toHaveTextContent('closed');
  });

  it('a click inside the dialog leaves it open', async () => {
    render(ModalHarness);
    await userEvent.click(screen.getByText('Body text'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('stays open when beforeclose says no, on every way of closing', async () => {
    let asked = 0;
    render(ModalHarness, { beforeclose: () => (asked++, false) });
    await userEvent.keyboard('{Escape}');
    for (const b of screen.getAllByRole('button', { name: 'Close' })) await userEvent.click(b);
    expect(asked).toBe(3);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
