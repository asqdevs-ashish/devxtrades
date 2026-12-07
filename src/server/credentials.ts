import { getDb, writeBehind, writeThrough, type Statement } from "./db";
import { decryptSecret, encryptSecret, SecretKeyError, secretHint } from "./secrets";
import { catalogEntry, PROVIDER_CATALOG, type ProviderKey } from "@/lib/providers/catalog";
import { encryptionKeyFormat, parseEnvBoolean, PROVIDER_ENV, type EncryptionKeyFormat } from "@/lib/config/envSpec";

/**
 * Provider configuration + encrypted credential store (SQLite).
 *
 * Precedence (per credential field, see ENVIRONMENT_SETUP.md §4):
 *   1. a non-empty value in the environment (`.env.local`, e.g. OANDA_API_KEY)
 *   2. the AES-256-GCM encrypted value saved in Settings → Data Providers
 *   3. nothing → public providers need none; keyed providers report what is missing.
 * Explicit `X_ENABLED=true|false` and `OANDA_ENV` in the environment also beat the Settings toggle / selector.
 *
 * Read path used by adapters is synchronous (node:sqlite is synchronous) and memoised; any write invalidates
 * the memo so a saved key is used by the very next market-data request — no restart required.
 * In turso mode (Vercel) the synchronous reads hit this instance's runtime mirror (src/server/runtime.ts) and every
 * write goes to Turso first (writeThrough) or in the background (writeBehind), see src/server/db.ts.
 */
export type CredentialSource = "env" | "settings" | "public" | "none";
export type SettingSource = "env" | "settings" | "default";

/**
 * Version of the ProviderRuntimeConfig shape. Bump it whenever a field is added or changes meaning.
 *
 * Why: the memo below lives on globalThis so every route bundle shares it, and globalThis survives `next dev` hot
 * reloads. Objects built by an OLDER version of this module (or by a module instance that is still running old code,
 * such as a timer started at boot) therefore stay in the memo after a code change. Without this check the newer code
 * received them as-is: the 2026-12 crash "Cannot read properties of undefined (reading 'plan')" in twelveDataPlan()
 * was a pre-`options` config object returned from the memo after Twelve Data was configured.
 */
export const PROVIDER_CONFIG_SHAPE = 2;

export interface ProviderRuntimeConfig {
  /** PROVIDER_CONFIG_SHAPE of the code that built this object; any other value is rebuilt, never used. */
  shape: number;
  provider: ProviderKey;
  enabled: boolean;
  environment: string | null;
  credentials: Record<string, string>;
  /** Fields that could not be decrypted (key changed). */
  undecryptable: string[];
  /** Where the credentials in use come from (env wins if any field comes from the environment). */
  source: CredentialSource;
  /** field → where the value in use comes from. */
  fieldSources: Record<string, "env" | "settings">;
  /** Encrypted Settings copies that exist but are not used because the environment supplies the field. */
  shadowed: string[];
  enabledSource: SettingSource;
  environmentSource: SettingSource;
  /** Environment values that were ignored because they are invalid (e.g. OANDA_ENV=demo). */
  envIssues: string[];
  /** Non-secret facts learned about the account (provider_config.options_json), e.g. Twelve Data `plan`. Always an object. */
  options: Record<string, unknown>;
}

/** True only for objects built by the current code (see PROVIDER_CONFIG_SHAPE). */
function isCurrentConfig(value: unknown): value is ProviderRuntimeConfig {
  if (!value || typeof value !== "object") return false;
  const c = value as Partial<ProviderRuntimeConfig>;
  return (
    c.shape === PROVIDER_CONFIG_SHAPE &&
    typeof c.credentials === "object" &&
    c.credentials !== null &&
    typeof c.options === "object" &&
    c.options !== null &&
    !Array.isArray(c.options)
  );
}

type Memo = Map<string, ProviderRuntimeConfig>;
const g = globalThis as unknown as { __devxProviderMemo?: Memo };
g.__devxProviderMemo ??= new Map();
const memo = g.__devxProviderMemo;

