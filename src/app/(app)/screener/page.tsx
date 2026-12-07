"use client";

import { PageShell } from "@/components/PageShell";
import { Screener } from "@/components/Screener";

export default function ScreenerPage() {
  return (
    <PageShell
      title="Market screener"
      description="Filter Forex, Crypto and Commodities on price, change, volume, RSI, MACD, ATR and the full EMA stack (9/20/50/100/200), computed from real candles for the selected timeframe."
    >
      <Screener />
    </PageShell>
  );
}