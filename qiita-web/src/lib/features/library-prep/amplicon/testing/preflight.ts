// The pre-flight build the library-prep flow runs in its Pyodide worker
// (static/preflight_register.py's build_amplicon), run in node's python3 against the
// same kl-run-preflight wheel the worker installs, so a test checks what the browser
// does. Node only; needs python3 3.11+, as the build does (vite.config.ts).

import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../../../../../..');
const STATIC = join(ROOT, 'static');
const WHEEL = join(STATIC, 'wheels', readdirSync(join(STATIC, 'wheels')).find((f) => /^run_preflight-.*\.whl$/.test(f))!);

export type Built = {
  sheet_type: string;
  samples: number;
  projects: string[];
  grain_problems: [string, string, string[]][];
  blob_bytes: number;
};

/** build_amplicon on `texts`, summarized (the pre-flight's size, not its bytes). */
export function buildPreflight(texts: string[]): Built {
  const script = `
import json, os, sys, tempfile, zipfile
# Unpacked, as Pyodide installs it: kl-run-preflight reads its SQL by file path.
wheel = sys.argv[1]
unpacked = os.path.join(tempfile.gettempdir(), "qiita-web-" + os.path.basename(wheel))
if not os.path.isdir(unpacked):
    zipfile.ZipFile(wheel).extractall(unpacked)
sys.path[:0] = [unpacked, sys.argv[2]]
from preflight_register import build_amplicon
out = build_amplicon(json.load(sys.stdin))
print(json.dumps({
    "sheet_type": out["sheet_type"],
    "samples": len(out["samples"]),
    "projects": [p["name"] for p in out["projects"]],
    "grain_problems": out["grain_problems"],
    "blob_bytes": len(out["blob"]),
}))`;
  return JSON.parse(execFileSync('python3', ['-c', script, WHEEL, STATIC], { input: JSON.stringify(texts), encoding: 'utf8' }));
}
