import { requireApiSession } from "@/server/auth/guard";
import { ALL_INSTRUMENTS, instrumentsFor, searchInstruments } from "@/lib/market/instruments";
import type { AssetClass } from "@/lib/market/types";
import { isProviderConfigured, defaultDataMode } from "@/lib/providers";
import { ok, fail } from "@/lib/api/respond";
import type { NextRequest } from "next/server";

const CLASSES: AssetClass[] = ["forex", "crypto", "commodity"];

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;
  const { searchParams } = new URL(req.url);
  const assetClass = searchParams.get("assetClass");
  if (assetClass && !CLASSES.includes(assetClass as AssetClass)) {
    return fail(400, "BAD_ASSET_CLASS", `assetClass must be one of ${CLASSES.join(", ")}`);
  }
  const q = searchParams.get("q") ?? "";
  let list = q ? searchInstruments(q, (assetClass as AssetClass) || undefined) : assetClass ? instrumentsFor(assetClass as AssetClass) : ALL_INSTRUMENTS;
  if (searchParams.get("available") === "true") {
    const mode = defaultDataMode();
    list = list.filter(
      (i) => mode === "demo" || i.sources.some((s) => isProviderConfigured(s.provider)),
    );
  }
  return ok({ count: list.length, instruments: list });
}