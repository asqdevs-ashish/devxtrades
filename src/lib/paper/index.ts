import { netPnl } from "@/lib/risk";

export type Direction = "long" | "short";
export type OrderType = "market" | "limit" | "stop";

export interface PaperAccount {
  id: string;
  name: string;
  currency: string;
  startingBalance: number;
  balance: number;
  createdAt: number;
}

export interface PaperPosition {
  id: string;
  instrumentId: string;
  symbol: string;
  direction: Direction;
  qty: number;
  entryPrice: number;
  openedAt: number;
  stopLoss: number | null;
  takeProfit: number | null;
  feesPaid: number;
  /** Latest mark price for this position. */
  markPrice: number;
}

export interface PaperOrder {
  id: string;
  instrumentId: string;
  symbol: string;
  side: "buy" | "sell";
  type: OrderType;
  qty: number;
  price: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  status: "pending" | "filled" | "cancelled" | "rejected";
  createdAt: number;
  filledAt: number | null;
  filledPrice: number | null;
  note?: string;
}

export interface PaperTrade {
  id: string;
  instrumentId: string;
  symbol: string;
  direction: Direction;
  qty: number;
  entryPrice: number;
  exitPrice: number;
  openedAt: number;
  closedAt: number;
  grossPnl: number;
  fees: number;
  pnl: number;
  reason: "manual" | "stop" | "target";
}

export interface PaperState {
  account: PaperAccount;
  positions: PaperPosition[];
  orders: PaperOrder[];
  trades: PaperTrade[];
}

export interface CostModel {
  feePercent: number;
  slippagePercent: number;
  spread: number;
}

export const DEFAULT_COSTS: CostModel = { feePercent: 0.05, slippagePercent: 0.01, spread: 0 };

export function createPaperState(startingBalance = 10_000, currency = "USD", name = "Paper account"): PaperState {
  return {
    account: {
      id: `acc_${Date.now()}`,
      name,
      currency,
      startingBalance,
      balance: startingBalance,
      createdAt: Date.now(),
    },
    positions: [],
    orders: [],
    trades: [],
  };
}

