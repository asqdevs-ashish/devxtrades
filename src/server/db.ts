import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { LATEST_SCHEMA_VERSION, MIGRATIONS, type Migration } from "./migrations";
import { migrateEmaInDatabase } from "@/lib/chart/emaProfile";

/**
 * DEVXTRADES storage. Two EXPLICIT modes (never a silent fallback):
 *
 *  sqlite  (local development, the default)  — one file, data/devxtrades.db (SQLITE_DATABASE_PATH), Node's built-in
 *           `node:sqlite`. Migrations run automatically on open.
 *  turso   (Vercel production)               — hosted libSQL (TURSO_DATABASE_URL + TURSO_AUTH_TOKEN) through
 *           @libsql/client. Migrations are applied ONLY by `npm run db:turso -- migrate`; the app verifies the schema
 *           version and refuses to serve data from an outdated schema.
 *
 * Selection: DATABASE_MODE=sqlite|turso, otherwise `turso` when TURSO_DATABASE_URL is set, otherwise `sqlite`.
 * On Vercel (VERCEL=1) sqlite mode is refused: a Vercel Function has no persistent disk, so a local SQLite file would
 * silently lose every write.
 *
 * Two access paths:
 *  - getStore()  async, for persistent data (workspace, alerts, sessions, login attempts …). Works in both modes.
 *  - getDb()     synchronous node:sqlite handle used by the provider hot path (credentials memo, request budgets,
 *                candle cache). In sqlite mode it is the database file itself. In turso mode it is a per-instance
 *                in-memory RUNTIME MIRROR: provider settings are copied in from Turso (src/server/runtime.ts),
 *                writes go to Turso first (writeThrough) or in the background (writeBehind), and the candle cache stays
 *                in memory only (market data is not stored in the production database).
 */
export type DatabaseMode = "sqlite" | "turso";
export type SqlValue = string | number | bigint | null | Uint8Array;
export interface Statement {
  sql: string;
  args?: SqlValue[];
}

/** The configuration cannot work (e.g. sqlite mode on Vercel). Shown to the user as-is: contains no secret. */
export class DatabaseConfigError extends Error {
  readonly code = "DB_NOT_CONFIGURED";
  constructor(message: string) {
    super(message);
    this.name = "DatabaseConfigError";
  }
}

/** The production database did not answer (network, auth token, quota). Nothing was saved. */
export class DatabaseUnavailableError extends Error {
  readonly code = "DB_UNAVAILABLE";
  constructor(message: string) {
    super(message);
    this.name = "DatabaseUnavailableError";
  }
}

/** The production schema is older than this code needs. */
export class SchemaOutdatedError extends Error {
  readonly code = "DB_SCHEMA_OUTDATED";
  constructor(
    readonly current: number,
    readonly required: number,
  ) {
    super(
      `Production database schema is at version ${current}, this version of DEVXTRADES needs ${required}. ` +
        "Run `npm run db:turso -- migrate` (see VERCEL_DEPLOYMENT_HINGLISH.md, step 5), then reload.",
    );
    this.name = "SchemaOutdatedError";
  }
}

export function isDatabaseError(err: unknown): err is DatabaseConfigError | DatabaseUnavailableError | SchemaOutdatedError {
  return err instanceof DatabaseConfigError || err instanceof DatabaseUnavailableError || err instanceof SchemaOutdatedError;
}

/** True inside a Vercel build or Function (system variable VERCEL=1). */
export function onVercel(): boolean {
  return process.env.VERCEL === "1" || process.env.VERCEL === "true";
}

export function databaseMode(): DatabaseMode {
  const explicit = process.env.DATABASE_MODE?.trim().toLowerCase();
  const hasTurso = Boolean(process.env.TURSO_DATABASE_URL?.trim());
  if (explicit === "turso") {
    if (!hasTurso) throw new DatabaseConfigError("DATABASE_MODE=turso but TURSO_DATABASE_URL is empty.");
    return "turso";
  }
  if (explicit && explicit !== "sqlite") throw new DatabaseConfigError(`DATABASE_MODE=${explicit} is invalid (use sqlite or turso).`);
  if (!explicit && hasTurso) return "turso";
  // Also when DATABASE_MODE=sqlite is set explicitly: a SQLite file on Vercel would live in a temporary directory.
  if (onVercel()) {
    throw new DatabaseConfigError(
      "This deployment has no production database. Vercel Functions have no persistent disk, so DEVXTRADES will not " +
        "store data in a temporary SQLite file. Add TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in Vercel → Settings → " +
        "Environment Variables and redeploy.",
    );
  }
  return "sqlite";
}

/** Secret-free description for the Status page / health checks. */
export function databaseDescription(): { mode: DatabaseMode | "invalid"; engine: string; location: string; error?: string } {
  try {
    const mode = databaseMode();
    if (mode === "turso") {
      let host = "configured";
      try {
        host = new URL(process.env.TURSO_DATABASE_URL!.trim()).host || "local file";
      } catch {
        /* keep generic */
      }
      return { mode, engine: "Turso (libSQL, @libsql/client)", location: host };
    }
    return { mode, engine: "SQLite (node:sqlite)", location: databasePath() };
  } catch (err) {
    return { mode: "invalid", engine: "none", location: "-", error: err instanceof Error ? err.message : String(err) };
  }
}

