#!/usr/bin/env node
/**
 * `npm run providers:check` — tests every enabled data provider through the RUNNING app (the same code path as
 * Settings → Data Providers → Test connection), so .env.local precedence, encrypted Settings keys and the local
 * free-tier budgets are exactly what the app uses. Credentials never leave the server; nothing secret is printed.
 *
 *   npm run providers:check                    all enabled providers
 *   npm run providers:check -- --public-only   only keyless providers (spends no API credits)
 *   npm run providers:check -- --only=oanda,twelvedata
 *   npm run providers:check -- --url=http://127.0.0.1:3000
 *
 * Exit code 1 only when a provider YOU configured with a key fails (wrong key, wrong account, …) or the app is not
 * reachable. Public providers that are temporarily down and keyed providers you did not configure never fail it.
 *
 * The app's API needs the owner's sign-in. The script asks for the password (hidden input; the username defaults to
 * AUTH_USERNAME), signs in WITHOUT "remember this device", runs the tests and signs that session out again.
 * Non-interactive use (CI / tests): DEVX_USERNAME and DEVX_PASSWORD environment variables. The password is never
 * printed or stored.
 */
import readline from "node:readline";
import { loadEnvFiles } from "./env.mjs";

loadEnvFiles();
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const base = (arg("url") || process.env.APP_URL?.trim() || "http://127.0.0.1:3000").replace(/\/+$/, "");
const only = arg("only")?.split(",").map((s) => s.trim()).filter(Boolean);
const publicOnly = process.argv.includes("--public-only");

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
const LABEL = {
  connected: paint(32, "CONNECTED"),
  not_configured: paint(36, "NOT CONFIGURED"),
  disabled: paint(90, "DISABLED"),
  auth_failed: paint(31, "AUTHENTICATION FAILED"),
  rate_limited: paint(33, "RATE LIMITED"),
  data_unavailable: paint(33, "DATA UNAVAILABLE"),
  disconnected: paint(31, "PROVIDER DISCONNECTED"),
};
const SOURCE = { env: ".env.local", settings: "encrypted Settings", public: "public API (no key)", none: "no key" };
/** Credits one Test spends on a free plan (see FREE_PROVIDER_SETUP.md). */
const COST = { twelvedata: "uses 2 of 800 daily credits", alphavantage: "uses 1 of 25 daily requests" };

/** Session of this run (cookie header + CSRF token), signed out again at the end. */
const session = { cookie: "", csrf: "" };

async function call(path, init = {}, timeoutMs = 10_000) {
  const headers = new Headers(init.headers);
  if (session.cookie) headers.set("cookie", session.cookie);
  if (session.csrf && init.method && init.method !== "GET") headers.set("x-csrf-token", session.csrf);
  const res = await fetch(`${base}${path}`, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body?.error?.message || `HTTP ${res.status}`), { status: res.status, code: body?.error?.code });
  return body;
}

function ask(question, hidden) {
  if (!process.stdin.isTTY) return Promise.resolve("");
  if (!hidden) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    return new Promise((done) => rl.question(question, (a) => (rl.close(), done(a))));
  }
  return new Promise((done) => {
    process.stdout.write(question);
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\u0003") {
          stdin.setRawMode(false);
          process.stdout.write("\nCancelled.\n");
          process.exit(130);
        } else if (ch === "\r" || ch === "\n" || ch === "\u0004") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          done(value);
          return;
        } else if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else if (ch >= " ") value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

function unreachable(err) {
  const why = err?.name === "TimeoutError" ? "timed out" : err instanceof Error ? err.message : String(err);
  console.log(`${paint(31, "App not reachable")} at ${base} (${why}).`);
  console.log("Start DEVXTRADES first in another terminal (`npm run dev` or `npm run build && npm start`), then rerun.");
  console.log("Different address? Set APP_URL in .env.local or pass --url=http://127.0.0.1:PORT");
  process.exit(1);
}

