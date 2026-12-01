"use client";

import { PageShell } from "@/components/PageShell";
import { JournalPanel } from "@/components/panels/JournalPanel";
import { useActiveSlot } from "@/hooks/useActiveSlot";

export default function JournalPage() {
  const slot = useActiveSlot();
  return (
    <PageShell
      title="Trade journal"
      description="Log reasoning, tags and outcomes for every trade. Paper-trading results can be imported directly into the journal."
    >
      <div className="rounded-md border border-[var(--border)] p-2">
        <JournalPanel instrumentId={slot.instrumentId} />
      </div>
    </PageShell>
  );
}