#!/usr/bin/env node
/**
 * `npm run auth:setup` — OPTIONAL. The normal setup needs no command: write AUTH_USERNAME and AUTH_PASSWORD in
 * .env.local and restart (see AUTH_SETUP_HINGLISH.md). Use this only to keep a scrypt HASH of the password in
 * .env.local instead of the password itself (AUTH_PASSWORD_HASH). It refuses to run while AUTH_PASSWORD is set: the two
 * must not be used together.
 *
 *  1. asks for a username and a password (typed invisibly, asked twice);
 *  2. hashes the password with scrypt (src/server/auth/password.ts — the same code the server verifies with);
 *  3. generates AUTH_SESSION_SECRET if there is none (an existing secret is KEPT unless --rotate-secret);
 *  4. writes AUTH_USERNAME / AUTH_PASSWORD_HASH / AUTH_SESSION_SECRET into .env.local and adds AUTH_REMEMBER_DAYS,
 *     AUTH_SESSION_VERSION, AUTH_LOGIN_MAX_ATTEMPTS, AUTH_LOGIN_LOCKOUT_MINUTES only when they are missing.
 *
 * Every other line of .env.local is preserved byte for byte — APP_ENCRYPTION_KEY and provider keys are never read,
 * changed or printed. The password is never written anywhere and never printed; the hash and secret are printed only
 * with --show (to copy them into Vercel → Settings → Environment Variables).
 *
 * Options:
 *   --env-file <path>   file to update (default .env.local)
 *   --rotate-secret     replace AUTH_SESSION_SECRET (signs every device out)
 *   --show              print the AUTH_* lines after saving (for Vercel). Treat the output as a secret.
 * Non-interactive use (CI / tests): pipe three lines — username, password, password again — into stdin.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import readline from "node:readline";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const envPath = resolve(process.cwd(), option("--env-file", ".env.local"));
const { hashPassword, verifyPassword } = await import("../src/server/auth/password.ts");

const interactive = Boolean(process.stdin.isTTY);
const pipedLines = [];
let pipedDone = null;
if (!interactive) {
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  pipedDone = new Promise((done) => {
    rl.on("line", (l) => pipedLines.push(l));
    rl.on("close", done);
  });
}

async function nextPipedLine() {
  await pipedDone;
  return pipedLines.shift() ?? "";
}

function ask(question) {
  if (!interactive) return nextPipedLine();
  return new Promise((done) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      done(answer);
    });
  });
}

/** Reads a line without echoing it (raw mode). Ctrl+C aborts without writing anything. */
function askHidden(question) {
  if (!interactive) return nextPipedLine();
  return new Promise((done) => {
    process.stdout.write(question);
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\u0003") {
          stdin.setRawMode(false);
          process.stdout.write("\nCancelled. Nothing was changed.\n");
          process.exit(130);
        } else if (ch === "\r" || ch === "\n" || ch === "\u0004") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          done(value);
          return;
        } else if (ch === "\u007f" || ch === "\b") {
          value = value.slice(0, -1);
        } else if (ch >= " ") {
          value += ch;
        }
      }
    };
    stdin.on("data", onData);
  });
}

function fail(message) {
  console.error(`\n[auth:setup] ${message}\nNothing was changed.`);
  process.exit(1);
}

