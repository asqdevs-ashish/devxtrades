"use client";

import { PageShell } from "@/components/PageShell";
import { AlertsPanel } from "@/components/panels/AlertsPanel";
import { useActiveSlot } from "@/hooks/useActiveSlot";

export default function AlertsPage() {
  const slot = useActiveSlot();
  return (
    <PageShell
      title="Smart alerts"
      description="Combine EMA crossovers, RSI thresholds, MACD and price levels with AND/OR logic. Alerts are evaluated every 20 seconds by the app and delivered in-app and via browser notifications."
    >
      <div className="rounded-md border border-[var(--border)] p-2">
        <AlertsPanel defaultInstrumentId={slot.instrumentId} defaultTimeframe={slot.timeframe} />
      </div>
    </PageShell>
  );
}