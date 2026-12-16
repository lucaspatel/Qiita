// A fake control plane for the browser tests, typed against the generated OpenAPI schema:
// a handler names a real path and method, and what it returns must be that route's
// success body, so a backend change that breaks a page's assumptions fails `npm run check`
// here instead of passing silently. Unanswered calls get a 404 and are recorded.

import type { Page, Request } from '@playwright/test';
import type { paths } from '../../src/lib/api/schema';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
type Op<P extends keyof paths, M extends Method> = NonNullable<paths[P][M]>;
/** The paths that define method M. */
export type PathFor<M extends Method> = {
  [P in keyof paths]: [NonNullable<paths[P][M]>] extends [never] ? never : P;
}[keyof paths];
type Json<R> = R extends { content: { 'application/json': infer J } } ? J : never;
/** A route's success body: its 200, 201 (created) or 202 (accepted) JSON, or nothing
 *  for a 204. */
export type Ok<P extends keyof paths, M extends Method> =
  Op<P, M> extends { responses: infer R }
    ? R extends { 200: infer S }
      ? Json<S>
      : R extends { 201: infer S }
        ? Json<S>
        : R extends { 202: infer S }
          ? Json<S>
          : R extends { 204: unknown }
            ? undefined
            : never
    : never;

export type Ctx = { params: Record<string, string>; query: URLSearchParams; body: unknown; request: Request };
/** A non-success answer: the API's `{detail}` error shape. Its detail is a string, an
 *  all-or-nothing refusal's `{message, problems}`, or a structured refusal. */
export type Fail = {
  status: number;
  detail:
    | string
    | { message: string; problems: { item_id: string; message: string }[] }
    // FastAPI's request-validation list
    | { loc: (string | number)[]; msg: string; type: string }[]
    | Record<string, unknown>;
};
type Handler<P extends keyof paths, M extends Method> = (ctx: Ctx) => Ok<P, M> | Fail | Promise<Ok<P, M> | Fail>;

type Entry = { method: string; template: string; re: RegExp; keys: string[]; fn: (ctx: Ctx) => unknown };

const isFail = (v: unknown): v is Fail =>
  typeof v === 'object' && v !== null && 'status' in v && 'detail' in v && Object.keys(v).length === 2;

export class FakeApi {
  private entries: Entry[] = [];
  /** Calls no handler answered, as "GET /api/v1/…". */
  readonly unhandled: string[] = [];
  readonly calls: string[] = [];

  on<M extends Method, P extends PathFor<M>>(method: M, path: P, fn: Handler<P, M>): this {
    const keys: string[] = [];
    const src = (path as string).replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(\w+)\}/g, (_, k) => {
      keys.push(k);
      return '([^/]+)';
    });
    // Newest first, so a test can override a default.
    this.entries.unshift({ method: method.toUpperCase(), template: path as string, re: new RegExp(`^${src}$`), keys, fn: fn as Entry['fn'] });
    return this;
  }

  /** Answer `path` with a fixed body. */
  reply<M extends Method, P extends PathFor<M>>(method: M, path: P, body: Ok<P, M>): this {
    return this.on(method, path, () => body);
  }

  /** Every call whose path matches `pattern` (default: all) fails with `status`. */
  failAll(status = 503, detail = 'Service Unavailable', pattern = /./): this {
    this.entries.unshift({ method: '*', template: String(pattern), re: pattern, keys: [], fn: () => ({ status, detail }) });
    return this;
  }

  async install(page: Page) {
    await page.route('**/_env/**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.replace(/^\/_env\/[^/]+/, '');
      const label = `${req.method()} ${path}`;
      this.calls.push(label);
      const hit = this.entries.find((e) => (e.method === '*' || e.method === req.method()) && e.re.test(path));
      if (!hit) {
        this.unhandled.push(label);
        return route.fulfill({ status: 404, json: { detail: `no test response for ${label}` } });
      }
      const m = path.match(hit.re) ?? [];
      const params = Object.fromEntries(hit.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      let body: unknown = undefined;
      try {
        body = req.postDataJSON();
      } catch {
        body = req.postData();
      }
      const out = await hit.fn({ params, query: url.searchParams, body, request: req });
      if (isFail(out)) return route.fulfill({ status: out.status, json: { detail: out.detail } });
      return out === undefined ? route.fulfill({ status: 204 }) : route.fulfill({ json: out });
    });
  }
}
