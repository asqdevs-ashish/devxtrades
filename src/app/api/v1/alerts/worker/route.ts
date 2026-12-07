import { requireApiSession } from "@/server/auth/guard";
import type { NextRequest } from "next/server";
import { ok } from "@/lib/api/respond";
import { lastScheduledRun, runLockedAlertCycle, workerStatus } from "@/server/alertWorker";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;
  // lastCycle comes from the database, so on Vercel it reflects the last cron/manual run on ANY instance.
  return ok({ ...workerStatus(), lastCycle: await lastScheduledRun().catch(() => null), cronSecretSet: (process.env.CRON_SECRET ?? "").length >= 16 });
}

/** Runs one evaluation cycle immediately (used by "Check now" and tests). */
export async function POST(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;
  const res = await runLockedAlertCycle("manual");
  return ok({ evaluated: res.evaluated ?? 0, fired: res.fired ?? [], ran: res.ran, reason: res.reason, worker: workerStatus() });
}
