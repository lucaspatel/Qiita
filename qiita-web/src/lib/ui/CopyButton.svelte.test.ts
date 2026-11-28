import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CopyButton from './CopyButton.svelte';

function stubClipboard(writeText: (s: string) => Promise<void>) {
  const spy = vi.fn(writeText);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: spy }, configurable: true });
  return spy;
}

describe('CopyButton', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('copies the text and says Copied, then goes back to its label', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const writeText = stubClipboard(() => Promise.resolve());
    render(CopyButton, { text: 'ACGT' });
    await userEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith('ACGT');
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(1500);
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
  });

  it('calls a text function at click time, not before', async () => {
    let current = 'old';
    const writeText = stubClipboard(() => Promise.resolve());
    render(CopyButton, { text: () => current, label: 'Copy TSV' });
    current = 'new';
    await userEvent.click(screen.getByRole('button', { name: 'Copy TSV' }));
    expect(writeText).toHaveBeenCalledWith('new');
  });

  it('says Copy failed when the clipboard refuses', async () => {
    stubClipboard(() => Promise.reject(new Error('denied')));
    render(CopyButton, { text: 'ACGT' });
    await userEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(await screen.findByRole('button', { name: 'Copy failed' })).toBeInTheDocument();
  });
});
