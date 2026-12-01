"use client";

import { PageShell } from "@/components/PageShell";
import { CalendarPanel } from "@/components/CalendarPanel";

export default function CalendarPage() {
  return (
    <PageShell
      title="Economic calendar & news"
      description="Only provider-supplied events are shown. If no verified calendar source is configured, this page stays empty rather than inventing figures."
    >
      <CalendarPanel />
    </PageShell>
  );
}