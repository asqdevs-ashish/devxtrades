#!/usr/bin/env node
/**
 * `npm run db:turso -- <command>` — manage the production (Turso / libSQL) database from your PC.
 *
 *   verify              schema version, tables and row counts (no values printed)
 *   migrate             apply pending migrations (additive only; a destructive one needs --allow-destructive)
 *   push                copy your LOCAL workspace (data/devxtrades.db, read-only) into Turso: settings, theme,
 *                       watchlists, layouts, drawings, EMAs, templates, alerts, alert history, paper trading, journal,
 *                       provider settings and encrypted provider keys. Refuses when Turso already has a workspace,
 *                       unless --replace (then Turso is exported to data/backups/ first).
 *   export [file]       full JSON copy of Turso (all app tables) → data/backups/turso-export-<time>.json
 *   import <file>       restore such an export into Turso (needs --replace when Turso has data; exports first)
 *
 * Credentials: TURSO_DATABASE_URL and TURSO_AUTH_TOKEN, read from the environment, then .env.turso.local, then
 * .env.local. Keep them in .env.turso.local (git-ignored) so `npm run dev` keeps using the local SQLite file.
 * The token is never printed. The local database is only ever opened read-only by this script.
 */
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createClient } from "@libsql/client";
import { loadEnvLocal, parseEnvFile } from "./env.mjs";

const args = process.argv.slice(2);
const command = args.find((a) => !a.startsWith("--")) ?? "help";
const positional = args.filter((a) => !a.startsWith("--")).slice(1);
const flag = (name) => args.includes(name);

// Environment: process env > .env.turso.local > .env.local (first definition wins).
if (existsSync(".env.turso.local")) {
  for (const [k, v] of Object.entries(parseEnvFile(readFileSync(".env.turso.local", "utf8")))) if (process.env[k] === undefined) process.env[k] = v;
}
loadEnvLocal();

const { MIGRATIONS, LATEST_SCHEMA_VERSION } = await import("../src/server/migrations.ts");

/** Tables that make up the personal workspace (copied by push / export / import). */
const WORKSPACE_TABLES = ["app_state", "app_settings", "alerts", "alert_history", "push_subscriptions", "provider_config", "provider_credentials"];
/** Also exported (for a complete backup) but never pushed from a PC: sessions and counters belong to production. */
const EXPORT_ONLY = ["auth_sessions", "auth_login_attempts", "job_locks", "api_usage"];

function fail(message) {
  console.error(`\n[db:turso] ${message}`);
  process.exit(1);
}

