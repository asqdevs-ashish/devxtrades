#!/usr/bin/env node
/**
 * DEVXTRADES first-run bootstrap (runs automatically before `npm run dev` / `npm run build` / `npm start`).
 *
 * - Creates the `data/` folder for the SQLite database.
 * - If `.env.local` does NOT exist: creates it from `.env.example` (all sections and comments, every key empty)
 *   with a fresh random APP_ENCRYPTION_KEY filled in.
 * - If `.env.local` exists: never rewrites it. Only when APP_ENCRYPTION_KEY is missing/empty is a key appended.
 * - An empty AUTH_SESSION_SECRET (sign-in cookies) gets a random value on its own line; a set value is never replaced.
 *
 * It NEVER replaces an existing key: a different key makes the API keys saved in Settings unreadable.
 * Values are never printed.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, appendFileSync } from "node:fs";
import { resolve } from "node:path";

// On Vercel (and any hosted build) settings come from the project's Environment Variables, never from a generated
// .env.local: a key generated here would differ from your real APP_ENCRYPTION_KEY and make saved API keys unreadable.
if (process.env.VERCEL === "1" || process.env.VERCEL === "true" || process.env.DEVX_SKIP_ENV_SETUP === "1") {
  console.log("[devxtrades] hosted build detected: skipping the .env.local / data/ bootstrap (variables come from the host)");
  process.exit(0);
}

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

// AUTH_SESSION_SECRET signs the sign-in cookies. When it is empty (or missing while the owner sign-in is being set up)
// a random one is filled in, on that line only. A value that is already there is never replaced: changing it signs
// every device out. On Vercel this script does not run — set AUTH_SESSION_SECRET there yourself.
{
  const text = readFileSync(envPath, "utf8");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const SECRET_LINE = /^[ \t]*(?:export[ \t]+)?AUTH_SESSION_SECRET[ \t]*=(.*)$/;
  let last = -1;
  for (let i = 0; i < lines.length; i++) if (SECRET_LINE.test(lines[i])) last = i;
  const current =
    last >= 0
      ? lines[last].match(SECRET_LINE)[1].replace(/(^|[ \t])#.*$/, "").trim().replace(/^(["'])(.*)\1$/, "$2")
      : "";
  const has = (name) => new RegExp(`^[ \t]*(?:export[ \t]+)?${name}[ \t]*=[ \t]*[^\s#]`, "m").test(text);
  if (!current && (last >= 0 || has("AUTH_USERNAME") || has("AUTH_PASSWORD") || has("AUTH_PASSWORD_HASH"))) {
    const line = `AUTH_SESSION_SECRET=${randomBytes(48).toString("base64url")}`;
    if (last >= 0) lines[last] = line;
    else {
      while (lines.length && lines[lines.length - 1] === "") lines.pop();
      lines.push(line, "");
    }
    const tmp = `${envPath}.setup-tmp`;
    writeFileSync(tmp, lines.join(eol), { encoding: "utf8", mode: 0o600 });
    renameSync(tmp, envPath);
    console.log("[devxtrades] generated AUTH_SESSION_SECRET in .env.local (signs the sign-in cookies; the value is not shown)");
  }
}
