// The subset of Markdown CHANGELOG.md is written in: #/##/### headings, paragraphs,
// "- " bullets with one level of "  - " sub-bullets (wrapped lines indented),
// **bold**, `code` and [text](url).

export type Inline = { kind: 'text' | 'bold' | 'code'; text: string } | { kind: 'link'; text: string; href: string };
export type Item = { text: Inline[]; children: Inline[][] };
export type Block =
  | { kind: 'heading'; level: 1 | 2 | 3; text: Inline[] }
  | { kind: 'para'; text: Inline[] }
  | { kind: 'list'; items: Item[] };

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
  let items: { text: string; children: string[] }[] | null = null;
  const flush = () => {
    if (para.length) blocks.push({ kind: 'para', text: inline(para.join(' ')) });
    if (items) blocks.push({ kind: 'list', items: items.map((it) => ({ text: inline(it.text), children: it.children.map(inline) })) });
    para = [];
    items = null;
  };
  for (const raw of src.split('\n')) {
    const line = raw.trimEnd();
    const heading = /^(#{1,3}) (.*)$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ kind: 'heading', level: heading[1].length as 1 | 2 | 3, text: inline(heading[2]) });
    } else if (line.startsWith('- ')) {
      if (para.length) flush();
      (items ??= []).push({ text: line.slice(2), children: [] });
    } else if (items && line.startsWith('  - ')) {
      items[items.length - 1].children.push(line.slice(4));
    } else if (!line.trim()) {
      flush();
    } else if (items && /^\s/.test(line)) {
      const last = items[items.length - 1];
      if (last.children.length) last.children[last.children.length - 1] += ' ' + line.trim();
      else last.text += ' ' + line.trim();
    } else {
      if (items) flush();
      para.push(line.trim());
    }
  }
  flush();
  return blocks;
}