export function invalidateProviderConfig(provider?: string): void {
  if (provider) memo.delete(provider);
  else memo.clear();
}

interface ConfigRow {
  provider: string;
  enabled: number;
  environment: string | null;
  options_json: string | null;
  last_test_at: number | null;
  last_test_ok: number | null;
  last_test_message: string | null;
  last_test_status: string | null;
  last_success_at: number | null;
  updated_at: number;
}

function readRow(provider: string): ConfigRow | undefined {
  try {
    return getDb().prepare("SELECT * FROM provider_config WHERE provider = ?").get(provider) as ConfigRow | undefined;
  } catch {
    return undefined;
  }
}

export function getProviderConfig(provider: ProviderKey): ProviderRuntimeConfig {
  const hit = memo.get(provider);
  if (isCurrentConfig(hit)) return hit;
  const entry = catalogEntry(provider);
  const envMap = PROVIDER_ENV[provider];
  const row = readRow(provider);
  const credentials: Record<string, string> = {};
  const fieldSources: Record<string, "env" | "settings"> = {};
  const undecryptable: string[] = [];
  const shadowed: string[] = [];
  const envIssues: string[] = [];

  // Encrypted Settings copies (fallback).
  let creds: Array<{ field: string; ciphertext: string }> = [];
  try {
    creds = getDb()
      .prepare("SELECT field, ciphertext FROM provider_credentials WHERE provider = ?")
      .all(provider) as Array<{ field: string; ciphertext: string }>;
  } catch {
    creds = [];
  }
  const fromSettings: Record<string, string> = {};
  const settingsUndecryptable: string[] = [];
  for (const c of creds) {
    try {
      fromSettings[c.field] = decryptSecret(c.ciphertext);
    } catch (err) {
      if (err instanceof SecretKeyError) settingsUndecryptable.push(c.field);
    }
  }

  // Environment values win per field.
  for (const f of entry?.fields ?? []) {
    const envName = envMap?.fields[f.key];
    const envValue = envName ? process.env[envName]?.trim() : undefined;
    const hasStored = f.key in fromSettings || settingsUndecryptable.includes(f.key);
    if (envValue) {
      credentials[f.key] = envValue;
      fieldSources[f.key] = "env";
      if (hasStored) shadowed.push(f.key);
    } else if (f.key in fromSettings) {
      credentials[f.key] = fromSettings[f.key];
      fieldSources[f.key] = "settings";
    } else if (settingsUndecryptable.includes(f.key)) {
      undecryptable.push(f.key);
    }
  }
  const sources = Object.values(fieldSources);
  const source: CredentialSource = !entry?.fields.length
    ? "public"
    : sources.includes("env")
      ? "env"
      : sources.includes("settings")
        ? "settings"
        : "none";

  // Enabled: explicit environment flag → Settings toggle → enabled by default.
  let enabled = true;
  let enabledSource: SettingSource = "default";
  const flag = envMap ? parseEnvBoolean(process.env[envMap.enabled]) : undefined;
  if (flag === "invalid") envIssues.push(`${envMap!.enabled} must be true or false (ignored)`);
  if (typeof flag === "boolean") {
    enabled = flag;
    enabledSource = "env";
  } else if (row) {
    // (A row created only by a connection test has enabled = 1, the same as the default.)
    enabled = row.enabled === 1;
    enabledSource = "settings";
  }

  // Environment (OANDA practice / live): OANDA_ENV → Settings selector → first catalogue entry.
  let environment: string | null = null;
  let environmentSource: SettingSource = "default";
  if (entry?.environments) {
    const envName = envMap?.environment;
    const envValue = envName ? process.env[envName]?.trim().toLowerCase() : undefined;
    if (envValue && entry.environments.some((e) => e.id === envValue)) {
      environment = envValue;
      environmentSource = "env";
    } else {
      if (envValue) envIssues.push(`${envName} must be one of ${entry.environments.map((e) => e.id).join(", ")} (ignored)`);
      if (row?.environment && entry.environments.some((e) => e.id === row.environment)) {
        environment = row.environment;
        environmentSource = "settings";
      } else environment = entry.environments[0].id;
    }
  }

  const config: ProviderRuntimeConfig = {
    shape: PROVIDER_CONFIG_SHAPE,
    provider,
    enabled,
    environment,
    credentials,
    undecryptable,
    source,
    fieldSources,
    shadowed,
    enabledSource,
    environmentSource,
    envIssues,
    options: parseOptions(row?.options_json),
  };
  memo.set(provider, config);
  return config;
}