console.log("DEVXTRADES owner sign-in setup (optional: a password HASH instead of AUTH_PASSWORD)");
console.log(`File: ${envPath}${existsSync(envPath) ? "" : " (will be created)"}`);
{
  // AUTH_PASSWORD (the normal, direct setup) and AUTH_PASSWORD_HASH must never both be set: refuse before asking anything.
  const existing = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
  if (/^[ \t]*(?:export[ \t]+)?AUTH_PASSWORD[ \t]*=[ \t]*[^\s#]/m.test(existing)) {
    fail(
      "AUTH_PASSWORD is already set in this file. That is the normal setup and needs no command: just restart DEVXTRADES.\n" +
        "To keep a hash instead of the password, delete the AUTH_PASSWORD line first, then run this command again.",
    );
  }
}
console.log("Your other settings (APP_ENCRYPTION_KEY, provider API keys) are kept exactly as they are.\n");

const username = (await ask("Username: ")).trim();
if (!username) fail("Username is empty.");
if (username.length > 100 || /[\s"'`\\#=$]/.test(username)) {
  fail("Use a username without spaces, quotes, #, = or $ (max 100 characters).");
}
const password = await askHidden("Password (hidden): ");
if (password.length < 10) fail("Use at least 10 characters for the password (a passphrase of several words is best).");
if (password.length > 1024) fail("Password is longer than 1024 characters.");
const confirm = await askHidden("Repeat password: ");
if (confirm !== password) fail("The two passwords do not match.");

const hash = await hashPassword(password);
if (!(await verifyPassword(password, hash))) fail("Internal check failed: the new hash does not verify.");

// ── Update the env file, preserving everything else ──────────────────────────────────────────────────────────
const original = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
const eol = original.includes("\r\n") ? "\r\n" : "\n";
const lines = original ? original.split(/\r?\n/) : [];
if (lines.length && lines[lines.length - 1] === "") lines.pop();

const KEY = (name) => new RegExp(`^[ \\t]*(?:export[ \\t]+)?${name}[ \\t]*=`);
const valueOf = (name) => {
  for (let i = lines.length - 1; i >= 0; i--) {
    if (KEY(name).test(lines[i])) return lines[i].slice(lines[i].indexOf("=") + 1).trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return "";
};
const setValue = (name, value) => {
  let found = false;
  for (let i = 0; i < lines.length; i++) {
    if (KEY(name).test(lines[i])) {
      if (!found) lines[i] = `${name}=${value}`;
      else lines[i] = `# (duplicate removed by auth:setup) ${name}=…`;
      found = true;
    }
  }
  if (!found) pending.push(`${name}=${value}`);
};
const pending = [];

const existingSecret = valueOf("AUTH_SESSION_SECRET");
const rotate = flag("--rotate-secret") || existingSecret.length < 32;
const secret = rotate ? randomBytes(48).toString("base64url") : existingSecret;

setValue("AUTH_USERNAME", username);
setValue("AUTH_PASSWORD_HASH", hash);
if (rotate) setValue("AUTH_SESSION_SECRET", secret);
for (const [name, value] of [
  ["AUTH_REMEMBER_DAYS", "30"],
  ["AUTH_SESSION_VERSION", "1"],
  ["AUTH_LOGIN_MAX_ATTEMPTS", "5"],
  ["AUTH_LOGIN_LOCKOUT_MINUTES", "15"],
]) {
  if (!valueOf(name)) setValue(name, value);
}
if (pending.length) {
  if (lines.length && lines[lines.length - 1].trim() !== "") lines.push("");
  lines.push("# ─── Owner sign-in (npm run auth:setup). Keep secret; copy to Vercel env vars for production. ───");
  lines.push(...pending);
}

const tmp = `${envPath}.auth-setup-tmp`;
writeFileSync(tmp, lines.join(eol) + eol, { encoding: "utf8", mode: 0o600 });
renameSync(tmp, envPath);

console.log("\nSaved to", envPath);
console.log("  AUTH_USERNAME        set");
console.log("  AUTH_PASSWORD_HASH   set (scrypt; the password itself is not stored anywhere)");
console.log(`  AUTH_SESSION_SECRET  ${rotate ? (existingSecret ? "ROTATED — every device will have to sign in again" : "generated") : "kept"}`);
console.log("\nNext: restart DEVXTRADES (Ctrl+C, then npm run dev) and sign in.");
console.log("Changing the password later = run this command again (it signs out every device).");
if (flag("--show")) {
  console.log("\n# Copy into Vercel → Project → Settings → Environment Variables (treat as secrets):");
  console.log(`AUTH_USERNAME=${username}`);
  console.log(`AUTH_PASSWORD_HASH=${hash}`);
  console.log(`AUTH_SESSION_SECRET=${secret}`);
} else {
  console.log("For Vercel: copy the AUTH_ lines from .env.local, or run `npm run auth:setup -- --show` (prints them).");
}
