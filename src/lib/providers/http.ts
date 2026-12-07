import { ProviderError, type ProviderId } from "@/lib/market/types";

export interface HttpOptions {
  timeoutMs?: number;
  headers?: Record<string, string>;
  retries?: number;
}

const DEFAULT_TIMEOUT = 9000;

/** Fetch JSON with timeout, bounded retries and provider-aware errors. Server-side only. */
export async function fetchJson<T>(
  url: string,
  provider: ProviderId,
  { timeoutMs = DEFAULT_TIMEOUT, headers, retries = 1 }: HttpOptions = {},
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        cache: "no-store",
        headers: { Accept: "application/json", "User-Agent": "DEVXTRADES/1.0 (personal use)", ...headers },
      });
      if (res.status === 429) {
        throw new ProviderError(provider, "Rate limit reached by upstream provider", "RATE_LIMITED");
      }
      if (res.status === 401 || res.status === 403) {
        throw new ProviderError(provider, `Authentication failed: the provider rejected the credentials (HTTP ${res.status})`, "AUTH_FAILED");
      }
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new ProviderError(provider, `Upstream ${res.status}: ${body.slice(0, 240)}`, "UPSTREAM");
      }
      return (await res.json()) as T;
    } catch (err) {
      lastError = err;
      if (err instanceof ProviderError && (err.code === "RATE_LIMITED" || err.code === "NOT_CONFIGURED" || err.code === "AUTH_FAILED")) throw err;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  if (lastError instanceof ProviderError) throw lastError;
  const message = lastError instanceof Error ? lastError.message : "Unknown network failure";
  throw new ProviderError(provider, `Network error: ${message}`, "NETWORK");
}

export function num(value: unknown, fallback = NaN): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function sortAsc<T extends { t: number }>(candles: T[]): T[] {
  return candles.slice().sort((a, b) => a.t - b.t);
}