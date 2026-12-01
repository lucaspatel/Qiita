// Checks every page smoke test runs: accessibility, fitting the screen, and tap targets.

import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** axe's serious and critical WCAG 2.1 AA violations, as "rule: target" lines. */
export async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    // Map tiles and the graph canvas are third-party drawing surfaces.
    .exclude('.leaflet-container')
    .exclude('.svelte-flow')
    .analyze();
  const bad = violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')}${v.id === 'color-contrast' ? ` (${n.any[0]?.message ?? ''})` : ''}`));
  expect(bad, 'serious/critical accessibility violations').toEqual([]);
}

/** Nothing pushes the page wider than the screen. Wide tables and code must scroll inside
 *  their own container (overflow-x auto/scroll/hidden), not stretch the page. */
export async function expectFitsViewport(page: Page) {
  const offenders = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const clipped = (el: Element) => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const ox = getComputedStyle(p).overflowX;
        if (ox === 'auto' || ox === 'scroll' || ox === 'hidden' || ox === 'clip') return true;
      }
      return false;
    };
    const out: string[] = [];
    if (document.documentElement.scrollWidth > vw + 1) out.push(`page scrolls sideways: ${document.documentElement.scrollWidth}px > ${vw}px`);
    for (const el of document.body.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.right <= vw + 1 || getComputedStyle(el).position === 'fixed' || clipped(el)) continue;
      const id = el.id ? `#${el.id}` : '';
      const cls = typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : '';
      out.push(`${el.tagName.toLowerCase()}${id}${cls} right=${Math.round(r.right)}`);
      if (out.length > 10) break;
    }
    return out;
  });
  expect(offenders, 'elements wider than the screen').toEqual([]);
}

/** Controls a finger can hit (WCAG 2.2 target size, minimum): at least 24×24 CSS px, or,
 *  if smaller, with no other control inside the 24 px circle around its center. Links in
 *  a sentence and checkboxes inside a big-enough label are exempt. */
export async function expectTapTargets(page: Page) {
  const small = await page.evaluate(() => {
    const sel = 'a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=switch], [role=checkbox], summary';
    const all = [...document.querySelectorAll<HTMLElement>(sel)].filter((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && !el.closest('[aria-hidden=true], .leaflet-container, .svelte-flow');
    });
    const rects = all.map((el) => el.getBoundingClientRect());
    const out: string[] = [];
    all.forEach((el, i) => {
      const r = rects[i];
      if (r.width >= 24 && r.height >= 24) return;
      const cs = getComputedStyle(el);
      if (el.tagName === 'A' && cs.display === 'inline') return;
      const input = el as HTMLInputElement;
      if (input.type === 'checkbox' || input.type === 'radio') {
        const label = el.closest('label');
        if (label && label.getBoundingClientRect().height >= 24) return;
      }
      // The spacing exception: a 24 px circle on its center touches no other control.
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const crowded = rects.some((o, j) => {
        if (j === i || all[j].contains(el) || el.contains(all[j])) return false;
        const dx = Math.max(o.left - cx, 0, cx - o.right), dy = Math.max(o.top - cy, 0, cy - o.bottom);
        return dx * dx + dy * dy < 12 * 12;
      });
      if (crowded) {
        const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30);
        out.push(`${el.tagName.toLowerCase()} "${name}" ${Math.round(r.width)}×${Math.round(r.height)}`);
      }
    });
    return out;
  });
  expect(small, 'tap targets under 24×24 with a neighbour too close').toEqual([]);
}