/** Missing required credential labels for a provider (empty = ready). */
export function missingCredentials(provider: ProviderKey): string[] {
  const entry = catalogEntry(provider);
  const cfg = getProviderConfig(provider);
  const missing: string[] = [];
  if (!cfg.enabled) {
    const flag = PROVIDER_ENV[provider]?.enabled;
    missing.push(
      cfg.enabledSource === "env" && flag
        ? `${entry?.label ?? provider} is disabled by ${flag}=false in .env.local`
        : `${entry?.label ?? provider} is disabled in Settings`,
    );
  }
  for (const f of entry?.fields ?? []) {
    if (f.required && !cfg.credentials[f.key]) {
      const envName = PROVIDER_ENV[provider]?.fields[f.key];
      missing.push(
        cfg.undecryptable.includes(f.key)
          ? `${entry?.label} ${f.label} (re-enter: encryption key changed)`
          : `${entry?.label} ${f.label}${envName ? ` (${envName} in .env.local, or Settings)` : ""}`,
      );
    }
  }
  return missing;
}

export function isProviderReady(provider: ProviderKey): boolean {
  return missingCredentials(provider).length === 0;
}

export function credential(provider: ProviderKey, field: string): string | undefined {
  return getProviderConfig(provider).credentials[field];
}

export interface SaveProviderInput {
  enabled?: boolean;
  environment?: string | null;
  /** Only non-empty values are written; omitted fields keep their stored value. */
  credentials?: Record<string, string>;
}

export async function saveProviderConfig(provider: ProviderKey, input: SaveProviderInput): Promise<void> {
  const entry = catalogEntry(provider);
  if (!entry) throw new Error(`Unknown provider ${provider}`);
  const now = Date.now();
  const existing = readRow(provider);
  const environment =
    input.environment !== undefined
      ? input.environment
      : existing?.environment ?? entry.environments?.[0]?.id ?? null;
  if (entry.environments && environment && !entry.environments.some((e) => e.id === environment)) {
    throw new Error(`Invalid environment ${environment}`);
  }
  const enabled = input.enabled ?? (existing ? existing.enabled === 1 : true);
  const statements: Statement[] = [
    {
      sql: `INSERT INTO provider_config (provider, enabled, environment, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(provider) DO UPDATE SET enabled = excluded.enabled, environment = excluded.environment, updated_at = excluded.updated_at`,
      args: [provider, enabled ? 1 : 0, environment, now],
    },
  ];
  const allowed = new Set(entry.fields.map((f) => f.key));
  for (const [field, raw] of Object.entries(input.credentials ?? {})) {
    if (!allowed.has(field)) continue;
    const value = String(raw ?? "").trim();
    if (!value) continue;
    statements.push({
      sql: `INSERT INTO provider_credentials (provider, field, ciphertext, hint, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(provider, field) DO UPDATE SET ciphertext = excluded.ciphertext, hint = excluded.hint, updated_at = excluded.updated_at`,
      args: [provider, field, encryptSecret(value), entry.fields.find((f) => f.key === field)?.secret ? secretHint(value) : value, now],
    });
  }
  try {
    await writeThrough(statements);
  } finally {
    invalidateProviderConfig(provider);
  }
}

/**
 * Run `fn` with unsaved credential values layered over the stored ones (Settings → "Test" before "Save").
 * The override lives only in the in-memory memo for the duration of the call and is never written to disk.
 */
