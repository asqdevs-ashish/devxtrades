import { afterAll, afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "devxtrades-dbmode-"));
process.env.SQLITE_DATABASE_PATH = join(dir, "never-created.db");
process.env.DEVXTRADES_DISABLE_WORKER = "true";

const db = await import("./db");
const { MIGRATIONS, LATEST_SCHEMA_VERSION } = await import("./migrations");

const ENV_KEYS = ["DATABASE_MODE", "TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN", "VERCEL"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
function env(vars: Partial<Record<(typeof ENV_KEYS)[number], string>>) {
  for (const k of ENV_KEYS) delete process.env[k];
  Object.assign(process.env, vars);
}
afterEach(() => env({}));
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v;
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* Windows: the native libSQL client can hold the temp file briefly after close(); the OS temp dir is cleaned later */
  }
});

describe("database mode selection", () => {
  it("local default is the SQLite file; TURSO_DATABASE_URL switches to Turso automatically", () => {
    env({});
    expect(db.databaseMode()).toBe("sqlite");
    env({ TURSO_DATABASE_URL: "libsql://example-org.turso.io" });
    expect(db.databaseMode()).toBe("turso");
    env({ DATABASE_MODE: "sqlite", TURSO_DATABASE_URL: "libsql://example-org.turso.io" });
    expect(db.databaseMode()).toBe("sqlite");
  });

  it("explicit turso without a URL, or an unknown mode, is a clear configuration error", () => {
    env({ DATABASE_MODE: "turso" });
    expect(() => db.databaseMode()).toThrow(db.DatabaseConfigError);
    env({ DATABASE_MODE: "postgres" });
    expect(() => db.databaseMode()).toThrow(/invalid/);
  });

  it("on Vercel without Turso it refuses instead of using a temporary SQLite file", async () => {
    for (const vars of [{ VERCEL: "1" }, { VERCEL: "1", DATABASE_MODE: "sqlite" }]) {
      env(vars);
      expect(() => db.databaseMode()).toThrow(/no production database/);
      await expect(db.getStore()).rejects.toThrow(db.DatabaseConfigError);
      expect(db.databaseDescription().mode).toBe("invalid");
    }
    expect(existsSync(join(dir, "never-created.db"))).toBe(false);
    env({ VERCEL: "1", TURSO_DATABASE_URL: "libsql://example-org.turso.io", TURSO_AUTH_TOKEN: "t" });
    expect(db.databaseMode()).toBe("turso");
    const d = db.databaseDescription();
    expect(d.location).toBe("example-org.turso.io");
    expect(JSON.stringify(d)).not.toContain('"t"');
  });
});

describe("LibsqlStore (Turso client against a local libSQL file)", () => {
  const url = pathToFileURL(join(dir, "turso-like.db")).href;

  it("refuses to serve an unmigrated database, then works after migrations", async () => {
    const client = await db.createLibsqlClient(url);
    const store = new db.LibsqlStore(client);
    await expect(store.all("SELECT 1")).rejects.toThrow(db.SchemaOutdatedError);

    // Same migrations as `npm run db:turso -- migrate` (SQL part; data steps only touch existing rows).
    const raw = client as unknown as { executeMultiple(sql: string): Promise<void> };
    await raw.executeMultiple("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)");
    for (const m of MIGRATIONS) {
      await raw.executeMultiple(m.sql);
      await client.execute({ sql: "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)", args: [m.version, m.name, Date.now()] });
    }
    const fresh = new db.LibsqlStore(client);
    expect((await fresh.get<{ v: number }>("SELECT MAX(version) AS v FROM schema_migrations"))?.v).toBe(LATEST_SCHEMA_VERSION);

    // Batch = one transaction: a failing statement rolls back the whole batch.
    await fresh.batch([{ sql: "INSERT INTO app_state (slice, json, updated_at) VALUES (?, ?, ?)", args: ["journal", "[]", 1] }]);
    await expect(
      fresh.batch([
        { sql: "INSERT INTO app_state (slice, json, updated_at) VALUES (?, ?, ?)", args: ["alerts", "[]", 2] },
        { sql: "INSERT INTO no_such_table VALUES (1)", args: [] },
      ]),
    ).rejects.toThrow(db.DatabaseUnavailableError);
    const slices = (await fresh.all<{ slice: string }>("SELECT slice FROM app_state ORDER BY slice")).map((r) => r.slice);
    expect(slices).toEqual(["journal"]);
    expect((await fresh.run("UPDATE app_state SET json = ? WHERE slice = ?", ["[1]", "journal"])).changes).toBe(1);
    fresh.close();
  });

  it("never puts the auth token into an error message", async () => {
    process.env.TURSO_AUTH_TOKEN = "super-secret-token-value";
    const failing = {
      execute: async () => {
        throw new Error("HTTP 401 for token super-secret-token-value");
      },
      batch: async () => undefined,
      close: () => undefined,
    };
    const store = new db.LibsqlStore(failing as never, { verifySchema: false });
    const err = await store.all("SELECT 1").catch((e: Error) => e);
    expect(err).toBeInstanceOf(db.DatabaseUnavailableError);
    expect((err as Error).message).not.toContain("super-secret-token-value");
  });
});
