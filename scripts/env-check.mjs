#!/usr/bin/env node
/**
 * `npm run env:check` — validates the DEVXTRADES environment WITHOUT starting the app and WITHOUT printing secrets.
 *
 * Checks: env files, APP_ENCRYPTION_KEY (format + that it decrypts the keys saved in Settings), SQLite path and
 * pending migrations, DATA_MODE / APP_URL, every provider's enable flag + credential source (.env.local beats the
 * encrypted Settings copy), invalid combinations, Web Push keys, NEXT_PUBLIC_* secrets.
 *
 * Exit code 1 when something blocks the app (missing/invalid encryption key, unusable database path, invalid
 * values); optional providers that are not configured only produce notes.
 */
import { existsSync, accessSync, constants, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { duplicateEnvKeys, loadEnvFiles, parseEnvFile } from "./env.mjs";

const { ENV_VARS, PROVIDER_ENV, parseEnvBoolean, encryptionKeyFormat } = await import("../src/lib/config/envSpec.ts");
const { PROVIDER_CATALOG } = await import("../src/lib/providers/catalog.ts");
const { decryptSecret, deriveKey } = await import("../src/server/secrets.ts");
const { MIGRATIONS } = await import("../src/server/migrations.ts");
const { parsePasswordHash } = await import("../src/server/auth/password.ts");

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
const OK = paint(32, "OK  ");
const NOTE = paint(36, "NOTE");
const WARN = paint(33, "WARN");
const FAIL = paint(31, "FAIL");
let errors = 0;
let warnings = 0;
const line = (tag, msg) => {
  if (tag === FAIL) errors++;
  if (tag === WARN) warnings++;
  console.log(`  ${tag} ${msg}`);
};
const head = (t) => console.log(`\n${paint(1, t)}`);
const PLACEHOLDER = /^(your[-_ ]|paste|xxx|<|changeme|replace|todo|example|dummy|test-?key)/i;

const mode = process.argv.find((a) => a.startsWith("--mode="))?.slice(7) || "development";
const before = new Set(Object.keys(process.env));
const { files, sources } = loadEnvFiles(mode);
const local = existsSync(".env.local") ? parseEnvFile(readFileSync(".env.local", "utf8")) : {};
const where = (name) => sources[name] ?? (before.has(name) ? "process environment" : "not set");
const val = (name) => process.env[name]?.trim() ?? "";

console.log(paint(1, "DEVXTRADES environment check") + `  (values of secrets are never printed; mode: ${mode})`);

// ── Files ─────────────────────────────────────────────────────────────────────
head("Files");
if (files.includes(".env.local")) line(OK, ".env.local found");
else line(FAIL, ".env.local is missing → run `npm run setup` (creates it with a new APP_ENCRYPTION_KEY)");
for (const f of files.filter((f) => f !== ".env.local")) line(NOTE, `${f} is also loaded (lower priority than .env.local)`);
if (existsSync(".env.local")) {
  for (const d of duplicateEnvKeys(readFileSync(".env.local", "utf8"))) {
    const used = d.lines[d.lines.length - 1];
    const others = d.lines.slice(0, -1).join(", ");
    if (!d.differ) line(NOTE, `${d.name} is defined ${d.lines.length}× in .env.local (lines ${d.lines.join(", ")}) with the same value — the extra line(s) can be removed`);
    else if (d.name === "APP_ENCRYPTION_KEY")
      line(WARN, `APP_ENCRYPTION_KEY is defined ${d.lines.length}× in .env.local with DIFFERENT values. The LAST one (line ${used}) is used — keep that line. Before removing line(s) ${others}, confirm below that the key in use decrypts all saved credentials; never delete line ${used}.`);
    else line(WARN, `${d.name} is defined ${d.lines.length}× in .env.local with different values; line ${used} (the last) is used`);
  }
}
const gi = existsSync(".gitignore") ? readFileSync(".gitignore", "utf8") : "";
if (/^\.env\*?\.local$|^\.env\.local$/m.test(gi)) line(OK, ".env.local is git-ignored (never committed)");
else line(WARN, ".env.local is not listed in .gitignore — add `.env*.local` so secrets are never committed");

// ── A. Application ────────────────────────────────────────────────────────────
head("A. Application");
const keyFormat = encryptionKeyFormat(process.env.APP_ENCRYPTION_KEY);
if (keyFormat === "missing") line(FAIL, "APP_ENCRYPTION_KEY is missing → run `npm run setup` (it never replaces an existing key)");
else if (keyFormat === "hex-64" || keyFormat === "base64-32") line(OK, `APP_ENCRYPTION_KEY set (${keyFormat}, from ${where("APP_ENCRYPTION_KEY")})`);
else if (keyFormat === "passphrase") line(WARN, "APP_ENCRYPTION_KEY is a passphrase, not a 32-byte key. It works (SHA-256 derived) — do NOT replace it while keys are saved in Settings.");
else line(WARN, "APP_ENCRYPTION_KEY is shorter than 16 characters (weak). It works, but replace it only if NO keys are saved in Settings yet (delete the line and run `npm run setup`).");
if (keyFormat !== "missing" && where("APP_ENCRYPTION_KEY") !== ".env.local")
  line(NOTE, `APP_ENCRYPTION_KEY comes from ${where("APP_ENCRYPTION_KEY")} — keep a copy in .env.local next to your database backups`);

const dbPath = resolve(process.cwd(), val("SQLITE_DATABASE_PATH") || "data/devxtrades.db");
let db = null;
try {
  accessSync(dirname(dbPath), constants.W_OK);
  line(OK, `SQLITE_DATABASE_PATH → ${val("SQLITE_DATABASE_PATH") || "data/devxtrades.db (default)"} (folder writable)`);
} catch {
  if (existsSync(dirname(dbPath))) line(FAIL, `Database folder is not writable: ${dirname(dbPath)}`);
  else line(NOTE, `Database folder ${dirname(dbPath)} does not exist yet — it is created on first start (npm run setup / dev)`);
}
if (existsSync(dbPath)) {
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const applied = new Set(
      db.prepare("SELECT version FROM schema_migrations").all().map((r) => Number(r.version)),
    );
    const pending = MIGRATIONS.filter((m) => !applied.has(m.version));
    if (pending.length) line(NOTE, `${pending.length} database migration(s) pending (${pending.map((m) => m.name).join(", ")}) — applied automatically on next start, or run \`npm run db:migrate\``);
    else line(OK, `Database schema up to date (migration ${Math.max(...applied)})`);
  } catch (err) {
    line(WARN, `Database could not be read: ${err instanceof Error ? err.message : err}`);
  }
} else line(NOTE, "Database file does not exist yet — created on first start");

