import type { Candle } from "@/lib/market/types";
import { getIndicator } from "@/lib/indicators";
import { lastValue, type Series } from "@/lib/indicators/math";
import type {
  BacktestInput,
  BacktestMetrics,
  BacktestResult,
  BacktestTrade,
  Comparator,
  Condition,
  ConditionGroup,
  EquityPoint,
  Operand,
  StrategyConfig,
} from "./types";

export * from "./types";

/** Resolves an operand to a full series aligned with the candle array. */
function seriesFor(operand: Operand, candles: Candle[]): number[] {
  switch (operand.kind) {
    case "price":
      return candles.map((c) =>
        operand.field === "close" ? c.c : operand.field === "open" ? c.o : operand.field === "high" ? c.h : c.l,
      );
    case "constant":
      return candles.map(() => operand.value);
    case "indicator": {
      const def = getIndicator(operand.indicator);
      if (!def) return candles.map(() => NaN);
      const result = def.compute(candles, operand.params as Record<string, number | string>);
      const plotKey = operand.plot ?? def.plots[0]?.key ?? Object.keys(result.plots)[0];
      const series: Series = plotKey ? (result.plots[plotKey] ?? []) : [];
      if (!series || !series.length) {
        const level = result.levels?.[0];
        return candles.map(() => level?.price ?? NaN);
      }
      return series.map((v) => (v === null || v === undefined ? NaN : v));
    }
  }
}

function compareAt(left: number[], right: number[], i: number, op: Comparator): boolean {
  const l = left[i];
  const r = right[i];
  if (!Number.isFinite(l) || !Number.isFinite(r)) return false;
  switch (op) {
    case "greater_than":
      return l > r;
    case "less_than":
      return l < r;
    case "crosses_above": {
      const lp = left[i - 1];
      const rp = right[i - 1];
      if (!Number.isFinite(lp) || !Number.isFinite(rp)) return false;
      return lp <= rp && l > r;
    }
    case "crosses_below": {
      const lp = left[i - 1];
      const rp = right[i - 1];
      if (!Number.isFinite(lp) || !Number.isFinite(rp)) return false;
      return lp >= rp && l < r;
    }
  }
}

interface CompiledCondition {
  left: number[];
  right: number[];
  op: Comparator;
}

function compileGroup(
  group: ConditionGroup,
  candles: Candle[],
  cache: Map<string, number[]>,
): { logic: "AND" | "OR"; conditions: CompiledCondition[]; groups: Array<{ logic: "AND" | "OR"; conditions: CompiledCondition[] }> } {
  const get = (operand: Operand): number[] => {
    const key = JSON.stringify(operand);
    const hit = cache.get(key);
    if (hit) return hit;
    const series = seriesFor(operand, candles);
    cache.set(key, series);
    return series;
  };
  const conditions: CompiledCondition[] = [];
  const nested: Array<{ logic: "AND" | "OR"; conditions: CompiledCondition[] }> = [];
  for (const item of group.items) {
    if ("items" in item) {
      const sub = compileGroup(item, candles, cache);
      // Flatten a single-level nested group (UI only builds one level).
      nested.push({ logic: sub.logic, conditions: [...sub.conditions, ...sub.groups.flatMap((g) => g.conditions)] });
    } else {
      const c = item as Condition;
      conditions.push({ left: get(c.left), right: get(c.right), op: c.op });
    }
  }
  return { logic: group.logic, conditions, groups: nested };
}

function evalGroup(
  compiled: ReturnType<typeof compileGroup>,
  i: number,
): boolean {
  if (!compiled.conditions.length) return false;
  const results = compiled.conditions.map((c) => compareAt(c.left, c.right, i, c.op));
  const flat = compiled.groups.length
    ? results.concat(
        compiled.groups.map((g) =>
          g.logic === "AND" ? g.conditions.every((c) => compareAt(c.left, c.right, i, c.op)) : g.conditions.some((c) => compareAt(c.left, c.right, i, c.op)),
        ),
      )
    : results;
  return compiled.logic === "AND" ? flat.every(Boolean) : flat.some(Boolean);
}

