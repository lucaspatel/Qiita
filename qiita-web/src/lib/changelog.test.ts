import { describe, expect, it } from 'vitest';
import { inline, isAfter, parseChangelog, releases } from './changelog';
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
    expect(parseChangelog('### Features\n\nOne\ntwo.\n\n* a\n  b\n* c\n')).toEqual([
      { kind: 'heading', level: 3, text: [text('Features')] },
      { kind: 'para', text: [text('One two.')] },
      { kind: 'list', items: [[text('a b')], [text('c')]] }
    ]);
  });

  it('splits releases at their version headings, leaving out the title', () => {
    const rs = releases('# x changelog\n\n## Version 0.2.0\n\n* b\n\n## Version 0.1.0\n\n* a\n');
    expect(rs.map((r) => r.version)).toEqual(['0.2.0', '0.1.0']);
    expect(rs[1].blocks).toEqual([{ kind: 'list', items: [[text('a')]] }]);
  });

  it('orders versions numerically', () => {
    expect(isAfter('0.2.0', '0.1.0')).toBe(true);
    expect(isAfter('0.10.0', '0.9.1')).toBe(true);
    expect(isAfter('0.1.0', '0.1.0')).toBe(false);
    expect(isAfter('0.1.0', '0.2.0')).toBe(false);
  });

  it('reads CHANGELOG.md newest first', () => {
    const versions = releases(source).map((r) => r.version);
    expect(versions[0]).toBe('0.2.0');
    expect(versions).toContain('0.1.0');
  });
});
