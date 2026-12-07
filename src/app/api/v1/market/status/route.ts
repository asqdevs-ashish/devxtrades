import { providerStatuses } from "@/lib/providers";
import { isForexOpen, activeSessions } from "@/lib/market/sessions";
import { internalError, ok } from "@/lib/api/respond";
import { workerStatus } from "@/server/alertWorker";
import { databasePath } from "@/server/db";
import { pushConfigured } from "@/server/push";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return status();
  } catch (err) {
    return internalError("GET /api/v1/market/status", err);
  }
}

function status() {
  const now = Date.now();
  return ok({
    serverTime: now,
    dataMode: process.env.DATA_MODE === "demo" ? "demo" : "live",
    forexOpen: isForexOpen(now),
    sessions: activeSessions(now).map((s) => s.name),
    providers: providerStatuses(),
    database: { engine: "SQLite (node:sqlite)", path: databasePath() },
    alertWorker: workerStatus(),
    webPush: { configured: pushConfigured() },
    redistribution: {
      verified: false,
      note: "No provider in this build has verified public-redistribution rights. Run DEVXTRADES privately, or confirm licensing with each provider before exposing data publicly.",
    },
  });
}