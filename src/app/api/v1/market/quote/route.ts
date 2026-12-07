import { requireApiSession } from "@/server/auth/guard";
import { defaultDataMode, fetchQuoteFor, type DataMode } from "@/lib/providers";
import { cached } from "@/lib/providers/cache";
import { fail, internalError, ok } from "@/lib/api/respond";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;
  const { searchParams } = new URL(req.url);
  const instruments = (searchParams.get("instruments") ?? searchParams.get("instrument") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const mode = (searchParams.get("mode") as DataMode) || defaultDataMode();
  const provider = searchParams.get("provider");
  if (!instruments.length) return fail(400, "MISSING_INSTRUMENT", "Provide `instrument` or `instruments`");
  if (instruments.length > 40) return fail(400, "TOO_MANY", "Maximum 40 instruments per quote request");
  if (mode !== "live" && mode !== "demo") return fail(400, "BAD_MODE", "mode must be live or demo");

  // fetchQuoteFor never throws: each instrument carries its own status / errorCode, so one unsupported or failing
  // instrument (e.g. gold on a Twelve Data Basic key) cannot fail the whole watchlist request.
  try {
    const quotes = await Promise.all(
      instruments.map((id) =>
        cached(`${mode}:quote:${id}:${provider ?? "auto"}`, 3_000, () => fetchQuoteFor(id, mode, instruments.length === 1 ? provider : null)),
      ),
    );
    return ok({ receivedAt: Date.now(), quotes });
  } catch (err) {
    return internalError("GET /api/v1/market/quote", err);
  }
}