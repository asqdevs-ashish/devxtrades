#!/usr/bin/env node
/**
 * `npm run db:migrate` — applies pending SQLite migrations to data/devxtrades.db (or SQLITE_DATABASE_PATH).
 * The app also migrates automatically on startup; this command is for manual/maintenance use.
 * Requires Node.js 22.13+ (built-in node:sqlite and TypeScript type stripping).
 */
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { loadEnvLocal } from "./env.mjs";

loadEnvLocal();
const { MIGRATIONS } = await import("../src/server/migrations.ts");
// Same data steps as src/server/db.ts (the module has no runtime imports, so Node can load it directly).
const { migrateEmaInDatabase } = await import("../src/lib/chart/emaProfile.ts");
const DATA_STEPS = { "global-ema-profile": (db) => migrateEmaInDatabase(db) };

const path = resolve(process.cwd(), process.env.SQLITE_DATABASE_PATH || "data/devxtrades.db");
mkdirSync(dirname(path), { recursive: true });
const db = new DatabaseSync(path);
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)");
const applied = new Set(db.prepare("SELECT version FROM schema_migrations").all().map((r) => r.version));
let count = 0;
const allowDestructive = process.argv.includes("--allow-destructive");
for (const m of MIGRATIONS) {
  if (applied.has(m.version)) continue;
  if (m.destructive && !allowDestructive) {
    console.error(`migration ${m.version} ${m.name} removes or rewrites data: back up first (npm run db:backup), then run npm run db:migrate -- --allow-destructive`);
    process.exit(1);
  }
  db.exec("BEGIN");
  try {
    db.exec(m.sql);
    if (m.data) DATA_STEPS[m.data](db);
    db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)").run(m.version, m.name, Date.now());
    db.exec("COMMIT");
    console.log(`applied ${m.version} ${m.name}`);
    count++;
  } catch (err) {
    db.exec("ROLLBACK");
    console.error(`migration ${m.version} failed:`, err.message);
    process.exit(1);
  }
}
db.close();
console.log(count ? `${count} migration(s) applied to ${path}` : `Database is up to date: ${path}`);
