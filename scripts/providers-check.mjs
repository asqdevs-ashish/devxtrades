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
 */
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

async function call(path, init = {}, timeoutMs = 10_000) {
  const res = await fetch(`${base}${path}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error?.message || `HTTP ${res.status}`);
  return body;
}

console.log(`${paint(1, "DEVXTRADES provider check")} → ${base}  (tests run inside the app; keys are never printed)\n`);
let catalog;
try {
  catalog = await call("/api/v1/settings/providers");
} catch (err) {
  const why = err?.name === "TimeoutError" ? "timed out" : err instanceof Error ? err.message : String(err);
  console.log(`${paint(31, "App not reachable")} at ${base} (${why}).`);
  console.log("Start DEVXTRADES first in another terminal (`npm run dev` or `npm run build && npm start`), then rerun.");
  console.log("Different address? Set APP_URL in .env.local or pass --url=http://127.0.0.1:PORT");
  process.exit(1);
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
process.exit(failures ? 1 : 0);
