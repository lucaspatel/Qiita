// Files from a kl-metapool checkout, read at a git ref rather than from its working
// tree, so a test or the dev server uses that repo's own data (and the same data
// whatever branch is checked out) instead of a copy kept here. Node only.
//
//   KL_METAPOOL_DIR  the checkout; default ../kl-metapool beside this repository
//   KL_METAPOOL_REF  the ref to read; default origin/master

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const configured = process.env.KL_METAPOOL_DIR;
export const KL_METAPOOL_DIR = configured ?? resolve(import.meta.dirname, '../../kl-metapool');
export const KL_METAPOOL_REF = process.env.KL_METAPOOL_REF ?? 'origin/master';

const git = (...args: string[]) =>
  execFileSync('git', ['-C', KL_METAPOOL_DIR, ...args], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] });

/** Why kl-metapool can't be read, or null when it can. A KL_METAPOOL_DIR set
 *  explicitly must be readable: that throws instead of returning a reason. */
export function klMetapoolUnavailable(): string | null {
  let reason: string | null = null;
  if (!existsSync(KL_METAPOOL_DIR)) reason = `no kl-metapool checkout at ${KL_METAPOOL_DIR} (set KL_METAPOOL_DIR)`;
  else {
    try {
      git('rev-parse', '--verify', '--quiet', `${KL_METAPOOL_REF}^{commit}`);
    } catch {
      reason = `${KL_METAPOOL_DIR} has no ref ${KL_METAPOOL_REF} (set KL_METAPOOL_REF, or fetch)`;
    }
  }
  if (reason && configured) throw new Error(reason);
  return reason;
}

/** A file's text at KL_METAPOOL_REF. */
export const klFile = (path: string): string => git('show', `${KL_METAPOOL_REF}:${path}`);

/** The files directly in a directory at KL_METAPOOL_REF. */
export const klFiles = (dir: string): string[] => git('ls-tree', '--name-only', KL_METAPOOL_REF, `${dir}/`).split('\n').filter(Boolean);

/** A tab-separated file as rows keyed by its header. */
export function tsvRows(text: string): Record<string, string>[] {
  const [head, ...lines] = text.split(/\r?\n/).filter((l) => l.trim());
  const cols = head.split('\t');
  return lines.map((l) => {
    const f = l.split('\t');
    return Object.fromEntries(cols.map((c, i) => [c, f[i] ?? '']));
  });
}
