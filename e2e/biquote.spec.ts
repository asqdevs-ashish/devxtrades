import { expect, test, type Page } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { startTdServer, stopServer, type TdServer } from "./support/td-server";
import { BiquoteHubMock } from "./support/biquote-hub";

/**
 * BiQuote (keyless public feed) end to end, hermetic:
 *  - REST https://biquote.io/api/* is answered inside the server process by e2e/support/biquote-mock.mjs
 *    (bars newest-first with isOpen, /api/latest ticks with marketState), switchable open / closed / failing;
 *  - the SignalR hub https://biquote.io/hubs/tick is answered inside the browser by e2e/support/biquote-hub.ts.
 * Prices are synthetic (XAUUSD ≈ 3000, XAGUSD ≈ 40). Every keyed provider is switched off, so gold, silver and forex
 * resolve to BiQuote. The real feed is checked by hand (see docs/TESTING_REPORT.md), not here.
 */
const SHOTS = "test-results/biquote";
const STATE_FILE = path.resolve("data/e2e/biquote-mock-state.json");
const LOG_FILE = path.resolve("data/e2e/biquote-mock-requests.jsonl");
const NATIVE = ["1m", "5m", "15m", "30m", "1h", "4h", "1D"] as const;
const SECONDS: Record<string, number> = { "1m": 60, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "4h": 14400, "1D": 86400 };
const bqInterval = (tf: string) => (tf === "1D" ? "1d" : tf);
/** BiQuote keeps 300×1m, 288×5m, 192×15m/30m, 168×1h, 180×4h, 500×1d; aggregated charts have fewer bars (2h = 168/2). */
const MIN_BARS: Record<string, number> = { "3m": 95, "2h": 80, "1W": 65 };

type Json = Record<string, any>;
type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
interface UpstreamRequest {
  t: number;
  path: string;
  symbol: string;
  interval: string | null;
  to: string | null;
}

function setMarket(market: "open" | "closed", fail: number | null = null) {
  writeFileSync(STATE_FILE, JSON.stringify({ market, fail }));
}

function upstream(): UpstreamRequest[] {
  if (!existsSync(LOG_FILE)) return [];
  return readFileSync(LOG_FILE, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as UpstreamRequest);
}

const ohlcRequests = (symbol: string, interval: string, from = 0) =>
  upstream().filter((r) => r.path === "ohlc" && r.symbol === symbol && r.interval === interval && !r.to && r.t >= from);

async function getJson(server: TdServer, p: string, init?: RequestInit): Promise<Json> {
  const res = await fetch(`${server.url}${p}`, init);
  expect(res.status, p).toBe(200);
  return (await res.json()) as Json;
}

async function engine(page: Page): Promise<Json> {
  await page.waitForFunction(() => Boolean((window as any).__devx?.charts?.[0]), undefined, { timeout: 30_000 });
  return page.evaluate(() => (window as any).__devx.charts[0].debugState());
}

/** The newest `n` candles the chart engine holds (exactly what the hook passed in). */
async function tail(page: Page, n: number): Promise<Bar[]> {
  return page.evaluate((k) => (window as any).__devx.charts[0].rawBars.slice(-k), n);
}

async function setChart(page: Page, instrumentId: string, timeframe: string) {
  await page.evaluate(
    ([id, tf]) => {
      const d = (window as any).__devx;
      const st = d.store.getState();
      st.setSlot(0, { instrumentId: id, timeframe: tf });
      st.setActiveSlot(0);
      d.updateSettings({ layout: "single", dataMode: "live" });
    },
    [instrumentId, timeframe],
  );
}

async function openChart(page: Page, server: TdServer, instrumentId: string, timeframe: string, price: number) {
  await page.goto(`${server.url}/`);
  await page.locator("canvas").first().waitFor({ state: "visible", timeout: 30_000 });
  await setChart(page, instrumentId, timeframe);
  await waitForBars(page, timeframe, price);
}

/** Until the chart shows this timeframe's BiQuote bars (contiguous mock bars, prices around `price`). */
async function waitForBars(page: Page, timeframe: string, price: number) {
  await expect
    .poll(
      async () => {
        const s = await engine(page);
        if (s.bars < 100 || Math.abs(s.lastClose - price) > price * 0.02) return "loading";
        const [a, b] = await tail(page, 2);
        return b.t - a.t;
      },
      { timeout: 30_000 },
    )
    .toBe(SECONDS[timeframe] * 1000);
}

