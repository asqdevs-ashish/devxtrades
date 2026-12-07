/**
 * Global EMA profile: one EMA configuration shared by every chart (any instrument, timeframe or layout slot).
 *
 * Only the SETTINGS are global (length, source, colour, width, style, visibility, display options). Every chart still
 * computes the EMA values from its own candles, so BTCUSDT 15m and EUR/USD 1h show the same EMA lines with their own
 * prices.
 *
 * This module has no runtime imports on purpose: the browser store, the server's SQLite data migration and
 * `npm run db:migrate` (Node type stripping) all use the same functions.
 */
import type { IndicatorConfig, LineStyle } from "./types";

export type EmaLineStyle = LineStyle;

export interface GlobalEma {
  id: string;
  length: number;
  /** Price source: close, open, high, low, hl2, hlc3 or ohlc4. */
  source: string;
  color: string;
  lineWidth: number;
  lineStyle: EmaLineStyle;
  visible: boolean;
}

export interface EmaDisplay {
  /** EMA values in the chart legend (top-left of the price pane). */
  showLegend: boolean;
  /** Last EMA value as a coloured tag on the right price scale. */
  showAxisLabels: boolean;
}

export interface EmaMigrationInfo {
  at: number;
  rule: string;
  /** Chart keys (instrument|timeframe) whose EMA settings were merged, in precedence order. */
  sources: string[];
  /** The per-chart EMA lines as they were before the migration (kept for audit / manual restore). */
  legacy: Record<string, Array<{ length: number; source: string; color: string; visible: boolean }>>;
}

export interface EmaProfile {
  version: 1;
  emas: GlobalEma[];
  display: EmaDisplay;
  /** Present when this profile was created from older per-chart EMA settings. */
  migration?: EmaMigrationInfo;
}

export const EMA_SOURCES = ["close", "open", "high", "low", "hl2", "hlc3", "ohlc4"] as const;
export const EMA_MIN_LENGTH = 1;
export const EMA_MAX_LENGTH = 1000;
export const EMA_LINE_WIDTHS = [1, 1.5, 2, 3, 4] as const;

export const DEFAULT_EMA_PRESETS: ReadonlyArray<{ length: number; color: string }> = [
  { length: 9, color: "#38bdf8" },
  { length: 20, color: "#f59e0b" },
  { length: 50, color: "#a78bfa" },
  { length: 100, color: "#22c55e" },
  { length: 200, color: "#ef4444" },
];

/** Colours handed to new EMAs whose length has no preset colour (first unused one wins). */
export const EMA_PALETTE = ["#38bdf8", "#f59e0b", "#a78bfa", "#22c55e", "#ef4444", "#ec4899", "#14b8a6", "#eab308", "#f97316", "#94a3b8"];

export const DEFAULT_EMA_DISPLAY: EmaDisplay = { showLegend: true, showAxisLabels: false };

export const EMA_MIGRATION_RULE =
  "Union of the EMA lines on the charts open in the current layout (1, 2 or 4 panels). Precedence: active chart first, " +
  "then the other open panels in slot order. A chart without saved indicators counts as the 5 defaults (9/20/50/100/200). " +
  "EMAs with the same length and source are merged; the first chart in precedence order decides colour, width, style " +
  "and visibility. EMA lines saved on charts that were not open are not merged (they are kept under migration.legacy). " +
  "All other indicators stay on their own chart.";

