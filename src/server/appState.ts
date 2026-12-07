import { getStore, type Statement } from "./db";

/**
 * Workspace state persistence. The browser store (zustand) is the single writer; it PUTs its persisted
 * snapshot here (debounced). Each top-level key becomes one `app_state` row so slices can be read
 * independently (the alert worker only reads `alerts`). Stored in the configured database (SQLite locally, Turso on Vercel).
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

export async function readState(): Promise<StoredState> {
  const store = await getStore();
  const rows = await store.all<{ slice: string; json: string; updated_at: number }>("SELECT slice, json, updated_at FROM app_state");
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

export async function readSlice<T>(slice: StateSlice): Promise<T | undefined> {
  const row = await (await getStore()).get<{ json: string }>("SELECT json FROM app_state WHERE slice = ?", [slice]);
  if (!row) return undefined;
  try {
    return JSON.parse(row.json) as T;
  } catch {
    return undefined;
  }
}

/** Writes only changed slices. Unknown keys are ignored. */
export async function writeState(state: Record<string, unknown>, version: number): Promise<{ written: number }> {
  const store = await getStore();
  const now = Date.now();
  const allowed = new Set<string>(STATE_SLICES);
  const existing = new Map(
    (await store.all<{ slice: string; json: string }>("SELECT slice, json FROM app_state")).map((r) => [r.slice, r.json]),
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
  const upsert = `INSERT INTO app_state (slice, json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(slice) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`;
  const statements: Statement[] = pending.map(([key, json]) => ({ sql: upsert, args: [key, json, now] }));
  if (existing.get("__version") !== String(version) || pending.length) {
    statements.push({ sql: upsert, args: ["__version", String(version), now] });
  }
  if (pending.some(([k]) => k === "alerts")) statements.push(...(await alertsTableStatements(state.alerts)));
  // One transaction: workspace slices and the worker's alert table change together or not at all.
  await store.batch(statements);
  return { written: pending.length };
}

interface AlertLike {
  id: string;
  instrumentId: string;
  timeframe: string;
  enabled: boolean;
}

/** Statements that bring the worker's runtime table in step with the alert definitions in the workspace. */
async function alertsTableStatements(alerts: unknown): Promise<Statement[]> {
  if (!Array.isArray(alerts)) return [];
  const now = Date.now();
  const ids = new Set<string>();
  const out: Statement[] = [];
  for (const raw of alerts as AlertLike[]) {
    if (!raw || typeof raw.id !== "string") continue;
    ids.add(raw.id);
    out.push({
      sql: `INSERT INTO alerts (id, instrument_id, timeframe, enabled, json, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET instrument_id = excluded.instrument_id, timeframe = excluded.timeframe,
       enabled = excluded.enabled, json = excluded.json, updated_at = excluded.updated_at`,
      args: [raw.id, raw.instrumentId, raw.timeframe, raw.enabled ? 1 : 0, JSON.stringify(raw), now],
    });
  }
  const rows = await (await getStore()).all<{ id: string }>("SELECT id FROM alerts");
  for (const r of rows) if (!ids.has(r.id)) out.push({ sql: "DELETE FROM alerts WHERE id = ?", args: [r.id] });
  return out;
}

/** Keeps the worker's runtime table in step with the alert definitions in the workspace. */
export async function syncAlertsTable(alerts: unknown): Promise<void> {
  await (await getStore()).batch(await alertsTableStatements(alerts));
}

export async function getSetting(key: string): Promise<string | undefined> {
  const row = await (await getStore()).get<{ value: string }>("SELECT value FROM app_settings WHERE key = ?", [key]);
  return row?.value;
}

export async function setSetting(key: string, value: string): Promise<void> {
  await (await getStore()).run(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, value, Date.now()],
  );
}
