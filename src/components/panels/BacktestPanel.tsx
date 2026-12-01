"use client";

import { useMemo, useState } from "react";
import { runBacktest, type BacktestResult } from "@/lib/backtest";
import type { Comparator, Condition, ConditionGroup, Operand, StrategyConfig } from "@/lib/backtest/types";
import { fetchCandles } from "@/lib/client/api";
import { getInstrument } from "@/lib/market/instruments";
import { SYNTHETIC_TYPES, type ChartType } from "@/lib/chart/types";
import { useAppStore } from "@/store/useAppStore";
import { toast } from "@/components/toast";
import { Btn, EmptyState, NumberInput, Select, Toggle } from "@/components/ui";
import { Icon } from "@/components/icons";
import { downloadCsv } from "@/lib/client/csv";

const INDICATOR_CHOICES = [
  { value: "ema", label: "EMA" },
  { value: "sma", label: "SMA" },
  { value: "rsi", label: "RSI" },
  { value: "macd", label: "MACD line" },
  { value: "supertrend", label: "Supertrend" },
  { value: "bollinger", label: "Bollinger upper" },
  { value: "atr", label: "ATR" },
] as const;

type OpKind = "price" | "constant" | "ema" | "sma" | "rsi" | "macd" | "supertrend" | "bollinger" | "atr";

function operandFor(kind: OpKind, length: number, constant: number): Operand {
  switch (kind) {
    case "price":
      return { kind: "price", field: "close" };
    case "constant":
      return { kind: "constant", value: constant };
    case "macd":
      return { kind: "indicator", indicator: "macd", params: { fast: 12, slow: 26, signal: 9 }, plot: "macd" };
    case "supertrend":
      return { kind: "indicator", indicator: "supertrend", params: { length: 10, mult: 3 }, plot: "supertrend" };
    case "bollinger":
      return { kind: "indicator", indicator: "bollinger", params: { length, mult: 2 }, plot: "upper" };
    case "atr":
      return { kind: "indicator", indicator: "atr", params: { length }, plot: "atr" };
    case "rsi":
      return { kind: "indicator", indicator: "rsi", params: { length }, plot: "rsi" };
    case "sma":
      return { kind: "indicator", indicator: "sma", params: { length, source: "close" }, plot: "ma" };
    case "ema":
    default:
      return { kind: "indicator", indicator: "ema", params: { length, source: "close" }, plot: "ma" };
  }
}

interface Row {
  id: string;
  kind: OpKind;
  length: number;
  constant: number;
  op: Comparator;
  rightKind: OpKind;
  rightLength: number;
  rightConstant: number;
}

const row = (id: string): Row => ({
  id,
  kind: "ema",
  length: 9,
  constant: 0,
  op: "crosses_above",
  rightKind: "ema",
  rightLength: 20,
  rightConstant: 0,
});

function toGroup(rows: Row[], logic: "AND" | "OR", id: string): ConditionGroup {
  const items: Condition[] = rows.map((r) => ({
    id: r.id,
    left: operandFor(r.kind, r.length, r.constant),
    op: r.op,
    right: operandFor(r.rightKind, r.rightLength, r.rightConstant),
  }));
  return { id, logic, items };
}

