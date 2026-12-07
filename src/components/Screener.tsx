"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { instrumentsFor } from "@/lib/market/instruments";
import type { AssetClass } from "@/lib/market/types";
import {
  buildSnapshot,
  emptyTemplate,
  matchesTemplate,
  SCREEN_FIELDS,
  type ScreenCondition,
  type ScreenOperator,
  type ScreenPresetCondition,
  type ScreenTemplate,
  type Snapshot,
} from "@/lib/screener";
import { fetchCandles } from "@/lib/client/api";
import { useAppStore } from "@/store/useAppStore";
import { TIMEFRAMES } from "@/lib/market/timeframes";
import { toast } from "@/components/toast";
import { Btn, EmptyState, NumberInput, Select } from "@/components/ui";
import { Icon } from "@/components/icons";

const PRESETS: Array<{ kind: ScreenPresetCondition["kind"]; label: string }> = [
  { kind: "ema9_above_20", label: "EMA 9 > EMA 20" },
  { kind: "ema20_above_50", label: "EMA 20 > EMA 50" },
  { kind: "ema50_above_200", label: "EMA 50 > EMA 200" },
  { kind: "price_above_ema200", label: "Price > EMA 200" },
  { kind: "price_below_ema200", label: "Price < EMA 200" },
  { kind: "stack_bullish", label: "9 > 20 > 50 (bullish stack)" },
  { kind: "stack_bearish", label: "9 < 20 < 50 (bearish stack)" },
];

