import { test as base, expect, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";
import { E2E_OWNER } from "./support/testAuth";

/**
 * Signed-in fixtures for every functional spec (the app is private: pages redirect to /login and APIs answer 401
 * without a session). e2e/auth.spec.ts imports "@playwright/test" directly and tests sign-in itself.
 *
 *  - `context` / `page`: the browser context signs in to baseURL before the test; `page.goto` to another test server
 *    (e.g. a Twelve Data mock server on another port) signs in there first. Cookies are per host, not per port, so a
 *    context holds one session at a time and switching servers signs in again.
 *  - `request`: API client signed in to the server it calls, with the CSRF header on POST / PUT / PATCH / DELETE.
 *  - Node's global fetch (used by specs that call spawned servers directly) gets the same treatment, per origin.
 */

const LOOPBACK = /^(127\.0\.0\.1|localhost|\[::1\])$/;
const PUBLIC_PATHS = /^\/(api\/auth\/login|api\/health)(\/|$|\?)/;
const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const CSRF_NAMES = ["__Host-devx_csrf", "devx_csrf"];

function loginBody(remember = true) {
  return { username: E2E_OWNER.username, password: E2E_OWNER.password, remember };
}

// ── Browser contexts ────────────────────────────────────────────────────────────────────────────────────────────
const contextOrigin = new WeakMap<BrowserContext, string>();

export async function signInContext(context: BrowserContext, origin: string): Promise<void> {
  if (contextOrigin.get(context) === origin) return;
  const res = await context.request.post(`${origin}/api/auth/login`, { data: loginBody() });
  if (!res.ok()) throw new Error(`e2e sign-in to ${origin} failed: HTTP ${res.status()} ${await res.text()}`);
  contextOrigin.set(context, origin);
}

function wrapGoto(page: Page, context: BrowserContext, baseURL: string | undefined) {
  const goto = page.goto.bind(page);
  page.goto = async (url: string, options?: Parameters<Page["goto"]>[1]) => {
    const target = new URL(url, baseURL);
    if (LOOPBACK.test(target.hostname) && target.pathname !== "/login") await signInContext(context, target.origin);
    return goto(url, options);
  };
}

/** Signs a context you created yourself (browser.newContext) in to `origin` and returns it. */
export async function signedInContext(context: BrowserContext, origin: string): Promise<BrowserContext> {
  await signInContext(context, origin);
  const newPage = context.newPage.bind(context);
  context.newPage = async () => {
    const page = await newPage();
    wrapGoto(page, context, origin);
    return page;
  };
  return context;
}

// ── API clients ─────────────────────────────────────────────────────────────────────────────────────────────────
async function csrfOf(ctx: APIRequestContext): Promise<string | undefined> {
  const state = await ctx.storageState();
  return state.cookies.find((c) => CSRF_NAMES.includes(c.name))?.value;
}

function signedInRequest(ctx: APIRequestContext, baseURL: string | undefined): APIRequestContext {
  let origin: string | null = null;
  let csrf: string | undefined;
  const ensure = async (url: string) => {
    const target = new URL(url, baseURL);
    if (!LOOPBACK.test(target.hostname) || PUBLIC_PATHS.test(target.pathname) || origin === target.origin) return;
    const res = await ctx.post(`${target.origin}/api/auth/login`, { data: loginBody() });
    if (!res.ok()) throw new Error(`e2e API sign-in to ${target.origin} failed: HTTP ${res.status()} ${await res.text()}`);
    origin = target.origin;
    csrf = await csrfOf(ctx);
  };
  type Opts = { headers?: Record<string, string>; method?: string } & Record<string, unknown>;
  const withCsrf = (method: string, opts?: Opts): Opts | undefined =>
    UNSAFE.has(method.toUpperCase()) && csrf ? { ...opts, headers: { "x-csrf-token": csrf, ...(opts?.headers ?? {}) } } : opts;
  const verb =
    (method: string, fn: (url: string, opts?: Opts) => Promise<unknown>) =>
    async (url: string, opts?: Opts) => {
      await ensure(url);
      return fn(url, withCsrf(method, opts));
    };
  return new Proxy(ctx, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== "function") return value;
      const bound = value.bind(target);
      if (["get", "head", "post", "put", "patch", "delete"].includes(String(prop))) return verb(String(prop), bound);
      if (prop === "fetch")
        return async (url: string, opts?: Opts) => {
          await ensure(url);
          return bound(url, withCsrf(opts?.method ?? "GET", opts));
        };
      return bound;
    },
  });
}

// ── Node fetch (specs calling spawned servers with fetch(`${server.url}/api/...`)) ───────────────────────────────
const nodeSessions = new Map<string, Promise<{ cookie: string; csrf: string | undefined }>>();
// The unpatched fetch, kept on globalThis so every module instance (and e2e/auth.spec.ts) gets the real one.
const g = globalThis as { __devxRawFetch?: typeof fetch };
g.__devxRawFetch ??= globalThis.fetch.bind(globalThis);
const rawFetch: typeof fetch = g.__devxRawFetch;

async function nodeSignIn(origin: string): Promise<{ cookie: string; csrf: string | undefined }> {
  const res = await rawFetch(`${origin}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(loginBody()),
  });
  if (!res.ok) throw new Error(`e2e fetch sign-in to ${origin} failed: HTTP ${res.status} ${await res.text()}`);
  const pairs = res.headers.getSetCookie().map((c) => c.split(";")[0]);
  const csrf = pairs.map((p) => p.split("=")).find(([n]) => CSRF_NAMES.includes(n))?.[1];
  return { cookie: pairs.join("; "), csrf: csrf ? decodeURIComponent(csrf) : undefined };
}

/** Forget a server's session (after restarting it with a fresh database). */
export function forgetFetchSession(origin: string): void {
  nodeSessions.delete(origin);
}

if (!(globalThis as { __devxFetchPatched?: boolean }).__devxFetchPatched) {
  (globalThis as { __devxFetchPatched?: boolean }).__devxFetchPatched = true;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let target: URL | null = null;
    try {
      target = new URL(url);
    } catch {
      target = null;
    }
    if (!target || !LOOPBACK.test(target.hostname) || PUBLIC_PATHS.test(target.pathname) || target.pathname.startsWith("/_next/")) {
      return rawFetch(input, init);
    }
    let session = nodeSessions.get(target.origin);
    if (!session) {
      session = nodeSignIn(target.origin);
      nodeSessions.set(target.origin, session);
      session.catch(() => nodeSessions.delete(target!.origin));
    }
    const { cookie, csrf } = await session;
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set("cookie", [headers.get("cookie"), cookie].filter(Boolean).join("; "));
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (UNSAFE.has(method) && csrf && !headers.has("x-csrf-token")) headers.set("x-csrf-token", csrf);
    const res = await rawFetch(input, { ...init, headers });
    if (res.status === 401) nodeSessions.delete(target.origin); // server restarted with a fresh database: sign in again next time
    return res;
  }) as typeof fetch;
}

export { rawFetch };

export const test = base.extend({
  context: async ({ context, baseURL }, use) => {
    if (baseURL) await signInContext(context, new URL(baseURL).origin);
    await use(context);
  },
  page: async ({ page, context, baseURL }, use) => {
    wrapGoto(page, context, baseURL);
    await use(page);
  },
  request: async ({ request, baseURL }, use) => {
    await use(signedInRequest(request, baseURL));
  },
});

export { expect };
export type { Page, BrowserContext, APIRequestContext };
