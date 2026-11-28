import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import Checkbox from './Checkbox.svelte';

describe('Checkbox', () => {
  it('clicking its label toggles it', async () => {
    render(Checkbox, { label: 'Include blanks' });
    const box = screen.getByRole('checkbox', { name: 'Include blanks' });
    expect(box).not.toBeChecked();
    await userEvent.click(screen.getByText('Include blanks'));
    expect(box).toBeChecked();
    await userEvent.click(screen.getByText('Include blanks'));
    expect(box).not.toBeChecked();
  });

  it('starts checked when checked is passed', () => {
    render(Checkbox, { label: 'On', checked: true });
    expect(screen.getByRole('checkbox', { name: 'On' })).toBeChecked();
  });

  it('puts its title on the label, so hovering the text shows it too', () => {
    render(Checkbox, { label: 'Strict', title: 'Fail on any warning' });
    expect(screen.getByText('Strict').closest('label')).toHaveAttribute('title', 'Fail on any warning');
  });

  it('shows the description under the label', () => {
    render(Checkbox, { label: 'Strict', description: 'Fail on any warning' });
    expect(screen.getByText('Fail on any warning')).toBeInTheDocument();
  });

  it('passes native attributes such as disabled and name to the input', async () => {
    render(Checkbox, { label: 'Locked', disabled: true, name: 'locked' });
    const box = screen.getByRole('checkbox', { name: 'Locked' });
    expect(box).toBeDisabled();
    expect(box).toHaveAttribute('name', 'locked');
    await userEvent.click(screen.getByText('Locked'));
    expect(box).not.toBeChecked();
  });
});
