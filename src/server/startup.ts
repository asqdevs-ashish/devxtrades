/**
 * Node.js-only server startup, imported by src/instrumentation.ts inside its `NEXT_RUNTIME === "nodejs"` branch (so
 * none of this — node:sqlite, node:crypto — is traced into the Edge build). Opens SQLite (applying migrations),
 * validates the environment (APP_ENCRYPTION_KEY format + that it decrypts saved credentials, DATA_MODE, provider
 * flags) and starts the background alert worker. The worker stops when the server process stops.
 *
 * Nothing here prints a secret: only variable names, formats and provider sources.
 */
import { getDb } from "./db";
import { encryptionKeyHealth, providerPublicStates } from "./credentials";
import { startAlertWorker } from "./alertWorker";

export function startServer(): void {
  try {
    getDb();
  } catch (err) {
    console.error("[devxtrades] SQLite database could not be opened:", err);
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
