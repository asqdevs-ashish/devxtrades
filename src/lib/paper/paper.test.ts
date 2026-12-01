import { describe, expect, it } from "vitest";
import {
  accountEquity,
  closeManually,
  createPaperState,
  placeMarketOrder,
  placePendingOrder,
  processTick,
  unrealizedPnl,
} from "./index";

const costs = { feePercent: 0, slippagePercent: 0, spread: 0 };

describe("paper trading", () => {
  it("opens a long and marks it to market", () => {
    let state = createPaperState(10_000);
    state = placeMarketOrder(state, {
      instrumentId: "crypto:binance:BTCUSDT",
      symbol: "BTC/USDT",
      direction: "long",
      qty: 1,
      price: 60_000,
      costs,
    });
    expect(state.positions).toHaveLength(1);
    state = processTick(state, "crypto:binance:BTCUSDT", 61_000, Date.now(), costs);
    expect(unrealizedPnl(state.positions[0])).toBe(1000);
    expect(accountEquity(state)).toBe(11_000);
  });

  it("closes at the stop loss", () => {
    let state = createPaperState(10_000);
    state = placeMarketOrder(state, {
      instrumentId: "crypto:binance:BTCUSDT",
      symbol: "BTC/USDT",
      direction: "long",
      qty: 1,
      price: 60_000,
      stopLoss: 59_000,
      costs,
    });
    state = processTick(state, "crypto:binance:BTCUSDT", 58_500, Date.now(), costs);
    expect(state.positions).toHaveLength(0);
    expect(state.trades[0].reason).toBe("stop");
    expect(state.trades[0].pnl).toBe(-1000);
  });

  it("fills a limit buy only when price trades down to it", () => {
    let state = createPaperState(10_000);
    state = placePendingOrder(state, {
      instrumentId: "x",
      symbol: "X",
      side: "buy",
      type: "limit",
      qty: 2,
      price: 100,
    });
    state = processTick(state, "x", 101, Date.now(), costs);
    expect(state.positions).toHaveLength(0);
    state = processTick(state, "x", 99, Date.now(), costs);
    expect(state.positions).toHaveLength(1);
    expect(state.positions[0].entryPrice).toBe(100);
  });

  it("realises short profit when price falls", () => {
    let state = createPaperState(10_000);
    state = placeMarketOrder(state, {
      instrumentId: "x",
      symbol: "X",
      direction: "short",
      qty: 10,
      price: 50,
      costs,
    });
    state = closeManually(state, state.positions[0].id, 45, costs);
    expect(state.trades[0].pnl).toBe(50);
    expect(state.account.balance).toBe(10_050);
  });

  it("never allows a negative quantity", () => {
    const state = placeMarketOrder(createPaperState(), {
      instrumentId: "x",
      symbol: "X",
      direction: "long",
      qty: -1,
      price: 10,
    });
    expect(state.positions).toHaveLength(0);
  });
});