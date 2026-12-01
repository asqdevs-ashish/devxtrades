import { getDb } from "./db";
import { decryptSecret, encryptSecret, SecretKeyError, secretHint } from "./secrets";
import { catalogEntry, PROVIDER_CATALOG, type ProviderKey } from "@/lib/providers/catalog";

/**
 * Provider configuration + encrypted credential store (SQLite).
 *
 * Read path used by adapters is synchronous (node:sqlite is synchronous) and memoised; any write invalidates
 * the memo so a saved key is used by the very next market-data request — no restart required.
 *
 * Legacy env variables (OANDA_API_KEY …) are still honoured as a fallback so older setups keep working,
 * but the Settings UI is the supported way to add keys.
 */
export interface ProviderRuntimeConfig {
  provider: ProviderKey;
  enabled: boolean;
  environment: string | null;
  credentials: Record<string, string>;
  /** Fields that could not be decrypted (key changed). */
  undecryptable: string[];
  source: "settings" | "env" | "none";
}

const ENV_FALLBACK: Partial<Record<ProviderKey, { enabled?: string; env?: string; fields: Record<string, string> }>> = {
  oanda: { enabled: "OANDA_ENABLED", env: "OANDA_ENV", fields: { apiKey: "OANDA_API_KEY", accountId: "OANDA_ACCOUNT_ID" } },
  twelvedata: { enabled: "TWELVEDATA_ENABLED", fields: { apiKey: "TWELVEDATA_API_KEY" } },
  alphavantage: { enabled: "ALPHAVANTAGE_ENABLED", fields: { apiKey: "ALPHAVANTAGE_API_KEY" } },
};

const KEYLESS_ENV_TOGGLE: Partial<Record<ProviderKey, string>> = {
  binance: "BINANCE_ENABLED",
  "binance-futures": "BINANCE_FUTURES_ENABLED",
  coinbase: "COINBASE_ENABLED",
  kraken: "KRAKEN_ENABLED",
};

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
  options_json: string;
  last_test_at: number | null;
  last_test_ok: number | null;
  last_test_message: string | null;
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
  if (hit) return hit;
  const entry = catalogEntry(provider);
  const row = readRow(provider);
  const credentials: Record<string, string> = {};
  const undecryptable: string[] = [];
  let source: ProviderRuntimeConfig["source"] = "none";

  if (row) {
    let creds: Array<{ field: string; ciphertext: string }> = [];
    try {
      creds = getDb()
        .prepare("SELECT field, ciphertext FROM provider_credentials WHERE provider = ?")
        .all(provider) as Array<{ field: string; ciphertext: string }>;
    } catch {
      creds = [];
    }
    for (const c of creds) {
      try {
        credentials[c.field] = decryptSecret(c.ciphertext);
      } catch (err) {
        if (err instanceof SecretKeyError) undecryptable.push(c.field);
      }
    }
    source = "settings";
  }

  let enabled = row ? row.enabled === 1 : true;
  let environment = row?.environment ?? null;

  const fallback = ENV_FALLBACK[provider];
  if (fallback && !row) {
    const envEnabled = fallback.enabled ? process.env[fallback.enabled] : undefined;
    for (const [field, envName] of Object.entries(fallback.fields)) {
      const v = process.env[envName]?.trim();
      if (v) credentials[field] = v;
    }
    if (Object.keys(credentials).length) source = "env";
    enabled = envEnabled === undefined ? true : envEnabled === "true";
    environment = fallback.env ? process.env[fallback.env] ?? null : null;
  }
  const toggle = KEYLESS_ENV_TOGGLE[provider];
  if (toggle && !row && process.env[toggle] === "false") enabled = false;

  if (entry?.environments && !environment) environment = entry.environments[0].id;

  const config: ProviderRuntimeConfig = { provider, enabled, environment, credentials, undecryptable, source };
  memo.set(provider, config);
  return config;
}

