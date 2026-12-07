import { requireApiSession } from "@/server/auth/guard";
import type { NextRequest } from "next/server";
import { ok } from "@/lib/api/respond";
import { alertHistory, alertRuntime, lastScheduledRun, workerStatus } from "@/server/alertWorker";

export const dynamic = "force-dynamic";

/** Alerts fired by the server worker since `since` (ms) + per-alert runtime state. */
export async function GET(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;
  const since = Number(new URL(req.url).searchParams.get("since") ?? 0) || 0;
  const [events, runtime, scheduled] = await Promise.all([alertHistory(since), alertRuntime(), lastScheduledRun()]);
  return ok({ worker: { ...workerStatus(), lastScheduledRun: scheduled }, events, runtime });
}
