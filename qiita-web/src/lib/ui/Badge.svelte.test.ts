import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import Badge, { BADGE_TONE } from './Badge.svelte';
import { text } from './__harness__/snippet';

describe('Badge', () => {
  it('takes the classes of its tone, and keeps its title', () => {
    render(Badge, { tone: 'red', title: 'Run failed', children: text('failed') });
    const badge = screen.getByTitle('Run failed');
    expect(badge).toHaveTextContent('failed');
    expect(badge).toHaveClass(...BADGE_TONE.red.split(' '));
  });
});
