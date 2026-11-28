import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import PanelMessage, { errorText } from './PanelMessage.svelte';
import { text } from './__harness__/snippet';

describe('PanelMessage', () => {
  it('errorText words a failed read as status then detail', () => {
    expect(errorText({ status: 404, detail: 'study not found' })).toBe('HTTP 404 — study not found');
  });

  it('a muted message is plain text, not an alert', () => {
    render(PanelMessage, { children: text('No samples yet.') });
    expect(screen.getByText('No samples yet.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('an error is an alert worded by errorText, after the caller\'s lead-in', () => {
    render(PanelMessage, { error: { status: 500, detail: 'boom' }, children: text('Could not load samples') });
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load samples: HTTP 500 — boom');
  });

  it('an error with no lead-in shows errorText alone', () => {
    render(PanelMessage, { error: { status: 503, detail: 'down' } });
    expect(screen.getByRole('alert').textContent?.trim()).toBe('HTTP 503 — down');
  });

  it('tone error is an alert even without an error object', () => {
    render(PanelMessage, { tone: 'error', children: text('Something went wrong') });
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong');
  });

  it('with retry shows a Retry button that calls it', async () => {
    const retry = vi.fn();
    render(PanelMessage, { error: { status: 500, detail: 'boom' }, retry });
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledOnce();
  });
});
