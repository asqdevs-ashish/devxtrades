import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, checkServer, fetchCandles, fetchQuotes, isServerUnreachable, ServerUnreachableError, sharedRequestCount } from "./api";

function stub() {
  const seen: Array<{ url: string; signal: AbortSignal | undefined }> = [];
  const pending: Array<() => void> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      seen.push({ url: String(url), signal: init?.signal ?? undefined });
      return new Promise<Response>((resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        pending.push(() => resolve(new Response(JSON.stringify({ quotes: [{ instrumentId: "forex:EUR_USD", price: 1.1 }] }), { status: 200 })));
      });
    }),
  );
  return { seen, flush: () => pending.splice(0).forEach((f) => f()) };
}

afterEach(() => vi.unstubAllGlobals());

describe("client request sharing", () => {
  it("StrictMode mount → cleanup (abort) → mount sends ONE request and the second mount gets its answer", async () => {
    const { seen, flush } = stub();
    const first = new AbortController();
    const a = fetchQuotes(["forex:EUR_USD"], "live", first.signal);
    first.abort(); // effect cleanup
    const second = new AbortController();
    const b = fetchQuotes(["forex:EUR_USD"], "live", second.signal); // effect runs again
    await expect(a).rejects.toThrow(/aborted/);
    await new Promise((r) => setTimeout(r, 5)); // past the deferred abort
    expect(seen).toHaveLength(1);
    expect(seen[0].signal?.aborted).toBe(false);
    flush();
    await expect(b).resolves.toEqual([{ instrumentId: "forex:EUR_USD", price: 1.1 }]);
    expect(sharedRequestCount()).toBe(0);
  });

  it("aborts the HTTP request only when every caller has left", async () => {
    const { seen } = stub();
    const c1 = new AbortController();
    const c2 = new AbortController();
    const p1 = fetchCandles({ instrumentId: "forex:EUR_USD", timeframe: "1m", mode: "live", signal: c1.signal });
    const p2 = fetchCandles({ instrumentId: "forex:EUR_USD", timeframe: "1m", mode: "live", signal: c2.signal });
    expect(seen).toHaveLength(1);
    c1.abort();
    await expect(p1).rejects.toThrow(/aborted/);
    await new Promise((r) => setTimeout(r, 5));
    expect(seen[0].signal?.aborted).toBe(false);
    c2.abort();
    await expect(p2).rejects.toThrow(/aborted/);
    await new Promise((r) => setTimeout(r, 5));
    expect(seen[0].signal?.aborted).toBe(true);
    expect(sharedRequestCount()).toBe(0);
  });

  it("identical concurrent requests share one fetch; a later one (after the answer) sends a new request", async () => {
    const { seen, flush } = stub();
    const all = Promise.all([fetchQuotes(["forex:EUR_USD"], "live"), fetchQuotes(["forex:EUR_USD"], "live"), fetchQuotes(["forex:EUR_USD"], "live")]);
    expect(seen).toHaveLength(1);
    flush();
    expect((await all).every((q) => q[0].price === 1.1)).toBe(true);
    const later = fetchQuotes(["forex:EUR_USD"], "live");
    expect(seen).toHaveLength(2);
    flush();
    await later;
    // Different instruments are different requests.
    void fetchQuotes(["forex:GBP_USD"], "live");
    expect(seen).toHaveLength(3);
    flush();
  });
});

describe("server errors vs an unreachable server", () => {
  it("an HTTP 500 with the API's JSON error is an ApiError carrying the server's message (the server IS reachable)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ error: { code: "INTERNAL", message: "DEVXTRADES server error in GET /api/v1/market/quote: boom" } }), { status: 500 }),
      ),
    );
    const err = await fetchQuotes(["forex:EUR_USD"], "live").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 500, code: "INTERNAL", path: "/api/v1/market/quote" });
    expect((err as Error).message).toBe("DEVXTRADES server error in GET /api/v1/market/quote: boom");
    expect(isServerUnreachable(err)).toBe(false);
    await expect(checkServer()).resolves.toEqual({ reachable: true, error: "DEVXTRADES server error in GET /api/v1/market/quote: boom" });
  });

  it("an HTML error page (no JSON) still reads as a server error, without dumping the HTML", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<!DOCTYPE html><html>Internal Server Error</html>", { status: 500 })));
    const check = await checkServer();
    expect(check.reachable).toBe(true);
    expect(check.error).toBe("DEVXTRADES server error (HTTP 500 from /api/v1/market/status). See the server log.");
  });

  it("signed out / not configured is not a server error; the sign-in page probes the public health check", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { code: "UNAUTHENTICATED", message: "Sign in to DEVXTRADES first." } }), { status: 401 })),
    );
    await expect(checkServer()).resolves.toEqual({ reachable: true, error: null });

    const seen: string[] = [];
    vi.stubGlobal("window", { location: { pathname: "/login" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        seen.push(String(url));
        return new Response("<html>oops</html>", { status: 500 });
      }),
    );
    const check = await checkServer();
    expect(seen).toEqual(["/api/health"]);
    expect(check).toEqual({ reachable: true, error: "DEVXTRADES server error (HTTP 500 from /api/health). See the server log." });
  });

  it("a failed connection is ServerUnreachableError and only that makes checkServer report 'not reachable'", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    const err = await fetchCandles({ instrumentId: "forex:EUR_USD", timeframe: "1h", mode: "live" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ServerUnreachableError);
    expect(isServerUnreachable(err)).toBe(true);
    expect((err as Error).message).toBe("Cannot reach the DEVXTRADES server (/api/v1/market/candles): Failed to fetch");
    const check = await checkServer();
    expect(check.reachable).toBe(false);
  });

  it("aborts stay AbortErrors (never reported as a server problem)", async () => {
    stub();
    const c = new AbortController();
    const p = fetchQuotes(["forex:GBP_USD"], "live", c.signal);
    c.abort();
    const err = await p.catch((e: unknown) => e);
    expect((err as Error).name).toBe("AbortError");
    expect(isServerUnreachable(err)).toBe(false);
  });
});
