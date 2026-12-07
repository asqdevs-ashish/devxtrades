import { requireApiSession } from "@/server/auth/guard";
import { ok } from "@/lib/api/respond";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Economic calendar: UNAVAILABLE in this build, stated honestly instead of inventing events.
 *
 * Checked 2026-12-06: Twelve Data's `/economic_calendar` (the only calendar this app had wired) now answers
 * "404 page not found" and is no longer listed in its docs; Alpha Vantage has no economic-calendar function and its
 * NEWS_SENTIMENT endpoint is premium-only. No other free, documented calendar API is configured, and scraping
 * calendar websites is out of policy. See FREE_API_RESEARCH.md §1.
 */
export async function GET(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;
  const { searchParams } = new URL(req.url);
  const from = searchParams.get("from") ?? new Date().toISOString().slice(0, 10);
  const to = searchParams.get("to") ?? new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  return ok({
    status: "unavailable",
    from,
    to,
    events: [],
    note:
      "No free economic-calendar API is available: Twelve Data removed /economic_calendar (HTTP 404, checked 2026-12-06) and Alpha Vantage offers none. No events are invented.",
  });
}
