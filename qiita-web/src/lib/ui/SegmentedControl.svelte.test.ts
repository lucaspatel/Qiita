import { render, screen, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import SegmentedControl from './SegmentedControl.svelte';

const options = [
  { value: 'all', label: 'All' },
  { value: 'errors', label: 'Errors', count: 3 },
  { value: 'warnings', label: 'Warnings', count: 0 },
  { value: 'locked', label: 'Locked', disabled: true, title: 'Not available' }
];

describe('SegmentedControl', () => {
  it('is a group named by its label', () => {
    render(SegmentedControl, { options, value: 'all', label: 'Show' });
    expect(screen.getByRole('group', { name: 'Show' })).toBeInTheDocument();
  });

  it('marks only the selected option pressed, and pressing another moves it', async () => {
    render(SegmentedControl, { options, value: 'all', label: 'Show' });
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Errors/ })).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(screen.getByRole('button', { name: /Errors/ }));
    expect(screen.getByRole('button', { name: /Errors/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('a disabled option cannot be selected', async () => {
    render(SegmentedControl, { options, value: 'all', label: 'Show' });
    const locked = screen.getByRole('button', { name: 'Locked' });
    expect(locked).toBeDisabled();
    expect(locked).toHaveAttribute('title', 'Not available');
    await userEvent.click(locked);
    expect(locked).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows a count chip only when the count is non-zero', () => {
    render(SegmentedControl, { options, value: 'all', label: 'Show' });
    expect(within(screen.getByRole('button', { name: /Errors/ })).getByText('3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Warnings' })).toHaveTextContent(/^Warnings$/);
  });
});
