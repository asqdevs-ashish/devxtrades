import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Minimal env-file loader for maintenance scripts (Next.js loads these files itself for the app).
 * Same order as Next.js: process.env, .env.$(NODE_ENV).local, .env.local, .env.$(NODE_ENV), .env — the first
 * place that defines a variable wins. Values are never printed by this module.
 */

/** Parses KEY=value lines (quotes stripped, `# comment` after an unquoted value removed). */
export function parseEnvFile(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[2].trim();
    const quoted = value.match(/^(["'])(.*)\1$/);
    if (quoted) value = quoted[2];
    else value = value.replace(/\s+#.*$/, "");
    out[m[1]] = value;
  }
  return out;
}

/**
 * Variables defined more than once in one env file, with their line numbers and whether the values differ.
 * The LAST definition wins (Next.js and parseEnvFile agree). Values are never returned.
 */
export function duplicateEnvKeys(text) {
  const seen = new Map();
  text.split(/\r?\n/).forEach((line, i) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return;
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) return;
    const entry = seen.get(m[1]) ?? { lines: [], values: new Set() };
    entry.lines.push(i + 1);
    entry.values.add(parseEnvFile(line)[m[1]] ?? "");
    seen.set(m[1], entry);
  });
  return [...seen.entries()]
    .filter(([, e]) => e.lines.length > 1)
    .map(([name, e]) => ({ name, lines: e.lines, differ: e.values.size > 1 }));
}

/**
 * Loads the env files into process.env (without overriding variables that are already set) and returns
 * `{ files, sources }`: which files exist and, per variable, where its value came from.
 */
export function loadEnvFiles(mode = process.env.NODE_ENV || "development") {
  const root = process.cwd();
  const order = [`.env.${mode}.local`, ".env.local", `.env.${mode}`, ".env"];
  const sources = {};
  for (const k of Object.keys(process.env)) sources[k] = "process environment";
  const files = [];
  for (const name of order) {
    const path = resolve(root, name);
    if (!existsSync(path)) continue;
    files.push(name);
    const vars = parseEnvFile(readFileSync(path, "utf8"));
    for (const [k, v] of Object.entries(vars)) {
      if (process.env[k] !== undefined) continue;
      process.env[k] = v;
      sources[k] = name;
    }
  }
  return { files, sources };
}

/** Backwards-compatible helper used by db-migrate / db-backup. */
export function loadEnvLocal() {
  loadEnvFiles();
}
