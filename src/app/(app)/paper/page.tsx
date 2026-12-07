"use client";

import { PageShell } from "@/components/PageShell";
import { PaperPanel } from "@/components/panels/PaperPanel";
import { useActiveSlot } from "@/hooks/useActiveSlot";

export default function PaperPage() {
  const slot = useActiveSlot();
  return (
    <PageShell
      title="Paper trading"
      description="Virtual orders, positions, stops and targets with fees and slippage. No broker connection and no real-money execution — simulation only."
    >
      <div className="rounded-md border border-[var(--border)] p-2">
        <PaperPanel instrumentId={slot.instrumentId} />
      </div>
    </PageShell>
  );
}