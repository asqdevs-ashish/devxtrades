"use client";

import { useEffect, useMemo, useState } from "react";
import {
  accountEquity,
  cancelOrder,
  closeManually,
  performanceSummary,
  placeMarketOrder,
  placePendingOrder,
  processTick,
  unrealizedPnl,
  type CostModel,
  type PaperPosition,
} from "@/lib/paper";
import { calculateRisk, pipValueInAccount } from "@/lib/risk";
import { getInstrument } from "@/lib/market/instruments";
import { useAppStore } from "@/store/useAppStore";
import { useQuotes } from "@/hooks/useQuotes";
import { toast } from "@/components/toast";
import { Btn, EmptyState, NumberInput, Pnl, Select } from "@/components/ui";
import { Icon } from "@/components/icons";

export function PaperPanel({ instrumentId }: { instrumentId: string }) {
  const paper = useAppStore((s) => s.paper);
  const settings = useAppStore((s) => s.settings);
  const updatePaper = useAppStore((s) => s.updatePaper);
  const resetPaper = useAppStore((s) => s.resetPaper);

  const [direction, setDirection] = useState<"long" | "short">("long");
  const [orderType, setOrderType] = useState<"market" | "limit" | "stop">("market");
  const [qty, setQty] = useState(1);
  const [limitPrice, setLimitPrice] = useState<number>(0);
  const [stopLoss, setStopLoss] = useState<number>(0);
  const [takeProfit, setTakeProfit] = useState<number>(0);

  const instrument = getInstrument(instrumentId);
  const precision = instrument?.pricePrecision ?? 2;
  const trackedIds = useMemo(() => {
    const set = new Set<string>([instrumentId]);
    paper.positions.forEach((p) => set.add(p.instrumentId));
    paper.orders.filter((o) => o.status === "pending").forEach((o) => set.add(o.instrumentId));
    return [...set];
  }, [instrumentId, paper.positions, paper.orders]);

  const { quotes } = useQuotes(trackedIds, settings.dataMode, 6_000);
  const quote = quotes[instrumentId];
  const costs: CostModel = {
    feePercent: settings.feePercent,
    slippagePercent: settings.slippagePercent,
    spread: 0,
  };

  // Apply quotes to pending orders and open positions.
  useEffect(() => {
    let next = useAppStore.getState().paper;
    let changed = false;
    for (const q of Object.values(quotes)) {
      if (!q || !Number.isFinite(q.price)) continue;
      // A price re-served while the provider is rate limited / unreachable is not a new tick: never fill on it.
      if (q.status === "delayed" || q.status === "rate_limited" || q.status === "disconnected" || q.status === "error" || q.status === "unavailable") continue;
      const updated = processTick(next, q.instrumentId, q.price, Date.now(), costs);
      if (updated !== next) {
        next = updated;
        changed = true;
      }
    }
    if (changed) updatePaper(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quotes]);

  const summary = performanceSummary(paper);
  const equity = accountEquity(paper);

  const submit = () => {
    if (!instrument || !quote || !Number.isFinite(quote.price)) {
      toast("No price available", "Wait for a quote from the selected provider, or switch to DEMO.", "warn");
      return;
    }
    if (orderType === "market") {
      updatePaper(
        placeMarketOrder(paper, {
          instrumentId,
          symbol: instrument.symbol,
          direction,
          qty,
          price: quote.price,
          stopLoss: stopLoss > 0 ? stopLoss : null,
          takeProfit: takeProfit > 0 ? takeProfit : null,
          costs,
        }),
      );
    } else {
      const px = limitPrice > 0 ? limitPrice : quote.price;
      updatePaper(
        placePendingOrder(paper, {
          instrumentId,
          symbol: instrument.symbol,
          side: direction === "long" ? "buy" : "sell",
          type: orderType,
          qty,
          price: px,
          stopLoss: stopLoss > 0 ? stopLoss : null,
          takeProfit: takeProfit > 0 ? takeProfit : null,
        }),
      );
    }
    toast("Paper order submitted", `${direction.toUpperCase()} ${qty} ${instrument.symbol}`, "info");
  };

  return (
    <div className="grid min-h-0 gap-3 lg:grid-cols-[1.4fr_1fr]">
      <div className="flex min-h-0 flex-col gap-2">
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <Metric label="Equity" value={equity.toFixed(2)} />
          <Metric label="Balance" value={paper.account.balance.toFixed(2)} />
          <Metric label="Unrealised" value={summary.unrealized.toFixed(2)} tone={summary.unrealized} />
          <Metric label="Realised" value={summary.realized.toFixed(2)} tone={summary.realized} />
        </div>

        <div className="rounded-md border border-[var(--border)]">
          <div className="flex items-center justify-between border-b border-[var(--border)] px-2 py-1.5">
            <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Open positions ({paper.positions.length})
            </h3>
            <span className="text-[10px] text-[var(--text-muted)]">
              win rate {summary.winRate.toFixed(1)}% · {summary.totalTrades} closed
            </span>
          </div>
          <div className="scroll-area max-h-[160px]">
            {paper.positions.length === 0 ? (
              <p className="px-3 py-3 text-[11px] text-[var(--text-muted)]">No open positions.</p>
            ) : (
              <table className="grid-table">
                <thead>
                  <tr>
                    <th>Symbol</th>
                    <th>Side</th>
                    <th className="text-right">Qty</th>
                    <th className="text-right">Entry</th>
                    <th className="text-right">Mark</th>
                    <th className="text-right">SL / TP</th>
                    <th className="text-right">P&L</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {paper.positions.map((p) => {
                    const px = quotes[p.instrumentId]?.price ?? p.markPrice;
                    const marked: PaperPosition = { ...p, markPrice: px };
                    return (
                      <tr key={p.id}>
                        <td>{p.symbol}</td>
                        <td style={{ color: p.direction === "long" ? "var(--up)" : "var(--down)" }}>{p.direction}</td>
                        <td className="num text-right">{p.qty}</td>
                        <td className="num text-right">{p.entryPrice.toFixed(precision)}</td>
                        <td className="num text-right">{px.toFixed(precision)}</td>
                        <td className="num text-right text-[10px] text-[var(--text-muted)]">
                          {p.stopLoss?.toFixed(precision) ?? "—"} / {p.takeProfit?.toFixed(precision) ?? "—"}
                        </td>
                        <td className="text-right">
                          <Pnl value={unrealizedPnl(marked)} />
                        </td>
                        <td>
                          <button
                            className="tool-grid-btn"
                            title="Close position"
                            onClick={() => updatePaper(closeManually(paper, p.id, px, costs))}
                          >
                            <Icon name="stop" size={12} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <div className="grid gap-2 md:grid-cols-2">
          <div className="rounded-md border border-[var(--border)]">
            <h3 className="border-b border-[var(--border)] px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Pending orders
            </h3>
            <div className="scroll-area max-h-[130px]">
              {paper.orders.filter((o) => o.status === "pending").length === 0 ? (
                <p className="px-3 py-3 text-[11px] text-[var(--text-muted)]">No pending orders.</p>
              ) : (
                paper.orders
                  .filter((o) => o.status === "pending")
                  .map((o) => (
                    <div key={o.id} className="flex items-center justify-between border-b border-[var(--border)]/50 px-2 py-1 text-[11px]">
                      <span>
                        {o.side} {o.qty} {o.symbol} @ {o.price?.toFixed(precision)} ({o.type})
                      </span>
                      <button className="tool-grid-btn" onClick={() => updatePaper(cancelOrder(paper, o.id))} title="Cancel">
                        <Icon name="x" size={11} />
                      </button>
                    </div>
                  ))
              )}
            </div>
          </div>
          <div className="rounded-md border border-[var(--border)]">
            <h3 className="border-b border-[var(--border)] px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Trade history
            </h3>
            <div className="scroll-area max-h-[130px]">
              {paper.trades.length === 0 ? (
                <p className="px-3 py-3 text-[11px] text-[var(--text-muted)]">No closed trades yet.</p>
              ) : (
                paper.trades.slice(0, 30).map((t) => (
                  <div key={t.id} className="flex items-center justify-between border-b border-[var(--border)]/50 px-2 py-1 text-[11px]">
                    <span className="truncate">
                      {t.symbol} {t.direction} · {t.reason}
                    </span>
                    <Pnl value={t.pnl} />
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="scroll-area max-h-[62vh] space-y-3">
        <div className="rounded-md border border-[var(--border)] p-3">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              New paper order
            </h3>
            <span className="text-[10px] text-[var(--text-muted)]">
              {instrument?.symbol} · {quote && Number.isFinite(quote.price) ? quote.price.toFixed(precision) : "no price"}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
              Direction
              <Select
                value={direction}
                onChange={(v) => setDirection(v)}
                options={[
                  { value: "long", label: "Long / Buy" },
                  { value: "short", label: "Short / Sell" },
                ]}
              />
            </label>
            <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
              Order type
              <Select
                value={orderType}
                onChange={(v) => setOrderType(v)}
                options={[
                  { value: "market", label: "Market" },
                  { value: "limit", label: "Limit" },
                  { value: "stop", label: "Stop" },
                ]}
              />
            </label>
            <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
              Quantity
              <NumberInput value={qty} onChange={setQty} step={instrument?.assetClass === "forex" ? 0.01 : 0.001} min={0.0001} />
            </label>
            <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
              {orderType === "market" ? "Limit price" : "Trigger price"}
              <NumberInput
                value={limitPrice}
                onChange={setLimitPrice}
                step={Math.pow(10, -precision)}
                placeholder={quote?.price.toFixed(precision)}
              />
            </label>
            <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
              Stop loss
              <NumberInput value={stopLoss} onChange={setStopLoss} step={Math.pow(10, -precision)} />
            </label>
            <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
              Take profit
              <NumberInput value={takeProfit} onChange={setTakeProfit} step={Math.pow(10, -precision)} />
            </label>
          </div>
          <Btn variant="primary" className="mt-2 w-full" onClick={submit} disabled={!quote || !Number.isFinite(quote.price)}>
            <Icon name="play" size={12} /> Submit {direction} {qty}
          </Btn>
          <p className="mt-2 text-[10px] text-[var(--text-muted)]">
            Simulation only — no broker connection, no real orders. Fees {settings.feePercent}% and slippage{" "}
            {settings.slippagePercent}% are applied from settings.
          </p>
          <button
            className="btn mt-2 w-full"
            onClick={() => {
              const n = Number(window.prompt("Reset paper balance", String(paper.account.startingBalance)) ?? "");
              if (Number.isFinite(n) && n > 0) {
                resetPaper(n);
                toast("Paper account reset", `Starting balance ${n}`, "info");
              }
            }}
          >
            Reset paper account
          </button>
        </div>

        <RiskCalculator instrumentId={instrumentId} />
      </div>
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

export function RiskCalculator({ instrumentId }: { instrumentId: string }) {
  const settings = useAppStore((s) => s.settings);
  const instrument = getInstrument(instrumentId);
  const { quotes } = useQuotes([instrumentId], settings.dataMode, 30_000);
  const price = quotes[instrumentId]?.price ?? 0;
  const precision = instrument?.pricePrecision ?? 2;
  const [balance, setBalance] = useState(settings.accountBalance);
  const [riskPct, setRiskPct] = useState(settings.riskPercent);
  const [entry, setEntry] = useState(0);
  const [stop, setStop] = useState(0);
  const [target, setTarget] = useState(0);

  const isForex = instrument?.assetClass === "forex";
  const pipValue = isForex && instrument ? (pipValueInAccount(instrument, 1, entry || price) ?? 10) : 1;
  const pipSize = isForex && instrument?.pipSize ? instrument.pipSize : 1;
  const result = calculateRisk({
    accountBalance: balance,
    riskPercent: riskPct,
    entry: entry || price,
    stop: stop || (entry || price) * 0.99,
    target: target || undefined,
    direction: "long",
    pipValuePerLot: pipValue,
    pipSize,
  });

  return (
    <div className="rounded-md border border-[var(--border)] p-3">
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
        Position & risk calculator
      </h3>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
          Account balance
          <NumberInput value={balance} onChange={setBalance} step={100} />
        </label>
        <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
          Risk %
          <NumberInput value={riskPct} onChange={setRiskPct} step={0.25} />
        </label>
        <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
          Entry
          <NumberInput value={entry || price} onChange={setEntry} step={Math.pow(10, -precision)} />
        </label>
        <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
          Stop
          <NumberInput value={stop} onChange={setStop} step={Math.pow(10, -precision)} />
        </label>
        <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
          Target
          <NumberInput value={target} onChange={setTarget} step={Math.pow(10, -precision)} />
        </label>
        <div className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
          <span>Pip value / lot</span>
          <span className="num text-[12px] text-[var(--text)]">{pipValue.toFixed(2)}</span>
        </div>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
        <Row label="Stop distance" value={isForex ? `${result.stopPips.toFixed(1)} pips` : result.stopDistance.toFixed(precision)} />
        <Row label="Risk amount" value={result.riskAmount.toFixed(2)} />
        <Row label={isForex ? "Position size" : "Units"} value={isForex ? `${result.positionSizeLots.toFixed(3)} lots` : result.positionSizeUnits.toFixed(4)} />
        <Row label="Notional" value={result.notionalValue.toFixed(2)} />
        <Row label="R:R" value={result.riskRewardRatio !== null ? result.riskRewardRatio.toFixed(2) : "—"} />
        <Row label="Reward" value={result.rewardAmount !== null ? result.rewardAmount.toFixed(2) : "—"} />
      </div>
      {result.riskRewardRatio !== null && result.riskRewardRatio < 1 ? (
        <p className="mt-1 text-[10px]" style={{ color: "var(--warn)" }}>
          Reward is smaller than risk (R:R &lt; 1).
        </p>
      ) : null}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-[var(--border)]/50 py-0.5">
      <span className="text-[var(--text-muted)]">{label}</span>
      <span className="num">{value}</span>
    </div>
  );
}

export { EmptyState };