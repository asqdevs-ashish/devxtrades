import { getDb } from "./db";

/**
 * Workspace state persistence. The browser store (zustand) is the single writer; it PUTs its persisted
 * snapshot here (debounced). Each top-level key becomes one `app_state` row so slices can be read
 * independently (the alert worker only reads `alerts`).
 */
export const STATE_SLICES = [
  "settings",
  "slots",
  "activeSlot",
  "watchlists",
  "drawings",
  "indicators",
  /** Global EMA settings shared by every chart (length, source, colour, width, style, visibility, display). */
  "emaProfile",
  "indicatorTemplates",
  /** Legacy per-chart EMA list (pre global EMA profile); emptied by migration 2, kept so old rows stay readable. */
  "customEmas",
  "alerts",
  "alertEvents",
  "paper",
  "strategies",
  "screens",
  "journal",
  "favouriteInstruments",
  "chartTemplates",
  "backtestReports",
  /** Panel sizes (right panel, bottom panel per tab, order book, chart splits). */
  "workspace",
  /** Zoom, scroll and price-scale state per chart (instrument|timeframe). */
  "chartViews",
] as const;

export type StateSlice = (typeof STATE_SLICES)[number];

const MAX_STATE_BYTES = 25 * 1024 * 1024;

export interface StoredState {
  version: number;
  state: Record<string, unknown>;
  updatedAt: number | null;
}

export function readState(): StoredState {
  const rows = getDb().prepare("SELECT slice, json, updated_at FROM app_state").all() as Array<{
    slice: string;
    json: string;
    updated_at: number;
  }>;
  const state: Record<string, unknown> = {};
  let version = 1;
  let updatedAt: number | null = null;
  for (const row of rows) {
    if (row.slice === "__version") {
      version = Number(row.json) || 1;
      continue;
    }
    try {
      state[row.slice] = JSON.parse(row.json);
    } catch {
      /* skip corrupt slice rather than failing the whole workspace */
    }
    updatedAt = Math.max(updatedAt ?? 0, row.updated_at);
  }
  return { version, state, updatedAt };
}

export function readSlice<T>(slice: StateSlice): T | undefined {
  const row = getDb().prepare("SELECT json FROM app_state WHERE slice = ?").get(slice) as { json: string } | undefined;
  if (!row) return undefined;
  try {
    return JSON.parse(row.json) as T;
  } catch {
    return undefined;
  }
}

/** Writes only changed slices. Unknown keys are ignored. */
export function writeState(state: Record<string, unknown>, version: number): { written: number } {
  const db = getDb();
  const now = Date.now();
  const allowed = new Set<string>(STATE_SLICES);
  const existing = new Map(
    (db.prepare("SELECT slice, json FROM app_state").all() as Array<{ slice: string; json: string }>).map((r) => [r.slice, r.json]),
  );
  let total = 0;
  const pending: Array<[string, string]> = [];
  for (const [key, value] of Object.entries(state)) {
    if (!allowed.has(key) || value === undefined) continue;
    const json = JSON.stringify(value);
    total += json.length;
    if (existing.get(key) !== json) pending.push([key, json]);
  }
  if (total > MAX_STATE_BYTES) throw new Error("Workspace state exceeds 25 MB; refusing to store it.");
  db.exec("BEGIN");
  try {
    const upsert = db.prepare(
      `INSERT INTO app_state (slice, json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(slice) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
    );
    for (const [key, json] of pending) upsert.run(key, json, now);
    upsert.run("__version", String(version), now);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  if (pending.some(([k]) => k === "alerts")) syncAlertsTable(state.alerts);
  return { written: pending.length };
}

interface AlertLike {
  id: string;
  instrumentId: string;
  timeframe: string;
  enabled: boolean;
}

/** Keeps the worker's runtime table in step with the alert definitions in the workspace. */
export function syncAlertsTable(alerts: unknown): void {
  if (!Array.isArray(alerts)) return;
  const db = getDb();
  const now = Date.now();
  const ids = new Set<string>();
  const upsert = db.prepare(
    `INSERT INTO alerts (id, instrument_id, timeframe, enabled, json, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET instrument_id = excluded.instrument_id, timeframe = excluded.timeframe,
       enabled = excluded.enabled, json = excluded.json, updated_at = excluded.updated_at`,
  );
  for (const raw of alerts as AlertLike[]) {
    if (!raw || typeof raw.id !== "string") continue;
    ids.add(raw.id);
    upsert.run(raw.id, raw.instrumentId, raw.timeframe, raw.enabled ? 1 : 0, JSON.stringify(raw), now);
  }
  const rows = db.prepare("SELECT id FROM alerts").all() as Array<{ id: string }>;
  for (const r of rows) if (!ids.has(r.id)) db.prepare("DELETE FROM alerts WHERE id = ?").run(r.id);
}

export function getSetting(key: string): string | undefined {
  const row = getDb().prepare("SELECT value FROM app_settings WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value;
}

export function setSetting(key: string, value: string): void {
  getDb()
    .prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .run(key, value, Date.now());
}