/** Path of the local SQLite file (sqlite mode). */
export function databasePath(): string {
  const configured = process.env.SQLITE_DATABASE_PATH?.trim();
  if (configured === ":memory:") return configured;
  return resolve(/*turbopackIgnore: true*/ process.cwd(), configured || "data/devxtrades.db");
}

/** Data steps referenced by migrations (run inside the migration's transaction). */
export const DATA_STEPS: Record<NonNullable<Migration["data"]>, (db: DatabaseSync) => void> = {
  "global-ema-profile": (db) => {
    migrateEmaInDatabase(db);
  },
};

type Holder = {
  db?: DatabaseSync;
  path?: string;
  store?: Store;
  storeKey?: string;
  pending?: Set<Promise<unknown>>;
};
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
    if (m.destructive && process.env.DEVX_ALLOW_DESTRUCTIVE_MIGRATIONS !== "1") {
      // Never automatic: back up first (npm run db:backup), then run npm run db:migrate -- --allow-destructive.
      throw new Error(
        `Migration ${m.version} (${m.name}) removes or rewrites data and is not applied automatically. ` +
          "Back up the database, then run `npm run db:migrate -- --allow-destructive`.",
      );
    }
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
  db.exec(
    path === ":memory:"
      ? "PRAGMA foreign_keys = ON;"
      : "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;",
  );
  migrate(db);
  return db;
}

/**
 * Synchronous handle: the SQLite file (sqlite mode) or the in-memory runtime mirror (turso mode). See the module
 * comment: in turso mode NEVER use it for data that must persist — use getStore() / writeThrough().
 */
export function getDb(): DatabaseSync {
  const h = holder.__devxtradesDb!;
  const path = databaseMode() === "turso" ? ":memory:" : databasePath();
  if (!h.db || h.path !== path) {
    h.db?.close();
    h.db = openDatabase(path);
    h.path = path;
  }
  return h.db;
}

/** Closes the shared handles (used before a restore replaces the file, and by tests). */
export function closeDb(): void {
  const h = holder.__devxtradesDb!;
  h.db?.close();
  h.db = undefined;
  h.path = undefined;
  h.store?.close();
  h.store = undefined;
  h.storeKey = undefined;
}

// ─── Async store ──────────────────────────────────────────────────────────────────────────────────────────────

export interface Store {
  readonly mode: DatabaseMode;
  all<T>(sql: string, args?: SqlValue[]): Promise<T[]>;
  get<T>(sql: string, args?: SqlValue[]): Promise<T | undefined>;
  run(sql: string, args?: SqlValue[]): Promise<{ changes: number }>;
  /** All statements in one transaction: either every one is applied or none. */
  batch(statements: Statement[]): Promise<void>;
  close(): void;
}

class SqliteStore implements Store {
  readonly mode = "sqlite" as const;
  async all<T>(sql: string, args: SqlValue[] = []): Promise<T[]> {
    return getDb().prepare(sql).all(...args) as T[];
  }
  async get<T>(sql: string, args: SqlValue[] = []): Promise<T | undefined> {
    return getDb().prepare(sql).get(...args) as T | undefined;
  }
  async run(sql: string, args: SqlValue[] = []): Promise<{ changes: number }> {
    const r = getDb().prepare(sql).run(...args);
    return { changes: Number(r.changes) };
  }
  async batch(statements: Statement[]): Promise<void> {
    applySync(getDb(), statements);
  }
  close(): void {
    /* the file handle is owned by getDb() */
  }
}

/** Minimal structural type of @libsql/client (imported lazily so sqlite mode never loads it). */
interface LibsqlClient {
  execute(stmt: { sql: string; args: SqlValue[] }): Promise<{ columns: string[]; rows: Array<Record<string, unknown>>; rowsAffected: number }>;
  batch(stmts: Array<{ sql: string; args: SqlValue[] }>, mode: "write" | "read" | "deferred"): Promise<unknown>;
  close(): void;
}

function plainRows<T>(res: { columns: string[]; rows: Array<Record<string, unknown>> }): T[] {
  return res.rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const c of res.columns) out[c] = row[c];
    return out as T;
  });
}

function unavailable(err: unknown): never {
  if (isDatabaseError(err)) throw err;
  const message = err instanceof Error ? err.message : String(err);
  // Never include the URL's token or the auth token: libsql errors do not contain them, but be strict anyway.
  const token = process.env.TURSO_AUTH_TOKEN?.trim();
  const safe = token ? message.split(token).join("••••") : message;
  throw new DatabaseUnavailableError(`Production database (Turso) did not answer: ${safe}. Nothing was saved.`);
}

