"use client";

import { PageShell } from "@/components/PageShell";
import { BacktestPanel } from "@/components/panels/BacktestPanel";
import { useActiveSlot } from "@/hooks/useActiveSlot";
import { useAppStore } from "@/store/useAppStore";
import type { ChartType } from "@/lib/chart/types";

export default function BacktestPage() {
  const slot = useActiveSlot();
  const settings = useAppStore((s) => s.settings);
  return (
    <PageShell
      title="Strategy tester"
      description="Event-driven backtests with no look-ahead: conditions are evaluated on closed bars and filled at the next bar's open, with fees, slippage and spread applied."
    >
      <div className="rounded-md border border-[var(--border)] p-2">
        <BacktestPanel instrumentId={slot.instrumentId} timeframe={slot.timeframe} chartType={settings.chartType as ChartType} />
      </div>
    </PageShell>
  );
}