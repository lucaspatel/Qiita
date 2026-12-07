import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { parse } from 'smol-toml';
import type { Plugin, ProxyOptions } from 'vite';
import { defineConfig } from 'vitest/config';
import { klFile, klMetapoolUnavailable, KL_METAPOOL_REF, tsvRows } from './kl-metapool';

// Dev-server environments. The browser can't call a control plane directly
// (no CORS), so each environment gets a same-origin proxy prefix,
// `/_env/<name>/api` → `<base_url>/api`, and the SPA picks which prefix to
// call. The list is the CLI's own `~/.qiita/config.toml` (`qiita env add`),
// so the CLI and the UI agree on what "dev" means. `QIITA_BASE`, if it names
// a URL no environment claims, is added as `custom`; with neither, the
// default is production. A production build gets none of this: it is served
// beside its control plane and calls `/api/v1` on its own origin.
type DevEnv = { name: string; origin: string };

const DEFAULT_ORIGIN = 'https://qiita-miint.ucsd.edu';

const CONFIG_PATH = process.env.QIITA_CONFIG || join(homedir(), '.qiita', 'config.toml');

function loadEnvironments(): { envs: DevEnv[]; current: string } {
  const path = CONFIG_PATH;
  const envs: DevEnv[] = [];
  let current = '';
  if (existsSync(path)) {
    const raw = parse(readFileSync(path, 'utf8')) as {
      current?: string;
      env?: Record<string, { base_url: string }>;
    };
    for (const [name, table] of Object.entries(raw.env ?? {})) {
      envs.push({ name, origin: table.base_url.replace(/\/+$/, '') });
    }
    current = raw.current ?? '';
  }
  const base = process.env.QIITA_BASE?.replace(/\/+$/, '');
  if (base) {
    if (!envs.some((e) => e.origin === base)) envs.push({ name: 'custom', origin: base });
    current = envs.find((e) => e.origin === base)!.name;
  }
  if (envs.length === 0) envs.push({ name: 'prod', origin: DEFAULT_ORIGIN });
  if (!envs.some((e) => e.name === current)) current = envs[0].name;
  return { envs, current };
}

// `GET /_qiita/cli-token?env=<name>[&exists=1]` hands the page the token the CLI stored for
// that environment (`~/.qiita/tokens/<name>`, written by `qiita login` / `env
// add --adopt-token`), so a dev session needn't paste it. Dev server only. It
// answers just a same-origin fetch carrying `X-Qiita-Dev`: another site's page
// can't send that header without a CORS preflight, which this route never
// grants. Vite 5 does not check the Host header, so this route does: a
// loopback Host only, which defeats DNS rebinding (an attacker's name resolving
// to 127.0.0.1 still arrives with the attacker's Host). It never proxies the
// token anywhere; the SPA stores it like a pasted one.
const CLI_TOKEN_PATH = '/_qiita/cli-token';
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

function cliTokenPlugin(envs: DevEnv[]): Plugin {
  const tokenDir = join(dirname(CONFIG_PATH), 'tokens');
  return {
    name: 'qiita-cli-token',
    configureServer(server) {
      server.middlewares.use(CLI_TOKEN_PATH, (req, res) => {
        const send = (status: number, body: object) => {
          res.statusCode = status;
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', 'no-store');
          res.end(JSON.stringify(body));
        };
        const host = (req.headers.host ?? '').replace(/:\d+$/, '');
        if (
          !LOOPBACK_HOSTS.has(host) ||
          req.method !== 'GET' ||
          req.headers['x-qiita-dev'] !== '1' ||
          req.headers['sec-fetch-site'] !== 'same-origin'
        ) {
          return send(403, { detail: 'loopback, same-origin fetch with X-Qiita-Dev only' });
        }
        const params = new URL(req.url ?? '', 'http://local').searchParams;
        const name = params.get('env') ?? '';
        if (!envs.some((e) => e.name === name)) return send(404, { detail: `no environment ${name}` });
        const file = join(tokenDir, name);
        // `&exists=1` answers availability without the token, for greying out the button.
        if (params.get('exists') === '1') return send(200, { exists: existsSync(file) });
        if (!existsSync(file)) return send(404, { detail: `no CLI token at ${file}` });
        return send(200, { token: readFileSync(file, 'utf8').trim() });
      });
    }
  };
}

// `virtual:emp-barcodes`: the EMP 16S primer plates' Golay barcodes by
// `<primer plate>:<well>`, read from kl-metapool (see kl-metapool.ts) rather than
// copied here. null when no checkout is found; the sheet then shows those
// barcodes missing.
const EMP_MODULE = 'virtual:emp-barcodes';
const EMP_TABLE = 'metapool/data/emp-16S-V4-515F-806R-parada-april.tsv';

// `virtual:amplicon-spec`: the amplicon prep template's columns (grain, source,
// home, fixed value), from kl-run-preflight's `get_amplicon_spec`, read out of the
// very wheel the Pyodide worker installs (static/wheels/), so the sheet's rules and
// the pre-flight it builds come from one place. Needs python3 3.11+; fails the
// build without it, or without exactly one run_preflight wheel.
const SPEC_MODULE = 'virtual:amplicon-spec';
const WHEELS = join(import.meta.dirname, 'static/wheels');

