import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import Alert from './Alert.svelte';
import { text } from './__harness__/snippet';

describe('Alert', () => {
  it.each(['warn', 'error'] as const)('a %s notice is announced as an alert', (tone) => {
    render(Alert, { tone, title: 'Heads up' });
    expect(screen.getByRole('alert')).toHaveTextContent('Heads up');
  });

  it.each(['neutral', 'info', 'success'] as const)('a %s notice is a polite status, not an alert', (tone) => {
    render(Alert, { tone, title: 'Saved' });
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows its title and body', () => {
    render(Alert, { title: 'Upload failed', children: text('The file was empty.') });
    expect(screen.getByText('Upload failed')).toBeInTheDocument();
    expect(screen.getByText('The file was empty.')).toBeInTheDocument();
  });

  it('with onretry shows a Retry button that calls it', async () => {
    const onretry = vi.fn();
    render(Alert, { tone: 'error', title: 'Failed', onretry });
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onretry).toHaveBeenCalledOnce();
  });

  it('without onretry has no Retry button', () => {
    render(Alert, { tone: 'error', title: 'Failed' });
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });
});
