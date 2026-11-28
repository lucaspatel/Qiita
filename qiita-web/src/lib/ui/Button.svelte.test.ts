import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import Button from './Button.svelte';
import { text } from './__harness__/snippet';

describe('Button', () => {
  it('is a button of type "button" by default, so it never submits a form by accident', () => {
    render(Button, { children: text('Save') });
    expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('type', 'button');
  });

  it('with an href is a link, not a button', () => {
    render(Button, { href: '/home', children: text('Home') });
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/home');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('runs onclick when pressed', async () => {
    const onclick = vi.fn();
    render(Button, { onclick, children: text('Go') });
    await userEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect(onclick).toHaveBeenCalledOnce();
  });

  it('while loading is disabled and marked busy, and ignores clicks', async () => {
    const onclick = vi.fn();
    render(Button, { loading: true, onclick, children: text('Saving…') });
    const button = screen.getByRole('button', { name: 'Saving…' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(button);
    expect(onclick).not.toHaveBeenCalled();
  });

  it('when not loading carries no aria-busy at all', () => {
    render(Button, { children: text('Save') });
    expect(screen.getByRole('button')).not.toHaveAttribute('aria-busy');
  });

  it('as a disabled or loading link is aria-disabled and cannot be followed', async () => {
    const { rerender } = render(Button, { href: '/x', disabled: true, children: text('Open') });
    expect(screen.getByRole('link', { name: 'Open' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('link', { name: 'Open' })).not.toHaveAttribute('href');
    await rerender({ href: '/x', disabled: false, loading: true, children: text('Open') });
    expect(screen.getByRole('link', { name: 'Open' })).toHaveAttribute('aria-disabled', 'true');
    await rerender({ href: '/x', disabled: false, loading: false, children: text('Open') });
    expect(screen.getByRole('link', { name: 'Open' })).not.toHaveAttribute('aria-disabled');
  });

  it('keeps native attributes whatever its variant and size', () => {
    render(Button, {
      variant: 'danger',
      size: 'md',
      type: 'submit',
      title: 'Delete it',
      'aria-describedby': 'hint',
      name: 'action',
      children: text('Delete')
    });
    const button = screen.getByRole('button', { name: 'Delete' });
    expect(button).toHaveAttribute('type', 'submit');
    expect(button).toHaveAttribute('title', 'Delete it');
    expect(button).toHaveAttribute('aria-describedby', 'hint');
    expect(button).toHaveAttribute('name', 'action');
  });

  it('as a link keeps its title and aria attributes', () => {
    render(Button, { href: '/x', title: 'Opens x', 'aria-label': 'Open x', 'aria-describedby': 'hint', children: text('Open') });
    const link = screen.getByRole('link', { name: 'Open x' });
    expect(link).toHaveAttribute('title', 'Opens x');
    expect(link).toHaveAttribute('aria-describedby', 'hint');
  });

  it('adds the caller\'s class to its own', () => {
    render(Button, { class: 'w-full', children: text('Wide') });
    expect(screen.getByRole('button')).toHaveClass('w-full', 'inline-flex');
  });
});