/** Missing required credential labels for a provider (empty = ready). */
export function missingCredentials(provider: ProviderKey): string[] {
  const entry = catalogEntry(provider);
  const cfg = getProviderConfig(provider);
  const missing: string[] = [];
  if (!cfg.enabled) missing.push(`${entry?.label ?? provider} is disabled in Settings`);
  for (const f of entry?.fields ?? []) {
    if (f.required && !cfg.credentials[f.key]) {
      missing.push(
        cfg.undecryptable.includes(f.key)
          ? `${entry?.label} ${f.label} (re-enter: encryption key changed)`
          : `${entry?.label} ${f.label}`,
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

export function saveProviderConfig(provider: ProviderKey, input: SaveProviderInput): void {
  const entry = catalogEntry(provider);
  if (!entry) throw new Error(`Unknown provider ${provider}`);
  const db = getDb();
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
  db.exec("BEGIN");
  try {
    db.prepare(
      `INSERT INTO provider_config (provider, enabled, environment, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(provider) DO UPDATE SET enabled = excluded.enabled, environment = excluded.environment, updated_at = excluded.updated_at`,
    ).run(provider, enabled ? 1 : 0, environment, now);
    const allowed = new Set(entry.fields.map((f) => f.key));
    for (const [field, raw] of Object.entries(input.credentials ?? {})) {
      if (!allowed.has(field)) continue;
      const value = String(raw ?? "").trim();
      if (!value) continue;
      db.prepare(
        `INSERT INTO provider_credentials (provider, field, ciphertext, hint, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(provider, field) DO UPDATE SET ciphertext = excluded.ciphertext, hint = excluded.hint, updated_at = excluded.updated_at`,
      ).run(provider, field, encryptSecret(value), entry.fields.find((f) => f.key === field)?.secret ? secretHint(value) : value, now);
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  invalidateProviderConfig(provider);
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

export function removeProviderConfig(provider: ProviderKey): void {
  const db = getDb();
  db.prepare("DELETE FROM provider_credentials WHERE provider = ?").run(provider);
  db.prepare("DELETE FROM provider_config WHERE provider = ?").run(provider);
  db.prepare("DELETE FROM candle_cache WHERE provider = ?").run(provider);
  invalidateProviderConfig(provider);
}

export function recordTestResult(provider: ProviderKey, ok: boolean, message: string): void {
  const db = getDb();
  const now = Date.now();
  db.prepare(
    `INSERT INTO provider_config (provider, enabled, updated_at, last_test_at, last_test_ok, last_test_message)
     VALUES (?, 1, ?, ?, ?, ?)
     ON CONFLICT(provider) DO UPDATE SET last_test_at = excluded.last_test_at, last_test_ok = excluded.last_test_ok,
       last_test_message = excluded.last_test_message`,
  ).run(provider, now, now, ok ? 1 : 0, message.slice(0, 500));
  if (ok) markProviderSuccess(provider);
  invalidateProviderConfig(provider);
}

const lastSuccessWrite = new Map<string, number>();

export function markProviderSuccess(provider: string): void {
  const now = Date.now();
  successInMemory.set(provider, now);
  // Throttle disk writes to one per 30s per provider.
  if (now - (lastSuccessWrite.get(provider) ?? 0) < 30_000) return;
  lastSuccessWrite.set(provider, now);
  try {
    getDb().prepare("UPDATE provider_config SET last_success_at = ? WHERE provider = ?").run(now, provider);
  } catch {
    /* non-critical */
  }
}

const successInMemory = new Map<string, number>();

/** Public, secret-free summary for the Settings UI. */
export interface ProviderPublicState {
  id: ProviderKey;
  enabled: boolean;
  environment: string | null;
  configured: boolean;
  missing: string[];
  credentialSource: ProviderRuntimeConfig["source"];
  /** field → masked hint (never the secret). */
  storedFields: Record<string, string>;
  lastTestAt: number | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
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
    if (cfg.source === "env") for (const k of Object.keys(cfg.credentials)) storedFields[k] = "from .env.local";
    return {
      id: entry.id,
      enabled: cfg.enabled,
      environment: cfg.environment,
      configured: missingCredentials(entry.id).length === 0,
      missing: missingCredentials(entry.id),
      credentialSource: cfg.source,
      storedFields,
      lastTestAt: row?.last_test_at ?? null,
      lastTestOk: row?.last_test_ok === null || row?.last_test_ok === undefined ? null : row.last_test_ok === 1,
      lastTestMessage: row?.last_test_message ?? null,
      lastSuccessAt: Math.max(successInMemory.get(entry.id) ?? 0, row?.last_success_at ?? 0) || null,
    };
  });
}
