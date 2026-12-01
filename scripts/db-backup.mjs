#!/usr/bin/env node
/**
 * `npm run db:backup` — consistent online copy of the SQLite database into data/backups/.
 * Safe to run while DEVXTRADES is running (uses SQLite's backup API).
 * NOTE: also keep a copy of .env.local — without APP_ENCRYPTION_KEY the saved API keys cannot be decrypted.
 */
import { backup, DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { loadEnvLocal } from "./env.mjs";

loadEnvLocal();
const path = resolve(process.cwd(), process.env.SQLITE_DATABASE_PATH || "data/devxtrades.db");
if (!existsSync(path)) {
  console.error(`No database at ${path}. Start DEVXTRADES once (npm run dev) to create it.`);
  process.exit(1);
}
const dir = join(dirname(path), "backups");
mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const target = join(dir, `devxtrades-${stamp}-cli.db`);
const db = new DatabaseSync(path);
await backup(db, target);
db.close();
console.log(`Backup written: ${target} (${statSync(target).size} bytes)`);
