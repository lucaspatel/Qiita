import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import Pager from './Pager.svelte';

describe('Pager', () => {
  it('stops at both ends and reports the page asked for', async () => {
    const onpage = vi.fn();
    const { rerender } = render(Pager, { page: 0, pages: 3, onpage });
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(onpage).toHaveBeenCalledWith(1);
    await rerender({ page: 2, pages: 3, onpage });
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    expect(screen.getByText('Page 3 of 3')).toBeInTheDocument();
  });
});
