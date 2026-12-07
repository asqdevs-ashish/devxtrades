import { after, type NextRequest } from "next/server";
import { ok } from "@/lib/api/respond";
import { databaseFailure, requireCronSecret } from "@/server/auth/guard";
import { flushBackgroundWrites } from "@/server/db";
import { prepareRuntime } from "@/server/runtime";
import { runLockedAlertCycle } from "@/server/alertWorker";

export const dynamic = "force-dynamic";
/** One alert cycle must finish well inside the Hobby limit (300 s). */
export const maxDuration = 60;

/**
 * Scheduled alert check for deployments without a long-running process (Vercel). Called by Vercel Cron / Schedules
 * (or any scheduler) with `Authorization: Bearer <CRON_SECRET>`. Not a user session: the cron secret is the only
 * credential, compared in constant time. A database lock prevents overlapping runs; alert firing is idempotent
 * (rising edge + cooldown, recorded in the same transaction as the trigger).
 */
export async function GET(req: NextRequest) {
  const denied = requireCronSecret(req);
  if (denied) return denied;
  try {
    await prepareRuntime();
    after(flushBackgroundWrites);
    const res = await runLockedAlertCycle("cron");
    return ok({ ...res, at: Date.now() });
  } catch (err) {
    return databaseFailure(err);
  }
}
