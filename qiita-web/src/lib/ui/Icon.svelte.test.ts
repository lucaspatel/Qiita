import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import Icon from './Icon.svelte';

describe('Icon', () => {
  it('without a label is hidden from assistive technology', () => {
    const { container } = render(Icon, { name: 'check' });
    const svg = container.querySelector('svg')!;
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).not.toHaveAttribute('role');
  });

  it('with a label is an image named by it', () => {
    render(Icon, { name: 'lock', label: 'Private' });
    const svg = screen.getByRole('img', { name: 'Private' });
    expect(svg).not.toHaveAttribute('aria-hidden');
  });

  it('draws solid icons filled and outline icons stroked', () => {
    const { container, unmount } = render(Icon, { name: 'check' });
    expect(container.querySelector('svg')).toHaveAttribute('fill', 'currentColor');
    unmount();
    const outline = render(Icon, { name: 'upload' }).container.querySelector('svg');
    expect(outline).toHaveAttribute('fill', 'none');
    expect(outline).toHaveAttribute('stroke', 'currentColor');
  });
});
