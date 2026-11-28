import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import DescHarness from './__harness__/DescHarness.svelte';

const termOf = (label: string) => screen.getByText(label, { selector: 'dt' });

describe('DescList and DescItem', () => {
  it('pairs each label with its value as a term and a definition', () => {
    render(DescHarness, {});
    const dt = termOf('Title');
    expect(dt.nextElementSibling?.tagName).toBe('DD');
    expect(dt.nextElementSibling).toHaveTextContent('Gut study');
    expect(dt).toHaveAttribute('title', "The study's title");
  });

  it('in rows layout wraps each pair in a row with its label column width', () => {
    render(DescHarness, { layout: 'rows' });
    const dt = termOf('Owner');
    expect(dt.parentElement).not.toHaveClass('contents');
    expect(dt.parentElement).toHaveClass('flex');
    expect(dt).toHaveClass('sm:w-40');
  });

  it('in grid layout leaves the pair to the grid, with no row of its own', () => {
    render(DescHarness, { layout: 'grid' });
    const dt = termOf('Owner');
    expect(dt.closest('dl')).toHaveClass('grid');
    expect(dt.parentElement).toHaveClass('contents');
    expect(dt).not.toHaveClass('sm:w-40');
  });
});