// Encryption key vs. credentials saved in Settings
let storedCreds = [];
try {
  storedCreds = db ? db.prepare("SELECT provider, field, ciphertext FROM provider_credentials").all() : [];
} catch {
  storedCreds = [];
}
const decryptable = new Set();
if (storedCreds.length && keyFormat !== "missing") {
  const key = deriveKey(process.env.APP_ENCRYPTION_KEY);
  let bad = 0;
  for (const c of storedCreds) {
    try {
      decryptSecret(c.ciphertext, key);
      decryptable.add(`${c.provider}:${c.field}`);
    } catch {
      bad++;
    }
  }
  if (bad) line(FAIL, `${bad} of ${storedCreds.length} saved credential(s) cannot be decrypted: APP_ENCRYPTION_KEY was changed. Restore the old .env.local or re-enter the keys in Settings.`);
  else line(OK, `APP_ENCRYPTION_KEY decrypts all ${storedCreds.length} credential(s) saved in Settings`);
} else if (storedCreds.length) line(FAIL, `${storedCreds.length} saved credential(s) exist but APP_ENCRYPTION_KEY is missing`);

const dataMode = val("DATA_MODE");
if (!dataMode) line(OK, "DATA_MODE not set → live (real providers only)");
else if (dataMode === "live" || dataMode === "demo") line(OK, `DATA_MODE=${dataMode}${dataMode === "demo" ? " (simulated data, labelled DEMO — providers are not used)" : ""}`);
else line(FAIL, `DATA_MODE=${dataMode} is invalid → use live or demo`);

