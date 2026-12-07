"use client";

import { PageShell } from "@/components/PageShell";
import { AlertsPanel } from "@/components/panels/AlertsPanel";
import { useActiveSlot } from "@/hooks/useActiveSlot";

export default function AlertsPage() {
  const slot = useActiveSlot();
  return (
    <PageShell
      title="Smart alerts"
      description="Combine EMA crossovers, RSI thresholds, MACD and price levels with AND/OR logic. Alerts are evaluated by the DEVXTRADES server every 30 seconds (also with the browser closed) and delivered in-app, as notifications and via Web Push."
    >
      <div className="rounded-md border border-[var(--border)] p-2">
        <AlertsPanel defaultInstrumentId={slot.instrumentId} defaultTimeframe={slot.timeframe} />
      </div>
    </PageShell>
  );
}