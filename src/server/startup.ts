/**
 * Node.js-only server startup, imported by src/instrumentation.ts inside its `NEXT_RUNTIME === "nodejs"` branch (so
 * none of this — node:sqlite, node:crypto — is traced into the Edge build). Opens the database (SQLite: applying
 * migrations; Turso: verifying the schema version), validates the environment (APP_ENCRYPTION_KEY format + that it
 * decrypts saved credentials, DATA_MODE, provider flags, sign-in configuration) and starts the background alert
 * worker where a long-running process exists (not on Vercel). The worker stops when the server process stops.
 *
 * Nothing here prints a secret: only variable names, formats and provider sources.
 */
import { databaseDescription, databaseMode, getDb, getStore } from "./db";
import { encryptionKeyHealth, providerPublicStates } from "./credentials";
import { startAlertWorker } from "./alertWorker";
import { prepareRuntime } from "./runtime";
import { authConfig } from "./auth/config";

export function startServer(): void {
  void boot();
}

async function boot(): Promise<void> {
  let mode;
  try {
    mode = databaseMode();
  } catch (err) {
    console.error(`[devxtrades] database: ${err instanceof Error ? err.message : err}`);
    return;
  }
  try {
    if (mode === "sqlite") getDb();
    else {
      await (await getStore()).get("SELECT 1 AS ok");
      await prepareRuntime(true);
    }
    const db = databaseDescription();
    console.log(`[devxtrades] database: ${db.engine} (${db.location})`);
  } catch (err) {
    console.error("[devxtrades] database could not be opened:", err instanceof Error ? err.message : err);
    return;
  }
  try {
    logEnvironmentSummary();
  } catch (err) {
    console.error("[devxtrades] environment check failed:", err instanceof Error ? err.message : err);
  }
  startAlertWorker();
}

function logEnvironmentSummary(): void {
  const key = encryptionKeyHealth();
  const keyLine = `[devxtrades] ${key.message}`;
  if (!key.present || key.decryptsStored === false) console.error(keyLine);
  else if (key.format === "passphrase" || key.format === "too-short") console.warn(keyLine);
  else console.log(keyLine);

  const auth = authConfig();
  if (!auth.configured) console.warn(`[devxtrades] sign-in: NOT configured — ${auth.issues.join(" ")}`);
  else console.log(`[devxtrades] sign-in: owner account configured (remember devices ${auth.rememberDays} days)`);
  for (const issue of auth.configured ? auth.issues : []) console.warn(`[devxtrades] ${issue}`);

  const mode = process.env.DATA_MODE?.trim();
  if (mode && mode !== "live" && mode !== "demo") console.warn(`[devxtrades] DATA_MODE=${mode} is invalid (live | demo); using live.`);

  const states = providerPublicStates();
  const summary = states
    .map((s) => {
      const where = !s.enabled
        ? "disabled"
        : s.credentialSource === "public"
          ? "public"
          : s.credentialSource === "env"
            ? ".env.local"
            : s.credentialSource === "settings"
              ? "encrypted settings"
              : "not configured";
      return `${s.id}=${where}`;
    })
    .join(", ");
  console.log(`[devxtrades] providers: ${summary}`);
  for (const s of states) for (const issue of s.envIssues) console.warn(`[devxtrades] ${issue}`);
}
