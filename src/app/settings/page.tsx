"use client";

import { PageShell } from "@/components/PageShell";
import { SettingsPage } from "@/components/settings/SettingsPage";

export default function SettingsRoute() {
  return (
    <PageShell
      title="Settings"
      description="Connect free data providers once. Keys are encrypted locally and restored automatically on restart."
    >
      <SettingsPage />
    </PageShell>
  );
}