export function Screener() {
  const settings = useAppStore((s) => s.settings);
  const screens = useAppStore((s) => s.screens);
  const saveScreen = useAppStore((s) => s.saveScreen);
  const deleteScreen = useAppStore((s) => s.deleteScreen);
  const setSlot = useAppStore((s) => s.setSlot);
  const activeSlot = useAppStore((s) => s.activeSlot);
  const router = useRouter();

  const [assetClass, setAssetClass] = useState<AssetClass>("crypto");
  const [timeframe, setTimeframe] = useState("1h");
  const [logic, setLogic] = useState<"AND" | "OR">("AND");
  const [presets, setPresets] = useState<ScreenPresetCondition[]>([]);
  const [conditions, setConditions] = useState<ScreenCondition[]>([]);
  const [rows, setRows] = useState<Snapshot[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [note, setNote] = useState<string | null>(null);

  const togglePreset = (kind: ScreenPresetCondition["kind"]) => {
    setPresets((prev) =>
      prev.some((p) => p.kind === kind)
        ? prev.filter((p) => p.kind !== kind)
        : [...prev, { id: kind, kind, enabled: true }],
    );
  };

  const run = async () => {
    setRunning(true);
    setProgress(0);
    setRows([]);
    setNote(null);
    const instruments = instrumentsFor(assetClass);
    const snapshots: Snapshot[] = [];
    let failures = 0;
    let notConfigured = 0;
    // Bounded concurrency keeps provider rate limits happy.
    for (let i = 0; i < instruments.length; i += 4) {
      const batch = instruments.slice(i, i + 4);
      const results = await Promise.all(
        batch.map(async (inst) => {
          try {
            const series = await fetchCandles({
              instrumentId: inst.id,
              timeframe,
              limit: 260,
              mode: settings.dataMode,
              priority: "low",
            });
            if (series.status === "not_configured" || series.status === "unavailable") {
              notConfigured++;
              return null;
            }
            if (series.candles.length < 30) {
              failures++;
              return null;
            }
            const first = series.candles[0].c;
            const last = series.candles[series.candles.length - 1].c;
            const changePct = first > 0 ? ((last - first) / first) * 100 : 0;
            return buildSnapshot(inst, series.candles, changePct);
          } catch {
            failures++;
            return null;
          }
        }),
      );
      snapshots.push(...results.filter((r): r is Snapshot => r !== null));
      setProgress(Math.min(100, Math.round(((i + batch.length) / instruments.length) * 100)));
    }

    const template: ScreenTemplate = {
      id: "adhoc",
      name: "Ad hoc",
      assetClass,
      logic,
      conditions,
      presets,
      createdAt: 0,
    };
    const matched = snapshots.filter((s) => matchesTemplate(s, template));
    setRows(matched);
    setRunning(false);
    if (notConfigured) {
      setNote(
        `${notConfigured} instrument(s) skipped because no provider is configured for them. Add credentials in .env or switch to DEMO mode.`,
      );
    } else if (failures) {
      setNote(`${failures} instrument(s) could not be scored (provider error or too few candles).`);
    }
    toast("Screen complete", `${matched.length} match of ${snapshots.length} scored instruments`, "info");
  };

  const save = () => {
    const name = window.prompt("Save screen as", `EMA stack ${assetClass}`);
    if (!name) return;
    const t = emptyTemplate(assetClass, name);
    t.logic = logic;
    t.conditions = conditions;
    t.presets = presets;
    saveScreen(t);
    toast("Screen saved", name, "up");
  };

  const load = (t: ScreenTemplate) => {
    setAssetClass(t.assetClass === "all" ? "crypto" : t.assetClass);
    setLogic(t.logic);
    setConditions(t.conditions);
    setPresets(t.presets);
  };

  return (
    <div className="grid gap-3 lg:grid-cols-[320px_1fr]">
      <div className="space-y-2 rounded-md border border-[var(--border)] p-3">
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
            Market
            <Select
              value={assetClass}
              onChange={(v) => setAssetClass(v)}
              options={[
                { value: "forex", label: "Forex" },
                { value: "crypto", label: "Crypto" },
                { value: "commodity", label: "Commodities" },
              ]}
            />
          </label>
          <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
            Timeframe
            <Select
              value={timeframe}
              onChange={setTimeframe}
              options={TIMEFRAMES.filter((t) => t.seconds >= 60).map((t) => ({ value: t.id, label: t.label }))}
            />
          </label>
          <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
            Match
            <Select
              value={logic}
              onChange={(v) => setLogic(v)}
              options={[
                { value: "AND", label: "All filters" },
                { value: "OR", label: "Any filter" },
              ]}
            />
          </label>
        </div>

        <div>
          <h4 className="mb-1 text-[10px] uppercase tracking-wider text-[var(--text-muted)]">EMA / trend presets</h4>
          <div className="flex flex-wrap gap-1">
            {PRESETS.map((p) => (
              <button
                key={p.kind}
                className={`btn ${presets.some((x) => x.kind === p.kind) ? "btn-active" : ""}`}
                onClick={() => togglePreset(p.kind)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <h4 className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Numeric filters</h4>
            <button
              className="btn px-1.5 py-0.5 text-[10px]"
              onClick={() =>
                setConditions([
                  ...conditions,
                  { id: `c${Date.now()}`, field: "rsi14", op: "gt", value: 50 },
                ])
              }
            >
              <Icon name="plus" size={10} /> Add
            </button>
          </div>
          {conditions.map((c) => (
            <div key={c.id} className="mb-1 grid grid-cols-[1fr_auto_auto_auto] gap-1">
              <select
                className="input px-1 py-0.5 text-[10px]"
                value={c.field}
                onChange={(e) =>
                  setConditions(conditions.map((x) => (x.id === c.id ? { ...x, field: e.target.value as ScreenCondition["field"] } : x)))
                }
                aria-label="Field"
              >
                {SCREEN_FIELDS.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </select>
              <select
                className="input w-[52px] px-1 py-0.5 text-[10px]"
                value={c.op}
                onChange={(e) =>
                  setConditions(conditions.map((x) => (x.id === c.id ? { ...x, op: e.target.value as ScreenOperator } : x)))
                }
                aria-label="Operator"
              >
                <option value="gt">&gt;</option>
                <option value="lt">&lt;</option>
                <option value="gte">≥</option>
                <option value="lte">≤</option>
                <option value="between">between</option>
              </select>
              <NumberInput
                className="w-[58px] px-1 py-0.5"
                value={c.value}
                onChange={(v) => setConditions(conditions.map((x) => (x.id === c.id ? { ...x, value: v } : x)))}
              />
              <button
                className="tool-grid-btn h-6 w-6"
                onClick={() => setConditions(conditions.filter((x) => x.id !== c.id))}
                aria-label="Remove filter"
              >
                <Icon name="x" size={10} />
              </button>
            </div>
          ))}
        </div>

        <div className="flex gap-1">
          <Btn variant="primary" className="flex-1" onClick={run} disabled={running}>
            <Icon name="play" size={12} /> {running ? `${progress}%` : "Run screen"}
          </Btn>
          <Btn onClick={save}>Save</Btn>
        </div>
        <p className="text-[10px] leading-relaxed text-[var(--text-muted)]">
          Screens run against real candle data from the configured providers. Indicators are computed per instrument on
          the selected timeframe; nothing is estimated.
        </p>
        {screens.length ? (
          <div className="border-t border-[var(--border)] pt-2">
            <h4 className="mb-1 text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Saved screens</h4>
            {screens.map((s) => (
              <div key={s.id} className="flex items-center justify-between text-[11px]">
                <button className="truncate hover:underline" onClick={() => load(s)}>
                  {s.name} · {s.assetClass}
                </button>
                <button className="tool-grid-btn h-5 w-5" onClick={() => deleteScreen(s.id)} aria-label="Delete screen">
                  <Icon name="x" size={10} />
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      <div className="min-w-0 rounded-md border border-[var(--border)]">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-3 py-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Results ({rows.length})
          </h3>
          <span className="text-[10px] text-[var(--text-muted)]">
            {assetClass} · {timeframe} · {settings.dataMode}
          </span>
        </div>
        {rows.length === 0 ? (
          <EmptyState
            title={running ? "Screening…" : "No results yet"}
            hint={note ?? "Pick presets or numeric filters, then run the screen. Forex/commodities need provider credentials or DEMO mode."}
          />
        ) : (
          <div className="overflow-auto">
            <table className="grid-table">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th className="text-right">Price</th>
                  <th className="text-right">Chg%</th>
                  <th className="text-right">RSI</th>
                  <th className="text-right">MACD H</th>
                  <th className="text-right">EMA9</th>
                  <th className="text-right">EMA20</th>
                  <th className="text-right">EMA50</th>
                  <th className="text-right">EMA200</th>
                  <th className="text-right">ATR%</th>
                  <th className="text-right">RelVol</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.instrumentId}>
                    <td>
                      <div className="font-medium">{r.symbol}</div>
                      <div className="text-[9px] text-[var(--text-muted)]">{r.exchange ?? r.assetClass}</div>
                    </td>
                    <td className="num text-right">{r.price.toFixed(4)}</td>
                    <td className="num text-right" style={{ color: r.changePct >= 0 ? "var(--up)" : "var(--down)" }}>
                      {r.changePct >= 0 ? "+" : ""}
                      {r.changePct.toFixed(2)}%
                    </td>
                    <td className="num text-right">{r.rsi14?.toFixed(1) ?? "—"}</td>
                    <td className="num text-right" style={{ color: (r.macdHist ?? 0) >= 0 ? "var(--up)" : "var(--down)" }}>
                      {r.macdHist?.toFixed(4) ?? "—"}
                    </td>
                    <td className="num text-right text-[10px]">{r.ema9?.toFixed(4) ?? "—"}</td>
                    <td className="num text-right text-[10px]">{r.ema20?.toFixed(4) ?? "—"}</td>
                    <td className="num text-right text-[10px]">{r.ema50?.toFixed(4) ?? "—"}</td>
                    <td className="num text-right text-[10px]">{r.ema200?.toFixed(4) ?? "—"}</td>
                    <td className="num text-right">{r.atrPct?.toFixed(2) ?? "—"}</td>
                    <td className="num text-right">{r.relativeVolume?.toFixed(2) ?? "—"}</td>
                    <td>
                      <button
                        className="btn px-1.5 py-0.5 text-[10px]"
                        onClick={() => {
                          setSlot(activeSlot, { instrumentId: r.instrumentId, timeframe });
                          router.push("/");
                        }}
                      >
                        Chart
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {note && rows.length ? <p className="px-3 py-2 text-[10px] text-[var(--warn)]">{note}</p> : null}
      </div>
    </div>
  );
}