interface OpenPosition {
  direction: "long" | "short";
  entryPrice: number;
  entryIndex: number;
  entryTime: number;
  qty: number;
  stop: number | null;
  target: number | null;
  extreme: number;
  feesPaid: number;
}

function applySlippage(price: number, percent: number, side: "buy" | "sell", spread: number): number {
  const slip = (percent / 100) * price;
  return side === "buy" ? price + slip + spread / 2 : price - slip - spread / 2;
}

/**
 * Event-driven backtest.
 *
 * Rules enforced:
 *  - A signal is evaluated on candle i using ONLY data up to and including i.
 *  - The resulting order fills at the OPEN of candle i+1 (+ spread/slippage).
 *  - Stop/target are checked on the same bar as the fill and each later bar using high/low.
 *  - If a bar touches both stop and target, the stop is assumed first (conservative).
 *  - Indicator series are causal (each value uses only past/current bars).
 */
export function runBacktest(input: BacktestInput): BacktestResult {
  const { candles, config, instrumentId, timeframe } = input;
  const warnings: string[] = [];
  if (input.syntheticSeries) {
    warnings.push(
      "This chart type is a derived/synthetic series. Results are indicative only — derived prices are not directly executable.",
    );
  }
  if (candles.length < 50) warnings.push("Fewer than 50 candles — results are not statistically meaningful.");
  if (config.costs.leverage > 1) warnings.push("Leverage is applied to required margin only; losses are not capped.");

  const cache = new Map<string, number[]>();
  const longEntry = compileGroup(config.longEntry, candles, cache);
  const longExit = config.longExit ? compileGroup(config.longExit, candles, cache) : null;
  const shortEntry = config.shortEntry ? compileGroup(config.shortEntry, candles, cache) : null;
  const shortExit = config.shortExit ? compileGroup(config.shortExit, candles, cache) : null;

  let equity = config.initialCapital;
  let position: OpenPosition | null = null;
  let pending: { direction: "long" | "short"; reason: "entry" } | { direction: "long" | "short"; reason: "exit" } | null = null;
  let lastExitIndex = -Infinity;
  const trades: BacktestTrade[] = [];
  const curve: EquityPoint[] = [];
  const feeRate = config.costs.feePercent / 100;

  const positionQty = (entry: number, stop: number | null): number => {
    if (config.sizing.mode === "fixed_qty") return config.sizing.qty;
    if (config.sizing.mode === "equity_percent") {
      const notional = (equity * config.sizing.percent) / 100;
      return entry > 0 ? (notional * config.costs.leverage) / entry : 0;
    }
    if (!stop || stop === entry) return 0;
    const riskAmount = (equity * config.sizing.riskPercent) / 100;
    return riskAmount / Math.abs(entry - stop);
  };

  const closeTrade = (
    pos: OpenPosition,
    exitPrice: number,
    exitIndex: number,
    exitTime: number,
    reason: BacktestTrade["exitReason"],
  ) => {
    const gross =
      pos.direction === "long"
        ? (exitPrice - pos.entryPrice) * pos.qty
        : (pos.entryPrice - exitPrice) * pos.qty;
    const exitFee = Math.abs(exitPrice * pos.qty) * feeRate;
    const fees = pos.feesPaid + exitFee;
    const net = gross - fees;
    equity += net;
    trades.push({
      id: `t${trades.length + 1}`,
      direction: pos.direction,
      entryTime: pos.entryTime,
      entryPrice: pos.entryPrice,
      exitTime,
      exitPrice,
      qty: pos.qty,
      grossPnl: gross,
      fees,
      netPnl: net,
      barsHeld: exitIndex - pos.entryIndex,
      exitReason: reason,
      returnPct: pos.entryPrice > 0 ? ((pos.direction === "long" ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice) / pos.entryPrice) * 100 : 0,
    });
    position = null;
    lastExitIndex = exitIndex;
  };

  for (let i = 0; i < candles.length; i++) {
    const bar = candles[i];

    // 1) Execute anything queued from the previous bar at this bar's open.
    if (pending) {
      if (pending.reason === "entry" && !position) {
        const entryPrice = applySlippage(bar.o, config.costs.slippagePercent, pending.direction === "long" ? "buy" : "sell", config.costs.spread);
        const stop: number | null =
          config.stopLossPercent > 0
            ? pending.direction === "long"
              ? entryPrice * (1 - config.stopLossPercent / 100)
              : entryPrice * (1 + config.stopLossPercent / 100)
            : null;
        const target: number | null =
          config.takeProfitPercent > 0
            ? pending.direction === "long"
              ? entryPrice * (1 + config.takeProfitPercent / 100)
              : entryPrice * (1 - config.takeProfitPercent / 100)
            : null;
        const qty = positionQty(entryPrice, stop);
        if (qty > 0) {
          position = {
            direction: pending.direction,
            entryPrice,
            entryIndex: i,
            entryTime: bar.t,
            qty,
            stop,
            target,
            extreme: entryPrice,
            feesPaid: Math.abs(entryPrice * qty) * feeRate,
          };
        }
      } else if (pending.reason === "exit" && position) {
        const exitPrice = applySlippage(bar.o, config.costs.slippagePercent, position.direction === "long" ? "sell" : "buy", config.costs.spread);
        closeTrade(position, exitPrice, i, bar.t, "signal");
      }
      pending = null;
    }

    // 2) Manage an open position against this bar's range (no future data used).
    if (position) {
      if (position.direction === "long") position.extreme = Math.max(position.extreme, bar.h);
      else position.extreme = Math.min(position.extreme, bar.l);

      if (config.trailingStopPercent > 0) {
        if (position.direction === "long") {
          const trail = position.extreme * (1 - config.trailingStopPercent / 100);
          if (position.stop === null || trail > position.stop) position.stop = trail;
        } else {
          const trail = position.extreme * (1 + config.trailingStopPercent / 100);
          if (position.stop === null || trail < position.stop) position.stop = trail;
        }
      }

      const hitStop =
        position.stop !== null && (position.direction === "long" ? bar.l <= position.stop : bar.h >= position.stop);
      const hitTarget =
        position.target !== null && (position.direction === "long" ? bar.h >= position.target : bar.l <= position.target);

      if (hitStop) {
        const stopPrice = position.stop as number;
        closeTrade(position, stopPrice, i, bar.t, config.trailingStopPercent > 0 ? "trailing" : "stop");
      } else if (hitTarget) {
        closeTrade(position, position.target as number, i, bar.t, "target");
      } else {
        const exitSignal =
          position.direction === "long"
            ? longExit
              ? evalGroup(longExit, i)
              : false
            : shortExit
              ? evalGroup(shortExit, i)
              : false;
        if (exitSignal) pending = { direction: position.direction, reason: "exit" };
      }
    }

    // 3) Look for a new entry signal on THIS closed bar.
    if (!position && !pending && i - lastExitIndex > config.cooldownBars) {
      const goLong = config.allowLong && evalGroup(longEntry, i);
      const goShort = config.allowShort && shortEntry ? evalGroup(shortEntry, i) : false;
      if (goLong && (!goShort || true)) pending = { direction: "long", reason: "entry" };
      else if (goShort) pending = { direction: "short", reason: "entry" };
    }

    curve.push({ t: bar.t, equity });
  }

  // Close any open position at the last close for reporting.
  if (position && candles.length) {
    const last = candles[candles.length - 1];
    closeTrade(position, last.c, candles.length - 1, last.t, "end_of_data");
    if (curve.length) curve[curve.length - 1] = { t: last.t, equity };
  }

  const metrics = computeMetrics(trades, curve, config.initialCapital);
  return {
    config,
    instrumentId,
    timeframe,
    trades,
    equity: curve,
    metrics,
    candles: candles.length,
    from: candles[0]?.t ?? 0,
    to: candles[candles.length - 1]?.t ?? 0,
    warnings,
  };
}

