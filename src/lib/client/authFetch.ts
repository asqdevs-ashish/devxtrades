/**
 * Browser side of the CSRF protection and of "session ended" handling, installed once for the whole app:
 *  - adds `X-CSRF-Token` (value of the readable devx_csrf cookie) to every same-origin POST / PUT / PATCH / DELETE;
 *  - when a private API answers 401 UNAUTHENTICATED (signed out on another device, expired, password changed),
 *    sends the page to /login?next=… once.
 * Authentication itself is the HttpOnly session cookie: no token is ever kept in localStorage / sessionStorage.
 */
const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const CSRF_NAMES = ["__Host-devx_csrf", "devx_csrf"];
let installed = false;
let redirecting = false;

export function readCsrfToken(): string | null {
  if (typeof document === "undefined") return null;
  const jar = new Map(
    document.cookie
      .split(";")
      .map((c) => c.trim())
      .filter(Boolean)
      .map((c) => {
        const i = c.indexOf("=");
        return [c.slice(0, i), decodeURIComponent(c.slice(i + 1))] as const;
      }),
  );
  for (const n of CSRF_NAMES) if (jar.get(n)) return jar.get(n)!;
  return null;
}

export function goToLogin(): void {
  if (redirecting || typeof window === "undefined") return;
  if (window.location.pathname === "/login") return;
  redirecting = true;
  const next = window.location.pathname + window.location.search;
  window.location.assign(next && next !== "/" ? `/login?next=${encodeURIComponent(next)}` : "/login");
}

export function installAuthFetch(): void {
  if (installed || typeof window === "undefined" || typeof window.fetch !== "function") return;
  installed = true;
  const original = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let target: URL | null = null;
    try {
      target = new URL(url, window.location.href);
    } catch {
      target = null;
    }
    const sameOrigin = target?.origin === window.location.origin;
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (sameOrigin && UNSAFE.has(method)) {
      const token = readCsrfToken();
      if (token) {
        const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
        if (!headers.has("x-csrf-token")) headers.set("x-csrf-token", token);
        init = { ...init, headers };
      }
    }
    const res = await original(input, init);
    if (sameOrigin && res.status === 401 && target!.pathname.startsWith("/api/") && target!.pathname !== "/api/auth/login") {
      const code = await res
        .clone()
        .json()
        .then((b: { error?: { code?: string } }) => b?.error?.code)
        .catch(() => undefined);
      if (code === "UNAUTHENTICATED") goToLogin();
    }
    return res;
  };
}

installAuthFetch();
