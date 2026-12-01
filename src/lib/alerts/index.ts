import type { Candle, Quote } from "@/lib/market/types";
import { getIndicator } from "@/lib/indicators";
import type { Comparator, Condition, ConditionGroup } from "@/lib/backtest/types";

export type AlertChannel = "in_app" | "browser" | "webhook" | "email";

export interface Alert {
  id: string;
  name: string;
  instrumentId: string;
  symbol: string;
  timeframe: string;
  root: ConditionGroup;
  channels: AlertChannel[];
  enabled: boolean;
  createdAt: number;
  lastTriggeredAt: number | null;
  triggerCount: number;
  cooldownMs: number;
  expiresAt: number | null;
  webhookUrl?: string;
  /** Last evaluation snapshot for the UI. */
  lastState?: "idle" | "triggered" | "error";
  lastMessage?: string;
}

export interface AlertEvent {
  id: string;
  alertId: string;
  alertName: string;
  instrumentId: string;
  symbol: string;
  message: string;
  price: number;
  ts: number;
  delivered: AlertChannel[];
}

export interface AlertContext {
  candles: Candle[];
  quote?: Quote | null;
}

function operandValue(
  operand: Condition["left"],
  candles: Candle[],
  i: number,
  quote?: Quote | null,
): number {
  switch (operand.kind) {
    case "price": {
      if (operand.field === "close" && i === candles.length - 1 && quote && Number.isFinite(quote.price)) {
        return quote.price;
      }
      const c = candles[i];
      if (!c) return NaN;
      return operand.field === "close" ? c.c : operand.field === "open" ? c.o : operand.field === "high" ? c.h : c.l;
    }
    case "constant":
      return operand.value;
    case "indicator": {
      const def = getIndicator(operand.indicator);
      if (!def) return NaN;
      const result = def.compute(candles, operand.params);
      const key = operand.plot ?? def.plots[0]?.key;
      const series = key ? result.plots[key] : undefined;
      if (!series) return result.levels?.[0]?.price ?? NaN;
      const v = series[i];
      return v === null || v === undefined ? NaN : v;
    }
  }
}

function compare(l: number, r: number, op: Comparator, lp = NaN, rp = NaN): boolean {
  if (!Number.isFinite(l) || !Number.isFinite(r)) return false;
  switch (op) {
    case "greater_than":
      return l > r;
    case "less_than":
      return l < r;
    // A cross needs the previous bar on the other side (same semantics as the backtester).
    case "crosses_above":
      return Number.isFinite(lp) && Number.isFinite(rp) && lp <= rp && l > r;
    case "crosses_below":
      return Number.isFinite(lp) && Number.isFinite(rp) && lp >= rp && l < r;
  }
}

export function describeCondition(c: Condition): string {
  const describe = (o: Condition["left"]): string => {
    if (o.kind === "constant") return String(o.value);
    if (o.kind === "price") return `price(${o.field})`;
    const len = o.params.length ?? o.params.fast ?? "";
    return `${o.indicator.toUpperCase()}${len !== "" ? `(${len})` : ""}${o.plot && o.plot !== "ma" ? `.${o.plot}` : ""}`;
  };
  const opLabel: Record<Comparator, string> = {
    crosses_above: "crosses above",
    crosses_below: "crosses below",
    greater_than: ">",
    less_than: "<",
  };
  return `${describe(c.left)} ${opLabel[c.op]} ${describe(c.right)}`;
}

export function describeGroup(group: ConditionGroup): string {
  const parts: string[] = [];
  for (const item of group.items) {
    if ("items" in item) parts.push(`(${describeGroup(item)})`);
    else parts.push(describeCondition(item as Condition));
  }
  return parts.join(` ${group.logic} `) || "no conditions";
}

function evalNode(
  node: ConditionGroup | Condition,
  candles: Candle[],
  i: number,
  quote?: Quote | null,
): boolean {
  if ("items" in node) {
    if (!node.items.length) return false;
    const results = node.items.map((n) => evalNode(n, candles, i, quote));
    return node.logic === "AND" ? results.every(Boolean) : results.some(Boolean);
  }
  const crossing = node.op === "crosses_above" || node.op === "crosses_below";
  return compare(
    operandValue(node.left, candles, i, quote),
    operandValue(node.right, candles, i, quote),
    node.op,
    crossing ? operandValue(node.left, candles, i - 1, quote) : NaN,
    crossing ? operandValue(node.right, candles, i - 1, quote) : NaN,
  );
}

/** Evaluates the current (latest) state of an alert. Crossover comparisons use the previous bar. */
export function evaluateAlert(alert: Alert, context: AlertContext): { triggered: boolean; message: string } {
  const { candles, quote } = context;
  if (candles.length < 3) return { triggered: false, message: "Not enough candles to evaluate" };
  const i = candles.length - 1;
  const triggered = evalNode(alert.root, candles, i, quote);
  const price = quote?.price ?? candles[i].c;
  return {
    triggered,
    message: `${alert.symbol} ${price}: ${describeGroup(alert.root)}`,
  };
}

export function shouldFire(alert: Alert, now = Date.now()): boolean {
  if (!alert.enabled) return false;
  if (alert.expiresAt && now > alert.expiresAt) return false;
  if (alert.lastTriggeredAt && now - alert.lastTriggeredAt < alert.cooldownMs) return false;
  return true;
}