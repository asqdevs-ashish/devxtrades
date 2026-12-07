"use client";

import { PageShell } from "@/components/PageShell";
import { MarketsBrowser } from "@/components/markets/MarketsBrowser";

export default function MarketsPage() {
  return (
    <PageShell
      title="Markets"
      description="Forex pairs, crypto spot/perpetual instruments and commodity reference prices. Every instrument keeps its own provider, exchange and pricing history — they are never merged."
    >
      <MarketsBrowser />
    </PageShell>
  );
}