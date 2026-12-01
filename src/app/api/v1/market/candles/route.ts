import { defaultDataMode, fetchSeries, type DataMode } from "@/lib/providers";
import { cached } from "@/lib/providers/cache";
import { getTimeframe } from "@/lib/market/timeframes";
import { clamp, fail, ok, parseNumber } from "@/lib/api/respond";
import type { NextRequest } from "next/server";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const instrumentId = searchParams.get("instrument");
  const timeframe = searchParams.get("timeframe") ?? "1h";
  const mode = (searchParams.get("mode") as DataMode) || defaultDataMode();
  if (!instrumentId) return fail(400, "MISSING_INSTRUMENT", "Query parameter `instrument` is required");
  if (!getTimeframe(timeframe)) return fail(400, "BAD_TIMEFRAME", `Unknown timeframe ${timeframe}`);
  if (mode !== "live" && mode !== "demo") return fail(400, "BAD_MODE", "mode must be live or demo");
  const limit = clamp(Math.floor(parseNumber(searchParams.get("limit"), 500)), 10, 1000);
  const provider = searchParams.get("provider");
  const endTimeRaw = searchParams.get("endTime");
  const endTime = endTimeRaw ? parseNumber(endTimeRaw, NaN) : undefined;

  const series = await cached(`${mode}:${instrumentId}:${timeframe}:${limit}:${provider ?? "auto"}:${endTime ?? ""}`, mode === "demo" ? 5_000 : 4_000, () =>
    fetchSeries({ instrumentId, timeframe, limit, mode, provider, endTime: Number.isFinite(endTime) ? endTime : undefined }),
  );
  return ok(series);
}