function ampliconSpecPlugin(): Plugin {
  return {
    name: 'qiita-amplicon-spec',
    resolveId: (id) => (id === SPEC_MODULE ? `\0${SPEC_MODULE}` : null),
    load(id) {
      if (id !== `\0${SPEC_MODULE}`) return null;
      const wheels = readdirSync(WHEELS).filter((f) => /^run_preflight-.*\.whl$/.test(f));
      if (wheels.length !== 1) throw new Error(`${SPEC_MODULE}: want one run_preflight wheel in ${WHEELS}, found ${wheels.length}`);
      const wheel = join(WHEELS, wheels[0]);
      this.addWatchFile(wheel);
      const script = 'import json, sys\nsys.path.insert(0, sys.argv[1])\nfrom run_preflight import get_amplicon_spec\nprint(json.dumps(get_amplicon_spec()))';
      let out: string;
      try {
        out = execFileSync('python3', ['-c', script, wheel], { encoding: 'utf8' });
      } catch (e) {
        throw new Error(`${SPEC_MODULE}: reading the spec from ${wheels[0]} failed (python3 3.11+ needed): ${(e as Error).message}`);
      }
      return `export default ${out.trim()};`;
    }
  };
}

function empBarcodesPlugin(): Plugin {
  return {
    name: 'qiita-emp-barcodes',
    resolveId: (id) => (id === EMP_MODULE ? `\0${EMP_MODULE}` : null),
    load(id) {
      if (id !== `\0${EMP_MODULE}`) return null;
      const unavailable = klMetapoolUnavailable();
      if (unavailable) {
        this.warn(`EMP barcodes unavailable: ${unavailable}`);
        return 'export default null;';
      }
      const table = Object.fromEntries(tsvRows(klFile(EMP_TABLE)).map((r) => [`${r.Plate}:${r.Well}`, r['Golay Barcode']]));
      return `// kl-metapool ${KL_METAPOOL_REF}:${EMP_TABLE}\nexport default ${JSON.stringify(table)};`;
    }
  };
}

function devTls() {
  const dir = process.env.QIITA_DEV_TLS;
  if (!dir) return undefined;
  return { cert: readFileSync(join(dir, 'cert.pem')), key: readFileSync(join(dir, 'key.pem')) };
}

export default defineConfig(({ command }) => {
  const dev = command === 'serve' ? loadEnvironments() : { envs: [], current: '' };
  const proxy: Record<string, ProxyOptions> = {};
  for (const env of dev.envs) {
    const prefix = `/_env/${env.name}`;
    proxy[`${prefix}/api`] = {
      target: env.origin,
      changeOrigin: true,
      secure: true,
      rewrite: (p) => p.slice(prefix.length),
      // Without one, every proxied request opens its own TLS connection, which
      // dominates a page that fans out thousands of small reads.
      agent: new (env.origin.startsWith('https:') ? HttpsAgent : HttpAgent)({ keepAlive: true, maxSockets: 32 }),
      // Fail fast with a structured 503 when the backend is unreachable.
      timeout: 8000,
      proxyTimeout: 8000,
      configure: (proxyServer) => {
        proxyServer.on('error', (err, _req, res) => {
          const r = res as import('node:http').ServerResponse;
          if (!r.headersSent && typeof r.writeHead === 'function') {
            r.writeHead(503, { 'content-type': 'application/json' });
            r.end(
              JSON.stringify({
                detail: `${env.name} backend unreachable (${(err as NodeJS.ErrnoException).code ?? 'proxy error'})`
              })
            );
          } else {
            r.destroy?.();
          }
        });
      }
    };
  }
  return {
    plugins: [tailwindcss(), sveltekit(), empBarcodesPlugin(), ampliconSpecPlugin(), ...(command === 'serve' ? [cliTokenPlugin(dev.envs)] : [])],
    define: {
      __QIITA_DEV_ENVS__: JSON.stringify(dev.envs),
      __QIITA_DEV_DEFAULT_ENV__: JSON.stringify(dev.current),
      __QIITA_WEB_VERSION__: JSON.stringify(JSON.parse(readFileSync('package.json', 'utf8')).version),
      __QIITA_WEB_CHANGELOG__: JSON.stringify(readFileSync('CHANGELOG.md', 'utf8'))
    },
    // `npm run dev:https` (scripts/dev-https.sh) names the certificate's directory.
    server: { proxy, https: devTls() },
    // Unit tests run in node (*.test.ts) and component tests in jsdom (*.svelte.test.ts);
    // vitest.workspace.ts splits them. Browser workflows are Playwright's (tests/e2e).
    test: {
      coverage: {
        provider: 'v8',
        include: ['src/**/*.{ts,svelte}'],
        exclude: ['src/**/*.test.ts', 'src/lib/api/schema.d.ts', 'src/routes/demo/**', 'src/**/mock/**', 'src/**/testing/**'],
        reporter: ['text-summary', 'json-summary', 'html'],
        // A floor under the logic modules, a little below where they stand, so coverage
        // can rise but not quietly fall. Pages and widgets are covered by tests/e2e.
        thresholds: { 'src/lib/**/*.ts': { lines: 82, functions: 88, branches: 88 } }
      }
    }
  };
});
