# qiita-web

The browser client for qiita-miint: a static SPA (SvelteKit + `adapter-static`,
Svelte 5 runes, Tailwind) over the control-plane REST API. No server and no
business logic of its own; what it shows is what the API serves, at the caller's
tier.

## Run (dev)

```bash
cd qiita-web
npm ci
# A local stack (make local-up), or any control plane:
QIITA_BASE=http://127.0.0.1:8180 npx vite dev --host 127.0.0.1 --port 5180
```

Open it at `http://127.0.0.1:<port>` (not `localhost`), so the CLI's loopback
login can return to it. The environments in the CLI's `~/.qiita/config.toml`
are offered too, each behind its own proxy prefix; a token is only ever sent to
the environment it was minted on.

From a phone on the LAN, use `npm run dev:https` (same flags, e.g.
`QIITA_BASE=… npm run dev:https -- --port 5182`). Plain http on a LAN address is
not a secure context; Safari runs WebAssembly there without its JIT, so the
Pyodide analyses (PCoA, metadata checks) refuse to start. `scripts/dev-https.sh`
says how to make the phone trust the certificate.

## The API client

`src/lib/api.ts` is `openapi-fetch` over `src/lib/api/schema.d.ts`, which is
generated from the control plane in this checkout (no running server):

```bash
npm run gen:api
```

Regenerate after any backend change; `npm run check` then fails at every call
whose path, parameters or response shape no longer match.

## Test

```bash
npm run check      # svelte-check
npm test           # vitest: pure logic, colocated *.test.ts
npm run test:e2e   # playwright: every API call answered by the test
```

## Deploy

Serve the app from the **same origin** as the control plane so the relative
`/api/v1/*` calls just work. Example host below: `qiita.knight-lab-dev.org`.

**1. Build.** Bake the CP origin in for the login redirect:

```bash
VITE_QIITA_BASE=https://qiita.knight-lab-dev.org npm run build
```

That emits a static bundle in `build/` — no Node runtime to run.

**2. Point DNS + get a cert.** `qiita.knight-lab-dev.org` → the node's IP, and a
TLS cert for it (login needs HTTPS).

**3. nginx.** `server_name qiita.knight-lab-dev.org;`, serve `build/` with SPA
fallback, and keep `location /api/v1/ → control_plane` (+ the Flight `location`
→ data_plane). Same block as `deploy/nginx/qiita.conf` with the hostname filled
in.

**4. Set the callback in `control-plane.env`, then restart the CP:**

```
QIITA_ENDPOINT_URL=https://qiita.knight-lab-dev.org
```

(These auth secrets must already be set: `AUTHROCKET_LOGINROCKET_URL`,
`AUTHROCKET_ISSUER`, `AUTHROCKET_JWKS_URL`, `AUTHROCKET_AUDIENCE`, and the
base64 login-cookie secret.)

**5. Whitelist the redirect in AuthRocket.** In the LoginRocket app config, add
this to the allowed redirect URIs — login fails until you do:

```
https://qiita.knight-lab-dev.org/api/v1/auth/handoff
```

Then log in through the browser flow and paste the PAT it hands you. (The
seamless loopback login only kicks in when you open the app on `localhost`.)
