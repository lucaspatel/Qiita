import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import Textarea from './Textarea.svelte';
import FieldBinding from './__harness__/FieldBinding.svelte';

describe('Textarea', () => {
  it('typing updates the bound value, line breaks included', async () => {
    render(FieldBinding, { kind: 'textarea' });
    const field = screen.getByRole('textbox', { name: 'Field' });
    await userEvent.clear(field);
    await userEvent.type(field, 'one{Enter}two');
    expect(field).toHaveValue('one\ntwo');
    expect(screen.getByRole('status').textContent).toBe('one\ntwo');
  });

  it('a change to the bound value shows in the field', async () => {
    render(FieldBinding, { kind: 'textarea' });
    await userEvent.click(screen.getByRole('button', { name: 'Set' }));
    expect(screen.getByRole('textbox', { name: 'Field' })).toHaveValue('from outside');
  });

  it('invalid sets aria-invalid', () => {
    render(Textarea, { 'aria-label': 'Notes', invalid: true });
    expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveAttribute('aria-invalid', 'true');
  });

  it('passes id and rows through to the textarea', () => {
    render(Textarea, { id: 'notes', rows: 4, 'aria-label': 'Notes' });
    const field = screen.getByRole('textbox', { name: 'Notes' });
    expect(field).toHaveAttribute('id', 'notes');
    expect(field).toHaveAttribute('rows', '4');
  });
});
