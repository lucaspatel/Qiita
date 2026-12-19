import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isPreflightControl } from './controlName';

const STATIC = join(resolve(import.meta.dirname, '../../..'), 'static');
const WHEEL = join(STATIC, 'wheels', readdirSync(join(STATIC, 'wheels')).find((f) => /^run_preflight-.*\.whl$/.test(f))!);

const NAMES = ['BLANK.1', 'blank.IBD.5.A1', 'KATHARO.3', 'katharo.x', 'BLANK247.4A', 'BLANK2.2A', 'libblnk.CCFA.P1.O9', 'PBS.control', 's1', 'KATHAROSEQ.1', 'xBLANK.1'];

/** kl-run-preflight's own answer for each name. */
function preflight(names: string[]): boolean[] {
  const script = `
import json, os, sys, tempfile, zipfile
wheel = sys.argv[1]
unpacked = os.path.join(tempfile.gettempdir(), "qiita-web-" + os.path.basename(wheel))
if not os.path.isdir(unpacked):
    zipfile.ZipFile(wheel).extractall(unpacked)
sys.path.insert(0, unpacked)
from run_preflight.legacy.parser import control_context_type_for
print(json.dumps([control_context_type_for(n) is not None for n in json.load(sys.stdin)]))`;
  return JSON.parse(execFileSync('python3', ['-c', script, WHEEL], { input: JSON.stringify(names), encoding: 'utf8' }));
}

describe('isPreflightControl', () => {
  it('agrees with kl-run-preflight', () => {
    expect(NAMES.map(isPreflightControl)).toEqual(preflight(NAMES));
  });

  it('reads a metadata name past its study prefix', () => {
    expect(isPreflightControl('12345.BLANK.1')).toBe(true);
    expect(isPreflightControl('12345.BLANK247.4A')).toBe(false);
  });
});
