// The subset of Markdown CHANGELOG.md is written in: #/##/### headings, paragraphs,
// "* " bullets (wrapped lines indented), **bold**, `code` and [text](url).

export type Inline = { kind: 'text' | 'bold' | 'code'; text: string } | { kind: 'link'; text: string; href: string };
export type Block =
  | { kind: 'heading'; level: 1 | 2 | 3; text: Inline[] }
  | { kind: 'para'; text: Inline[] }
  | { kind: 'list'; items: Inline[][] };
// A "## Version x.y.z" heading and what follows it, up to the next.
export type Release = { version: string; blocks: Block[] };

const INLINE = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\)/g;

export function inline(src: string): Inline[] {
  const out: Inline[] = [];
  let at = 0;
  for (const m of src.matchAll(INLINE)) {
    if (m.index > at) out.push({ kind: 'text', text: src.slice(at, m.index) });
    if (m[1] !== undefined) out.push({ kind: 'bold', text: m[1] });
    else if (m[2] !== undefined) out.push({ kind: 'code', text: m[2] });
    else out.push({ kind: 'link', text: m[3], href: m[4] });
    at = m.index + m[0].length;
  }
  if (at < src.length) out.push({ kind: 'text', text: src.slice(at) });
  return out;
}

export function parseChangelog(src: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let items: string[] | null = null;
  const flush = () => {
    if (para.length) blocks.push({ kind: 'para', text: inline(para.join(' ')) });
    if (items) blocks.push({ kind: 'list', items: items.map(inline) });
    para = [];
    items = null;
  };
  for (const raw of src.split('\n')) {
    const line = raw.trimEnd();
    const heading = /^(#{1,3}) (.*)$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ kind: 'heading', level: heading[1].length as 1 | 2 | 3, text: inline(heading[2]) });
    } else if (line.startsWith('* ')) {
      if (para.length) flush();
      (items ??= []).push(line.slice(2));
    } else if (!line.trim()) {
      flush();
    } else if (items && /^\s/.test(line)) {
      items[items.length - 1] += ' ' + line.trim();
    } else {
      if (items) flush();
      para.push(line.trim());
    }
  }
  flush();
  return blocks;
}

export function releases(src: string): Release[] {
  const out: Release[] = [];
  for (const b of parseChangelog(src)) {
    const version = b.kind === 'heading' && b.level === 2 ? /^Version (\S+)$/.exec(b.text.map((t) => t.text).join('')) : null;
    if (version) out.push({ version: version[1], blocks: [] });
    else if (out.length && !(b.kind === 'heading' && b.level === 1)) out[out.length - 1].blocks.push(b);
  }
  return out;
}

// Whether `version` comes after `running` (x.y.z, numerically).
export function isAfter(version: string, running: string): boolean {
  const a = version.split('.').map(Number);
  const b = running.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}