const uid = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-3)}`;

function fillPrice(price: number, side: "buy" | "sell", costs: CostModel): number {
  const slip = (costs.slippagePercent / 100) * price;
  return side === "buy" ? price + slip + costs.spread / 2 : price - slip - costs.spread / 2;
}

export function unrealizedPnl(position: PaperPosition): number {
  return position.direction === "long"
    ? (position.markPrice - position.entryPrice) * position.qty
    : (position.entryPrice - position.markPrice) * position.qty;
}

export function accountEquity(state: PaperState): number {
  return state.account.balance + state.positions.reduce((s, p) => s + unrealizedPnl(p), 0);
}

export function placeMarketOrder(
  state: PaperState,
  input: {
    instrumentId: string;
    symbol: string;
    direction: Direction;
    qty: number;
    price: number;
    stopLoss?: number | null;
    takeProfit?: number | null;
    costs?: CostModel;
    ts?: number;
  },
): PaperState {
  const costs = input.costs ?? DEFAULT_COSTS;
  if (!(input.qty > 0) || !Number.isFinite(input.price)) return state;
  const side = input.direction === "long" ? "buy" : "sell";
  const price = fillPrice(input.price, side, costs);
  const fee = (price * input.qty * costs.feePercent) / 100;
  const position: PaperPosition = {
    id: uid("pos"),
    instrumentId: input.instrumentId,
    symbol: input.symbol,
    direction: input.direction,
    qty: input.qty,
    entryPrice: price,
    openedAt: input.ts ?? Date.now(),
    stopLoss: input.stopLoss ?? null,
    takeProfit: input.takeProfit ?? null,
    feesPaid: fee,
    markPrice: price,
  };
  const filledOrder: PaperOrder = {
    id: uid("ord"),
    instrumentId: input.instrumentId,
    symbol: input.symbol,
    side,
    type: "market",
    qty: input.qty,
    price: null,
    stopLoss: input.stopLoss ?? null,
    takeProfit: input.takeProfit ?? null,
    status: "filled",
    createdAt: input.ts ?? Date.now(),
    filledAt: input.ts ?? Date.now(),
    filledPrice: price,
  };
  return {
    ...state,
    account: { ...state.account, balance: state.account.balance - fee },
    positions: [...state.positions, position],
    orders: [filledOrder, ...state.orders].slice(0, 200),
  };
}

export function placePendingOrder(
  state: PaperState,
  input: {
    instrumentId: string;
    symbol: string;
    side: "buy" | "sell";
    type: Exclude<OrderType, "market">;
    qty: number;
    price: number;
    stopLoss?: number | null;
    takeProfit?: number | null;
    ts?: number;
  },
): PaperState {
  const order: PaperOrder = {
    id: uid("ord"),
    instrumentId: input.instrumentId,
    symbol: input.symbol,
    side: input.side,
    type: input.type,
    qty: input.qty,
    price: input.price,
    stopLoss: input.stopLoss ?? null,
    takeProfit: input.takeProfit ?? null,
    status: "pending",
    createdAt: input.ts ?? Date.now(),
    filledAt: null,
    filledPrice: null,
  };
  return { ...state, orders: [order, ...state.orders].slice(0, 200) };
}

export function cancelOrder(state: PaperState, orderId: string): PaperState {
  return {
    ...state,
    orders: state.orders.map((o) => (o.id === orderId && o.status === "pending" ? { ...o, status: "cancelled" } : o)),
  };
}

function closePosition(
  state: PaperState,
  position: PaperPosition,
  price: number,
  reason: PaperTrade["reason"],
  costs: CostModel,
  ts: number,
): PaperState {
  const side = position.direction === "long" ? "sell" : "buy";
  const exit = fillPrice(price, side, costs);
  const gross = position.direction === "long" ? (exit - position.entryPrice) * position.qty : (position.entryPrice - exit) * position.qty;
  const exitFee = (exit * position.qty * costs.feePercent) / 100;
  const fees = position.feesPaid + exitFee;
  const trade: PaperTrade = {
    id: uid("trd"),
    instrumentId: position.instrumentId,
    symbol: position.symbol,
    direction: position.direction,
    qty: position.qty,
    entryPrice: position.entryPrice,
    exitPrice: exit,
    openedAt: position.openedAt,
    closedAt: ts,
    grossPnl: gross,
    fees,
    pnl: gross - fees,
    reason,
  };
  return {
    ...state,
    account: { ...state.account, balance: state.account.balance + gross - exitFee },
    positions: state.positions.filter((p) => p.id !== position.id),
    trades: [trade, ...state.trades].slice(0, 500),
  };
}

/** Applies a new quote: fills eligible pending orders, then checks stops/targets. */
export function processTick(
  state: PaperState,
  instrumentId: string,
  price: number,
  ts = Date.now(),
  costs: CostModel = DEFAULT_COSTS,
): PaperState {
  if (!Number.isFinite(price) || price <= 0) return state;
  let next: PaperState = {
    ...state,
    positions: state.positions.map((p) =>
      p.instrumentId === instrumentId ? { ...p, markPrice: price } : p,
    ),
  };

  // 1) Pending orders
  for (const order of next.orders) {
    if (order.status !== "pending" || order.instrumentId !== instrumentId || order.price === null) continue;
    const shouldFill =
      order.type === "limit"
        ? order.side === "buy"
          ? price <= order.price
          : price >= order.price
        : order.side === "buy"
          ? price >= order.price
          : price <= order.price;
    if (!shouldFill) continue;
    const direction: Direction = order.side === "buy" ? "long" : "short";
    const filled = placeMarketOrder(
      { ...next, orders: next.orders.filter((o) => o.id !== order.id) },
      {
        instrumentId,
        symbol: order.symbol,
        direction,
        qty: order.qty,
        price: order.price,
        stopLoss: order.stopLoss,
        takeProfit: order.takeProfit,
        costs,
        ts,
      },
    );
    next = {
      ...filled,
      orders: filled.orders.map((o) => (o.id === order.id ? { ...o, status: "filled", filledAt: ts, filledPrice: price } : o)),
    };
  }

  // 2) Stops and targets
  for (const position of [...next.positions]) {
    if (position.instrumentId !== instrumentId) continue;
    const hitStop =
      position.stopLoss !== null &&
      (position.direction === "long" ? price <= position.stopLoss : price >= position.stopLoss);
    const hitTarget =
      position.takeProfit !== null &&
      (position.direction === "long" ? price >= position.takeProfit : price <= position.takeProfit);
    if (hitStop) {
      next = closePosition(next, position, position.stopLoss as number, "stop", costs, ts);
    } else if (hitTarget) {
      next = closePosition(next, position, position.takeProfit as number, "target", costs, ts);
    }
  }

  return next;
}

export function closeManually(
  state: PaperState,
  positionId: string,
  price: number,
  costs: CostModel = DEFAULT_COSTS,
  ts = Date.now(),
): PaperState {
  const position = state.positions.find((p) => p.id === positionId);
  if (!position) return state;
  return closePosition(state, position, price, "manual", costs, ts);
}

export function performanceSummary(state: PaperState) {
  const wins = state.trades.filter((t) => t.pnl > 0);
  const losses = state.trades.filter((t) => t.pnl <= 0);
  const net = state.trades.reduce((s, t) => s + t.pnl, 0);
  const equity = accountEquity(state);
  return {
    equity,
    balance: state.account.balance,
    unrealized: state.positions.reduce((s, p) => s + unrealizedPnl(p), 0),
    realized: net,
    totalTrades: state.trades.length,
    winRate: state.trades.length ? (wins.length / state.trades.length) * 100 : 0,
    grossProfit: wins.reduce((s, t) => s + t.pnl, 0),
    grossLoss: Math.abs(losses.reduce((s, t) => s + t.pnl, 0)),
    returnPct: state.account.startingBalance > 0 ? (net / state.account.startingBalance) * 100 : 0,
    feesPaid: state.trades.reduce((s, t) => s + t.fees, 0),
  };
}

export { netPnl };