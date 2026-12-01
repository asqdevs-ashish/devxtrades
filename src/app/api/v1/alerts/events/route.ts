import type { NextRequest } from "next/server";
import { ok } from "@/lib/api/respond";
import { alertHistory, alertRuntime, workerStatus } from "@/server/alertWorker";

export const dynamic = "force-dynamic";

/** Alerts fired by the server worker since `since` (ms) + per-alert runtime state. */
export async function GET(req: NextRequest) {
  const since = Number(new URL(req.url).searchParams.get("since") ?? 0) || 0;
  return ok({ worker: workerStatus(), events: alertHistory(since), runtime: alertRuntime() });
}