export async function withTemporaryCredentials<T>(
  provider: ProviderKey,
  input: SaveProviderInput,
  fn: () => Promise<T>,
): Promise<T> {
  const entry = catalogEntry(provider);
  invalidateProviderConfig(provider);
  const base = getProviderConfig(provider);
  const allowed = new Set((entry?.fields ?? []).map((f) => f.key));
  const extra = Object.fromEntries(
    Object.entries(input.credentials ?? {})
      .filter(([k, v]) => allowed.has(k) && String(v ?? "").trim())
      .map(([k, v]) => [k, String(v).trim()]),
  );
  memo.set(provider, {
    ...base,
    enabled: true,
    environment: input.environment ?? base.environment,
    credentials: { ...base.credentials, ...extra },
    undecryptable: base.undecryptable.filter((f) => !(f in extra)),
  });
  try {
    return await fn();
  } finally {
    invalidateProviderConfig(provider);
  }
}

/** options_json → plain object. NULL, empty, invalid JSON, arrays and scalars all become {} (never undefined). */
function parseOptions(json: string | null | undefined): Record<string, unknown> {
  if (typeof json !== "string" || !json.trim()) return {};
  try {
    const v = JSON.parse(json) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Store a NON-SECRET fact about the provider account in provider_config.options_json (e.g. the Twelve Data plan
 * reported by its /api_usage endpoint during a connection test). Never use this for credentials.
 */
export function setProviderOption(provider: ProviderKey, key: string, value: unknown): void {
  const options = { ...parseOptions(readRow(provider)?.options_json), [key]: value };
  writeBehind([
    {
      sql: `INSERT INTO provider_config (provider, enabled, updated_at, options_json) VALUES (?, 1, ?, ?)
         ON CONFLICT(provider) DO UPDATE SET options_json = excluded.options_json`,
      args: [provider, Date.now(), JSON.stringify(options)],
    },
  ]);
  invalidateProviderConfig(provider);
}

export async function removeProviderConfig(provider: ProviderKey): Promise<void> {
  try {
    await writeThrough([
      { sql: "DELETE FROM provider_credentials WHERE provider = ?", args: [provider] },
      { sql: "DELETE FROM provider_config WHERE provider = ?", args: [provider] },
      { sql: "DELETE FROM candle_cache WHERE provider = ?", args: [provider] },
    ]);
  } finally {
    invalidateProviderConfig(provider);
  }
}

export async function recordTestResult(provider: ProviderKey, ok: boolean, message: string, status: string | null = null): Promise<void> {
  const now = Date.now();
  try {
    await writeThrough([
      {
        sql: `INSERT INTO provider_config (provider, enabled, updated_at, last_test_at, last_test_ok, last_test_message, last_test_status)
     VALUES (?, 1, ?, ?, ?, ?, ?)
     ON CONFLICT(provider) DO UPDATE SET last_test_at = excluded.last_test_at, last_test_ok = excluded.last_test_ok,
       last_test_message = excluded.last_test_message, last_test_status = excluded.last_test_status`,
        args: [provider, now, now, ok ? 1 : 0, message.slice(0, 500), status],
      },
    ]);
    if (ok) markProviderSuccess(provider);
  } finally {
    invalidateProviderConfig(provider);
  }
}

const lastSuccessWrite = new Map<string, number>();

export function markProviderSuccess(provider: string): void {
  const now = Date.now();
  successInMemory.set(provider, now);
  // Throttle disk writes to one per 30s per provider.
  if (now - (lastSuccessWrite.get(provider) ?? 0) < 30_000) return;
  lastSuccessWrite.set(provider, now);
  writeBehind([{ sql: "UPDATE provider_config SET last_success_at = ? WHERE provider = ?", args: [now, provider] }]);
}

const successInMemory = new Map<string, number>();

/** Public, secret-free summary for the Settings UI. */
export interface ProviderPublicState {
  id: ProviderKey;
  enabled: boolean;
  environment: string | null;
  configured: boolean;
  missing: string[];
  credentialSource: CredentialSource;
  /** field → where the value in use comes from ("env" | "settings"). */
  fieldSources: Record<string, "env" | "settings">;
  /** field → environment variable that configures it (OANDA_API_KEY …). */
  envVars: Record<string, string>;
  /** Environment variable for the enable flag / environment selector. */
  enabledVar: string | null;
  environmentVar: string | null;
  enabledSource: SettingSource;
  environmentSource: SettingSource;
  /** Fields with an encrypted Settings copy that is currently overridden by .env.local. */
  shadowed: string[];
  envIssues: string[];
  /** field → masked hint of the ENCRYPTED copy saved in Settings (never the secret, never an env value). */
  storedFields: Record<string, string>;
  lastTestAt: number | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
  lastTestStatus: string | null;
  lastSuccessAt: number | null;
}

export function providerPublicStates(): ProviderPublicState[] {
  return PROVIDER_CATALOG.map((entry) => {
    const cfg = getProviderConfig(entry.id);
    const row = readRow(entry.id);
    let hints: Array<{ field: string; hint: string | null }> = [];
    try {
      hints = getDb()
        .prepare("SELECT field, hint FROM provider_credentials WHERE provider = ?")
        .all(entry.id) as Array<{ field: string; hint: string | null }>;
    } catch {
      hints = [];
    }
    const storedFields: Record<string, string> = {};
    for (const h of hints) storedFields[h.field] = h.hint ?? "••••";
    const envMap = PROVIDER_ENV[entry.id];
    return {
      id: entry.id,
      enabled: cfg.enabled,
      environment: cfg.environment,
      configured: missingCredentials(entry.id).length === 0,
      missing: missingCredentials(entry.id),
      credentialSource: cfg.source,
      fieldSources: cfg.fieldSources,
      envVars: { ...(envMap?.fields ?? {}) },
      enabledVar: envMap?.enabled ?? null,
      environmentVar: envMap?.environment ?? null,
      enabledSource: cfg.enabledSource,
      environmentSource: cfg.environmentSource,
      shadowed: cfg.shadowed,
      envIssues: cfg.envIssues,
      storedFields,
      lastTestAt: row?.last_test_at ?? null,
      lastTestOk: row?.last_test_ok === null || row?.last_test_ok === undefined ? null : row.last_test_ok === 1,
      lastTestMessage: row?.last_test_message ?? null,
      lastTestStatus: row?.last_test_status ?? null,
      lastSuccessAt: Math.max(successInMemory.get(entry.id) ?? 0, row?.last_success_at ?? 0) || null,
    };
  });
}

export interface EncryptionKeyHealth {
  present: boolean;
  format: EncryptionKeyFormat;
  /** Encrypted credentials saved in Settings. */
  storedCount: number;
  /** null when nothing is stored; false when the current key cannot decrypt them (key was changed). */
  decryptsStored: boolean | null;
  message: string;
}

/** Validates APP_ENCRYPTION_KEY without ever exposing it: format + a real decryption of one stored credential. */
export function encryptionKeyHealth(): EncryptionKeyHealth {
  const format = encryptionKeyFormat(process.env.APP_ENCRYPTION_KEY);
  let rows: Array<{ ciphertext: string }> = [];
  try {
    rows = getDb().prepare("SELECT ciphertext FROM provider_credentials").all() as Array<{ ciphertext: string }>;
  } catch {
    rows = [];
  }
  let decryptsStored: boolean | null = null;
  if (rows.length && format !== "missing") {
    try {
      decryptSecret(rows[0].ciphertext);
      decryptsStored = true;
    } catch {
      decryptsStored = false;
    }
  }
  const message =
    format === "missing"
      ? "APP_ENCRYPTION_KEY is missing: run `npm run setup` and restart. Public providers still work; keys cannot be saved in Settings."
      : decryptsStored === false
        ? "APP_ENCRYPTION_KEY does not match the key used to save credentials in Settings (it was changed). Restore the old .env.local or re-enter the keys."
        : format === "passphrase" || format === "too-short"
          ? "APP_ENCRYPTION_KEY is a passphrase, not a 32-byte base64/hex key. It works (SHA-256 derived) and is kept so saved keys stay readable."
          : "APP_ENCRYPTION_KEY is valid (32-byte key).";
  return { present: format !== "missing", format, storedCount: rows.length, decryptsStored, message };
}
