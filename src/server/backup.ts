import { backup as sqliteBackup, DatabaseSync } from "node:sqlite";
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { closeDb, DatabaseConfigError, databaseMode, databasePath, getDb, getStore, migrate } from "./db";
import { readState, writeState, STATE_SLICES } from "./appState";
import { invalidateProviderConfig } from "./credentials";

/**
 * Backup / restore / export / reset.
 *
 * sqlite mode: backups are consistent online copies made with SQLite's backup API, stored in `data/backups/`.
 * turso mode (Vercel): there is no disk to keep backup files on. Use Settings → Data → Export (JSON download),
 * `npm run db:turso -- export` from your PC, or Turso's own point-in-time restore. File backup/restore answers with
 * a clear "not available in this mode" error instead of pretending it worked.
 *
 * Provider credentials inside a backup stay encrypted, so restoring on another PC also needs the same
 * APP_ENCRYPTION_KEY.
 */
export function backupsAvailable(): boolean {
  try {
    return databaseMode() === "sqlite";
  } catch {
    return false;
  }
}

function requireFileBackups(): void {
  if (!backupsAvailable()) {
    throw new DatabaseConfigError(
      "File backups are only available with the local SQLite database. On Vercel (Turso) use Export (JSON), " +
        "`npm run db:turso -- export`, or Turso's point-in-time restore.",
    );
  }
}

export function backupDir(): string {
  return resolve(/*turbopackIgnore: true*/ dirname(databasePath()), "backups");
}

const SAFE_NAME = /^devxtrades-[0-9TZ\-]+(-[a-z0-9-]+)?\.db$/;

export async function createBackup(label = ""): Promise<{ file: string; bytes: number }> {
  requireFileBackups();
  const dir = backupDir();
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const suffix = label ? `-${label.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 24)}` : "";
  const file = join(dir, `devxtrades-${stamp}${suffix}.db`);
  await sqliteBackup(getDb(), file);
  return { file: basename(file), bytes: statSync(file).size };
}

export function listBackups(): Array<{ file: string; bytes: number; createdAt: number }> {
  if (!backupsAvailable()) return [];
  const dir = backupDir();
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => SAFE_NAME.test(f))
    .map((f) => {
      const s = statSync(join(dir, f));
      return { file: f, bytes: s.size, createdAt: s.mtimeMs };
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

/** Restores a backup file from data/backups (takes a safety backup of the current DB first). */
export async function restoreBackup(file: string): Promise<{ restored: string; safetyBackup: string }> {
  requireFileBackups();
  if (!SAFE_NAME.test(file)) throw new Error("Invalid backup file name");
  const source = join(backupDir(), file);
  if (!existsSync(source)) throw new Error("Backup not found");
  // Validate before touching the live database.
  const probe = new DatabaseSync(source, { readOnly: true });
  try {
    const ok = probe.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='app_state'").get();
    if (!ok) throw new Error("File is not a DEVXTRADES database");
  } finally {
    probe.close();
  }
  const safety = await createBackup("pre-restore");
  const target = databasePath();
  closeDb();
  for (const ext of ["-wal", "-shm"]) if (existsSync(target + ext)) rmSync(target + ext);
  const tmp = `${target}.restore-tmp`;
  copyFileSync(source, tmp);
  renameSync(tmp, target);
  migrate(getDb());
  invalidateProviderConfig();
  return { restored: file, safetyBackup: safety.file };
}

/** Portable JSON export of personal data. Provider credentials are NOT included (only which providers exist). */
export async function exportPersonalData() {
  const store = await getStore();
  const providers = await store.all("SELECT provider, enabled, environment FROM provider_config");
  const history = await store.all("SELECT * FROM alert_history ORDER BY triggered_at DESC LIMIT 5000");
  return {
    app: "DEVXTRADES",
    format: 1,
    exportedAt: new Date().toISOString(),
    database: store.mode,
    workspace: await readState(),
    alertHistory: history,
    providers,
    note: "API keys are intentionally excluded. Re-enter them in Settings → Data Providers after importing.",
  };
}

export async function importPersonalData(payload: unknown): Promise<{ slices: number }> {
  const p = payload as { app?: string; workspace?: { state?: Record<string, unknown>; version?: number } };
  if (p?.app !== "DEVXTRADES" || !p.workspace?.state || typeof p.workspace.state !== "object") {
    throw new Error("Not a DEVXTRADES export file");
  }
  const allowed = new Set<string>(STATE_SLICES);
  const filtered = Object.fromEntries(Object.entries(p.workspace.state).filter(([k]) => allowed.has(k)));
  const res = await writeState(filtered, p.workspace.version ?? 1);
  return { slices: res.written };
}

/**
 * Clears personal data. Credentials are kept unless `includeCredentials`. sqlite mode takes a file backup first;
 * turso mode relies on Turso's point-in-time restore (safetyBackup = null). Sign-in sessions are never touched.
 */
export async function resetApplication(includeCredentials: boolean): Promise<{ safetyBackup: string | null }> {
  const safety = backupsAvailable() ? (await createBackup("pre-reset")).file : null;
  const statements = ["DELETE FROM app_state", "DELETE FROM alerts", "DELETE FROM alert_history", "DELETE FROM candle_cache"];
  if (includeCredentials) statements.push("DELETE FROM provider_credentials", "DELETE FROM provider_config", "DELETE FROM push_subscriptions");
  await (await getStore()).batch(statements.map((sql) => ({ sql })));
  if (databaseMode() === "turso") {
    const db = getDb(); // runtime mirror: drop the copies too
    for (const sql of statements) db.exec(sql);
  }
  invalidateProviderConfig();
  return { safetyBackup: safety };
}
