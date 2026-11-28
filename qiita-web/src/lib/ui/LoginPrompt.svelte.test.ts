import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import LoginPrompt from './LoginPrompt.svelte';

describe('LoginPrompt', () => {
  it('asks the visitor to log in to do the named thing', () => {
    render(LoginPrompt, { what: 'see your studies' });
    expect(screen.getByText('Log in to see your studies.')).toBeInTheDocument();
  });
});
