import type { NextRequest } from "next/server";
import { ok } from "@/lib/api/respond";
import { rejectCrossSite } from "@/lib/api/guard";
import { runAlertCycle, workerStatus } from "@/server/alertWorker";

export const dynamic = "force-dynamic";

export async function GET() {
  return ok(workerStatus());
}

/** Runs one evaluation cycle immediately (used by "Check now" and tests). */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const res = await runAlertCycle();
  return ok({ ...res, worker: workerStatus() });
}
