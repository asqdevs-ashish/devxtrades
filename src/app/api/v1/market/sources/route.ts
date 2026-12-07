import { requireApiSession } from "@/server/auth/guard";
import { fetchSeries, defaultDataMode } from "@/lib/providers";
import { ok } from "@/lib/api/respond";
import type { NextRequest } from "next/server";

/**
 * Audit endpoint: returns exactly which provider/symbol/timestamps served a series,
 * so a chart can never show data without provenance.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;
  const { searchParams } = new URL(req.url);
  const instrument = searchParams.get("instrument") ?? "crypto:binance:BTCUSDT";
  const timeframe = searchParams.get("timeframe") ?? "1h";
  const provider = searchParams.get("provider");
  const series = await fetchSeries({ instrumentId: instrument, timeframe, limit: 5, mode: defaultDataMode(), provider });
  return ok({
    instrumentId: series.instrumentId,
    provider: series.provider,
    providerSymbol: series.providerSymbol,
    exchange: series.exchange,
    exchangeTs: series.exchangeTs,
    receivedAt: series.receivedAt,
    status: series.status,
    live: series.live,
    timeframe: series.timeframe,
    sampleCount: series.candles.length,
    lastCandle: series.candles[series.candles.length - 1] ?? null,
    note: series.note ?? null,
  });
}