#!/usr/bin/env node
/**
 * DEVXTRADES first-run bootstrap (runs automatically before `npm run dev` / `npm start`).
 *
 * - Creates `.env.local` with a random APP_ENCRYPTION_KEY if it does not exist yet.
 * - Adds APP_ENCRYPTION_KEY to an existing `.env.local` if it is missing.
 * - Creates the `data/` folder for the SQLite database.
 *
 * It NEVER overwrites an existing key: losing the key means saved provider credentials can no longer
 * be decrypted (you would simply re-enter them in Settings → Data Providers).
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const envPath = resolve(root, ".env.local");
const dataDir = resolve(root, "data");

if (!existsSync(dataDir)) {
  mkdirSync(dataDir, { recursive: true });
  console.log("[devxtrades] created data/ folder for the SQLite database");
}

const newKey = () => randomBytes(32).toString("base64");

if (!existsSync(envPath)) {
  const content = [
    "# DEVXTRADES local secrets — generated automatically. Never commit this file.",
    "# APP_ENCRYPTION_KEY encrypts provider API keys stored in SQLite (AES-256-GCM).",
    "# Back this file up together with data/devxtrades.db, otherwise saved API keys cannot be decrypted.",
    `APP_ENCRYPTION_KEY=${newKey()}`,
    "SQLITE_DATABASE_PATH=data/devxtrades.db",
    "",
  ].join("\n");
  writeFileSync(envPath, content, { encoding: "utf8", mode: 0o600 });
  console.log("[devxtrades] created .env.local with a new APP_ENCRYPTION_KEY");
} else {
  const current = readFileSync(envPath, "utf8");
  if (!/^\s*APP_ENCRYPTION_KEY\s*=\s*\S+/m.test(current)) {
    appendFileSync(envPath, `\nAPP_ENCRYPTION_KEY=${newKey()}\n`, "utf8");
    console.log("[devxtrades] added APP_ENCRYPTION_KEY to existing .env.local");
  }
}
