import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import Tabs from './Tabs.svelte';

const tabs = [
  { id: 'samples', label: 'Samples', count: 12 },
  { id: 'runs', label: 'Runs', count: 0 },
  { id: 'legacy', label: 'Legacy', badge: 'not in Qiita-miint' }
];

describe('Tabs', () => {
  it('is a navigation landmark named by its label', () => {
    render(Tabs, { tabs, active: 'samples', label: 'Study sections' });
    expect(screen.getByRole('navigation', { name: 'Study sections' })).toBeInTheDocument();
  });

  it('marks only the active tab current, and clicking another moves it', async () => {
    render(Tabs, { tabs, active: 'samples' });
    expect(screen.getByRole('button', { name: /Samples/ })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'Runs' })).not.toHaveAttribute('aria-current');
    await userEvent.click(screen.getByRole('button', { name: 'Runs' }));
    expect(screen.getByRole('button', { name: 'Runs' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: /Samples/ })).not.toHaveAttribute('aria-current');
  });

  it('shows a count after the label only when it is non-zero', () => {
    render(Tabs, { tabs, active: 'samples' });
    expect(screen.getByRole('button', { name: /Samples/ })).toHaveTextContent('Samples12');
    expect(screen.getByRole('button', { name: 'Runs' })).toHaveTextContent(/^Runs$/);
  });

  it('shows the badge after the label', () => {
    render(Tabs, { tabs, active: 'samples' });
    expect(screen.getByRole('button', { name: /Legacy/ })).toHaveTextContent('Legacynot in Qiita-miint');
  });
});
