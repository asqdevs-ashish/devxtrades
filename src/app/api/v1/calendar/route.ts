import { twelveData } from "@/lib/providers/twelvedata";
import { ok } from "@/lib/api/respond";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Economic calendar. Only returns provider data when a Twelve Data key with calendar access
 * is configured. No events are invented when the provider is unavailable.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const from = searchParams.get("from") ?? new Date().toISOString().slice(0, 10);
  const to = searchParams.get("to") ?? new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);

  if (!twelveData.isConfigured()) {
    return ok({
      status: "not_configured",
      from,
      to,
      events: [],
      missing: twelveData.missingConfig(),
      note: "Economic calendar requires TWELVEDATA_ENABLED=true with a key whose plan includes /economic_calendar. No events are fabricated.",
    });
  }

  try {
    const events = await twelveData.fetchEconomicCalendar(from, to);
    return ok({
      status: events.length ? "ok" : "empty",
      from,
      to,
      events,
      note: events.length
        ? "Source: Twelve Data economic calendar. Figures are provider-supplied, not edited."
        : "Provider returned no events (calendar may not be included in your plan).",
    });
  } catch (err) {
    return ok({
      status: "error",
      from,
      to,
      events: [],
      note: err instanceof Error ? err.message : "Calendar provider failed",
    });
  }
}