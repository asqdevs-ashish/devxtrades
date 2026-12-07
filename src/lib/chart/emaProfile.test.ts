import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import {
  combineConfigs,
  defaultEmaProfile,
  emaToConfig,
  findDuplicate,
  migrateEmaInDatabase,
  migrateToGlobalEma,
  normalizeProfile,
} from "./emaProfile";
import type { IndicatorConfig } from "./types";
import { buildIndicatorInstances } from "@/store/useAppStore";
import type { Candle } from "@/lib/market/types";

const ema = (length: number, color: string, extra: Partial<IndicatorConfig> = {}): IndicatorConfig => ({
  id: `e${length}`,
  indicatorId: "ema",
  params: { length, source: "close" },
  visible: true,
  colors: { ma: color },
  ...extra,
});
const rsi: IndicatorConfig = { id: "rsi_1", indicatorId: "rsi", params: { length: 14 }, visible: true };

const slots = [
  { instrumentId: "crypto:binance:BTCUSDT", timeframe: "15m" },
  { instrumentId: "crypto:binance:ETHUSDT", timeframe: "15m" },
  { instrumentId: "forex:EUR_USD", timeframe: "1h" },
  { instrumentId: "commodity:XAU_USD", timeframe: "1h" },
];
const BTC = "crypto:binance:BTCUSDT|15m";
const ETH = "crypto:binance:ETHUSDT|15m";
const EUR = "forex:EUR_USD|1h";

