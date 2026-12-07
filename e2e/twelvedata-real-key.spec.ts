import { expect, test } from "@playwright/test";
import { awayFromMinuteEdge, byEndpoint, perMinute, startTdServer, stopServer, tdUsage, writeReport, type TdServer, type UpstreamCall } from "./support/td-server";

/**
 * OPT-IN, spends REAL Twelve Data credits (about 10–25 of the 800/day): measures what the app really sends with your
 * real key. Skipped unless TD_REAL_DB points at a COPY of your database that holds the encrypted key (or the key is
 * in .env.local, which `next start` loads itself):
 *
 *   node -e "new (require('node:sqlite').DatabaseSync)('data/devxtrades.db',{readOnly:true}).exec(\"VACUUM INTO 'data/e2e/real-copy.db'\")"
 *   $env:TD_REAL_DB="data/e2e/real-copy.db"; $env:BASE_URL="http://127.0.0.1:3299"; npx playwright test e2e/twelvedata-real-key.spec.ts --project=desktop
 *
 * Requests go to the real api.twelvedata.com; the preload only logs endpoint, symbol, status and the
 * api-credits-used / api-credits-left headers (never the key). Another app using the same key at the same time (e.g.
 * your `npm run dev` window) shares the per-minute credits: the headers show the account-wide count.
 */
const DB = process.env.TD_REAL_DB;
const LABEL = "real-key";
const report: Record<string, unknown> = { label: LABEL, at: new Date().toISOString() };
const record = (k: string, v: unknown) => writeReport(LABEL, report, k, v);

function summarize(calls: UpstreamCall[]) {
  return calls.map((c) => ({
    at: new Date(c.t).toISOString().slice(11, 19),
    call: `${c.path} ${c.symbol}${c.interval ? ` ${c.interval}` : ""}`,
    result: c.result,
    creditsUsed: c.creditsUsed,
    creditsLeft: c.creditsLeft,
  }));
}

/** After a 429 in some minute, the app must not send anything else in that minute. */
function sentAfter429(calls: UpstreamCall[]): UpstreamCall[] {
  const bad: UpstreamCall[] = [];
  for (const c of calls.filter((x) => x.result === 429)) bad.push(...calls.filter((x) => x.minute === c.minute && x.t > c.t));
  return bad;
}

test.describe.configure({ mode: "serial" });