let seq = 0;
/** Unique id for a new EMA (stable across edits: changing the length keeps the id). */
export function newEmaId(): string {
  seq = (seq + 1) % 1_000_000;
  return `ema_${Date.now().toString(36)}${seq.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

export function emaKey(e: { length: number; source: string }): string {
  return `${e.length}|${e.source}`;
}

export function presetColor(length: number): string | undefined {
  return DEFAULT_EMA_PRESETS.find((p) => p.length === length)?.color;
}

/** Preset colour for the length, else the first palette colour not used yet. */
export function colorFor(length: number, used: string[] = []): string {
  const preset = presetColor(length);
  if (preset) return preset;
  const taken = new Set(used.map((c) => c.toLowerCase()));
  return EMA_PALETTE.find((c) => !taken.has(c.toLowerCase())) ?? EMA_PALETTE[used.length % EMA_PALETTE.length];
}

export function clampLength(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  const r = Math.round(n);
  if (r < EMA_MIN_LENGTH || r > EMA_MAX_LENGTH) return null;
  return r;
}

function cleanSource(value: unknown): string {
  const s = String(value ?? "close");
  return (EMA_SOURCES as readonly string[]).includes(s) ? s : "close";
}

function cleanStyle(value: unknown): EmaLineStyle {
  return value === "dashed" || value === "dotted" ? value : "solid";
}

function cleanWidth(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1.5;
  return Math.min(4, Math.max(1, n));
}

/** Validates one stored EMA (unknown input from SQLite / localStorage). Returns null when unusable. */
export function normalizeEma(raw: unknown, used: string[] = []): GlobalEma | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const length = clampLength(r.length);
  if (length === null) return null;
  const color = typeof r.color === "string" && HEX.test(r.color) ? r.color : colorFor(length, used);
  return {
    id: typeof r.id === "string" && r.id ? r.id : newEmaId(),
    length,
    source: cleanSource(r.source),
    color,
    lineWidth: cleanWidth(r.lineWidth),
    lineStyle: cleanStyle(r.lineStyle),
    visible: r.visible !== false,
  };
}

/** Removes duplicates (same length + source; the first one wins) and duplicate ids. */
export function dedupeEmas(list: GlobalEma[]): GlobalEma[] {
  const seenKeys = new Set<string>();
  const seenIds = new Set<string>();
  const out: GlobalEma[] = [];
  for (const e of list) {
    const k = emaKey(e);
    if (seenKeys.has(k)) continue;
    seenKeys.add(k);
    out.push(seenIds.has(e.id) ? { ...e, id: newEmaId() } : e);
    seenIds.add(out[out.length - 1].id);
  }
  return out;
}

export function defaultEmas(): GlobalEma[] {
  return DEFAULT_EMA_PRESETS.map((p) => ({
    id: `ema_default_${p.length}`,
    length: p.length,
    source: "close",
    color: p.color,
    lineWidth: 1.5,
    lineStyle: "solid" as const,
    visible: true,
  }));
}

export function defaultEmaProfile(): EmaProfile {
  return { version: 1, emas: defaultEmas(), display: { ...DEFAULT_EMA_DISPLAY } };
}

function isProfileLike(raw: unknown): raw is { emas: unknown[]; display?: unknown; migration?: unknown } {
  return Boolean(raw && typeof raw === "object" && Array.isArray((raw as { emas?: unknown }).emas));
}

/** Validates a stored profile. Missing or corrupt input falls back to the defaults. */
export function normalizeProfile(raw: unknown): EmaProfile {
  if (!isProfileLike(raw)) return defaultEmaProfile();
  const used: string[] = [];
  const emas: GlobalEma[] = [];
  for (const item of raw.emas) {
    const e = normalizeEma(item, used);
    if (!e) continue;
    used.push(e.color);
    emas.push(e);
  }
  const d = (raw.display ?? {}) as Partial<EmaDisplay>;
  const profile: EmaProfile = {
    version: 1,
    emas: dedupeEmas(emas),
    display: {
      showLegend: d.showLegend !== false,
      showAxisLabels: d.showAxisLabels === true,
    },
  };
  if (raw.migration && typeof raw.migration === "object") profile.migration = raw.migration as EmaMigrationInfo;
  return profile;
}

export function isEmaConfig(cfg: { indicatorId: string } | null | undefined): boolean {
  return cfg?.indicatorId === "ema";
}

/** Renders a global EMA as the indicator config the chart understands (always flagged `global`). */
export function emaToConfig(e: GlobalEma, display: EmaDisplay = DEFAULT_EMA_DISPLAY): IndicatorConfig {
  return {
    id: e.id,
    indicatorId: "ema",
    params: { length: e.length, source: e.source },
    visible: e.visible,
    colors: { ma: e.color },
    style: { lineWidth: e.lineWidth, lineStyle: e.lineStyle, legend: display.showLegend, axisLabel: display.showAxisLabels },
    global: true,
  };
}

/** Converts an old per-chart EMA indicator config (or a template entry) into a global EMA. */
export function configToEma(cfg: IndicatorConfig, used: string[] = []): GlobalEma | null {
  if (!isEmaConfig(cfg)) return null;
  return normalizeEma(
    {
      id: cfg.id,
      length: cfg.params?.length ?? 20,
      source: cfg.params?.source ?? "close",
      color: cfg.colors?.ma,
      lineWidth: cfg.style?.lineWidth,
      lineStyle: cfg.style?.lineStyle,
      visible: cfg.visible,
    },
    used,
  );
}

/** Global EMAs first (in profile order), then the chart's own indicators. */
export function combineConfigs(profile: EmaProfile, chartList: IndicatorConfig[]): IndicatorConfig[] {
  return [...profile.emas.map((e) => emaToConfig(e, profile.display)), ...chartList.filter((c) => !isEmaConfig(c))];
}

/** Duplicate of `candidate` already in the list (same length + source), ignoring the entry with `exceptId`. */
export function findDuplicate(list: GlobalEma[], candidate: { length: number; source: string }, exceptId?: string): GlobalEma | null {
  const k = emaKey(candidate);
  return list.find((e) => e.id !== exceptId && emaKey(e) === k) ?? null;
}

// ── Migration from per-chart EMAs (store version 2) to the global profile (version 3) ────────────────────────────

interface LegacySlot {
  instrumentId?: unknown;
  timeframe?: unknown;
}

interface LegacyCustomEma {
  length?: unknown;
  color?: unknown;
  visible?: unknown;
  lineWidth?: unknown;
  dashed?: unknown;
  source?: unknown;
}

export interface EmaMigrationInput {
  indicators?: unknown;
  customEmas?: unknown;
  slots?: unknown;
  activeSlot?: unknown;
  settings?: unknown;
  emaProfile?: unknown;
}

export interface EmaMigrationOutput {
  emaProfile: EmaProfile;
  indicators: Record<string, IndicatorConfig[]>;
  customEmas: Record<string, never>;
  /** True when a profile was built from per-chart settings (false: an existing profile was kept). */
  built: boolean;
}

const LAYOUT_PANELS: Record<string, number> = { single: 1, two: 2, four: 4 };

/**
 * Deterministic migration (see EMA_MIGRATION_RULE). Pure: same input, same output (apart from `at` and new ids of
 * EMAs that had none).
 */
export function migrateToGlobalEma(input: EmaMigrationInput, now = Date.now()): EmaMigrationOutput {
  const indicatorsIn = (input.indicators && typeof input.indicators === "object" ? input.indicators : {}) as Record<string, unknown>;
  const customIn = (input.customEmas && typeof input.customEmas === "object" ? input.customEmas : {}) as Record<string, unknown>;

  // Per-chart lists without EMAs (every other indicator stays where it was).
  const indicators: Record<string, IndicatorConfig[]> = {};
  for (const [key, list] of Object.entries(indicatorsIn)) {
    if (!Array.isArray(list)) continue;
    indicators[key] = (list as IndicatorConfig[]).filter((c) => c && typeof c === "object" && !isEmaConfig(c));
  }

  if (isProfileLike(input.emaProfile)) {
    return { emaProfile: normalizeProfile(input.emaProfile), indicators, customEmas: {}, built: false };
  }

  const slots = Array.isArray(input.slots) ? (input.slots as LegacySlot[]) : [];
  const layout = String((input.settings as { layout?: unknown } | undefined)?.layout ?? "single");
  const openCount = Math.min(slots.length, LAYOUT_PANELS[layout] ?? 1);
  const active = Number(input.activeSlot);
  const order: number[] = [];
  if (Number.isInteger(active) && active >= 0 && active < openCount) order.push(active);
  for (let i = 0; i < openCount; i++) if (!order.includes(i)) order.push(i);
  const sources: string[] = [];
  for (const i of order) {
    const s = slots[i];
    if (!s || typeof s.instrumentId !== "string" || typeof s.timeframe !== "string") continue;
    const key = `${s.instrumentId}|${s.timeframe}`;
    if (!sources.includes(key)) sources.push(key);
  }

  const legacy: EmaMigrationInfo["legacy"] = {};
  for (const [key, list] of Object.entries(indicatorsIn)) {
    if (!Array.isArray(list)) continue;
    const emas = (list as IndicatorConfig[]).filter((c) => c && isEmaConfig(c));
    if (emas.length) {
      legacy[key] = emas.map((c) => ({
        length: Number(c.params?.length ?? 20),
        source: String(c.params?.source ?? "close"),
        color: String(c.colors?.ma ?? ""),
        visible: c.visible !== false,
      }));
    }
  }

  const merged: GlobalEma[] = [];
  const used = () => merged.map((e) => e.color);
  const push = (e: GlobalEma | null) => {
    if (e && !findDuplicate(merged, e)) merged.push(e);
  };
  for (const key of sources) {
    const list = indicatorsIn[key];
    if (Array.isArray(list)) {
      for (const cfg of list as IndicatorConfig[]) if (cfg && isEmaConfig(cfg)) push(configToEma({ ...cfg, id: newEmaId() }, used()));
    } else {
      for (const e of defaultEmas()) push(e);
    }
    const custom = customIn[key];
    if (Array.isArray(custom)) {
      for (const c of custom as LegacyCustomEma[]) {
        push(
          normalizeEma(
            { length: c.length, source: c.source, color: c.color, visible: c.visible, lineWidth: c.lineWidth, lineStyle: c.dashed ? "dashed" : "solid" },
            used(),
          ),
        );
      }
    }
  }
  const emas = sources.length ? merged : defaultEmas();

  return {
    emaProfile: {
      version: 1,
      emas: dedupeEmas(emas),
      display: { ...DEFAULT_EMA_DISPLAY },
      migration: { at: now, rule: EMA_MIGRATION_RULE, sources, legacy },
    },
    indicators,
    customEmas: {},
    built: true,
  };
}

/** Minimal surface of node:sqlite's DatabaseSync used by the data migration (kept structural: no runtime import). */
interface SqlLike {
  prepare(sql: string): { all(...args: unknown[]): unknown[]; run(...args: unknown[]): unknown };
}

/**
 * SQLite data migration (schema migration 2): rewrites the stored workspace so EMAs live in the `emaProfile` slice.
 * Runs inside the migration transaction. A database without saved workspace state is left untouched.
 */
export function migrateEmaInDatabase(db: SqlLike, now = Date.now()): { migrated: boolean } {
  const rows = db.prepare("SELECT slice, json FROM app_state").all() as Array<{ slice: string; json: string }>;
  if (!rows.length) return { migrated: false };
  const read = (slice: string): unknown => {
    const row = rows.find((r) => r.slice === slice);
    if (!row) return undefined;
    try {
      return JSON.parse(row.json);
    } catch {
      return undefined;
    }
  };
  const version = Number(read("__version") ?? 1) || 1;
  if (version >= 3 && read("emaProfile") !== undefined) return { migrated: false };
  const out = migrateToGlobalEma(
    {
      indicators: read("indicators"),
      customEmas: read("customEmas"),
      slots: read("slots"),
      activeSlot: read("activeSlot"),
      settings: read("settings"),
      emaProfile: read("emaProfile"),
    },
    now,
  );
  const upsert = db.prepare(
    `INSERT INTO app_state (slice, json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(slice) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
  );
  upsert.run("emaProfile", JSON.stringify(out.emaProfile), now);
  upsert.run("indicators", JSON.stringify(out.indicators), now);
  if (read("customEmas") !== undefined) upsert.run("customEmas", JSON.stringify(out.customEmas), now);
  upsert.run("__version", String(Math.max(3, version)), now);
  return { migrated: true };
}