function client() {
  const url = process.env.TURSO_DATABASE_URL?.trim();
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim() || undefined;
  if (!url) fail("TURSO_DATABASE_URL is not set. Put TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in .env.turso.local (see VERCEL_DEPLOYMENT_HINGLISH.md).");
  if (url.startsWith("libsql:") && !authToken) fail("TURSO_AUTH_TOKEN is not set.");
  const host = url.startsWith("file:") ? "local libSQL file (test)" : url.replace(/^\w+:\/\//, "").split(/[/?]/)[0] || url;
  console.log(`Turso database: ${host}`);
  return createClient({ url, authToken, intMode: "number" });
}

async function schemaVersion(c) {
  const t = await c.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'");
  if (!t.rows.length) return 0;
  const r = await c.execute("SELECT MAX(version) AS v FROM schema_migrations");
  return Number(r.rows[0]?.v ?? 0);
}

async function tableNames(c) {
  const r = await c.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  return r.rows.map((x) => String(x.name));
}

async function counts(c, tables) {
  const out = {};
  const existing = new Set(await tableNames(c));
  for (const t of tables) out[t] = existing.has(t) ? Number((await c.execute(`SELECT COUNT(*) AS n FROM ${t}`)).rows[0].n) : null;
  return out;
}

async function requireLatest(c) {
  const v = await schemaVersion(c);
  if (v < LATEST_SCHEMA_VERSION) fail(`Turso schema is at version ${v}, the app needs ${LATEST_SCHEMA_VERSION}. Run: npm run db:turso -- migrate`);
  if (v > LATEST_SCHEMA_VERSION) fail(`Turso schema (${v}) is newer than this code (${LATEST_SCHEMA_VERSION}). Update the code first (git pull).`);
}

function backupPath(label) {
  const dir = resolve("data/backups");
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return resolve(dir, `turso-${label}-${stamp}.json`);
}

async function exportTo(c, file) {
  const existing = new Set(await tableNames(c));
  const out = { app: "DEVXTRADES", kind: "turso-export", exportedAt: new Date().toISOString(), schemaVersion: await schemaVersion(c), tables: {} };
  for (const t of [...WORKSPACE_TABLES, ...EXPORT_ONLY]) {
    if (!existing.has(t)) continue;
    const r = await c.execute(`SELECT * FROM ${t}`);
    out.tables[t] = r.rows.map((row) => Object.fromEntries(r.columns.map((col, i) => [col, row[i] ?? row[col] ?? null])));
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(out), { mode: 0o600 });
  const n = Object.values(out.tables).reduce((s, rows) => s + rows.length, 0);
  console.log(`Exported ${n} row(s) from ${Object.keys(out.tables).length} table(s) → ${file}`);
  return file;
}

/** Replaces the workspace tables in ONE write transaction (all or nothing). */
async function writeWorkspace(c, tables) {
  const tx = await c.transaction("write");
  try {
    for (const t of WORKSPACE_TABLES) await tx.execute(`DELETE FROM ${t}`);
    let rows = 0;
    for (const t of WORKSPACE_TABLES) {
      for (const row of tables[t] ?? []) {
        const cols = Object.keys(row);
        await tx.execute({ sql: `INSERT INTO ${t} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`, args: cols.map((k) => row[k]) });
        rows++;
      }
    }
    await tx.commit();
    return rows;
  } catch (err) {
    await tx.rollback().catch(() => undefined);
    throw err;
  } finally {
    tx.close();
  }
}

async function hasWorkspace(c) {
  const n = await counts(c, ["app_state", "alerts", "provider_credentials"]);
  return Object.values(n).some((v) => (v ?? 0) > 0);
}

// ── Commands ──────────────────────────────────────────────────────────────────
async function verify() {
  const c = client();
  const v = await schemaVersion(c);
  console.log(`Schema version: ${v} (this code needs ${LATEST_SCHEMA_VERSION}) ${v === LATEST_SCHEMA_VERSION ? "OK" : "→ run: npm run db:turso -- migrate"}`);
  const n = await counts(c, [...WORKSPACE_TABLES, ...EXPORT_ONLY, "candle_cache"]);
  for (const [t, k] of Object.entries(n)) console.log(`  ${t.padEnd(22)} ${k === null ? "missing" : `${k} row(s)`}`);
  c.close();
  if (v !== LATEST_SCHEMA_VERSION) process.exitCode = 1;
}

async function migrate() {
  const c = client();
  await c.execute("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)");
  const applied = new Set((await c.execute("SELECT version FROM schema_migrations")).rows.map((r) => Number(r.version)));
  const pending = MIGRATIONS.filter((m) => !applied.has(m.version));
  if (!pending.length) {
    console.log(`Up to date (schema version ${LATEST_SCHEMA_VERSION}).`);
    return c.close();
  }
  for (const m of pending) {
    if (m.destructive && !flag("--allow-destructive")) {
      fail(`Migration ${m.version} (${m.name}) removes or rewrites data. Export first (npm run db:turso -- export), then re-run with --allow-destructive.`);
    }
    if (m.data) {
      const rows = (await counts(c, ["app_state"])).app_state ?? 0;
      if (rows > 0) {
        fail(
          `Migration ${m.version} (${m.name}) also converts saved workspace data, which this tool does not do remotely. ` +
            "Export Turso, import the file locally (Settings → Data & backup), then push it back with --replace.",
        );
      }
    }
    // One script per migration: BEGIN … COMMIT, so a failure leaves nothing half-applied.
    const sql = `BEGIN;\n${m.sql.trim().replace(/;?\s*$/, ";")}\nINSERT INTO schema_migrations (version, name, applied_at) VALUES (${Number(m.version)}, '${m.name.replace(/'/g, "''")}', ${Date.now()});\nCOMMIT;`;
    try {
      await c.executeMultiple(sql);
    } catch (err) {
      await c.execute("ROLLBACK").catch(() => undefined);
      fail(`Migration ${m.version} (${m.name}) failed and was rolled back: ${err instanceof Error ? err.message : err}`);
    }
    console.log(`applied ${m.version} ${m.name}`);
  }
  console.log(`Turso schema is now at version ${await schemaVersion(c)}.`);
  c.close();
}

function readLocalWorkspace() {
  const path = resolve(process.env.SQLITE_DATABASE_PATH || "data/devxtrades.db");
  if (!existsSync(path)) fail(`Local database not found: ${path}`);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const v = Number(db.prepare("SELECT MAX(version) AS v FROM schema_migrations").get().v ?? 0);
    if (v !== LATEST_SCHEMA_VERSION) {
      fail(`Local database is at schema ${v}, expected ${LATEST_SCHEMA_VERSION}. Start the app once locally (npm run dev) or run npm run db:migrate, then push.`);
    }
    const tables = {};
    for (const t of WORKSPACE_TABLES) tables[t] = db.prepare(`SELECT * FROM ${t}`).all().map((r) => ({ ...r }));
    return { path, tables };
  } finally {
    db.close();
  }
}

