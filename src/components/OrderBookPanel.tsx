"use client";

import { useEffect, useState } from "react";
import { fetchDepth } from "@/lib/client/api";
import type { OrderBook } from "@/lib/market/types";
import { getInstrument } from "@/lib/market/instruments";
import { useAppStore } from "@/store/useAppStore";

export function OrderBookPanel({ instrumentId }: { instrumentId: string }) {
  const settings = useAppStore((s) => s.settings);
  const instrument = getInstrument(instrumentId);
  const [book, setBook] = useState<OrderBook | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const pull = () => {
      fetchDepth(instrumentId, settings.dataMode, 12)
        .then((b) => {
          if (!cancelled) {
            setBook(b);
            setError(null);
          }
        })
        .catch((e: unknown) => {
          if (!cancelled) setError(e instanceof Error ? e.message : "Depth unavailable");
        });
    };
    pull();
    const interval = setInterval(pull, 6_000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [instrumentId, settings.dataMode]);

  const precision = instrument?.pricePrecision ?? 2;
  const maxQty = book ? Math.max(...[...book.bids, ...book.asks].map((l) => l.qty), 0) : 0;

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between border-b border-[var(--border)] px-2 py-1">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Order book</span>
        <span className="text-[10px] text-[var(--text-muted)]">{book?.provider ?? "—"}</span>
      </div>
      {!book?.bids.length ? (
        <p className="px-3 py-4 text-[11px] text-[var(--text-muted)]">
          {error ?? (settings.dataMode === "demo" ? "Order book is not simulated in DEMO mode." : "No depth data from this provider.")}
        </p>
      ) : (
        <div className="px-1 pb-2">
          <table className="w-full text-[10px]">
            <thead>
              <tr className="text-[var(--text-muted)]">
                <th className="px-1 py-0.5 text-left font-normal">Price</th>
                <th className="px-1 py-0.5 text-right font-normal">Size</th>
              </tr>
            </thead>
            <tbody>
              {[...book.asks].reverse().slice(-6).map((a, i) => (
                <tr key={`a${i}`} className="relative">
                  <td className="num px-1 py-0.5" style={{ color: "var(--down)" }}>
                    {a.price.toFixed(precision)}
                  </td>
                  <td className="num px-1 py-0.5 text-right text-[var(--text-dim)]">{a.qty.toFixed(4)}</td>
                  <td className="absolute inset-y-0 right-0 -z-0 hidden" />
                </tr>
              ))}
              <tr>
                <td colSpan={2} className="border-y border-[var(--border)] px-1 py-0.5 text-center text-[var(--text-muted)]">
                  spread{" "}
                  {book.asks[0] && book.bids[0]
                    ? (book.asks[0].price - book.bids[0].price).toFixed(precision)
                    : "—"}
                </td>
              </tr>
              {book.bids.slice(0, 6).map((b, i) => (
                <tr key={`b${i}`}>
                  <td className="num px-1 py-0.5" style={{ color: "var(--up)" }}>
                    {b.price.toFixed(precision)}
                  </td>
                  <td className="num px-1 py-0.5 text-right text-[var(--text-dim)]">{b.qty.toFixed(4)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-1 flex h-1 overflow-hidden rounded">
            <div style={{ width: `${(book.bids.reduce((s, b) => s + b.qty, 0) / Math.max(1, maxQty)) * 8}%`, background: "var(--up)" }} />
          </div>
        </div>
      )}
    </div>
  );
}