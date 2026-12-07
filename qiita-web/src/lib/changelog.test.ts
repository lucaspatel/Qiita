import { describe, expect, it } from 'vitest';
import { inline, parseChangelog } from './changelog';
import source from '../../CHANGELOG.md?raw';

const text = (t: string) => ({ kind: 'text', text: t }) as const;

describe('changelog', () => {
  it('reads bold, code and links inline', () => {
    expect(inline('a **b** `c` [d](https://e)')).toEqual([
      text('a '),
      { kind: 'bold', text: 'b' },
      text(' '),
      { kind: 'code', text: 'c' },
      text(' '),
      { kind: 'link', text: 'd', href: 'https://e' }
    ]);
  });

  it('joins wrapped paragraphs and bullet lines', () => {
    expect(parseChangelog('## 1.0.0\n\nOne\ntwo.\n\n- a\n  b\n- c\n')).toEqual([
      { kind: 'heading', level: 2, text: [text('1.0.0')] },
      { kind: 'para', text: [text('One two.')] },
      {
        kind: 'list',
        items: [
          { text: [text('a b')], children: [] },
          { text: [text('c')], children: [] }
        ]
      }
    ]);
  });

  it('nests sub-bullets under their bullet', () => {
    expect(parseChangelog('- **A**\n  - x\n    y\n  - z\n- B\n')).toEqual([
      {
        kind: 'list',
        items: [
          { text: [{ kind: 'bold', text: 'A' }], children: [[text('x y')], [text('z')]] },
          { text: [text('B')], children: [] }
        ]
      }
    ]);
  });

  it('parses CHANGELOG.md with a version heading per release, newest first', () => {
    const versions = parseChangelog(source)
      .filter((b) => b.kind === 'heading' && b.level === 2)
      .map((b) => (b.kind === 'heading' ? b.text.map((t) => t.text).join('') : ''));
    expect(versions[0]).toMatch(/^0\.2\.0/);
    expect(versions).toContain('0.1.0 — 2026-12-06');
  });
});
