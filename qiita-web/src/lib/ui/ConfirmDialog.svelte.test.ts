import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import ConfirmDialog from './ConfirmDialog.svelte';
import { text } from './__harness__/snippet';

const props = (extra = {}) => ({
  open: true,
  title: 'Delete study?',
  confirmLabel: 'Delete study',
  onconfirm: vi.fn(),
  children: text('This cannot be undone.'),
  ...extra
});

describe('ConfirmDialog', () => {
  it('shows its title and message in a dialog', () => {
    render(ConfirmDialog, props());
    expect(screen.getByRole('dialog', { name: 'Delete study?' })).toHaveTextContent('This cannot be undone.');
  });

  it('Cancel closes it without confirming', async () => {
    const p = props();
    render(ConfirmDialog, p);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(p.onconfirm).not.toHaveBeenCalled();
  });

  it('the confirm button, named for the action, calls onconfirm', async () => {
    const p = props();
    render(ConfirmDialog, p);
    await userEvent.click(screen.getByRole('button', { name: 'Delete study' }));
    expect(p.onconfirm).toHaveBeenCalledOnce();
  });

  it('while busy the confirm button shows loading and cannot be pressed again', async () => {
    const p = props({ busy: true });
    render(ConfirmDialog, p);
    const confirm = screen.getByRole('button', { name: 'Delete study' });
    expect(confirm).toHaveAttribute('aria-busy', 'true');
    expect(confirm).toBeDisabled();
    await userEvent.click(confirm);
    expect(p.onconfirm).not.toHaveBeenCalled();
  });

  it('renders nothing while closed', () => {
    render(ConfirmDialog, props({ open: false }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