const feed = (page: Page) => page.getByTestId("feed-status-0");
const stream = (page: Page) => page.getByTestId("chart-stream-status");

test.describe.configure({ mode: "serial" });

test.describe("BiQuote (keyless): REST history, SignalR live candles, market state", () => {
  test.use({ serviceWorkers: "block" });
  let server: TdServer | null = null;
  let hub: BiquoteHubMock | null = null;

  test.beforeAll(async ({}, testInfo) => {
    if (testInfo.project.name === "mobile") return;
    mkdirSync(SHOTS, { recursive: true });
    mkdirSync("data/e2e", { recursive: true });
    setMarket("open");
    writeFileSync(LOG_FILE, "");
    server = await startTdServer(
      3228,
      "biquote-mock",
      {
        TWELVEDATA_API_KEY: "",
        OANDA_API_KEY: "",
        OANDA_ACCOUNT_ID: "",
        ALPHAVANTAGE_API_KEY: "",
        BIQUOTE_ENABLED: "true",
        BQ_MOCK_STATE: STATE_FILE,
        BQ_MOCK_LOG: LOG_FILE,
      },
      { imports: ["e2e/support/biquote-mock.mjs"] },
    );
  });
  test.afterAll(() => stopServer(server?.child));
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "separate server: desktop run is enough");
    setMarket("open");
  });
  test.afterEach(() => {
    hub?.dispose();
    hub = null;
  });

  test("API: gold and silver on every BiQuote timeframe (plus aggregated ones); forex and oil quotes", async () => {
    const s = server!;
    for (const [id, symbol, price] of [
      ["commodity:XAU_USD", "XAUUSD", 3000],
      ["commodity:XAG_USD", "XAGUSD", 40],
    ] as const) {
      for (const tf of [...NATIVE, "3m", "2h", "1W"]) {
        const body = await getJson(s, `/api/v1/market/candles?instrument=${id}&timeframe=${tf}&limit=500&mode=live`);
        expect(body, `${id} ${tf}`).toMatchObject({ provider: "biquote", providerSymbol: symbol, status: "live" });
        const bars = body.candles as Bar[];
        expect(bars.length, `${id} ${tf} bars`).toBeGreaterThanOrEqual(MIN_BARS[tf] ?? 160);
        // Strictly ascending, consistent OHLC, prices from the feed (checked in plain JS: one expect per series).
        const invalid = bars.filter(
          (b, i) => (i > 0 && b.t <= bars[i - 1].t) || b.h < Math.max(b.o, b.c) || b.l > Math.min(b.o, b.c) || Math.abs(b.c - price) > price * 0.02,
        );
        expect(invalid, `${id} ${tf} invalid bars`).toEqual([]);
        if (tf in SECONDS) {
          // The newest bar is the open one of the current window (BiQuote's isOpen bar), not one invented locally.
          const step = SECONDS[tf] * 1000;
          expect(Math.floor(Date.now() / step) * step - bars[bars.length - 1].t).toBeLessThanOrEqual(step);
        }
        expect(body.volumeNote).toMatch(/Tick volume/);
      }
    }
    // The chart's BiQuote interval is requested, never an unsupported one (1D → "1d", 3m from 1m, 2h from 1h, 1W from 1d).
    const intervals = new Set(upstream().filter((r) => r.path === "ohlc").map((r) => r.interval));
    expect([...intervals].sort()).toEqual(["15m", "1d", "1h", "1m", "30m", "4h", "5m"]);

    for (const [id, symbol] of [
      ["commodity:XAU_USD", "XAUUSD"],
      ["commodity:XAG_USD", "XAGUSD"],
      ["forex:EUR_USD", "EURUSD"],
      ["forex:GBP_USD", "GBPUSD"],
      ["commodity:WTI_USD", "USOIL"],
      ["commodity:Brent_USD", "UKOIL"],
    ] as const) {
      const q = (await getJson(s, `/api/v1/market/quote?instrument=${id}&mode=live`)).quotes[0];
      expect(q, id).toMatchObject({ provider: "biquote", status: "live", live: true });
      expect(Number.isFinite(q.price), `${id} price`).toBe(true);
      expect(upstream().some((r) => r.path === "/api/latest" && r.symbol.split(",").includes(symbol))).toBe(true);
    }
  });

  test("Settings: connection test and provider health without any key", async () => {
    const s = server!;
    const res = await getJson(s, "/api/v1/settings/providers/biquote/test", { method: "POST" });
    expect(res).toMatchObject({ ok: true });
    expect(res.message).toMatch(/Reachable, no key needed\. XAUUSD .* \(open\)/);
    const list = await getJson(s, "/api/v1/settings/providers");
    const row = list.providers.find((p: Json) => p.id === "biquote");
    expect(row).toMatchObject({ label: "BiQuote (public)", fields: [] });
    expect(row.health.lastOkAt).toEqual(expect.any(Number));
    expect(row.health.cooldownUntil).toBeNull();
  });

  test("XAU/USD 1m: history first, then the stream; ticks move the open bar, a new minute opens one, ReceiveCandle replaces the closed bar; no reload", async ({ page }) => {
    hub = new BiquoteHubMock();
    await hub.install(page);
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    const start = Date.now();
    await openChart(page, server!, "commodity:XAU_USD", "1m", 3000);

    // Historical candles first: the hub is subscribed only after the REST history arrived.
    await expect.poll(() => hub!.callsOf("SubscribeCandles").map((c) => c.args)).toContainEqual([["XAUUSD"], "1m"]);
    const sub = hub.callsOf("Subscribe").find((c) => c.args[0]?.includes("XAUUSD"))!;
    const history = ohlcRequests("XAUUSD", "1m", start);
    expect(history.length).toBeGreaterThan(0);
    expect(history[0].t).toBeLessThan(sub.at);
    await expect(stream(page)).toHaveAttribute("data-stream", "open");
    await expect(stream(page)).toHaveAttribute("data-subscription", "open");
    await expect(stream(page)).toHaveText("● stream");

    // A drawing and the EMAs must survive the live updates.
    await page.evaluate(() => {
      const d = (window as any).__devx;
      const st = d.store.getState();
      const e = d.charts[0].debugState();
      st.setEmaList([{ id: "e9", length: 9, source: "close", color: "#38bdf8", lineWidth: 1.5, lineStyle: "solid", visible: true }]);
      st.setDrawings(d.chartKey("commodity:XAU_USD", "1m"), [
        {
          id: "e2e-bq-line",
          type: "horizontal",
          points: [{ time: e.lastTime, price: e.lastClose }],
          style: { color: "#f59e0b", lineWidth: 1, lineStyle: "solid", fillOpacity: 0.1, textColor: "#e5e7eb", fontSize: 12 },
          createdAt: Date.now(),
        },
      ]);
      (window as any).__e2eNoReload = "same page";
    });
    await expect.poll(async () => (await engine(page)).drawings.length).toBe(1);
    await page.waitForTimeout(500); // the seed tick (last quote) is applied in the next 120 ms batch

    const before = await engine(page);
    const [, open] = await tail(page, 2);
    const L = open.t;
    expect(before.lastTime).toBe(L);

    // Same minute: a new high, then a new low; open unchanged, close follows the tick, bar count unchanged.
    const p1 = +(open.h + 1.5).toFixed(3);
    hub.tick("XAUUSD", p1, L + 59_000);
    await expect.poll(async () => (await tail(page, 1))[0]).toMatchObject({ t: L, o: open.o, h: p1, c: p1 });
    await expect(feed(page)).toHaveAttribute("data-status", "live");
    const p2 = +(open.l - 1.5).toFixed(3);
    hub.tick("XAUUSD", p2, L + 59_000);
    await expect.poll(async () => (await tail(page, 1))[0]).toMatchObject({ t: L, o: open.o, h: p1, l: p2, c: p2 });
    expect((await engine(page)).bars).toBe(before.bars);

    // Next minute (by BiQuote's own timestamp): a new bar opens at the tick price.
    const p3 = +(p2 + 0.7).toFixed(3);
    hub.tick("XAUUSD", p3, L + 61_000);
    await expect.poll(async () => (await engine(page)).bars).toBe(before.bars + 1);
    expect((await tail(page, 1))[0]).toMatchObject({ t: L + 60_000, o: p3, h: p3, l: p3, c: p3, v: 1 });

    // ReceiveCandle for the minute that closed: BiQuote's own bar replaces the tick-built one exactly.
    const official = { t: L, o: open.o, h: +(p1 + 0.2).toFixed(3), l: +(p2 - 0.2).toFixed(3), c: p2, tickVolume: 321 };
    hub.candle("XAUUSD", "1m", official);
    await expect.poll(async () => (await tail(page, 2))[0]).toEqual({ t: L, o: official.o, h: official.h, l: official.l, c: official.c, v: 321 });
    expect((await tail(page, 1))[0]).toMatchObject({ t: L + 60_000, c: p3 });

    const after = await engine(page);
    expect(after.drawings.map((d: Json) => d.id)).toEqual(["e2e-bq-line"]);
    const ema = after.indicators.find((i: Json) => i.indicatorId === "ema");
    expect(ema, "EMA overlay").toBeTruthy();
    expect(ema.plots[0].length).toBe(after.bars);
    expect(Number.isFinite(ema.plots[0].last)).toBe(true);
    await expect(feed(page)).toHaveAttribute("data-status", "live");
    await expect(stream(page)).toHaveAttribute("title", /last tick/);
    expect(await page.evaluate(() => (window as any).__e2eNoReload)).toBe("same page");
    expect(pageErrors).toEqual([]);
    await page.screenshot({ path: `${SHOTS}/1-xauusd-1m-live.png` });
  });

  test("XAG/USD on 1m, 5m, 15m, 30m, 1h, 4h and 1D: the matching interval is subscribed and a tick goes LIVE on each", async ({ page }) => {
    test.setTimeout(150_000);
    hub = new BiquoteHubMock();
    await hub.install(page);
    await openChart(page, server!, "commodity:XAG_USD", "1m", 40);
    let price = 40.5;
    for (const tf of NATIVE) {
      const from = Date.now();
      if (tf !== "1m") await setChart(page, "commodity:XAG_USD", tf);
      await waitForBars(page, tf, 40);
      await expect.poll(() => hub!.callsOf("SubscribeCandles", tf === "1m" ? 0 : from).map((c) => c.args), { message: tf }).toContainEqual([["XAGUSD"], bqInterval(tf)]);
      await expect(stream(page)).toHaveText("● stream");
      const step = SECONDS[tf] * 1000;
      const last = (await tail(page, 1))[0];
      expect(Math.floor(Date.now() / step) * step - last.t, `${tf} newest bar`).toBeLessThanOrEqual(step);
      price = +(price + 0.013).toFixed(3);
      hub.tick("XAGUSD", price, Date.now());
      await expect.poll(async () => (await engine(page)).lastClose, { message: `${tf} tick` }).toBe(price);
      await expect(feed(page)).toHaveAttribute("data-status", "live");
      await page.screenshot({ path: `${SHOTS}/2-xagusd-${tf}.png` });
    }
    // Leaving a timeframe releases its candle subscription (one hub connection, reference-counted).
    const released = hub.callsOf("UnsubscribeCandles").map((c) => c.args[1]);
    for (const tf of NATIVE.slice(0, -1)) expect(released).toContain(bqInterval(tf));
    expect(hub.socketCount).toBe(1);
  });

  test("reconnect: the chart says so, subscriptions are renewed and the gap is refetched over REST", async ({ page }) => {
    hub = new BiquoteHubMock();
    await hub.install(page);
    await openChart(page, server!, "commodity:XAG_USD", "1m", 40);
    await expect(stream(page)).toHaveText("● stream");
    const L = (await tail(page, 1))[0].t;
    hub.tick("XAGUSD", 40.321, L + 58_000);
    await expect(feed(page)).toHaveAttribute("data-status", "live");
    await page.evaluate(() => ((window as any).__e2eNoReload = "same page"));

    hub.holdNegotiate();
    await hub.drop();
    await expect(stream(page)).toHaveAttribute("data-stream", "reconnecting");
    await expect(stream(page)).toHaveText("stream reconnecting…");
    // Chart history requests from now on (the 30 s REST poll cannot fire in this window).
    const refetches: string[] = [];
    page.on("request", (r) => {
      const u = new URL(r.url());
      if (u.pathname === "/api/v1/market/candles" && u.searchParams.get("instrument") === "commodity:XAG_USD" && u.searchParams.get("timeframe") === "1m" && !u.searchParams.get("endTime")) {
        refetches.push(r.url());
      }
    });
    hub.releaseNegotiate();

    await expect.poll(() => hub!.socketCount).toBe(2);
    await expect.poll(() => hub!.calls.filter((c) => c.socket === 1).map((c) => [c.target, ...c.args])).toEqual(
      expect.arrayContaining([
        ["Subscribe", ["XAGUSD"]],
        ["SubscribeCandles", ["XAGUSD"], "1m"],
      ]),
    );
    await expect(stream(page)).toHaveText("● stream");
    // Whatever happened while disconnected is fetched again over REST (BiQuote's bars are the truth for missed
    // minutes). Checked at the browser: the server may answer it from its 4 s route cache without asking BiQuote.
    await expect.poll(() => refetches.length).toBeGreaterThan(0);
    const after = (await tail(page, 1))[0].t;
    hub.tick("XAGUSD", 40.444, after + 59_000);
    await expect.poll(async () => (await engine(page)).lastClose).toBe(40.444);
    await expect(feed(page)).toHaveAttribute("data-status", "live");
    expect(await page.evaluate(() => (window as any).__e2eNoReload)).toBe("same page");
  });

  test("market closed: CLOSED with the last price, never LIVE; quotes are not live", async ({ page }) => {
    const s = server!;
    setMarket("closed");
    await new Promise((r) => setTimeout(r, 2_500)); // the server caches BiQuote answers for 2 s
    const q = (await getJson(s, "/api/v1/market/quote?instrument=commodity:XAU_USD&mode=live")).quotes[0];
    expect(q).toMatchObject({ provider: "biquote", status: "closed", live: false, changePct24h: null });
    expect(q.note).toMatch(/closed/i);
    const chart = await getJson(s, "/api/v1/market/candles?instrument=commodity:XAU_USD&timeframe=1m&limit=500&mode=live");
    expect(chart).toMatchObject({ provider: "biquote", status: "closed" });
    const lastBar = chart.candles[chart.candles.length - 1] as Bar;
    expect(lastBar.t).toBe(Math.floor(q.exchangeTs / 60_000) * 60_000); // ends at the last quote; nothing is filled in after it

    hub = new BiquoteHubMock();
    hub.market = "closed";
    hub.closedAt = q.exchangeTs;
    await hub.install(page);
    // Every status the badge shows from the first paint on (gold is already in the saved workspace).
    await page.addInitScript(() => {
      const seen: string[] = ((window as any).__e2eStatuses = []);
      setInterval(() => {
        const st = document.querySelector('[data-testid="feed-status-0"]')?.getAttribute("data-status");
        if (st && seen[seen.length - 1] !== st) seen.push(st);
      }, 50);
    });
    await page.goto(`${s.url}/`);
    await page.locator("canvas").first().waitFor({ state: "visible", timeout: 30_000 });
    await setChart(page, "commodity:XAU_USD", "1m");
    await page.waitForTimeout(1_600); // workspace saved to SQLite
    await page.reload();
    await expect(feed(page)).toHaveAttribute("data-status", "closed");
    await expect(feed(page)).toContainText("CLOSED");
    await expect.poll(() => hub!.callsOf("SubscribeCandles").map((c) => c.args)).toContainEqual([["XAUUSD"], "1m"]);
    await expect(stream(page)).toHaveAttribute("data-subscription", "closed");
    await expect(stream(page)).toHaveText("stream · market closed");
    await page.waitForTimeout(1_000);
    await expect(feed(page)).toHaveAttribute("data-status", "closed");
    const seen = (await page.evaluate(() => (window as any).__e2eStatuses)) as string[];
    expect(seen).not.toContain("live");
    expect(seen[seen.length - 1]).toBe("closed");
    expect((await engine(page)).lastTime).toBe(lastBar.t);
    await page.screenshot({ path: `${SHOTS}/3-xauusd-market-closed.png` });
  });

  test("BiQuote outage (HTTP 503): the chart reports the error instead of old data as LIVE", async () => {
    const s = server!;
    setMarket("open", 503);
    await new Promise((r) => setTimeout(r, 2_500));
    const chart = await getJson(s, "/api/v1/market/candles?instrument=commodity:XAG_USD&timeframe=5m&limit=500&mode=live");
    expect(chart.status).not.toBe("live");
    expect(chart.note).toMatch(/503/);
    const q = (await getJson(s, "/api/v1/market/quote?instrument=commodity:XAG_USD&mode=live")).quotes[0];
    expect(q.live).toBe(false);
    const list = await getJson(s, "/api/v1/settings/providers");
    expect(list.providers.find((p: Json) => p.id === "biquote").health.lastError).toMatch(/503/);
    setMarket("open");
  });
});
