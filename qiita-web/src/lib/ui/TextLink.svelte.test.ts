import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import TextLink from './TextLink.svelte';
import { text } from './__harness__/snippet';

describe('TextLink', () => {
  it('with an href is a link that stays in the tab', () => {
    render(TextLink, { href: '/study/1', children: text('Gut study') });
    const link = screen.getByRole('link', { name: 'Gut study' });
    expect(link).toHaveAttribute('href', '/study/1');
    expect(link).not.toHaveAttribute('target');
    expect(link).not.toHaveAttribute('rel');
  });

  it('external opens in a new tab without handing over the opener, and says so', () => {
    render(TextLink, { href: 'https://example.org', external: true, children: text('Docs') });
    const link = screen.getByRole('link', { name: /Docs/ });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByRole('img', { name: 'opens in a new tab' })).toBeInTheDocument();
  });

  it('without an href is a button that runs onclick', async () => {
    const onclick = vi.fn();
    render(TextLink, { onclick, children: text('Show all') });
    await userEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(onclick).toHaveBeenCalledOnce();
  });

  it('as a disabled action ignores clicks', async () => {
    const onclick = vi.fn();
    render(TextLink, { onclick, disabled: true, children: text('Show all') });
    const button = screen.getByRole('button', { name: 'Show all' });
    expect(button).toBeDisabled();
    await userEvent.click(button);
    expect(onclick).not.toHaveBeenCalled();
  });

  it('passes title and aria attributes through', () => {
    render(TextLink, { href: '/x', title: 'Go to x', 'aria-describedby': 'hint', children: text('x') });
    const link = screen.getByRole('link', { name: 'x' });
    expect(link).toHaveAttribute('title', 'Go to x');
    expect(link).toHaveAttribute('aria-describedby', 'hint');
  });
});
