import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import TextInput from './TextInput.svelte';
import FieldBinding from './__harness__/FieldBinding.svelte';

describe('TextInput', () => {
  it('typing updates the bound value', async () => {
    render(FieldBinding, { kind: 'input' });
    const field = screen.getByRole('textbox', { name: 'Field' });
    await userEvent.clear(field);
    await userEvent.type(field, 'hello');
    expect(screen.getByRole('status')).toHaveTextContent('hello');
  });

  it('a change to the bound value shows in the field', async () => {
    render(FieldBinding, { kind: 'input' });
    expect(screen.getByRole('textbox', { name: 'Field' })).toHaveValue('first');
    await userEvent.click(screen.getByRole('button', { name: 'Set' }));
    expect(screen.getByRole('textbox', { name: 'Field' })).toHaveValue('from outside');
  });

  it('invalid sets aria-invalid, and valid leaves it off', async () => {
    const { rerender } = render(TextInput, { 'aria-label': 'Name', invalid: true });
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveAttribute('aria-invalid', 'true');
    await rerender({ 'aria-label': 'Name', invalid: false });
    expect(screen.getByRole('textbox', { name: 'Name' })).not.toHaveAttribute('aria-invalid');
  });

  it('passes id, name and placeholder through to the input', () => {
    render(TextInput, { id: 'study-title', name: 'title', placeholder: 'Title', 'aria-label': 'Study title' });
    const field = screen.getByRole('textbox', { name: 'Study title' });
    expect(field).toHaveAttribute('id', 'study-title');
    expect(field).toHaveAttribute('name', 'title');
    expect(field).toHaveAttribute('placeholder', 'Title');
  });
});
