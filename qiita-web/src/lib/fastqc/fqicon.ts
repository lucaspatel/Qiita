// FastQC's pass / warn / fail mark: a tick, a "!" or a cross on the status colour, so it
// reads without colour. A raw snippet, so a grid cell can draw it too.

import { createRawSnippet } from 'svelte';
import { STATUS } from '$lib/chart';
import type { Sev } from './report';

const NAME = { pass: 'Pass', warn: 'Warn', fail: 'Fail' };
const GLYPH = {
  pass: '<path d="M4.6 8.4 7 10.7 11.4 5.6"/>',
  warn: '<path d="M8 4.2v4.6M8 11.7v.1"/>',
  fail: '<path d="M5.4 5.4l5.2 5.2M10.6 5.4l-5.2 5.2"/>'
};

export const iconHtml = (sev: Sev, label = NAME[sev], cls = '') =>
  `<svg width="16" height="16" viewBox="0 0 16 16" role="img" aria-label="${label}" class="shrink-0 ${cls}">` +
  `<circle cx="8" cy="8" r="8" fill="${STATUS[sev === 'pass' ? 'ok' : sev]}"/>` +
  `<g stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none">${GLYPH[sev]}</g></svg>`;

export const statusIcon = createRawSnippet((sev: () => Sev) => ({ render: () => iconHtml(sev()) }));