async function push() {
  const local = readLocalWorkspace();
  const c = client();
  await requireLatest(c);
  if (await hasWorkspace(c)) {
    if (!flag("--replace")) fail("Turso already has a workspace. Nothing was changed. To overwrite it with your local data, re-run with --replace (Turso is exported to data/backups/ first).");
    await exportTo(c, backupPath("before-push"));
  }
  const rows = await writeWorkspace(c, local.tables);
  console.log(`Copied ${rows} row(s) from ${local.path} (opened read-only, unchanged) to Turso:`);
  for (const t of WORKSPACE_TABLES) console.log(`  ${t.padEnd(22)} ${local.tables[t].length}`);
  if (local.tables.provider_credentials.length) {
    console.log("\nSaved provider keys are encrypted with APP_ENCRYPTION_KEY: use the SAME APP_ENCRYPTION_KEY in Vercel, or re-enter the keys there.");
  }
  c.close();
}

async function exportCmd() {
  const c = client();
  await exportTo(c, positional[0] ? resolve(positional[0]) : backupPath("export"));
  c.close();
}

async function importCmd() {
  const file = positional[0];
  if (!file || !existsSync(file)) fail("Usage: npm run db:turso -- import <export-file.json> [--replace]");
  const data = JSON.parse(readFileSync(file, "utf8"));
  if (data?.kind !== "turso-export" || typeof data.tables !== "object") fail("This file is not a DEVXTRADES Turso export.");
  const c = client();
  await requireLatest(c);
  if (Number(data.schemaVersion) !== LATEST_SCHEMA_VERSION) fail(`The export is schema ${data.schemaVersion}; this code needs ${LATEST_SCHEMA_VERSION}.`);
  if (await hasWorkspace(c)) {
    if (!flag("--replace")) fail("Turso already has a workspace. Nothing was changed. Re-run with --replace to restore the file over it (Turso is exported first).");
    await exportTo(c, backupPath("before-import"));
  }
  const rows = await writeWorkspace(c, data.tables);
  console.log(`Restored ${rows} row(s) from ${resolve(file)}.`);
  c.close();
}

const COMMANDS = { verify, migrate, push, export: exportCmd, import: importCmd };
if (!COMMANDS[command]) {
  console.log(readFileSync(new URL(import.meta.url), "utf8").split("*/")[0].replace(/^#!.*\n\/\*\*?/, "").replace(/^ \* ?/gm, ""));
  process.exit(command === "help" ? 0 : 1);
}
try {
  await COMMANDS[command]();
} catch (err) {
  fail(err instanceof Error ? err.message.replace(/(authToken|token)=[^&\s]+/gi, "$1=***") : String(err));
}
