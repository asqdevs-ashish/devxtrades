import type { Candle } from "@/lib/market/types";

export type Comparator = "crosses_above" | "crosses_below" | "greater_than" | "less_than";

export type Operand =
  | { kind: "price"; field: "close" | "open" | "high" | "low" }
  | { kind: "constant"; value: number }
  | {
      kind: "indicator";
      indicator: string;
      params: Record<string, number | string>;
      plot?: string;
    };

export interface Condition {
  id: string;
  left: Operand;
  op: Comparator;
  right: Operand;
}

export interface ConditionGroup {
  id: string;
  logic: "AND" | "OR";
  items: Array<Condition | ConditionGroup>;
}

export type PositionSizing =
  | { mode: "risk_percent"; riskPercent: number }
  | { mode: "fixed_qty"; qty: number }
  | { mode: "equity_percent"; percent: number };

export interface ExecutionCosts {
  feePercent: number;
  slippagePercent: number;
  /** Absolute price spread (full spread, half applied per side). */
  spread: number;
  leverage: number;
}

export interface StrategyConfig {
  name: string;
  longEntry: ConditionGroup;
  longExit?: ConditionGroup;
  shortEntry?: ConditionGroup;
  shortExit?: ConditionGroup;
  stopLossPercent: number;
  takeProfitPercent: number;
  trailingStopPercent: number;
  allowLong: boolean;
  allowShort: boolean;
  sizing: PositionSizing;
  costs: ExecutionCosts;
  initialCapital: number;
  /** Bars between entries when flat, to avoid over-trading the same signal. */
  cooldownBars: number;
}

export interface BacktestTrade {
  id: string;
  direction: "long" | "short";
  entryTime: number;
  entryPrice: number;
  exitTime: number;
  exitPrice: number;
  qty: number;
  grossPnl: number;
  fees: number;
  netPnl: number;
  barsHeld: number;
  exitReason: "stop" | "target" | "trailing" | "signal" | "end_of_data";
  returnPct: number;
}

export interface EquityPoint {
  t: number;
  equity: number;
}

export interface BacktestMetrics {
  totalTrades: number;
  wins: number;
  losses: number;
  winRate: number;
  grossProfit: number;
  grossLoss: number;
  netProfit: number;
  profitFactor: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  sharpe: number;
  sortino: number;
  expectancy: number;
  averageTrade: number;
  averageWin: number;
  averageLoss: number;
  longTrades: number;
  shortTrades: number;
  longNetProfit: number;
  shortNetProfit: number;
  finalEquity: number;
  returnPct: number;
}

export interface BacktestResult {
  config: StrategyConfig;
  instrumentId: string;
  timeframe: string;
  trades: BacktestTrade[];
  equity: EquityPoint[];
  metrics: BacktestMetrics;
  candles: number;
  from: number;
  to: number;
  warnings: string[];
}

export interface BacktestInput {
  candles: Candle[];
  config: StrategyConfig;
  instrumentId: string;
  timeframe: string;
  /** Explicit helper for charts derived from non-executable data (Renko, Heikin Ashi…). */
  syntheticSeries?: boolean;
}