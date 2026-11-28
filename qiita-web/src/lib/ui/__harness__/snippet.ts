// Snippets for passing `children` to a component from a test.
import { createRawSnippet } from 'svelte';

/** Markup with a single root element. */
export const html = (markup: string) => createRawSnippet(() => ({ render: () => markup }));
export const text = (s: string) => html(`<span>${s}</span>`);