export class LibsqlStore implements Store {
  readonly mode = "turso" as const;
  private verified: Promise<void> | null = null;
  constructor(
    private client: LibsqlClient,
    private opts: { verifySchema: boolean } = { verifySchema: true },
  ) {}

  private ready(): Promise<void> {
    if (!this.opts.verifySchema) return Promise.resolve();
    this.verified ??= (async () => {
      let current = 0;
      try {
        const res = await this.client.execute({ sql: "SELECT MAX(version) AS v FROM schema_migrations", args: [] });
        current = Number(plainRows<{ v: number | null }>(res)[0]?.v ?? 0);
      } catch (err) {
        if (/no such table/i.test(err instanceof Error ? err.message : "")) current = 0;
        else unavailable(err);
      }
      if (current < LATEST_SCHEMA_VERSION) throw new SchemaOutdatedError(current, LATEST_SCHEMA_VERSION);
    })().catch((err) => {
      this.verified = null; // re-check on the next request (e.g. after `db:turso migrate`)
      throw err;
    });
    return this.verified;
  }

  async all<T>(sql: string, args: SqlValue[] = []): Promise<T[]> {
    await this.ready();
    try {
      return plainRows<T>(await this.client.execute({ sql, args }));
    } catch (err) {
      unavailable(err);
    }
  }
  async get<T>(sql: string, args: SqlValue[] = []): Promise<T | undefined> {
    return (await this.all<T>(sql, args))[0];
  }
  async run(sql: string, args: SqlValue[] = []): Promise<{ changes: number }> {
    await this.ready();
    try {
      const r = await this.client.execute({ sql, args });
      return { changes: r.rowsAffected };
    } catch (err) {
      unavailable(err);
    }
  }
  async batch(statements: Statement[]): Promise<void> {
    if (!statements.length) return;
    await this.ready();
    try {
      await this.client.batch(
        statements.map((s) => ({ sql: s.sql, args: s.args ?? [] })),
        "write",
      );
    } catch (err) {
      unavailable(err);
    }
  }
  close(): void {
    this.client.close();
  }
}

/** Creates a raw libSQL client (also used by scripts/db-turso.mjs through the same options). */
export async function createLibsqlClient(url: string, authToken?: string): Promise<LibsqlClient> {
  const { createClient } = await import("@libsql/client");
  return createClient({ url, authToken: authToken || undefined, intMode: "number" }) as unknown as LibsqlClient;
}

/** The persistent store for the configured mode. Throws DatabaseConfigError when the configuration cannot work. */
export async function getStore(): Promise<Store> {
  const h = holder.__devxtradesDb!;
  const mode = databaseMode();
  const key = mode === "turso" ? `turso:${process.env.TURSO_DATABASE_URL?.trim()}` : `sqlite:${databasePath()}`;
  if (!h.store || h.storeKey !== key) {
    h.store?.close();
    h.store =
      mode === "turso"
        ? new LibsqlStore(await createLibsqlClient(process.env.TURSO_DATABASE_URL!.trim(), process.env.TURSO_AUTH_TOKEN?.trim()))
        : new SqliteStore();
    h.storeKey = key;
  }
  return h.store;
}

function applySync(db: DatabaseSync, statements: Statement[]): void {
  db.exec("BEGIN");
  try {
    for (const s of statements) db.prepare(s.sql).run(...(s.args ?? []));
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/**
 * Persist now and wait: Turso first (turso mode), then the synchronous handle (file or runtime mirror). Use for
 * user-initiated writes (Settings → Save) so the response only says "saved" once the production database has it.
 */
export async function writeThrough(statements: Statement[]): Promise<void> {
  if (databaseMode() === "turso") await (await getStore()).batch(statements);
  applySync(getDb(), statements);
}

/**
 * Apply to the synchronous handle now; in turso mode also persist in the background (request budgets, last-success
 * timestamps …). Failures are logged, never thrown: such writes must not break a market-data request.
 * Route handlers flush pending writes with `after(flushBackgroundWrites)` so a Vercel Function does not freeze first.
 */
export function writeBehind(statements: Statement[]): void {
  try {
    applySync(getDb(), statements);
  } catch (err) {
    console.warn("[devxtrades] local write failed:", err instanceof Error ? err.message : err);
  }
  let mode: DatabaseMode;
  try {
    mode = databaseMode();
  } catch {
    return;
  }
  if (mode !== "turso") return;
  const h = holder.__devxtradesDb!;
  h.pending ??= new Set();
  const p: Promise<unknown> = getStore()
    .then((s) => s.batch(statements))
    .catch((err) => console.warn("[devxtrades] background write to Turso failed:", err instanceof Error ? err.message : err))
    .finally(() => h.pending!.delete(p));
  h.pending.add(p);
}

/** Waits for every background write started so far. */
export async function flushBackgroundWrites(): Promise<void> {
  const pending = holder.__devxtradesDb!.pending;
  if (pending?.size) await Promise.allSettled([...pending]);
}