export function computeMetrics(trades: BacktestTrade[], equity: EquityPoint[], initialCapital: number): BacktestMetrics {
  const wins = trades.filter((t) => t.netPnl > 0);
  const losses = trades.filter((t) => t.netPnl <= 0);
  const grossProfit = wins.reduce((s, t) => s + t.netPnl, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.netPnl, 0));
  const netProfit = trades.reduce((s, t) => s + t.netPnl, 0);

  let peak = initialCapital;
  let maxDd = 0;
  let maxDdPct = 0;
  for (const p of equity) {
    peak = Math.max(peak, p.equity);
    const dd = peak - p.equity;
    if (dd > maxDd) {
      maxDd = dd;
      maxDdPct = peak > 0 ? (dd / peak) * 100 : 0;
    }
  }

  const returns: number[] = [];
  for (let i = 1; i < equity.length; i++) {
    const prev = equity[i - 1].equity;
    if (prev > 0) returns.push((equity[i].equity - prev) / prev);
  }
  const mean = returns.length ? returns.reduce((s, r) => s + r, 0) / returns.length : 0;
  const variance = returns.length ? returns.reduce((s, r) => s + (r - mean) ** 2, 0) / returns.length : 0;
  const sd = Math.sqrt(variance);
  const downside = returns.filter((r) => r < 0);
  const downsideDev = downside.length ? Math.sqrt(downside.reduce((s, r) => s + r ** 2, 0) / downside.length) : 0;
  const annualFactor = Math.sqrt(252);

  return {
    totalTrades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate: trades.length ? (wins.length / trades.length) * 100 : 0,
    grossProfit,
    grossLoss,
    netProfit,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0,
    maxDrawdown: maxDd,
    maxDrawdownPct: maxDdPct,
    sharpe: sd > 0 ? (mean / sd) * annualFactor : 0,
    sortino: downsideDev > 0 ? (mean / downsideDev) * annualFactor : 0,
    expectancy: trades.length ? netProfit / trades.length : 0,
    averageTrade: trades.length ? netProfit / trades.length : 0,
    averageWin: wins.length ? grossProfit / wins.length : 0,
    averageLoss: losses.length ? grossLoss / losses.length : 0,
    longTrades: trades.filter((t) => t.direction === "long").length,
    shortTrades: trades.filter((t) => t.direction === "short").length,
    longNetProfit: trades.filter((t) => t.direction === "long").reduce((s, t) => s + t.netPnl, 0),
    shortNetProfit: trades.filter((t) => t.direction === "short").reduce((s, t) => s + t.netPnl, 0),
    finalEquity: initialCapital + netProfit,
    returnPct: initialCapital > 0 ? (netProfit / initialCapital) * 100 : 0,
  };
}

