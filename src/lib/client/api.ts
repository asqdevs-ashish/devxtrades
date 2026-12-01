import type { AssetClass, CandleSeries, Instrument, OrderBook, Quote } from "@/lib/market/types";

const BASE = "/api/v1";

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal, cache: "no-store" });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`API ${res.status}: ${text.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

export async function fetchCandles(params: {
  instrumentId: string;
  timeframe: string;
  limit?: number;
  mode: "live" | "demo";
  signal?: AbortSignal;
  provider?: string | null;
  endTime?: number;
}): Promise<CandleSeries> {
  const q = new URLSearchParams({
    instrument: params.instrumentId,
    timeframe: params.timeframe,
    limit: String(params.limit ?? 500),
    mode: params.mode,
  });
  if (params.provider) q.set("provider", params.provider);
  if (params.endTime) q.set("endTime", String(Math.floor(params.endTime)));
  return getJson<CandleSeries>(`${BASE}/market/candles?${q}`, params.signal);
}

export async function fetchQuotes(
  instrumentIds: string[],
  mode: "live" | "demo",
  signal?: AbortSignal,
  provider?: string | null,
): Promise<Quote[]> {
  if (!instrumentIds.length) return [];
  const q = new URLSearchParams({ instruments: instrumentIds.join(","), mode });
  if (provider && instrumentIds.length === 1) q.set("provider", provider);
  const data = await getJson<{ quotes: Quote[] }>(`${BASE}/market/quote?${q}`, signal);
  return data.quotes;
}

export async function fetchDepth(instrumentId: string, mode: "live" | "demo", limit = 20): Promise<OrderBook> {
  const q = new URLSearchParams({ instrument: instrumentId, mode, limit: String(limit) });
  return getJson<OrderBook>(`${BASE}/market/depth?${q}`);
}

export async function fetchInstruments(assetClass?: AssetClass): Promise<Instrument[]> {
  const q = assetClass ? `?assetClass=${assetClass}` : "";
  const data = await getJson<{ instruments: Instrument[] }>(`${BASE}/instruments${q}`);
  return data.instruments;
}

export interface ProviderStatusResponse {
  serverTime: number;
  dataMode: "live" | "demo";
  forexOpen: boolean;
  sessions: string[];
  providers: Array<{
    provider: string;
    label: string;
    configured: boolean;
    missing: string[];
    requiresCredentials: boolean;
    realtime: string;
    historical: string[];
    assetClasses: string[];
    depth: boolean;
    redistributionVerified: boolean;
    docsUrl: string;
  }>;
  redistribution: { verified: boolean; note: string };
}

export async function fetchStatus(): Promise<ProviderStatusResponse> {
  return getJson<ProviderStatusResponse>(`${BASE}/market/status`);
}

export async function checkServer(): Promise<boolean> {
  try {
    await fetchStatus();
    return true;
  } catch {
    return false;
  }
}