import { expect, test } from "@playwright/test";
import { startTdServer, stopServer, type TdServer } from "./support/td-server";

/**
 * OPT-IN, uses your REAL saved keys (about 3 Twelve Data credits of 800/day and 1–2 Alpha Vantage requests of 25/day).
 * Checks the reported crash scenario on your actual configuration: Twelve Data key saved in Settings, a COPY of your
 * database, a separate production server. Skipped unless TD_REAL_DB points at that copy:
 *
 *   node -e "new (require('node:sqlite').DatabaseSync)('data/devxtrades.db',{readOnly:true}).exec(\"VACUUM INTO 'data/e2e/real-copy.db'\")"
 *   $env:TD_REAL_DB="data/e2e/real-copy.db"; $env:BASE_URL="http://127.0.0.1:3299"; npx playwright test e2e/provider-errors-real.spec.ts --project=desktop
 *
 * Twelve Data requests go to the real API; the preload only logs endpoint, symbol and status (never the key).
 */
const DB = process.env.TD_REAL_DB;
type Json = Record<string, any>;

test.describe.configure({ mode: "serial" });

test.describe("provider errors — real keys (opt-in)", () => {
  let server: TdServer | null = null;
  test.beforeAll(async ({}, testInfo) => {
    if (!DB || testInfo.project.name === "mobile") return;
    // Checks the Twelve Data Basic / Alpha Vantage gold path: the keyless BiQuote source (which would serve gold
    // first) is off here; BiQuote with real data is e2e/biquote-real.spec.ts.
    server = await startTdServer(3226, "provider-errors-real", { TD_MOCK_PASSTHROUGH: "1", BIQUOTE_ENABLED: "false" }, { db: DB, freshDb: false });
  });
  test.afterAll(() => stopServer(server?.child));
  test.beforeEach(({}, testInfo) => {
    test.skip(!DB, "set TD_REAL_DB to a copy of your database with a saved Twelve Data key");
    test.skip(testInfo.project.name === "mobile", "desktop only");
  });

  test("real plan from Test connection; forex / crypto / commodities separately; gold never sent to Twelve Data", async () => {
    const s = server!;
    const get = async (path: string) => {
      const res = await fetch(`${s.url}${path}`);
      expect(res.status, path).toBe(200);
      return (await res.json()) as Json;
    };

    const conn = (await (await fetch(`${s.url}/api/v1/settings/providers/twelvedata/test`, { method: "POST" })).json()) as Json;
    console.log(`[provider-errors-real] Twelve Data test: ${conn.status} — ${conn.message}`);
    expect(conn.ok).toBe(true);

    const status = await get("/api/v1/market/status");
    const td = status.providers.find((p: Json) => p.provider === "twelvedata");
    const av = status.providers.find((p: Json) => p.provider === "alphavantage");
    console.log(`[provider-errors-real] plan: ${JSON.stringify(td.plan)} · Alpha Vantage configured: ${av.configured}`);
    expect(td.plan.source).toBe("test");

    const { quotes } = await get("/api/v1/market/quote?instruments=crypto:binance:BTCUSDT,forex:EUR_USD,commodity:XAU_USD&mode=live");
    const [btc, eur, gold] = quotes as Json[];
    const show = (q: Json) => `${q.instrumentId}: ${q.provider} ${q.status}${q.errorCode ? ` ${q.errorCode}` : ""}${q.note ? ` — ${q.note}` : ""}`;
    for (const q of quotes) console.log(`[provider-errors-real] ${show(q)}`);
    expect(btc.provider).toBe("binance");
    expect(eur.provider).toBe("twelvedata");
    expect(["live", "stale", "rate_limited", "delayed"]).toContain(eur.status);

    if (!td.plan.commodities) {
      // Basic: Twelve Data is never selected for gold. With Alpha Vantage configured it serves XAU/USD (end of day).
      expect(gold.provider).not.toBe("twelvedata");
      if (av.configured) {
        expect(gold.provider).toBe("alphavantage");
        expect(gold.errorCode).not.toBe("PROVIDER_NOT_SUPPORTED");
        expect(["historical", "rate_limited", "error", "disconnected"]).toContain(gold.status);
        const intraday = await get("/api/v1/market/candles?instrument=commodity:XAU_USD&timeframe=1h&limit=50&mode=live");
        console.log(`[provider-errors-real] XAU/USD 1h: ${intraday.status} ${intraday.errorCode ?? ""} — ${intraday.note}`);
        expect(intraday).toMatchObject({ errorCode: "UNSUPPORTED_TIMEFRAME", candles: [] });
        expect(intraday.note).toMatch(/Alpha Vantage/);
      } else {
        expect(gold).toMatchObject({ status: "unavailable", errorCode: "PROVIDER_NOT_SUPPORTED" });
      }
      expect(s.calls().filter((c) => /^XA[UG]\//.test(c.symbol))).toHaveLength(0);
    }
    console.log(`[provider-errors-real] Twelve Data requests: ${JSON.stringify(s.calls().map((c) => `${c.path} ${c.symbol} → ${c.result}`))}`);
  });
});
