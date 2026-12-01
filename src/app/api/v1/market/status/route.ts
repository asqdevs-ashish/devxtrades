import { providerStatuses } from "@/lib/providers";
import { isForexOpen, activeSessions } from "@/lib/market/sessions";
import { ok } from "@/lib/api/respond";

export const dynamic = "force-dynamic";

export async function GET() {
  const now = Date.now();
  return ok({
    serverTime: now,
    dataMode: process.env.DATA_MODE === "demo" ? "demo" : "live",
    forexOpen: isForexOpen(now),
    sessions: activeSessions(now).map((s) => s.name),
    providers: providerStatuses(),
    redistribution: {
      verified: false,
      note: "No provider in this build has verified public-redistribution rights. Run MarketPulse privately, or confirm licensing with each provider before exposing data publicly.",
    },
  });
}