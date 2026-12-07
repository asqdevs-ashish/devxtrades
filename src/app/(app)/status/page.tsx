"use client";

import { PageShell } from "@/components/PageShell";
import { StatusPage } from "@/components/StatusPage";

export default function StatusRoute() {
  return (
    <PageShell
      title="Data sources & provider status"
      description="Which providers are configured, what each supplies, and live probes that prove where candles come from. Includes licensing notes."
    >
      <StatusPage />
    </PageShell>
  );
}