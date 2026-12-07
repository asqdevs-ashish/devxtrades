import { beforeEach, describe, expect, it } from "vitest";
import { chartConfigs, chartKey, useAppStore } from "./useAppStore";
import { defaultEmaProfile } from "@/lib/chart/emaProfile";

const A = chartKey("crypto:binance:BTCUSDT", "15m");
const B = chartKey("forex:EUR_USD", "1h");
const st = () => useAppStore.getState();
const lengths = () => st().emaProfile.emas.map((e) => e.length);

describe("global EMA store actions", () => {
  beforeEach(() => {
    useAppStore.setState({ emaProfile: { ...defaultEmaProfile(), emas: [] }, indicators: {}, drawings: {}, drawingHistory: {} });
  });

  it("an EMA added on one chart is part of every chart's configuration (no per-chart copy)", () => {
    expect(st().addEma({ length: 20 }, A).ok).toBe(true);
    for (const key of [A, B, chartKey("commodity:XAU_USD", "4h")]) {
      expect(chartConfigs(st(), key).filter((c) => c.indicatorId === "ema").map((c) => c.params.length)).toEqual([20]);
    }
    expect(st().indicators).toEqual({});
  });

  it("refuses duplicates on add and on edit; editing replaces in place", () => {
    const first = st().addEma({ length: 20 }, A);
    expect(first.ok).toBe(true);
    const dup = st().addEma({ length: 20 }, B);
    expect(dup.ok).toBe(false);
    expect(lengths()).toEqual([20]);
    st().addEma({ length: 21 }, A);
    const id20 = st().emaProfile.emas[0].id;
    const clash = st().updateEma(id20, { length: 21 }, B);
    expect(clash.ok).toBe(false);
    expect(lengths()).toEqual([20, 21]);
    st().removeEma(st().emaProfile.emas[1].id, A);
    expect(st().updateEma(id20, { length: 21 }, B).ok).toBe(true);
    expect(lengths()).toEqual([21]);
    expect(st().emaProfile.emas[0].id).toBe(id20);
  });

  it("colour, width, style and visibility are global", () => {
    st().addEma({ length: 50 }, A);
    const id = st().emaProfile.emas[0].id;
    st().updateEma(id, { color: "#123456", lineWidth: 3, lineStyle: "dashed", visible: false }, B);
    const cfg = chartConfigs(st(), A)[0];
    expect(cfg).toMatchObject({ visible: false, colors: { ma: "#123456" }, style: { lineWidth: 3, lineStyle: "dashed" } });
  });

  it("adding a hidden EMA again shows it instead of duplicating it", () => {
    st().addEma({ length: 9 }, A);
    const id = st().emaProfile.emas[0].id;
    st().updateEma(id, { visible: false }, A);
    expect(st().addEma({ length: 9 }, B)).toEqual({ ok: true, id });
    expect(st().emaProfile.emas).toHaveLength(1);
    expect(st().emaProfile.emas[0].visible).toBe(true);
  });

  it("EMA changes are one undo step on the chart where they were made and restore the EMA set everywhere", () => {
    st().addEma({ length: 20 }, A);
    st().addEma({ length: 50 }, A);
    st().removeEma(st().emaProfile.emas[0].id, B);
    expect(lengths()).toEqual([50]);
    st().undoDrawings(B);
    expect(lengths()).toEqual([20, 50]);
    st().redoDrawings(B);
    expect(lengths()).toEqual([50]);
    st().undoDrawings(A);
    expect(lengths()).toEqual([20]);
  });

  it("generic indicator actions route EMA ids to the global profile", () => {
    st().addEma({ length: 34 }, A);
    const id = st().emaProfile.emas[0].id;
    st().updateIndicator(A, id, { params: { length: 35 }, colors: { ma: "#00ff00" } });
    expect(st().emaProfile.emas[0]).toMatchObject({ length: 35, color: "#00ff00" });
    st().toggleIndicator(B, id);
    expect(st().emaProfile.emas[0].visible).toBe(false);
    st().addIndicator(A, "rsi");
    expect(chartConfigs(st(), A).map((c) => c.indicatorId)).toEqual(["ema", "rsi"]);
    expect(chartConfigs(st(), B).map((c) => c.indicatorId)).toEqual(["ema"]);
    st().removeIndicator(B, id);
    expect(st().emaProfile.emas).toEqual([]);
  });

  it("EMA templates replace the global set; indicator templates keep chart indicators per chart", () => {
    st().addEma({ length: 9 }, A);
    st().addEma({ length: 21 }, A);
    st().saveEmaTemplate("Scalp");
    st().addIndicator(A, "rsi");
    st().saveIndicatorTemplate("Full", A);
    useAppStore.setState({ emaProfile: { ...st().emaProfile, emas: [] }, indicators: {} });
    const scalp = st().indicatorTemplates.find((t) => t.name === "Scalp")!;
    st().applyIndicatorTemplate(scalp.id, B);
    expect(lengths()).toEqual([9, 21]);
    expect(st().indicators[B]).toBeUndefined();
    useAppStore.setState({ emaProfile: { ...st().emaProfile, emas: [] } });
    const full = st().indicatorTemplates.find((t) => t.name === "Full")!;
    // Saved within the same millisecond: ids must still differ (this used to apply the wrong template).
    expect(full.id).not.toBe(scalp.id);
    st().applyIndicatorTemplate(full.id, B);
    expect(lengths()).toEqual([9, 21]);
    expect(st().indicators[B].map((c) => c.indicatorId)).toEqual(["rsi"]);
  });

  it("Remove all indicators clears the chart's indicators and the global EMAs (undoable)", () => {
    st().addEma({ length: 20 }, A);
    st().addIndicator(A, "macd");
    st().clearIndicators(A);
    expect(chartConfigs(st(), A)).toEqual([]);
    expect(chartConfigs(st(), B)).toEqual([]);
    st().undoDrawings(A);
    expect(chartConfigs(st(), A).map((c) => c.indicatorId)).toEqual(["ema", "macd"]);
  });
});
