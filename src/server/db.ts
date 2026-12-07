import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { MIGRATIONS, type Migration } from "./migrations";
import { migrateEmaInDatabase } from "@/lib/chart/emaProfile";

/** Data steps referenced by migrations (run inside the migration's transaction). */
export const DATA_STEPS: Record<NonNullable<Migration["data"]>, (db: DatabaseSync) => void> = {
  "global-ema-profile": (db) => {
    migrateEmaInDatabase(db);
  },
};

/**
 * Single local SQLite database (Node's built-in `node:sqlite`, no native build, no server process).
 * Path: SQLITE_DATABASE_PATH or `data/devxtrades.db`.
 */
export function databasePath(): string {
  const configured = process.env.SQLITE_DATABASE_PATH?.trim();
  if (configured === ":memory:") return configured;
  return resolve(/*turbopackIgnore: true*/ process.cwd(), configured || "data/devxtrades.db");
}

type Holder = { db?: DatabaseSync; path?: string };
const holder = globalThis as unknown as { __devxtradesDb?: Holder };
holder.__devxtradesDb ??= {};

export function migrate(db: DatabaseSync): number {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at INTEGER NOT NULL
  )`);
  const applied = new Set(
    (db.prepare("SELECT version FROM schema_migrations").all() as Array<{ version: number }>).map((r) => r.version),
  );
  let count = 0;
  for (const m of MIGRATIONS) {
    if (applied.has(m.version)) continue;
    db.exec("BEGIN");
    try {
      db.exec(m.sql);
      if (m.data) DATA_STEPS[m.data](db);
      db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)").run(
        m.version,
        m.name,
        Date.now(),
      );
      db.exec("COMMIT");
      count++;
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
  return count;
}

export function openDatabase(path: string): DatabaseSync {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  migrate(db);
  return db;
}

export function getDb(): DatabaseSync {
  const h = holder.__devxtradesDb!;
  const path = databasePath();
  if (!h.db || h.path !== path) {
    h.db?.close();
    h.db = openDatabase(path);
    h.path = path;
  }
  return h.db;
}

/** Closes the shared handle (used before a restore replaces the file). */
export function closeDb(): void {
  const h = holder.__devxtradesDb!;
  h.db?.close();
  h.db = undefined;
  h.path = undefined;
}
