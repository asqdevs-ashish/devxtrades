import type { DatabaseSync } from "node:sqlite";
import { databaseMode, flushBackgroundWrites, getDb, getStore } from "./db";
import { invalidateProviderConfig } from "./credentials";

/**
 * Turso mode only: keeps this Function instance's in-memory runtime mirror (see db.ts) in step with the production
 * database for the tables the synchronous provider hot path reads — provider settings, encrypted provider keys and
 * today's request counters. Reloaded at most every RELOAD_MS, so a key saved on one instance reaches the others within
 * seconds without a database round-trip on every market-data request. No-op in sqlite mode (the file is the truth).
 */
const RELOAD_MS = 15_000;
const TABLES = ["provider_config", "provider_credentials"] as const;
const IDENT = /^[a-z_][a-z0-9_]*$/i;

const g = globalThis as unknown as { __devxRuntime?: { loadedAt: number; inflight: Promise<void> | null } };
g.__devxRuntime ??= { loadedAt: 0, inflight: null };
const state = g.__devxRuntime;

function insertRows(db: DatabaseSync, table: string, rows: Array<Record<string, unknown>>): void {
  for (const row of rows) {
    const cols = Object.keys(row).filter((c) => IDENT.test(c));
    if (!cols.length) continue;
    db.prepare(`INSERT OR REPLACE INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(
      ...cols.map((c) => row[c] as string | number | null),
    );
  }
}

async function load(): Promise<void> {
  await flushBackgroundWrites();
  const store = await getStore();
  const sinceDay = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const [config, creds, usage] = await Promise.all([
    store.all<Record<string, unknown>>("SELECT * FROM provider_config"),
    store.all<Record<string, unknown>>("SELECT * FROM provider_credentials"),
    store.all<Record<string, unknown>>("SELECT * FROM api_usage WHERE day >= ?", [sinceDay]),
  ]);
  const db = getDb();
  db.exec("BEGIN");
  try {
    for (const t of TABLES) db.exec(`DELETE FROM ${t}`);
    insertRows(db, "provider_config", config);
    insertRows(db, "provider_credentials", creds);
    db.prepare("DELETE FROM api_usage WHERE day >= ?").run(sinceDay);
    insertRows(db, "api_usage", usage);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  invalidateProviderConfig();
  state.loadedAt = Date.now();
}

/** Make the runtime mirror current (turso mode). Throws the database error when Turso cannot be reached. */
export async function prepareRuntime(force = false): Promise<void> {
  if (databaseMode() !== "turso") return;
  if (!force && Date.now() - state.loadedAt < RELOAD_MS) return;
  state.inflight ??= load().finally(() => {
    state.inflight = null;
  });
  await state.inflight;
}
