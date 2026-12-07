#!/usr/bin/env node
/**
 * DEVXTRADES first-run bootstrap (runs automatically before `npm run dev` / `npm run build` / `npm start`).
 *
 * - Creates the `data/` folder for the SQLite database.
 * - If `.env.local` does NOT exist: creates it from `.env.example` (all sections and comments, every key empty)
 *   with a fresh random APP_ENCRYPTION_KEY filled in.
 * - If `.env.local` exists: never rewrites it. Only when APP_ENCRYPTION_KEY is missing/empty is a key appended.
 *
 * It NEVER replaces an existing key: a different key makes the API keys saved in Settings unreadable.
 * Values are never printed.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const envPath = resolve(root, ".env.local");
const examplePath = resolve(root, ".env.example");
const dataDir = resolve(root, "data");

if (!existsSync(dataDir)) {
  mkdirSync(dataDir, { recursive: true });
  console.log("[devxtrades] created data/ folder for the SQLite database");
}

const newKey = () => randomBytes(32).toString("base64");
const KEY_LINE = /^[ \t]*APP_ENCRYPTION_KEY[ \t]*=[ \t]*$/m;

if (!existsSync(envPath)) {
  const key = newKey();
  const header = [
    "# DEVXTRADES local settings — created by `npm run setup`. NEVER commit or share this file.",
    "# APP_ENCRYPTION_KEY below was generated for you: keep it (back it up with data/devxtrades.db).",
    "",
  ].join("\n");
  let content;
  if (existsSync(examplePath)) {
    const template = readFileSync(examplePath, "utf8").replace(/\r\n/g, "\n");
    content = KEY_LINE.test(template)
      ? header + template.replace(KEY_LINE, `APP_ENCRYPTION_KEY=${key}`)
      : `${header}${template}\nAPP_ENCRYPTION_KEY=${key}\n`;
  } else {
    content = `${header}APP_ENCRYPTION_KEY=${key}\nSQLITE_DATABASE_PATH=data/devxtrades.db\n`;
  }
  writeFileSync(envPath, content, { encoding: "utf8", mode: 0o600, flag: "wx" });
  console.log("[devxtrades] created .env.local from .env.example with a new APP_ENCRYPTION_KEY (fill in optional API keys there or in Settings)");
} else {
  const current = readFileSync(envPath, "utf8");
  // [ \t] (not \s): an empty `APP_ENCRYPTION_KEY=` line must not borrow the next line as its value.
  if (!/^[ \t]*APP_ENCRYPTION_KEY[ \t]*=[ \t]*\S/m.test(current)) {
    // Only reached when the key is missing or empty — an existing key is never touched.
    appendFileSync(envPath, `${current.endsWith("\n") ? "" : "\n"}APP_ENCRYPTION_KEY=${newKey()}\n`, "utf8");
    console.log("[devxtrades] added APP_ENCRYPTION_KEY to existing .env.local");
  }
}
