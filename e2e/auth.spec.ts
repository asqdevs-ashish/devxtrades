import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { rawFetch } from "./fixtures";
import { E2E_OWNER, e2eHash, testAuthEnv } from "./support/testAuth";
import { startTdServer, stopServer, type TdServer } from "./support/td-server";

/**
 * Single-owner sign-in, end to end, on a SEPARATE production server (own SQLite file data/e2e/auth.db) so lockouts and
 * revoked sessions never affect the other specs. Uses the TEST-ONLY owner from e2e/support/testAuth.ts.
 * Screenshots for the production-readiness report go to test-results/production-readiness/.
 */
const PORT = 3230;
const DB = "data/e2e/auth.db";
const SHOTS = "test-results/production-readiness";
const ENV = { AUTH_LOGIN_MAX_ATTEMPTS: "4", AUTH_LOGIN_LOCKOUT_MINUTES: "1", BIQUOTE_ENABLED: "false" };
let server: TdServer;
const url = (p = "/") => `${server.url}${p}`;

async function waitDown(u: string) {
  for (let i = 0; i < 40; i++) {
    try {
      await rawFetch(`${u}/api/health`);
    } catch {
      return;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function restart(env: Record<string, string> = {}) {
  const old = server.url;
  stopServer(server.child);
  await waitDown(old);
  server = await startTdServer(PORT, "auth", { ...ENV, ...env }, { db: DB, freshDb: false });
}

async function login(page: Page, opts: { remember?: boolean; username?: string; password?: string; path?: string } = {}) {
  await page.goto(url(opts.path ?? "/login"));
  await page.getByLabel("Username").fill(opts.username ?? E2E_OWNER.username);
  await page.getByLabel("Password", { exact: true }).fill(opts.password ?? E2E_OWNER.password);
  const remember = page.getByRole("checkbox", { name: /Remember this device/ });
  if ((await remember.isChecked()) !== (opts.remember ?? true)) await remember.click();
  await page.getByTestId("login-submit").click();
}

async function expectWorkspace(page: Page) {
  await expect(page).toHaveURL(url("/"), { timeout: 30_000 });
  await page.locator("canvas").first().waitFor({ state: "visible", timeout: 30_000 });
}

async function freshContext(browser: Browser, extra: Parameters<Browser["newContext"]>[0] = {}): Promise<BrowserContext> {
  return browser.newContext({ viewport: { width: 1440, height: 900 }, ...extra });
}

function sessionDb<T>(fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(DB);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    return fn(db);
  } finally {
    db.close();
  }
}

test.describe.configure({ mode: "serial" });

test.describe("single-owner sign-in", () => {
  test.beforeAll(async ({}, testInfo) => {
    if (testInfo.project.name === "mobile") return;
    mkdirSync(SHOTS, { recursive: true });
    server = await startTdServer(PORT, "auth", ENV, { db: DB, freshDb: true });
  });
  test.afterAll(() => server && stopServer(server.child));
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "one separate auth server is enough (mobile layout is covered below)");
  });

  test("everything private needs a session: pages redirect, APIs answer 401; only public paths are open", async () => {
    const page = await rawFetch(url("/settings"), { redirect: "manual" });
    expect(page.status).toBe(307);
    expect(page.headers.get("location")).toContain("/login?next=%2Fsettings");
    const root = await rawFetch(url("/"), { redirect: "manual" });
    expect(root.headers.get("location")).toMatch(/\/login$/);

    const privateApis: Array<[string, string]> = [
      ["GET", "/api/v1/state"],
      ["PUT", "/api/v1/state"],
      ["GET", "/api/v1/market/status"],
      ["GET", "/api/v1/market/candles?instrument=crypto:BTCUSDT&timeframe=15m"],
      ["GET", "/api/v1/market/quote?instrument=crypto:BTCUSDT"],
      ["GET", "/api/v1/market/depth?instrument=crypto:BTCUSDT"],
      ["GET", "/api/v1/market/sources?instrument=crypto:BTCUSDT&timeframe=15m"],
      ["GET", "/api/v1/instruments"],
      ["GET", "/api/v1/instruments/crypto:BTCUSDT"],
      ["GET", "/api/v1/settings/providers"],
      ["PUT", "/api/v1/settings/providers/twelvedata"],
      ["POST", "/api/v1/settings/providers/twelvedata/test"],
      ["GET", "/api/v1/alerts/events"],
      ["GET", "/api/v1/alerts/worker"],
      ["POST", "/api/v1/alerts/worker"],
      ["GET", "/api/v1/calendar"],
      ["GET", "/api/v1/push"],
      ["GET", "/api/v1/data/backup"],
      ["POST", "/api/v1/data/backup"],
      ["GET", "/api/v1/data/export"],
      ["POST", "/api/v1/data/import"],
      ["POST", "/api/v1/data/restore"],
      ["POST", "/api/v1/data/reset"],
      ["GET", "/api/auth/session"],
      ["GET", "/api/auth/sessions"],
      ["POST", "/api/auth/logout"],
    ];
    for (const [method, path] of privateApis) {
      const res = await rawFetch(url(path), { method, headers: { "Content-Type": "application/json" }, body: method === "GET" ? undefined : "{}" });
      expect(res.status, `${method} ${path}`).toBe(401);
      expect(((await res.json()) as { error: { code: string } }).error.code, `${method} ${path}`).toBe("UNAUTHENTICATED");
    }
    // Cron endpoint: its own secret, never the session.
    expect([401, 503]).toContain((await rawFetch(url("/api/cron/alerts"))).status);

    for (const open of ["/login", "/api/health", "/manifest.webmanifest", "/sw.js", "/icons/icon-192.png", "/offline"]) {
      expect((await rawFetch(url(open))).status, open).toBe(200);
    }
  });

  test("login page in dark and light (desktop and phone)", async ({ browser }) => {
    const ctx = await freshContext(browser);
    const page = await ctx.newPage();
    await page.goto(url("/login"));
    await expect(page.getByTestId("login-screen")).toBeVisible();
    await expect(page.getByLabel("Username")).toBeFocused();
    await page.evaluate(() => {
      localStorage.removeItem("devxtrades-theme");
      document.documentElement.classList.remove("light");
    });
    await page.reload();
    await page.screenshot({ path: `${SHOTS}/01-login-dark.png` });
    await page.getByRole("button", { name: "Switch to light appearance" }).click();
    await expect(page.locator("html")).toHaveClass(/light/);
    await page.screenshot({ path: `${SHOTS}/02-login-light.png` });
    // Show / hide password.
    const pass = page.getByLabel("Password", { exact: true });
    await pass.fill("abc");
    await expect(pass).toHaveAttribute("type", "password");
    await page.getByTestId("toggle-password").click();
    await expect(pass).toHaveAttribute("type", "text");
    await page.getByTestId("toggle-password").click();
    await expect(pass).toHaveAttribute("type", "password");
    // Remember this device is ON by default.
    await expect(page.getByRole("checkbox", { name: /Remember this device/ })).toBeChecked();
    await ctx.close();

    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const p2 = await phone.newPage();
    await p2.goto(url("/login"));
    await expect(p2.getByTestId("login-submit")).toBeVisible();
    expect(await p2.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await p2.screenshot({ path: `${SHOTS}/01b-login-phone-dark.png` });
    await phone.close();
  });

  test("wrong username and wrong password get the same generic answer; nothing secret in any response", async () => {
    const attempt = (username: string, password: string) =>
      rawFetch(url("/api/auth/login"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }) });
    const wrongPass = await attempt(E2E_OWNER.username, "definitely-wrong-password");
    const wrongUser = await attempt("someone-else", "definitely-wrong-password");
    expect(wrongPass.status).toBe(401);
    expect(wrongUser.status).toBe(401);
    const a = await wrongPass.text();
    const b = await wrongUser.text();
    expect(a).toBe(b); // identical: does not reveal whether the username exists
    expect(a).toContain("Incorrect username or password.");
    expect(wrongPass.headers.getSetCookie()).toEqual([]);

    const ok = await attempt(E2E_OWNER.username, E2E_OWNER.password);
    expect(ok.status).toBe(200);
    const body = await ok.text();
    for (const secret of [E2E_OWNER.password, testAuthEnv().AUTH_SESSION_SECRET]) expect(body).not.toContain(secret);
    expect(body).not.toContain("scrypt:");
  });

  test("correct sign-in: HttpOnly SameSite=Lax cookie, no Domain, not readable or stored by JavaScript", async ({ browser }) => {
    const res = await rawFetch(url("/api/auth/login"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: E2E_OWNER.username, password: E2E_OWNER.password, remember: true }),
    });
    const cookies = res.headers.getSetCookie();
    const session = cookies.find((c) => c.startsWith("devx_session="))!;
    expect(session).toBeTruthy();
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/SameSite=Lax/i);
    expect(session).toMatch(/Path=\//);
    expect(session).not.toMatch(/Domain=/i);
    expect(session).not.toMatch(/;\s*Secure/i); // plain http on 127.0.0.1
    expect(session).toMatch(/Max-Age=25\d{5}/); // ~30 days
    const csrf = cookies.find((c) => c.startsWith("devx_csrf="))!;
    expect(csrf).not.toMatch(/HttpOnly/i); // the page reads it to send X-CSRF-Token

    // Behind HTTPS (Vercel sets x-forwarded-proto): __Host- prefix + Secure.
    const https = await rawFetch(url("/api/auth/login"), {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-proto": "https" },
      body: JSON.stringify({ username: E2E_OWNER.username, password: E2E_OWNER.password, remember: false }),
    });
    const secure = https.headers.getSetCookie().find((c) => c.startsWith("__Host-devx_session="))!;
    expect(secure).toMatch(/;\s*Secure/i);
    expect(secure).toMatch(/HttpOnly/i);
    expect(secure).not.toMatch(/Domain=/i);
    expect(secure).not.toMatch(/Max-Age|Expires/i); // not remembered: ends with the browser session

    const ctx = await freshContext(browser);
    const page = await ctx.newPage();
    await login(page, { path: "/login?next=%2Fsettings%3Ftab%3Dsecurity" });
    await expect(page).toHaveURL(url("/settings?tab=security"), { timeout: 30_000 });
    await expect(page.getByTestId("security-owner")).toHaveText(E2E_OWNER.username);
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie);
    expect(stored).not.toContain("devx_session");
    expect(stored).not.toContain(E2E_OWNER.password);
    await page.goto(url("/"));
    await expectWorkspace(page);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${SHOTS}/03-signed-in-workspace.png` });
    await ctx.close();
  });

  test("open redirects are refused: next= to another site lands on the app", async ({ browser }) => {
    const ctx = await freshContext(browser);
    const page = await ctx.newPage();
    await login(page, { path: "/login?next=https%3A%2F%2Fevil.example%2F" });
    await expectWorkspace(page);
    for (const next of ["//evil.example", "/\\evil.example", "https://evil.example", "/api/v1/state", "javascript:alert(1)"]) {
      const res = await ctx.request.post(url("/api/auth/login"), { data: { username: E2E_OWNER.username, password: E2E_OWNER.password, next } });
      expect((await res.json()).redirect, next).toBe("/");
    }
    await ctx.close();
  });

  test("remembered browser reopens signed in after a browser restart AND a server restart; another browser must sign in", async ({ browser }) => {
    const ctx = await freshContext(browser);
    const page = await ctx.newPage();
    await login(page, { remember: true });
    await expectWorkspace(page);
    const profile = await ctx.storageState(); // what a browser profile keeps on disk
    await ctx.close(); // "browser closed"

    await restart(); // new server process (≈ new deployment) on the same database

    const reopened = await freshContext(browser, { storageState: profile });
    const p2 = await reopened.newPage();
    await p2.goto(url("/"));
    await expectWorkspace(p2);
    await expect(p2).not.toHaveURL(/\/login/);
    await p2.waitForTimeout(1500);
    await p2.screenshot({ path: `${SHOTS}/04-remembered-browser-reopened.png` });
    await reopened.close();

    // A different browser / profile (no cookies): sign-in required.
    const other = await freshContext(browser);
    const p3 = await other.newPage();
    await p3.goto(url("/"));
    await expect(p3).toHaveURL(/\/login/);
    await expect(p3.getByTestId("login-screen")).toBeVisible();
    await p3.screenshot({ path: `${SHOTS}/05-other-browser-needs-sign-in.png` });
    await other.close();
  });

  test("without 'Remember this device' the sign-in ends when the browser closes", async ({ browser }) => {
    const ctx = await freshContext(browser);
    const page = await ctx.newPage();
    await login(page, { remember: false });
    await expectWorkspace(page);
    const state = await ctx.storageState();
    const session = state.cookies.find((c) => c.name === "devx_session")!;
    expect(session.expires).toBe(-1); // session cookie
    await ctx.close();
    // Browsers drop session cookies on restart.
    const reopened = await freshContext(browser, { storageState: { ...state, cookies: state.cookies.filter((c) => c.expires !== -1) } });
    const p2 = await reopened.newPage();
    await p2.goto(url("/"));
    await expect(p2).toHaveURL(/\/login/);
    await reopened.close();
  });

  test("sign out (this device) from the account menu: cookie, offline copy and caches are gone; the old cookie is dead", async ({ browser }) => {
    const ctx = await freshContext(browser);
    const page = await ctx.newPage();
    await login(page);
    await expectWorkspace(page);
    const before = await ctx.storageState();
    await page.getByTestId("account-button").click();
    await expect(page.getByTestId("account-owner")).toHaveText(E2E_OWNER.username);
    await page.getByTestId("account-logout").click();
    await expect(page).toHaveURL(/\/login/, { timeout: 15_000 });
    const after = await page.evaluate(async () => ({
      workspace: localStorage.getItem("devxtrades-v1"),
      pending: localStorage.getItem("devxtrades-v1:pending"),
      // Every cached URL (the service worker may re-cache public static files for the sign-in page itself).
      cached: "caches" in window
        ? (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname)))).flat()
        : [],
      cookie: document.cookie,
    }));
    expect(after.workspace).toBeNull();
    expect(after.pending).toBeNull();
    const publicFile = /^\/(_next\/static\/|icons\/|offline$|manifest\.webmanifest$|icon\.svg$|favicon\.ico$)/;
    const privateCached = after.cached.filter((p: string) => !publicFile.test(p));
    expect(privateCached, "no private page or API response stays cached after sign-out").toEqual([]);
    expect(after.cookie).not.toContain("devx_csrf");
    expect((await ctx.storageState()).cookies.find((c) => c.name === "devx_session")).toBeUndefined();
    await ctx.close();

    // Replaying the old cookie (e.g. copied before sign-out) no longer works.
    const replay = await freshContext(browser, { storageState: before });
    expect((await replay.request.get(url("/api/v1/state"))).status()).toBe(401);
    await replay.close();
  });

  test("Active devices: lists browsers, signs out another device, then 'sign out all devices'", async ({ browser }) => {
    const a = await freshContext(browser);
    const b = await freshContext(browser, { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1" });
    const pa = await a.newPage();
    const pb = await b.newPage();
    await login(pa);
    await expectWorkspace(pa);
    await login(pb);
    await expectWorkspace(pb);

    await pa.goto(url("/settings?tab=security"));
    const rows = pa.getByTestId("device-row");
    await expect(rows.filter({ hasText: "Safari on iPhone" }).first()).toBeVisible();
    await expect(pa.locator('[data-testid="device-row"][data-current]')).toHaveCount(1);
    await expect(pa.locator('[data-testid="device-row"][data-current]')).toContainText("Chrome");
    await expect(pa.locator('[data-testid="device-row"][data-current]')).toContainText(/expires/);

    // Sign out the iPhone from this browser.
    pa.once("dialog", (d) => d.accept());
    await rows.filter({ hasText: "Safari on iPhone" }).first().getByTestId("device-logout").click();
    await expect.poll(async () => (await pb.request.get(url("/api/v1/state"))).status()).toBe(401);
    await pb.goto(url("/"));
    await expect(pb).toHaveURL(/\/login/);

    // Sign in on B again, then "sign out all devices" from A: both end.
    await login(pb);
    await expectWorkspace(pb);
    await pa.goto(url("/settings?tab=security"));
    pa.once("dialog", (d) => d.accept());
    await pa.getByTestId("logout-all").click();
    await expect(pa).toHaveURL(/\/login/, { timeout: 15_000 });
    expect((await pb.request.get(url("/api/v1/state"))).status()).toBe(401);
    // B's open page notices on its next API call and goes to the sign-in page.
    await pb.evaluate(() => fetch("/api/v1/state"));
    await expect(pb).toHaveURL(/\/login/, { timeout: 15_000 });
    await a.close();
    await b.close();
  });

  test("an expired session is refused (API 401, page → sign-in)", async ({ browser }) => {
    const ctx = await freshContext(browser);
    const page = await ctx.newPage();
    const started = Date.now() - 1000;
    await login(page);
    await expectWorkspace(page);
    const changed = sessionDb((db) => db.prepare("UPDATE auth_sessions SET expires_at = ? WHERE created_at >= ? AND revoked_at IS NULL").run(Date.now() - 1000, started).changes);
    expect(Number(changed)).toBeGreaterThan(0);
    expect((await ctx.request.get(url("/api/v1/state"))).status()).toBe(401);
    await page.goto(url("/"));
    await expect(page).toHaveURL(/\/login/);
    await ctx.close();
  });

  test("CSRF: a mutating request without the token, or from another site, is rejected", async ({ browser }) => {
    const ctx = await freshContext(browser);
    const page = await ctx.newPage();
    await login(page);
    await expectWorkspace(page);
    const noToken = await ctx.request.put(url("/api/v1/state"), { data: { state: {}, version: 1 } });
    expect(noToken.status()).toBe(403);
    expect((await noToken.json()).error.code).toBe("CSRF_FAILED");
    const csrf = (await ctx.storageState()).cookies.find((c) => c.name === "devx_csrf")!.value;
    const crossSite = await ctx.request.post(url("/api/v1/alerts/worker"), { headers: { "x-csrf-token": csrf, origin: "https://evil.example" } });
    expect(crossSite.status()).toBe(403);
    expect((await crossSite.json()).error.code).toBe("CROSS_SITE");
    const wrongToken = await ctx.request.post(url("/api/v1/alerts/worker"), { headers: { "x-csrf-token": "x".repeat(43) } });
    expect(wrongToken.status()).toBe(403);
    const good = await ctx.request.post(url("/api/v1/alerts/worker"), { headers: { "x-csrf-token": csrf } });
    expect(good.status()).toBe(200);
    // The app itself sends the token automatically (fetch wrapper).
    expect(await page.evaluate(async () => (await fetch("/api/v1/alerts/worker", { method: "POST" })).status)).toBe(200);
    await ctx.close();
  });

  test("changing AUTH_SESSION_VERSION (or the password) signs every device out", async ({ browser }) => {
    const ctx = await freshContext(browser);
    const page = await ctx.newPage();
    await login(page);
    await expectWorkspace(page);
    const profile = await ctx.storageState();
    await ctx.close();
    await restart({ AUTH_SESSION_VERSION: "2" });
    const reopened = await freshContext(browser, { storageState: profile });
    const p2 = await reopened.newPage();
    await p2.goto(url("/"));
    await expect(p2).toHaveURL(/\/login/);
    await login(p2);
    await expectWorkspace(p2);
    await reopened.close();
  });

  test("editing AUTH_PASSWORD and restarting: the old password is refused, the new one works, every device is signed out", async ({ browser }) => {
    const NEW = "e2e-second-password-NOT-a-real-secret";
    await restart(); // same session version before and after: only the password changes below
    const ctx = await freshContext(browser);
    const page = await ctx.newPage();
    await login(page);
    await expectWorkspace(page);
    const profile = await ctx.storageState();
    await ctx.close();

    await restart({ AUTH_PASSWORD: NEW });
    const reopened = await freshContext(browser, { storageState: profile });
    const p2 = await reopened.newPage();
    await p2.goto(url("/"));
    await expect(p2).toHaveURL(/\/login/); // the remembered session belonged to the old password
    const old = await rawFetch(url("/api/auth/login"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: E2E_OWNER.username, password: E2E_OWNER.password }),
    });
    expect(old.status).toBe(401);
    await login(p2, { password: NEW });
    await expectWorkspace(p2);
    // The page never receives the password or the secret.
    const html = await p2.content();
    for (const secret of [NEW, E2E_OWNER.password, testAuthEnv().AUTH_SESSION_SECRET]) expect(html).not.toContain(secret);
    await reopened.close();
    sessionDb((db) => db.exec("DELETE FROM auth_login_attempts"));
    await restart(); // back to the normal test password for the remaining tests
  });

  test("optional hash mode (AUTH_PASSWORD_HASH from npm run auth:setup) still signs in; both set is refused", async ({ browser }) => {
    await restart({ AUTH_PASSWORD: "", AUTH_PASSWORD_HASH: e2eHash() });
    const ctx = await freshContext(browser);
    const page = await ctx.newPage();
    await login(page);
    await expectWorkspace(page);
    await ctx.close();
    await restart({ AUTH_PASSWORD_HASH: e2eHash() }); // AUTH_PASSWORD is still set: an ambiguous configuration
    const refused = await rawFetch(url("/api/auth/login"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: E2E_OWNER.username, password: E2E_OWNER.password }),
    });
    expect(refused.status).toBe(503);
    const body = (await refused.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("AUTH_NOT_CONFIGURED");
    expect(body.error.message).toContain("AUTH_PASSWORD");
    const notice = await freshContext(browser);
    const np = await notice.newPage();
    await np.goto(url("/login"));
    await expect(np.getByTestId("auth-not-configured")).toContainText("not both");
    await notice.close();
    await restart();
  });

  test("failed sign-ins are rate limited and locked out (also for the correct password), stored in the database", async () => {
    const attempt = (password: string) =>
      rawFetch(url("/api/auth/login"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: E2E_OWNER.username, password }),
      });
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await attempt(`wrong-${i}-password`)).status);
    expect(statuses.slice(0, 3)).toEqual([401, 401, 401]);
    expect(statuses[3]).toBe(429);
    const locked = await attempt(E2E_OWNER.password);
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(((await locked.json()) as { error: { code: string } }).error.code).toBe("LOCKED");
    // Persisted (works across Vercel instances): the lock is a database row, and survives a restart.
    const row = sessionDb((db) => db.prepare("SELECT MAX(locked_until) AS until FROM auth_login_attempts").get() as { until: number });
    expect(row.until).toBeGreaterThan(Date.now());
    await restart();
    expect((await attempt(E2E_OWNER.password)).status).toBe(429);
    // Unlock for the remaining specs.
    sessionDb((db) => db.exec("DELETE FROM auth_login_attempts"));
    expect((await attempt(E2E_OWNER.password)).status).toBe(200);
  });
});
