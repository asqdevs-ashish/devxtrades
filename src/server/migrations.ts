/**
 * Ordered, append-only schema migrations. Never edit an applied migration; add a new one.
 *
 * Design notes
 * - Provider credentials are stored encrypted (AES-256-GCM) in `provider_credentials.ciphertext`.
 * - Personal workspace data (watchlists, drawings, indicator configs, paper account, journal …) is stored in
 *   `app_state` as one JSON document per domain slice. The client store is the single writer and the server
 *   alert worker is a reader, so documents avoid a fragile two-way relational mapping.
 * - Alerts and alert history get real tables because the background worker evaluates and appends to them.
 */
export interface Migration {
  version: number;
  name: string;
  sql: string;
  /**
   * Optional data step run after `sql` inside the same transaction (see DATA_STEPS in db.ts). Data steps are plain
   * functions in src/lib so the browser (for offline copies of the workspace) and the server share one implementation.
   */
  data?: "global-ema-profile";
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "initial_schema",
    sql: `
CREATE TABLE provider_config (
  provider TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1,
  environment TEXT,
  options_json TEXT NOT NULL DEFAULT '{}',
  last_test_at INTEGER,
  last_test_ok INTEGER,
  last_test_message TEXT,
  last_success_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE provider_credentials (
  provider TEXT NOT NULL,
  field TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  hint TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (provider, field)
);

CREATE TABLE api_usage (
  provider TEXT NOT NULL,
  day TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  rate_limited INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (provider, day)
);

CREATE TABLE candle_cache (
  provider TEXT NOT NULL,
  provider_symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  exchange_ts INTEGER,
  candles_json TEXT NOT NULL,
  PRIMARY KEY (provider, provider_symbol, timeframe)
);

CREATE TABLE app_state (
  slice TEXT PRIMARY KEY,
  json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE alerts (
  id TEXT PRIMARY KEY,
  instrument_id TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  json TEXT NOT NULL,
  last_triggered_at INTEGER,
  last_evaluated_at INTEGER,
  last_state INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE alert_history (
  id TEXT PRIMARY KEY,
  alert_id TEXT NOT NULL,
  instrument_id TEXT NOT NULL,
  message TEXT NOT NULL,
  price REAL,
  source TEXT NOT NULL,
  triggered_at INTEGER NOT NULL
);
CREATE INDEX idx_alert_history_time ON alert_history (triggered_at DESC);

CREATE TABLE push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`,
  },
  {
    version: 2,
    name: "global_ema_profile",
    // No schema change: the workspace lives in app_state as JSON slices. The data step moves every chart's EMA lines
    // into one `emaProfile` slice (rule: EMA_MIGRATION_RULE in src/lib/chart/emaProfile.ts) and strips EMAs from the
    // per-chart `indicators` slice. Other indicators are untouched.
    sql: "SELECT 1;",
    data: "global-ema-profile",
  },
  {
    version: 3,
    name: "provider_test_status",
    // Category of the last connection test (connected / auth_failed / rate_limited / data_unavailable /
    // disconnected / not_configured / disabled) so Settings can show it without parsing messages. Nullable:
    // existing rows keep working and simply show their last message until the next test.
    sql: "ALTER TABLE provider_config ADD COLUMN last_test_status TEXT;",
  },
];