async function signIn() {
  let username = process.env.DEVX_USERNAME?.trim() || "";
  let password = process.env.DEVX_PASSWORD ?? "";
  if (!password) {
    if (!process.stdin.isTTY) {
      console.log(`${paint(31, "Sign-in needed:")} run this in a terminal (it asks for your password), or set DEVX_USERNAME and DEVX_PASSWORD.`);
      process.exit(1);
    }
    const fallback = process.env.AUTH_USERNAME?.trim() || "";
    if (!username) username = (await ask(`Username${fallback ? ` [${fallback}]` : ""}: `, false)).trim() || fallback;
    password = await ask("Password (hidden): ", true);
  }
  if (!username) username = process.env.AUTH_USERNAME?.trim() || "";
  let res;
  try {
    res = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password, remember: false }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    unreachable(err);
  }
  password = "";
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const msg = body?.error?.message || `HTTP ${res.status}`;
    console.log(`${paint(31, "Sign-in failed:")} ${msg}`);
    process.exit(1);
  }
  const cookies = res.headers.getSetCookie().map((c) => c.split(";")[0]);
  session.cookie = cookies.join("; ");
  session.csrf = cookies.find((c) => /^(__Host-)?devx_csrf=/.test(c))?.split("=").slice(1).join("=") ?? "";
}

async function signOut() {
  if (!session.cookie) return;
  await call("/api/auth/logout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ scope: "this" }) }).catch(() => undefined);
  session.cookie = "";
}

console.log(`${paint(1, "DEVXTRADES provider check")} → ${base}  (tests run inside the app; keys are never printed)\n`);
// Reachability first (public), so nobody is asked for a password when the app is not running.
try {
  const res = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
} catch (err) {
  unreachable(err);
}
await signIn();
let catalog;
try {
  catalog = await call("/api/v1/settings/providers");
} catch (err) {
  await signOut();
  unreachable(err);
}
if (catalog.encryptionKey && catalog.encryptionKey.decryptsStored === false) {
  console.log(`${paint(31, "Encryption key problem:")} ${catalog.encryptionKey.message}\n`);
}

const rows = [];
let failures = 0;
for (const p of catalog.providers) {
  const s = p.state;
  if (only && !only.includes(p.id)) continue;
  const keyed = p.fields.length > 0;
  const source = SOURCE[s.credentialSource] ?? s.credentialSource;
  if (!s.enabled) {
    rows.push({ p, status: "disabled", source, note: s.enabledSource === "env" ? `${s.enabledVar}=false in .env.local` : "turned off in Settings" });
    continue;
  }
  if (keyed && !s.configured) {
    const vars = p.fields.filter((f) => f.required).map((f) => s.envVars?.[f.key]).filter(Boolean);
    rows.push({ p, status: "not_configured", source, note: `NOT TESTED — add ${vars.join(" + ")} to .env.local (or Settings), then rerun` });
    continue;
  }
  if (publicOnly && keyed) {
    rows.push({ p, status: null, source, note: "NOT TESTED (--public-only)" });
    continue;
  }
  process.stdout.write(`  testing ${p.label}${COST[p.id] ? ` (${COST[p.id]})` : ""} … `);
  try {
    const r = await call(`/api/v1/settings/providers/${p.id}/test`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }, 45_000);
    const status = r.status || (r.ok ? "connected" : "data_unavailable");
    console.log(`${LABEL[status] ?? status} (${r.latencyMs} ms)`);
    rows.push({ p, status, source, note: r.message });
    if (!r.ok && keyed) failures++;
  } catch (err) {
    const timeout = err?.name === "TimeoutError";
    console.log(LABEL.disconnected);
    rows.push({ p, status: "disconnected", source, note: timeout ? "No answer within 45 s" : err instanceof Error ? err.message : String(err) });
    if (keyed) failures++;
  }
}

console.log("");
const width = Math.max(...rows.map((r) => r.p.label.length));
for (const r of rows) {
  const label = r.status ? LABEL[r.status] : paint(90, "SKIPPED");
  console.log(`  ${r.p.label.padEnd(width)}  ${label}`);
  console.log(`  ${"".padEnd(width)}  source: ${r.source}${r.note ? ` · ${r.note}` : ""}`);
}
const counts = rows.reduce((acc, r) => ((acc[r.status ?? "skipped"] = (acc[r.status ?? "skipped"] ?? 0) + 1), acc), {});
console.log(
  `\n${Object.entries(counts)
    .map(([k, v]) => `${v} ${k.replace(/_/g, " ")}`)
    .join(", ")}. Results are also saved and shown in Settings → Data Providers (Last test).`,
);
if (failures) console.log(paint(31, `${failures} provider(s) you configured with a key did not connect — fix the key/account above.`));
else console.log("Providers that are not configured are optional: the app runs without them.");
await signOut();
process.exit(failures ? 1 : 0);