export function emptyGroup(id = "g1", logic: "AND" | "OR" = "AND"): ConditionGroup {
  return { id, logic, items: [] };
}

/** A ready-to-run example: EMA 9/20 crossover long, opposite cross exit. */
export function exampleStrategy(): StrategyConfig {
  const ema = (length: number, plot = "ma"): Operand => ({
    kind: "indicator",
    indicator: "ema",
    params: { length, source: "close" },
    plot,
  });
  return {
    name: "EMA 9 / 20 crossover",
    longEntry: {
      id: "lo",
      logic: "AND",
      items: [{ id: "c1", left: ema(9), op: "crosses_above", right: ema(20) }],
    },
    longExit: {
      id: "lx",
      logic: "AND",
      items: [{ id: "c2", left: ema(9), op: "crosses_below", right: ema(20) }],
    },
    shortEntry: {
      id: "se",
      logic: "AND",
      items: [{ id: "c3", left: ema(9), op: "crosses_below", right: ema(20) }],
    },
    shortExit: {
      id: "sx",
      logic: "AND",
      items: [{ id: "c4", left: ema(9), op: "crosses_above", right: ema(20) }],
    },
    stopLossPercent: 1.5,
    takeProfitPercent: 4,
    trailingStopPercent: 0,
    allowLong: true,
    allowShort: false,
    sizing: { mode: "risk_percent", riskPercent: 1 },
    costs: { feePercent: 0.04, slippagePercent: 0.01, spread: 0, leverage: 1 },
    initialCapital: 10_000,
    cooldownBars: 1,
  };
}

export { lastValue };