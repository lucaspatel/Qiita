import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import Spinner from './Spinner.svelte';

describe('Spinner', () => {
  it('without progress is a status named Loading', () => {
    render(Spinner, {});
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('takes its label as its name and shows it as a caption', () => {
    render(Spinner, { label: 'Loading samples' });
    expect(screen.getByRole('status', { name: 'Loading samples' })).toBeInTheDocument();
    expect(screen.getByText('Loading samples')).toBeInTheDocument();
  });

  it('with progress is a progressbar reporting the percentage done', () => {
    render(Spinner, { progress: 0.42, label: 'Uploading' });
    const bar = screen.getByRole('progressbar', { name: 'Uploading' });
    expect(bar).toHaveAttribute('aria-valuenow', '42');
    expect(bar).toHaveAttribute('aria-valuemin', '0');
    expect(bar).toHaveAttribute('aria-valuemax', '100');
  });

  it('clamps progress outside 0–1 to the ends', async () => {
    const { rerender } = render(Spinner, { progress: 1.7 });
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
    await rerender({ progress: -0.3 });
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
  });

  it('inline sits in a line of text; otherwise it fills the pane', async () => {
    const { container, rerender } = render(Spinner, { inline: true });
    expect(container.firstElementChild).toHaveClass('inline-flex');
    await rerender({ inline: false });
    expect(container.firstElementChild).toHaveClass('flex', 'py-12');
    expect(container.firstElementChild).not.toHaveClass('inline-flex');
  });
});
