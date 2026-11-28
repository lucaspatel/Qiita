import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import Select from './Select.svelte';
import FieldBinding from './__harness__/FieldBinding.svelte';
import { html } from './__harness__/snippet';

describe('Select', () => {
  it('a null value selects the null placeholder option', () => {
    render(FieldBinding, { kind: 'select' });
    expect(screen.getByRole<HTMLOptionElement>('option', { name: 'Choose…' }).selected).toBe(true);
    expect(screen.getByRole('status')).toHaveTextContent('null');
  });

  it('choosing an option updates the bound value', async () => {
    render(FieldBinding, { kind: 'select' });
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Field' }), 'Apple');
    expect(screen.getByRole('status')).toHaveTextContent('a');
  });

  it('choosing the placeholder again sets the bound value back to null', async () => {
    render(FieldBinding, { kind: 'select' });
    const select = screen.getByRole('combobox', { name: 'Field' });
    await userEvent.selectOptions(select, 'Apple');
    await userEvent.selectOptions(select, 'Choose…');
    expect(screen.getByRole('status')).toHaveTextContent('null');
  });

  it('a change to the bound value selects that option', async () => {
    render(FieldBinding, { kind: 'select' });
    await userEvent.click(screen.getByRole('button', { name: 'Set' }));
    expect(screen.getByRole<HTMLOptionElement>('option', { name: 'Banana' }).selected).toBe(true);
  });

  it('invalid sets aria-invalid, and id and name reach the select', () => {
    render(Select, { id: 'kind', name: 'kind', 'aria-label': 'Kind', invalid: true, children: html('<option value="x">X</option>') });
    const select = screen.getByRole('combobox', { name: 'Kind' });
    expect(select).toHaveAttribute('aria-invalid', 'true');
    expect(select).toHaveAttribute('id', 'kind');
    expect(select).toHaveAttribute('name', 'kind');
  });
});