export function BacktestPanel({
  instrumentId,
  timeframe,
  chartType,
}: {
  instrumentId: string;
  timeframe: string;
  chartType: ChartType;
}) {
  const settings = useAppStore((s) => s.settings);
  const strategies = useAppStore((s) => s.strategies);
  const saveStrategy = useAppStore((s) => s.saveStrategy);
  const instrument = getInstrument(instrumentId);

  const [name, setName] = useState(strategies[0]?.name ?? "EMA crossover");
  const [longRows, setLongRows] = useState<Row[]>([row("l1")]);
  const [longExitRows, setLongExitRows] = useState<Row[]>([
    { ...row("x1"), op: "crosses_below" },
  ]);
  const [logic, setLogic] = useState<"AND" | "OR">("AND");
  const [stopPct, setStopPct] = useState(1.5);
  const [takePct, setTakePct] = useState(4);
  const [trailPct, setTrailPct] = useState(0);
  const [allowShort, setAllowShort] = useState(false);
  const [capital, setCapital] = useState(settings.accountBalance);
  const [riskPct, setRiskPct] = useState(settings.riskPercent);
  const [feePct, setFeePct] = useState(settings.feePercent);
  const [slippagePct, setSlippagePct] = useState(settings.slippagePercent);
  const [leverage, setLeverage] = useState(1);
  const [cooldown, setCooldown] = useState(1);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [running, setRunning] = useState(false);

  const config = useMemo<StrategyConfig>(
    () => ({
      name,
      longEntry: toGroup(longRows, logic, "long"),
      longExit: toGroup(longExitRows, logic, "longExit"),
      shortEntry: allowShort ? toGroup(longRows.map((r) => ({ ...r })), logic, "short") : undefined,
      shortExit: allowShort ? toGroup(longExitRows.map((r) => ({ ...r })), logic, "shortExit") : undefined,
      stopLossPercent: stopPct,
      takeProfitPercent: takePct,
      trailingStopPercent: trailPct,
      allowLong: true,
      allowShort,
      sizing: { mode: "risk_percent", riskPercent: riskPct },
      costs: { feePercent: feePct, slippagePercent: slippagePct, spread: 0, leverage },
      initialCapital: capital,
      cooldownBars: cooldown,
    }),
    [name, longRows, longExitRows, logic, stopPct, takePct, trailPct, allowShort, riskPct, feePct, slippagePct, leverage, capital, cooldown],
  );

  const run = async () => {
    setRunning(true);
    try {
      const series = await fetchCandles({
        instrumentId,
        timeframe,
        limit: 1000,
        mode: settings.dataMode,
      });
      if (!series.candles.length) {
        toast("No candles", series.note ?? "The provider returned no data for this timeframe.", "warn");
        return;
      }
      const res = runBacktest({
        candles: series.candles,
        config,
        instrumentId,
        timeframe,
        syntheticSeries: SYNTHETIC_TYPES.includes(chartType) || series.status === "demo",
      });
      setResult(res);
      toast(
        "Backtest complete",
        `${res.metrics.totalTrades} trades · net ${res.metrics.netProfit.toFixed(2)} · PF ${Number.isFinite(res.metrics.profitFactor) ? res.metrics.profitFactor.toFixed(2) : "∞"}`,
        "info",
      );
    } catch (err) {
      toast("Backtest failed", err instanceof Error ? err.message : "Unknown error", "warn");
    } finally {
      setRunning(false);
    }
  };

  const equityPath = useMemo(() => {
    if (!result || result.equity.length < 2) return "";
    const values = result.equity.map((p) => p.equity);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    return values
      .map((v, i) => `${(i / (values.length - 1)) * 100},${100 - ((v - min) / span) * 100}`)
      .join(" ");
  }, [result]);

  return (
    <div className="grid min-h-0 gap-3 lg:grid-cols-[1fr_1.15fr]">
      <div className="scroll-area max-h-[64vh] space-y-2">
        <div className="rounded-md border border-[var(--border)] p-3">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Strategy builder
            </h3>
            <span className="text-[10px] text-[var(--text-muted)]">
              {instrument?.symbol} · {timeframe}
            </span>
          </div>
          <label className="mb-2 flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
            Name
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </label>

          <ConditionEditor label="Enter long when" rows={longRows} setRows={setLongRows} logic={logic} setLogic={setLogic} />
          <div className="mt-2">
            <ConditionEditor label="Exit long when" rows={longExitRows} setRows={setLongExitRows} logic={logic} setLogic={setLogic} />
          </div>

          <div className="mt-2 grid grid-cols-3 gap-2">
            <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
              Stop %
              <NumberInput value={stopPct} onChange={setStopPct} step={0.1} />
            </label>
            <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
              Target %
              <NumberInput value={takePct} onChange={setTakePct} step={0.1} />
            </label>
            <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
              Trailing %
              <NumberInput value={trailPct} onChange={setTrailPct} step={0.1} />
            </label>
            <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
              Capital
              <NumberInput value={capital} onChange={setCapital} step={100} />
            </label>
            <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
              Risk / trade %
              <NumberInput value={riskPct} onChange={setRiskPct} step={0.1} />
            </label>
            <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
              Leverage
              <NumberInput value={leverage} onChange={setLeverage} step={1} min={1} />
            </label>
            <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
              Fee %
              <NumberInput value={feePct} onChange={setFeePct} step={0.01} />
            </label>
            <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
              Slippage %
              <NumberInput value={slippagePct} onChange={setSlippagePct} step={0.01} />
            </label>
            <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
              Cooldown bars
              <NumberInput value={cooldown} onChange={setCooldown} step={1} min={0} />
            </label>
          </div>
          <div className="mt-2 flex items-center justify-between">
            <Toggle checked={allowShort} onChange={setAllowShort} label="Allow short side" />
          </div>
          <div className="mt-2 flex gap-2">
            <Btn variant="primary" onClick={run} disabled={running} className="flex-1">
              <Icon name="play" size={12} /> {running ? "Running…" : "Run backtest"}
            </Btn>
            <Btn
              onClick={() => {
                saveStrategy(config);
                toast("Strategy saved", config.name, "up");
              }}
            >
              Save
            </Btn>
          </div>
          <p className="mt-2 text-[10px] leading-relaxed text-[var(--text-muted)]">
            Signals are evaluated on closed bars and filled at the next bar&apos;s open with fees, slippage and spread.
            When a bar touches both stop and target, the stop is assumed first. No future candle is ever read.
          </p>
        </div>
      </div>

      <div className="scroll-area max-h-[64vh] space-y-2">
        {!result ? (
          <div className="rounded-md border border-[var(--border)]">
            <EmptyState title="No backtest yet" hint="Configure entry/exit conditions and run the test on the current instrument and timeframe." />
          </div>
        ) : (
          <>
            {result.warnings.length ? (
              <div className="rounded-md border border-[var(--warn)]/50 bg-[color-mix(in_srgb,var(--warn)_8%,transparent)] px-3 py-2 text-[10px] text-[var(--warn)]">
                {result.warnings.map((w) => (
                  <p key={w}>{w}</p>
                ))}
              </div>
            ) : null}
            <div className="grid grid-cols-3 gap-2">
              <Metric label="Net profit" value={result.metrics.netProfit.toFixed(2)} tone={result.metrics.netProfit} />
              <Metric label="Trades" value={String(result.metrics.totalTrades)} />
              <Metric label="Win rate" value={`${result.metrics.winRate.toFixed(1)}%`} />
              <Metric label="Profit factor" value={Number.isFinite(result.metrics.profitFactor) ? result.metrics.profitFactor.toFixed(2) : "∞"} />
              <Metric label="Max DD" value={`${result.metrics.maxDrawdownPct.toFixed(2)}%`} tone={-1} />
              <Metric label="Sharpe" value={result.metrics.sharpe.toFixed(2)} />
              <Metric label="Sortino" value={result.metrics.sortino.toFixed(2)} />
              <Metric label="Expectancy" value={result.metrics.expectancy.toFixed(2)} />
              <Metric label="Return" value={`${result.metrics.returnPct.toFixed(2)}%`} tone={result.metrics.returnPct} />
            </div>

            <div className="flex flex-wrap gap-1.5">
              <Btn
                onClick={() =>
                  downloadCsv(`backtest-trades-${result.instrumentId.replace(/[^A-Za-z0-9]/g, "_")}-${result.timeframe}.csv`, [
                    ["id", "direction", "entry_time_utc", "entry_price", "exit_time_utc", "exit_price", "qty", "gross_pnl", "fees", "net_pnl", "return_pct", "bars_held", "exit_reason"],
                    ...result.trades.map((t) => [
                      t.id,
                      t.direction,
                      new Date(t.entryTime).toISOString(),
                      t.entryPrice,
                      new Date(t.exitTime).toISOString(),
                      t.exitPrice,
                      t.qty,
                      t.grossPnl,
                      t.fees,
                      t.netPnl,
                      t.returnPct,
                      t.barsHeld,
                      t.exitReason,
                    ]),
                  ])
                }
              >
                <Icon name="download" size={12} /> Trades CSV
              </Btn>
              <Btn
                onClick={() =>
                  downloadCsv(`backtest-equity-${result.instrumentId.replace(/[^A-Za-z0-9]/g, "_")}-${result.timeframe}.csv`, [
                    ["time_utc", "equity"],
                    ...result.equity.map((p) => [new Date(p.t).toISOString(), p.equity]),
                  ])
                }
              >
                <Icon name="download" size={12} /> Equity CSV
              </Btn>
              <Btn
                onClick={() => {
                  useAppStore.getState().saveBacktestReport({
                    id: `bt_${Date.now()}`,
                    name: `${result.config.name} · ${result.timeframe}`,
                    instrumentId: result.instrumentId,
                    timeframe: result.timeframe,
                    createdAt: Date.now(),
                    summary: {
                      netProfit: result.metrics.netProfit,
                      trades: result.metrics.totalTrades,
                      winRate: result.metrics.winRate,
                      profitFactor: Number.isFinite(result.metrics.profitFactor) ? result.metrics.profitFactor : null,
                      maxDrawdownPct: result.metrics.maxDrawdownPct,
                      sharpe: result.metrics.sharpe,
                      sortino: result.metrics.sortino,
                    },
                  });
                  toast("Report saved", "Stored in the local database", "up");
                }}
              >
                Save report
              </Btn>
            </div>

            <div className="rounded-md border border-[var(--border)] p-2">
              <h4 className="mb-1 text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Equity curve</h4>
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-[110px] w-full">
                <polyline
                  points={equityPath}
                  fill="none"
                  stroke={result.metrics.netProfit >= 0 ? "var(--up)" : "var(--down)"}
                  strokeWidth="1.2"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
              <div className="flex justify-between text-[9px] text-[var(--text-muted)]">
                <span>{new Date(result.from).toLocaleDateString()}</span>
                <span>
                  {result.candles} bars · long {result.metrics.longTrades} / short {result.metrics.shortTrades}
                </span>
                <span>{new Date(result.to).toLocaleDateString()}</span>
              </div>
            </div>

            <div className="rounded-md border border-[var(--border)]">
              <h4 className="border-b border-[var(--border)] px-2 py-1.5 text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                Trades ({result.trades.length})
              </h4>
              <div className="scroll-area max-h-[220px]">
                <table className="grid-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Side</th>
                      <th className="text-right">Entry</th>
                      <th className="text-right">Exit</th>
                      <th className="text-right">Net</th>
                      <th>Reason</th>
                      <th className="text-right">Bars</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.trades.slice(-60).reverse().map((t, i) => (
                      <tr key={t.id}>
                        <td className="num">{result.trades.length - i}</td>
                        <td style={{ color: t.direction === "long" ? "var(--up)" : "var(--down)" }}>{t.direction}</td>
                        <td className="num text-right">{t.entryPrice.toFixed(instrument?.pricePrecision ?? 2)}</td>
                        <td className="num text-right">{t.exitPrice.toFixed(instrument?.pricePrecision ?? 2)}</td>
                        <td className="num text-right" style={{ color: t.netPnl >= 0 ? "var(--up)" : "var(--down)" }}>
                          {t.netPnl.toFixed(2)}
                        </td>
                        <td className="text-[10px] text-[var(--text-muted)]">{t.exitReason}</td>
                        <td className="num text-right">{t.barsHeld}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function ConditionEditor({
  label,
  rows,
  setRows,
  logic,
  setLogic,
}: {
  label: string;
  rows: Row[];
  setRows: (rows: Row[]) => void;
  logic: "AND" | "OR";
  setLogic: (l: "AND" | "OR") => void;
}) {
  return (
    <div className="rounded border border-[var(--border)] p-2">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">{label}</span>
        <select
          className="input w-[64px] px-1 py-0 text-[10px]"
          value={logic}
          onChange={(e) => setLogic(e.target.value as "AND" | "OR")}
          aria-label="Condition logic"
        >
          <option value="AND">AND</option>
          <option value="OR">OR</option>
        </select>
      </div>
      {rows.map((r) => (
        <div key={r.id} className="mb-1 grid grid-cols-[1fr_auto_1fr_auto_auto] items-center gap-1">
          <OperandCell
            kind={r.kind}
            length={r.length}
            constant={r.constant}
            onChange={(patch) => setRows(rows.map((x) => (x.id === r.id ? { ...x, ...patch } : x)))}
          />
          <select
            className="input w-[86px] px-1 py-0.5 text-[10px]"
            value={r.op}
            onChange={(e) => setRows(rows.map((x) => (x.id === r.id ? { ...x, op: e.target.value as Comparator } : x)))}
            aria-label="Comparator"
          >
            <option value="crosses_above">cross above</option>
            <option value="crosses_below">cross below</option>
            <option value="greater_than">is above</option>
            <option value="less_than">is below</option>
          </select>
          <OperandCell
            kind={r.rightKind}
            length={r.rightLength}
            constant={r.rightConstant}
            onChange={(patch) =>
              setRows(
                rows.map((x) =>
                  x.id === r.id
                    ? { ...x, rightKind: patch.kind ?? x.rightKind, rightLength: patch.length ?? x.rightLength, rightConstant: patch.constant ?? x.rightConstant }
                    : x,
                ),
              )
            }
          />
          <button className="tool-grid-btn h-5 w-5" onClick={() => setRows(rows.filter((x) => x.id !== r.id))} aria-label="Remove condition">
            <Icon name="x" size={10} />
          </button>
          <span />
        </div>
      ))}
      <button className="btn mt-1 w-full" onClick={() => setRows([...rows, row(`r${Date.now()}`)])}>
        <Icon name="plus" size={11} /> Add condition
      </button>
    </div>
  );
}

function OperandCell({
  kind,
  length,
  constant,
  onChange,
}: {
  kind: OpKind;
  length: number;
  constant: number;
  onChange: (patch: { kind?: OpKind; length?: number; constant?: number }) => void;
}) {
  return (
    <div className="flex min-w-0 gap-1">
      <select
        className="input min-w-0 flex-1 px-1 py-0.5 text-[10px]"
        value={kind}
        onChange={(e) => onChange({ kind: e.target.value as OpKind })}
        aria-label="Operand"
      >
        <option value="price">Price</option>
        {INDICATOR_CHOICES.map((c) => (
          <option key={c.value} value={c.value}>
            {c.label}
          </option>
        ))}
        <option value="constant">Number</option>
      </select>
      {kind !== "price" && kind !== "constant" ? (
        <input
          type="number"
          className="input num w-11 px-1 py-0.5 text-[10px]"
          value={length}
          min={1}
          onChange={(e) => onChange({ length: Number(e.target.value) || 1 })}
          aria-label="Length"
        />
      ) : null}
      {kind === "constant" ? (
        <input
          type="number"
          className="input num w-14 px-1 py-0.5 text-[10px]"
          value={constant}
          onChange={(e) => onChange({ constant: Number(e.target.value) })}
          aria-label="Value"
        />
      ) : null}
    </div>
  );
}

function Metric({ label, value, tone = 0 }: { label: string; value: string; tone?: number }) {
  return (
    <div className="rounded-md border border-[var(--border)] bg-[var(--panel-2)] px-2 py-1.5">
      <div className="text-[9px] uppercase tracking-wider text-[var(--text-muted)]">{label}</div>
      <div className="num text-[12px]" style={{ color: tone > 0 ? "var(--up)" : tone < 0 ? "var(--down)" : "var(--text)" }}>
        {value}
      </div>
    </div>
  );
}

export { Select };