describe("global EMA profile", () => {
  it("defaults to EMA 9/20/50/100/200 on close", () => {
    const p = defaultEmaProfile();
    expect(p.emas.map((e) => e.length)).toEqual([9, 20, 50, 100, 200]);
    expect(p.emas.every((e) => e.source === "close" && e.visible)).toBe(true);
  });

  it("normalizes stored data: drops invalid entries and duplicates, keeps order", () => {
    const p = normalizeProfile({
      emas: [
        { id: "a", length: 21, source: "close", color: "#123456", lineWidth: 2, lineStyle: "dashed", visible: false },
        { id: "b", length: 21, source: "close", color: "#ffffff" },
        { id: "c", length: 0 },
        { id: "d", length: "34", source: "nope", color: "red" },
        null,
      ],
      display: { showLegend: false, showAxisLabels: true },
    });
    expect(p.emas.map((e) => [e.id, e.length, e.source])).toEqual([
      ["a", 21, "close"],
      ["d", 34, "close"],
    ]);
    expect(p.emas[0]).toMatchObject({ color: "#123456", lineWidth: 2, lineStyle: "dashed", visible: false });
    expect(p.emas[1].color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(p.display).toEqual({ showLegend: false, showAxisLabels: true });
    expect(normalizeProfile(undefined).emas).toHaveLength(5);
  });

  it("finds duplicates by length + source", () => {
    const p = defaultEmaProfile();
    expect(findDuplicate(p.emas, { length: 20, source: "close" })?.length).toBe(20);
    expect(findDuplicate(p.emas, { length: 20, source: "hl2" })).toBeNull();
    expect(findDuplicate(p.emas, { length: 20, source: "close" }, "ema_default_20")).toBeNull();
  });

  it("combines global EMAs with a chart's own indicators and never keeps per-chart EMAs", () => {
    const p = defaultEmaProfile();
    const list = combineConfigs(p, [ema(13, "#000000"), rsi]);
    expect(list.filter((c) => c.indicatorId === "ema").map((c) => c.params.length)).toEqual([9, 20, 50, 100, 200]);
    expect(list.filter((c) => c.global)).toHaveLength(5);
    expect(list[list.length - 1]).toBe(rsi);
  });

  it("renders style + display settings into the chart plots, values from each chart's own candles", () => {
    const p = normalizeProfile({ emas: [{ id: "x", length: 3, color: "#abcdef", lineWidth: 3, lineStyle: "dotted" }], display: { showLegend: false, showAxisLabels: true } });
    const candles = (base: number): Candle[] => Array.from({ length: 10 }, (_, i) => ({ t: i * 60_000, o: base + i, h: base + i + 1, l: base + i - 1, c: base + i, v: 1 }));
    const cfg = emaToConfig(p.emas[0], p.display);
    const [a] = buildIndicatorInstances(candles(100), [cfg]);
    const [b] = buildIndicatorInstances(candles(2000), [cfg]);
    expect(a.plots[0]).toMatchObject({ color: "#abcdef", lineWidth: 3, lineStyle: "dotted", legend: false, axisLabel: true, label: "EMA(3)" });
    expect(b.plots[0].color).toBe("#abcdef");
    expect(a.plots[0].values[9]).not.toBe(b.plots[0].values[9]);
  });
});

describe("migration from per-chart EMAs (v2) to one global profile (v3)", () => {
  it("merges the open charts' EMAs: active chart first, then slot order; first chart decides the colour", () => {
    const out = migrateToGlobalEma(
      {
        settings: { layout: "four" },
        slots,
        activeSlot: 1,
        indicators: {
          [BTC]: [ema(20, "#111111"), ema(34, "#222222"), rsi],
          [ETH]: [ema(20, "#333333"), ema(9, "#444444", { visible: false })],
          [EUR]: [],
          "crypto:binance:SOLUSDT|1h": [ema(77, "#555555")],
        },
      },
      1000,
    );
    // ETH (active) first, BTC, EUR (no EMAs), XAU (never customised: 5 defaults).
    expect(out.emaProfile.emas.map((e) => e.length)).toEqual([20, 9, 34, 50, 100, 200]);
    expect(out.emaProfile.emas[0].color).toBe("#333333");
    expect(out.emaProfile.emas[1].visible).toBe(false);
    expect(out.emaProfile.migration?.sources).toEqual([ETH, BTC, EUR, "commodity:XAU_USD|1h"]);
    // EMA 77 was only on a chart that is not open: not merged, but kept for audit.
    expect(out.emaProfile.emas.some((e) => e.length === 77)).toBe(false);
    expect(out.emaProfile.migration?.legacy["crypto:binance:SOLUSDT|1h"]).toEqual([{ length: 77, source: "close", color: "#555555", visible: true }]);
    // Per-chart lists keep only their other indicators.
    expect(out.indicators[BTC]).toEqual([rsi]);
    expect(out.indicators[ETH]).toEqual([]);
    expect(out.indicators["crypto:binance:SOLUSDT|1h"]).toEqual([]);
    expect(out.built).toBe(true);
  });

  it("single layout uses only the active (first) panel; an untouched chart means the 5 defaults", () => {
    const one = migrateToGlobalEma({ settings: { layout: "single" }, slots, activeSlot: 0, indicators: { [ETH]: [ema(13, "#000000")] } });
    expect(one.emaProfile.emas.map((e) => e.length)).toEqual([9, 20, 50, 100, 200]);
    const removedAll = migrateToGlobalEma({ settings: { layout: "single" }, slots, activeSlot: 0, indicators: { [BTC]: [rsi] } });
    expect(removedAll.emaProfile.emas).toEqual([]);
  });

  it("folds the legacy customEmas slice and keeps an existing profile untouched", () => {
    const out = migrateToGlobalEma({
      settings: { layout: "single" },
      slots,
      activeSlot: 0,
      indicators: { [BTC]: [] },
      customEmas: { [BTC]: [{ length: 55, color: "#0000ff", visible: true, lineWidth: 2, dashed: true, source: "hl2" }] },
    });
    expect(out.emaProfile.emas).toHaveLength(1);
    expect(out.emaProfile.emas[0]).toMatchObject({ length: 55, source: "hl2", color: "#0000ff", lineWidth: 2, lineStyle: "dashed" });
    const kept = migrateToGlobalEma({ emaProfile: { emas: [{ id: "k", length: 8, color: "#010101" }] }, indicators: { [BTC]: [ema(20, "#fff000"), rsi] } });
    expect(kept.built).toBe(false);
    expect(kept.emaProfile.emas.map((e) => e.length)).toEqual([8]);
    expect(kept.indicators[BTC]).toEqual([rsi]);
  });

  it("rewrites the SQLite workspace (schema migration 2) and is idempotent", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE app_state (slice TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at INTEGER NOT NULL)");
    const put = db.prepare("INSERT INTO app_state (slice, json, updated_at) VALUES (?, ?, 1)");
    put.run("__version", "2");
    put.run("settings", JSON.stringify({ layout: "two" }));
    put.run("slots", JSON.stringify(slots));
    put.run("activeSlot", "0");
    put.run("indicators", JSON.stringify({ [BTC]: [ema(21, "#abcdef"), rsi], [ETH]: [ema(50, "#000001")] }));
    put.run("customEmas", "{}");
    expect(migrateEmaInDatabase(db, 5).migrated).toBe(true);
    const read = (slice: string) => JSON.parse((db.prepare("SELECT json FROM app_state WHERE slice = ?").get(slice) as { json: string }).json);
    expect(read("__version")).toBe(3);
    expect(read("emaProfile").emas.map((e: { length: number }) => e.length)).toEqual([21, 50]);
    expect(read("indicators")).toEqual({ [BTC]: [rsi], [ETH]: [] });
    expect(migrateEmaInDatabase(db, 6).migrated).toBe(false);
    db.close();
  });

  it("leaves an empty database alone", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE app_state (slice TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at INTEGER NOT NULL)");
    expect(migrateEmaInDatabase(db).migrated).toBe(false);
    expect(db.prepare("SELECT COUNT(*) AS n FROM app_state").get()).toEqual({ n: 0 });
    db.close();
  });
});