test.describe("Twelve Data — real key, real credits (opt-in)", () => {
  let server: TdServer | null = null;

  test.beforeAll(async ({}, testInfo) => {
    if (!DB || testInfo.project.name === "mobile") return;
    // Twelve Data credit measurement: BiQuote (keyless, would serve gold and could be preferred) is off here.
    server = await startTdServer(3222, "td-real-key", { TD_MOCK_PASSTHROUGH: "1", BIQUOTE_ENABLED: "false" }, { db: DB, freshDb: false });
  });
  test.afterAll(() => stopServer(server?.child));
  test.beforeEach(({}, testInfo) => {
    test.skip(!DB, "set TD_REAL_DB to a copy of your database with a saved Twelve Data key");
    test.skip(testInfo.project.name === "mobile", "desktop only");
  });

  test("duplicate requests: one real credit per symbol, repeats free, gold never requested", async () => {
    const s = server!;
    const before = await tdUsage(s.url);
    expect(before.plan).toBeTruthy();
    await awayFromMinuteEdge(30_000);
    const candles = (q: string) => fetch(`${s.url}/api/v1/market/candles?${q}`).then((r) => r.json());
    const quote = (q: string) => fetch(`${s.url}/api/v1/market/quote?${q}`).then((r) => r.json());
    const burst = () =>
      Promise.all([
        ...Array.from({ length: 6 }, () => candles("instrument=forex:EUR_USD&timeframe=1m&limit=500&mode=live")),
        candles("instrument=forex:EUR_USD&timeframe=1m&limit=400&mode=live"),
        fetch(`${s.url}/api/v1/market/sources?instrument=forex:EUR_USD&timeframe=1m`).then((r) => r.json()),
        ...Array.from({ length: 6 }, () => quote("instrument=forex:EUR_USD&mode=live")),
        quote("instruments=forex:EUR_USD,forex:GBP_USD&mode=live"),
        quote("instruments=forex:GBP_USD,forex:EUR_USD&mode=live"),
      ]);
    const first = (await burst()) as Array<Record<string, any>>;
    const afterFirst = s.calls();
    await burst();
    const gold = await Promise.all([candles("instrument=commodity:XAU_USD&timeframe=1D&limit=200&mode=live"), quote("instrument=commodity:XAU_USD&mode=live")]);
    const all = s.calls();
    const series = first[0];
    const q = first[8].quotes[0];
    record("duplicateBurst", {
      clientRequestsPerBurst: first.length * 2,
      upstreamCalls: all.length,
      calls: summarize(all),
      chart: { status: series.status, provider: series.provider, bars: series.candles?.length, note: series.note ?? null },
      quote: { status: q.status, provider: q.provider, finitePrice: Number.isFinite(q.price), note: q.note ?? null },
      gold: { series: gold[0].status, quote: gold[1].quotes[0].status, note: gold[0].note },
      appUsage: await tdUsage(s.url),
    });
    // Each symbol/endpoint at most once, however many requests the browser side sent (18 + 18).
    for (const n of Object.values(byEndpoint(all))) expect(n).toBe(1);
    expect(all.length).toBeLessThanOrEqual(3);
    expect(afterFirst.length).toBe(all.length);
    expect(all.filter((c) => /^XA[UG]\//.test(c.symbol))).toHaveLength(0);
    // Never Twelve Data on Basic. With OANDA / Alpha Vantage configured gold comes from them; otherwise it is
    // PROVIDER_NOT_SUPPORTED (Twelve Data is configured, its plan does not include gold).
    expect(gold[0].provider === "twelvedata" && !gold[0].noSource).toBe(false);
    if (gold[0].noSource) expect(gold[0]).toMatchObject({ status: "unavailable", errorCode: "PROVIDER_NOT_SUPPORTED" });
    else expect(["oanda", "alphavantage"]).toContain(gold[0].provider);
    expect(sentAfter429(all)).toHaveLength(0);
    // Nothing failed was presented as success.
    if (all.some((c) => c.result === 429)) expect(["rate_limited", "delayed"]).toContain(series.status);
  });

  test("2.5-minute session: 3 Twelve Data charts + forex watchlist + gold chart", async ({ page }) => {
    test.setTimeout(300_000);
    const s = server!;
    const start = s.calls().length;
    await page.goto(`${s.url}/`);
    await page.locator("canvas").first().waitFor({ state: "visible", timeout: 30_000 });
    await page.evaluate(() => {
      const d = (window as any).__devx;
      const st = d.store.getState();
      d.updateSettings({ layout: "four", dataMode: "live" });
      st.setSlot(0, { instrumentId: "forex:EUR_USD", timeframe: "1m" });
      st.setSlot(1, { instrumentId: "forex:GBP_USD", timeframe: "15m" });
      st.setSlot(2, { instrumentId: "commodity:XAU_USD", timeframe: "1D" });
      st.setSlot(3, { instrumentId: "forex:EUR_USD", timeframe: "1h" });
    });
    const select = page.getByRole("combobox", { name: "Watchlist" }).first();
    if (await select.isVisible().catch(() => false)) {
      const forex = await select.locator("option", { hasText: "Forex majors" }).getAttribute("value");
      if (forex) await select.selectOption(forex);
    }
    await page.waitForTimeout(150_000);
    const session = s.calls().slice(start);
    const chart = await page.evaluate(() => (window as any).__devx?.charts?.[0]?.debugState());
    const u = await tdUsage(s.url);
    record("uiSession", {
      durationSec: 150,
      upstreamCalls: session.length,
      perMinute: perMinute(session),
      endpoints: byEndpoint(session),
      provider429: session.filter((c) => c.result === 429).length,
      maxAccountCreditsUsedSeenInHeaders: Math.max(0, ...session.map((c) => Number(c.creditsUsed ?? 0))),
      chartBars: chart?.bars ?? null,
      calls: summarize(session),
      appUsage: u,
    });
    for (const n of Object.values(perMinute(session))) expect(n).toBeLessThanOrEqual(8);
    expect(session.filter((c) => /^XA[UG]\//.test(c.symbol))).toHaveLength(0);
    expect(sentAfter429(session)).toHaveLength(0);
  });
});