const appUrl = val("APP_URL");
if (appUrl) {
  try {
    const u = new URL(appUrl);
    if (!/^https?:$/.test(u.protocol)) throw new Error("protocol");
    line(OK, `APP_URL=${appUrl} (used by npm run providers:check)`);
  } catch {
    line(FAIL, `APP_URL=${appUrl} is not a valid http(s) URL`);
  }
} else line(OK, "APP_URL not set → http://127.0.0.1:3000 (used by npm run providers:check)");

// ── Owner sign-in ─────────────────────────────────────────────────────────────
head("Owner sign-in (.env.local: AUTH_USERNAME, AUTH_PASSWORD, AUTH_SESSION_SECRET)");
{
  // Values are never printed here — only whether each one is set and usable.
  const user = val("AUTH_USERNAME");
  const pass = val("AUTH_PASSWORD");
  const hash = val("AUTH_PASSWORD_HASH");
  const secret = val("AUTH_SESSION_SECRET");
  if (!user && !pass && !hash && !secret) {
    line(FAIL, "Sign-in is not configured: write AUTH_USERNAME and AUTH_PASSWORD in .env.local and restart (the app shows a setup notice until then)");
  } else {
    if (!user) line(FAIL, "AUTH_USERNAME is empty: write your username in .env.local");
    else if (/[\s"'`\\#=$]/.test(user) || user.length > 100) line(WARN, `AUTH_USERNAME set (${where("AUTH_USERNAME")}) but contains spaces, quotes, #, = or $ — use letters, digits, . _ - only`);
    else line(OK, `AUTH_USERNAME set (${where("AUTH_USERNAME")}); the value is not shown`);

    if (pass && hash) {
      line(FAIL, "AUTH_PASSWORD and AUTH_PASSWORD_HASH are both set: keep only one (normally AUTH_PASSWORD; delete the AUTH_PASSWORD_HASH line)");
    } else if (pass) {
      // The raw .env.local line, to catch what Next.js changes while loading it (verified with @next/env): an
      // unquoted value ends at "#", and "$NAME" is replaced by another variable even inside quotes (only \$ is kept).
      const rawLine = existsSync(".env.local")
        ? readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => /^\s*(?:export\s+)?AUTH_PASSWORD\s*=/.test(l)).at(-1)
        : undefined;
      const rawPass = rawLine ? rawLine.slice(rawLine.indexOf("=") + 1).trim() : "";
      const WEAK = ["mystrongpassword", "password", "password123", "changeme", "admin", "12345678", "1234567890", "qwerty", "letmein"];
      const fromFile = where("AUTH_PASSWORD") === ".env.local" && rawPass;
      const hashCut = fromFile && !/^(["'`]).*\1$/.test(rawPass) && rawPass.includes("#");
      const dollar = fromFile && /(^|[^\\])\$/.test(rawPass);
      if (hashCut) {
        line(FAIL, 'AUTH_PASSWORD in .env.local contains # without quotes: the app reads only the part before #. Put the password in double quotes: AUTH_PASSWORD="..."');
      }
      if (dollar) {
        line(FAIL, "AUTH_PASSWORD in .env.local contains $: the app replaces $NAME with another variable (even inside quotes), so your password would not match. Write \\$ instead of $");
      }
      if (hashCut || dollar) {
        /* reported above */
      } else if (pass.length < 10) line(FAIL, "AUTH_PASSWORD is shorter than 10 characters: sign-in stays disabled until it is longer");
      else if (pass.length > 1024) line(FAIL, "AUTH_PASSWORD is longer than 1024 characters");
      else if (WEAK.includes(pass.toLowerCase()) || PLACEHOLDER.test(pass)) line(WARN, `AUTH_PASSWORD set (${where("AUTH_PASSWORD")}) but it is an example / common password: choose your own`);
      else if (user && pass.toLowerCase() === user.toLowerCase()) line(WARN, "AUTH_PASSWORD is the same as AUTH_USERNAME: choose a different password");
      else line(OK, `AUTH_PASSWORD set (${where("AUTH_PASSWORD")}); server-side only, the value is not shown`);
    } else if (hash) {
      if (!parsePasswordHash(hash)) line(FAIL, "AUTH_PASSWORD_HASH is not a valid scrypt hash: put your password in AUTH_PASSWORD instead (and delete AUTH_PASSWORD_HASH)");
      else line(OK, `AUTH_PASSWORD_HASH is a valid scrypt hash (${where("AUTH_PASSWORD_HASH")}, from npm run auth:setup); the hash is not shown`);
    } else line(FAIL, "AUTH_PASSWORD is empty: write your password in .env.local (10+ characters)");

    if (!secret) line(WARN, "AUTH_SESSION_SECRET is empty: `npm run dev` / `npm start` generate it automatically in .env.local (on Vercel set it yourself — copy it from .env.local)");
    else if (secret.length < 32) line(FAIL, "AUTH_SESSION_SECRET is shorter than 32 characters: delete its value (leave `AUTH_SESSION_SECRET=`) and `npm run dev` generates a long one");
    else line(OK, `AUTH_SESSION_SECRET set (${secret.length} characters, ${where("AUTH_SESSION_SECRET")}); the value is not shown`);
  }
  for (const [name, def, min, max] of [
    ["AUTH_REMEMBER_DAYS", 30, 1, 365],
    ["AUTH_LOGIN_MAX_ATTEMPTS", 5, 1, 100],
    ["AUTH_LOGIN_LOCKOUT_MINUTES", 15, 1, 1440],
  ]) {
    const v = val(name);
    if (!v) line(OK, `${name} not set → ${def}`);
    else if (!/^\d+$/.test(v) || Number(v) < min || Number(v) > max) line(FAIL, `${name}=${v} is invalid → a whole number ${min}–${max}`);
    else line(OK, `${name}=${v}`);
  }
  line(OK, `AUTH_SESSION_VERSION=${val("AUTH_SESSION_VERSION") || "1 (default)"}: change it to sign every device out`);
}

// ── Database mode / deployment ────────────────────────────────────────────────
head("Database mode and deployment");
{
  const modeVar = val("DATABASE_MODE").toLowerCase();
  const tursoUrl = val("TURSO_DATABASE_URL");
  const tursoToken = val("TURSO_AUTH_TOKEN");
  if (modeVar && modeVar !== "sqlite" && modeVar !== "turso") line(FAIL, `DATABASE_MODE=${modeVar} is invalid → sqlite or turso`);
  const effective = modeVar || (tursoUrl ? "turso" : "sqlite");
  if (effective === "turso") {
    const host = tursoUrl.replace(/^\w+:\/\//, "").split(/[/?]/)[0];
    if (!tursoUrl) line(FAIL, "DATABASE_MODE=turso but TURSO_DATABASE_URL is empty");
    else if (!/^(libsql|https|wss?|file):/.test(tursoUrl)) line(FAIL, "TURSO_DATABASE_URL must start with libsql:// (copy it from the Turso dashboard)");
    else line(OK, `Database: Turso / libSQL (${host}). Check its schema with npm run db:turso -- verify`);
    if (tursoUrl.startsWith("libsql:") && !tursoToken) line(FAIL, "TURSO_AUTH_TOKEN is empty (create one in the Turso dashboard)");
    if (local.TURSO_DATABASE_URL) {
      line(
        WARN,
        "TURSO_DATABASE_URL is in .env.local, so npm run dev uses the PRODUCTION database. Keep Turso credentials in .env.turso.local (read only by npm run db:turso) unless that is what you want.",
      );
    }
  } else line(OK, "Database: local SQLite file. On Vercel this is refused on purpose: set TURSO_DATABASE_URL + TURSO_AUTH_TOKEN there.");
  const cron = val("CRON_SECRET");
  if (!cron) line(NOTE, "CRON_SECRET not set: /api/cron/alerts is disabled (only needed on Vercel for browser-closed alerts)");
  else if (cron.length < 16) line(FAIL, "CRON_SECRET must be at least 16 characters");
  else line(OK, "CRON_SECRET set (value not shown)");
  for (const name of Object.keys(process.env).filter((k) => k.startsWith("NEXT_PUBLIC_"))) {
    if (/KEY|SECRET|TOKEN|PASSWORD|HASH/i.test(name)) line(FAIL, `${name} would be sent to every browser: secrets must never use the NEXT_PUBLIC_ prefix`);
  }
}

if ("NODE_ENV" in local) line(WARN, "NODE_ENV is set in .env.local — remove it: `npm run dev` sets development and `npm start` sets production automatically");
if (val("PORT")) line(WARN, "PORT is not used: npm run dev / npm start always use port 3000 (see ENVIRONMENT_SETUP.md to change it)");

// ── Providers ─────────────────────────────────────────────────────────────────
const SECTION_TITLE = { crypto: "B. Cryptocurrency", forex: "C. Forex", commodity: "D. Commodities" };
// A provider is listed in the section of its variables (envSpec); other sections it serves just point there.
const sectionOf = (id) => ENV_VARS.find((v) => v.name === PROVIDER_ENV[id]?.enabled)?.section;
const ALSO = { forex: "forex", commodity: "commodities" };
let configRows = [];
try {
  configRows = db ? db.prepare("SELECT provider, enabled, environment FROM provider_config").all() : [];
} catch {
  configRows = [];
}
for (const sectionId of ["crypto", "forex", "commodity"]) {
  head(SECTION_TITLE[sectionId]);
  for (const entry of PROVIDER_CATALOG.filter((p) => sectionOf(p.id) === sectionId || (sectionId !== "crypto" && p.sections.includes(sectionId)))) {
    const envMap = PROVIDER_ENV[entry.id];
    if (!envMap) continue;
    const home = sectionOf(entry.id);
    if (home !== sectionId) {
      line(NOTE, `${entry.label}: also serves ${ALSO[sectionId]} — same variables, configured once in section ${SECTION_TITLE[home][0]}`);
      continue;
    }
    const flag = parseEnvBoolean(process.env[envMap.enabled]);
    const row = configRows.find((r) => r.provider === entry.id);
    if (flag === "invalid") line(FAIL, `${envMap.enabled}=${val(envMap.enabled)} is invalid → use true, false or leave it empty`);
    const enabled = typeof flag === "boolean" ? flag : row ? row.enabled === 1 : true;
    const enabledFrom = typeof flag === "boolean" ? `${envMap.enabled} in ${where(envMap.enabled)}` : row ? "Settings toggle" : "default";
    if (!entry.fields.length) {
      line(enabled ? OK : NOTE, `${entry.label}: ${enabled ? "enabled" : "DISABLED"} (${enabledFrom}) · public API, no key needed`);
      continue;
    }
    const fieldInfo = entry.fields.map((f) => {
      const envName = envMap.fields[f.key];
      const envValue = envName ? val(envName) : "";
      const saved = storedCreds.some((c) => c.provider === entry.id && c.field === f.key);
      const savedOk = decryptable.has(`${entry.id}:${f.key}`);
      return { f, envName, envValue, saved, savedOk, from: envValue ? ".env.local" : savedOk ? "Settings (encrypted)" : null };
    });
    const missing = fieldInfo.filter((x) => x.f.required && !x.from);
    const used = fieldInfo.filter((x) => x.from);
    const placeholders = fieldInfo.filter((x) => x.envValue && PLACEHOLDER.test(x.envValue));
    for (const p of placeholders) line(FAIL, `${p.envName} still contains a placeholder — paste the real value or leave it empty`);
    const describe = used.map((x) => `${x.f.label} from ${x.from === ".env.local" ? `${x.envName} (${where(x.envName)})` : x.from}`).join(", ");
    if (!enabled) {
      line(NOTE, `${entry.label}: DISABLED (${enabledFrom})${used.length ? " — its key is ignored while disabled" : ""}`);
    } else if (!missing.length) {
      line(OK, `${entry.label}: configured · ${describe}. Test it: npm run providers:check`);
    } else if (used.length) {
      line(FAIL, `${entry.label}: incomplete — ${describe}, but missing ${missing.map((x) => `${x.f.label} (${x.envName})`).join(", ")}`);
    } else {
      line(typeof flag === "boolean" && flag ? WARN : NOTE, `${entry.label}: not configured (optional) — add ${missing.map((x) => x.envName).join(" + ")} to .env.local or save the key in Settings → Data Providers${typeof flag === "boolean" && flag ? ` (${envMap.enabled}=true has no effect without a key)` : ""}`);
    }
    for (const x of fieldInfo.filter((x) => x.envValue && x.saved)) line(NOTE, `${entry.label}: ${x.envName} overrides the ${x.f.label} saved in Settings (that copy is the fallback)`);
    if (envMap.environment) {
      const envVal = val(envMap.environment).toLowerCase();
      const allowed = (entry.environments ?? []).map((e) => e.id);
      if (envVal && !allowed.includes(envVal)) line(FAIL, `${envMap.environment}=${val(envMap.environment)} is invalid → use ${allowed.join(" or ")}`);
      else if (envVal === "live") line(WARN, `${envMap.environment}=live uses your REAL-money OANDA account (read-only market data); the token must be a live token`);
      else line(OK, `${envMap.environment}: ${envVal || row?.environment || allowed[0]} (${envVal ? where(envMap.environment) : row?.environment ? "Settings" : "default"})`);
    }
  }
}

// ── E. Calendar & news ──────────────────────────────────────────────────────────
head("E. Economic calendar & news");
line(NOTE, "Economic calendar: unavailable — Twelve Data removed /economic_calendar (404, checked 2026-12-06); no variables to set");
line(NOTE, "News: not implemented — Alpha Vantage NEWS_SENTIMENT is premium; no variables to set");

// ── F. Web Push + worker ────────────────────────────────────────────────────────
head("F. Web Push & background worker");
const pub = val("WEB_PUSH_PUBLIC_KEY");
const priv = val("WEB_PUSH_PRIVATE_KEY");
if (pub && priv) line(OK, "Web Push keys set (VAPID public + private)");
else if (pub || priv) line(FAIL, "Only one of WEB_PUSH_PUBLIC_KEY / WEB_PUSH_PRIVATE_KEY is set → run `npm run vapid -- --force` to create a matching pair");
else line(NOTE, "Web Push not configured (optional) → `npm run vapid`, then restart");
const subject = val("WEB_PUSH_SUBJECT");
if (subject && !/^(mailto:|https:\/\/)/.test(subject)) line(FAIL, "WEB_PUSH_SUBJECT must start with mailto: or https://");
const worker = parseEnvBoolean(process.env.DEVXTRADES_DISABLE_WORKER);
if (worker === "invalid") line(FAIL, "DEVXTRADES_DISABLE_WORKER must be true or false");
else line(OK, `Background alert worker: ${worker === true ? "DISABLED (DEVXTRADES_DISABLE_WORKER=true)" : "on (checks alerts every 30 s while the server runs)"}`);

// ── Safety ─────────────────────────────────────────────────────────────────────
head("Safety");
const exposed = Object.keys(process.env).filter((k) => k.startsWith("NEXT_PUBLIC_") && /KEY|SECRET|TOKEN|PASSWORD/i.test(k));
if (exposed.length) line(FAIL, `${exposed.join(", ")} would be sent to the browser — never put secrets in NEXT_PUBLIC_* variables`);
else line(OK, "No secrets in NEXT_PUBLIC_* variables");
const known = new Set(ENV_VARS.map((v) => v.name));
const unknown = Object.keys(local).filter((k) => !known.has(k) && k !== "NODE_ENV" && k !== "PORT");
if (unknown.length) line(NOTE, `Not used by DEVXTRADES (safe to delete from .env.local): ${unknown.join(", ")}`);

db?.close();
console.log(
  `\n${errors ? paint(31, `${errors} problem(s) to fix`) : paint(32, "Environment OK")}` +
    `${warnings ? `, ${warnings} warning(s)` : ""}. Optional providers that are not configured never stop the app.`,
);
process.exit(errors ? 1 : 0);
