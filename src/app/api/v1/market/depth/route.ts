import { requireApiSession } from "@/server/auth/guard";
import { defaultDataMode, fetchDepthFor, type DataMode } from "@/lib/providers";
import { cached } from "@/lib/providers/cache";
import { clamp, fail, ok, parseNumber } from "@/lib/api/respond";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;
  const { searchParams } = new URL(req.url);
  const instrumentId = searchParams.get("instrument");
  if (!instrumentId) return fail(400, "MISSING_INSTRUMENT", "Query parameter `instrument` is required");
  const limit = clamp(Math.floor(parseNumber(searchParams.get("limit"), 20)), 5, 100);
  const mode = (searchParams.get("mode") as DataMode) || defaultDataMode();
  const book = await cached(`${mode}:depth:${instrumentId}:${limit}`, 2_000, () =>
    fetchDepthFor(instrumentId, limit, mode),
  );
  return ok(book);
}