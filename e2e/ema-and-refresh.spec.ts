import { expect, test, type Page } from "./fixtures";
import { signedInContext } from "./fixtures";
import { execSync, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import { openWorkspace, serverState, waitForSync } from "./helpers";

/**
 * Global EMA synchronisation and Refresh-to-live, tested through the real UI (dialogs, context menu, mouse) on the
 * production build. Engine state is read through the read-only diagnostics hook window.__devx.charts[slot].
 * Screenshots of the real app are written to test-results/ema-refresh/.
 */

const SHOTS = "test-results/ema-refresh";
mkdirSync(SHOTS, { recursive: true });

type Line = { label: string; color: string; lineWidth: number | null; lineStyle: string | null; visible: boolean; last: number | null; count: number };
type EngineState = {
  barWidth: number;
  offset: number;
  bars: number;
  lastTime: number | null;
  dataVersion: number;
  visible: { from: number; to: number };
  autoFollow: boolean;
  plot: { width: number };
  panes: Array<{ kind: string; top: number; height: number }>;
  drawings: Array<{ type: string }>;
  indicators: Array<{ indicatorId: string; label: string; visible: boolean; plots: Array<Omit<Line, "label" | "visible"> & { label: string }> }>;
};

async function eng(page: Page, slot = 0): Promise<EngineState> {
  await page.waitForFunction((s) => Boolean((window as any).__devx?.charts?.[s]), slot, { timeout: 30_000 });
  return page.evaluate((s) => (window as any).__devx.charts[s].debugState(), slot);
}

/** EMA lines the chart engine is drawing (settings + the values it computed from this chart's candles). */
async function emaLines(page: Page, slot: number): Promise<Line[]> {
  const s = await eng(page, slot);
  return s.indicators
    .filter((i) => i.indicatorId === "ema")
    .map((i) => ({ label: i.label, visible: i.visible, color: i.plots[0].color, lineWidth: i.plots[0].lineWidth, lineStyle: i.plots[0].lineStyle, last: i.plots[0].last, count: i.plots[0].count }));
}
const settingsOf = (lines: Line[]) => lines.map(({ label, color, lineWidth, lineStyle, visible }) => ({ label, color, lineWidth, lineStyle, visible }));

async function toPage(page: Page, x: number, y: number, slot = 0) {
  const box = await page.getByTestId(`chart-surface-${slot}`).locator("canvas").boundingBox();
  if (!box) throw new Error("chart canvas not visible");
  return { x: box.x + x, y: box.y + y };
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, slot = 0) {
  const a = await toPage(page, from.x, from.y, slot);
  const b = await toPage(page, to.x, to.y, slot);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 16 });
  await page.mouse.up();
}

async function openMenu(page: Page, x: number, y: number, slot = 0) {
  const p = await toPage(page, x, y, slot);
  await page.mouse.click(p.x, p.y, { button: "right" });
  const menu = page.getByTestId("chart-context-menu");
  await expect(menu).toBeVisible();
  return menu;
}

/** Pans the chart well into history (older candles), away from the live edge. */
async function panIntoHistory(page: Page, slot = 0) {
  const s = await eng(page, slot);
  const y = s.panes[0].top + 30;
  await drag(page, { x: s.plot.width * 0.15, y }, { x: s.plot.width * 0.15 + 650, y }, slot);
  await expect.poll(async () => (await eng(page, slot)).autoFollow).toBe(false);
  const after = await eng(page, slot);
  expect(after.visible.to).toBeLessThan(after.bars - 1);
  return after;
}

async function openIndicators(page: Page, slot: number) {
  await page.getByTestId(`chart-slot-${slot}`).getByRole("button", { name: /^Indicators/ }).click();
  const ema = page.getByTestId("ema-global");
  await expect(ema).toBeVisible();
  return ema;
}

async function closeDialog(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("ema-global")).toHaveCount(0);
}

/** Four panels across asset classes: Binance spot (live), ECB reference rates (historical) and a commodity. */
async function fourCharts(page: Page, emas: Array<{ length: number }> = []) {
  await openWorkspace(page);
  await page.evaluate((list) => {
    const d = (window as any).__devx;
    const st = d.store.getState();
    st.setSlot(0, { instrumentId: "crypto:binance:BTCUSDT", timeframe: "15m" });
    st.setSlot(1, { instrumentId: "crypto:binance:ETHUSDT", timeframe: "15m" });
    st.setSlot(2, { instrumentId: "forex:EUR_USD", timeframe: "1D" });
    st.setSlot(3, { instrumentId: "commodity:XAU_USD", timeframe: "1D" });
    st.setActiveSlot(0);
    st.setEmaList(list.map((e: { length: number }) => ({ id: `seed_${e.length}`, length: e.length, source: "close", color: "#38bdf8", lineWidth: 1.5, lineStyle: "solid", visible: true })));
    d.updateSettings({ layout: "four", theme: "dark", drawingMode: "return" });
  }, emas);
  for (const slot of [0, 1, 2]) await expect.poll(async () => (await eng(page, slot)).bars, { timeout: 45_000 }).toBeGreaterThan(50);
  await eng(page, 3);
}

/** Single BTCUSDT 15m chart with the default EMAs, no drawings, dark theme and the default zoom. */
async function singleChart(page: Page) {
  await openWorkspace(page);
  await page.evaluate(() => {
    const d = (window as any).__devx;
    const st = d.store.getState();
    st.setSlot(0, { instrumentId: "crypto:binance:BTCUSDT", timeframe: "15m" });
    st.setActiveSlot(0);
    st.setEmaList([
      { id: "e9", length: 9, source: "close", color: "#38bdf8", lineWidth: 1.5, lineStyle: "solid", visible: true },
      { id: "e20", length: 20, source: "close", color: "#f59e0b", lineWidth: 1.5, lineStyle: "solid", visible: true },
      { id: "e50", length: 50, source: "close", color: "#a78bfa", lineWidth: 1.5, lineStyle: "solid", visible: true },
    ]);
    const key = d.chartKey("crypto:binance:BTCUSDT", "15m");
    if ((st.drawings[key] ?? []).length) st.setDrawings(key, []);
    d.updateSettings({ layout: "single", theme: "dark", drawingMode: "return" });
  });
  await expect.poll(async () => (await eng(page)).bars, { timeout: 45_000 }).toBeGreaterThan(50);
  await page.keyboard.press("Escape");
  // This chart's saved view is shared with earlier specs (chart-interactions ends one test on "Fit all data", ≈2 px per
  // bar). Restored as is, the right margin is 30 bars instead of the normal few, and the first pan loads 1000 older
  // bars in the background. Start from the default zoom through the real menu so every measurement is this test's own.
  const s = await eng(page);
  const menu = await openMenu(page, s.plot.width * 0.6, s.panes[0].top + 40);
  await menu.getByTestId("ctx-reset").click();
  await expect
    .poll(async () => {
      const a = await eng(page);
      return a.autoFollow && a.visible.to === a.bars - 1 && a.visible.to - a.visible.from < 200;
    })
    .toBe(true);
  await expect(page.getByText("Loading older bars…")).toHaveCount(0, { timeout: 30_000 });
}

/** A second DEVXTRADES process on the same SQLite file: a cold start that can only know what was saved to disk. */
async function startFreshServer(port: number): Promise<{ child: ChildProcess; url: string }> {
  const db = process.env.E2E_DB_PATH ?? "data/e2e/e2e-test.db";
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: process.cwd(),
    env: { ...process.env, SQLITE_DATABASE_PATH: db, NODE_ENV: "production" },
    stdio: "ignore",
  });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return { child, url };
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  stopServer(child);
  throw new Error("restarted server did not come up");
}

function stopServer(child: ChildProcess) {
  if (!child.pid) return;
  if (process.platform === "win32") {
    try {
      execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: "ignore" });
    } catch {
      /* already gone */
    }
  } else child.kill("SIGTERM");
}

/**
 * These tests switch to 2- and 4-chart layouts, other symbols and the light theme. The specs that run later share
 * the E2E database and expect one BTCUSDT 15m chart, and a closing test context cannot finish the app's 800 ms
 * debounced save. So every test ends by restoring that workspace and waiting until SQLite has it.
 */
test.afterEach(async ({ page, request }) => {
  if (page.isClosed() || !page.url().startsWith("http")) return; // skipped test: nothing was opened
  await page.evaluate(() => {
    const d = (window as any).__devx;
    const st = d.store.getState();
    st.setSlot(0, { instrumentId: "crypto:binance:BTCUSDT", timeframe: "15m" });
    st.setActiveSlot(0);
    d.updateSettings({ layout: "single", theme: "dark" });
  });
  await expect
    .poll(async () => {
      const { state } = await serverState(request);
      return `${state.settings.layout}|${state.settings.theme}|${state.slots[0].instrumentId}|${state.slots[0].timeframe}`;
    }, { timeout: 15_000 })
    .toBe("single|dark|crypto:binance:BTCUSDT|15m");
});

test.describe("global EMA settings", () => {
  test.beforeEach(async ({}, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop layout (four charts, dialogs)");
  });

  test("an EMA added on chart A appears on every panel (4 charts: crypto, forex, commodity)", async ({ page, request }) => {
    await fourCharts(page);
    for (const slot of [0, 1, 2, 3]) expect(await emaLines(page, slot)).toEqual([]);

    const ema = await openIndicators(page, 0);
    await ema.getByLabel("Custom EMA length").fill("34");
    await ema.getByRole("button", { name: "Add custom EMA" }).click();
    await expect(ema.locator('[data-testid="ema-row"][data-length="34"]')).toHaveCount(1);
    await closeDialog(page);

    for (const slot of [0, 1, 2, 3]) {
      await expect.poll(async () => (await emaLines(page, slot)).map((l) => l.label)).toEqual(["EMA 34"]);
    }
    const lines = await Promise.all([0, 1, 2, 3].map((s) => emaLines(page, s)));
    const reference = settingsOf(lines[0]);
    for (const l of lines) expect(settingsOf(l)).toEqual(reference);
    // Values come from each chart's own candles: BTC, ETH and EUR/USD have very different EMA 34 values.
    const [btc, eth, eur] = lines.map((l) => l[0]);
    for (const v of [btc, eth, eur]) expect(v.count).toBeGreaterThan(0);
    expect(btc.last!).toBeGreaterThan(1000);
    expect(eth.last!).not.toBeCloseTo(btc.last!, 0);
    expect(eur.last!).toBeLessThan(10);
    await page.screenshot({ path: `${SHOTS}/01-ema-added-on-chart-a.png` });
    await page.getByTestId("chart-slot-1").screenshot({ path: `${SHOTS}/02-same-ema-on-chart-b.png` });
    await page.getByTestId("chart-slot-2").screenshot({ path: `${SHOTS}/02-same-ema-on-chart-c.png` });

    await waitForSync(page);
    const saved = (await serverState(request)).state.emaProfile;
    expect(saved.emas.map((e: { length: number }) => e.length)).toEqual([34]);
  });

  test("editing an EMA on chart B (colour, length, width, style, visibility) updates every chart; no duplicates", async ({ page }) => {
    await fourCharts(page, [{ length: 34 }]);
    let ema = await openIndicators(page, 1);
    const row = ema.locator('[data-testid="ema-row"][data-length="34"]');
    await row.getByLabel("EMA 34 colour").fill("#ff00aa");
    await row.getByLabel("EMA 34 line width").selectOption("3");
    await row.getByLabel("EMA 34 line style").selectOption("dashed");
    const len = row.getByLabel("EMA 34 length");
    await len.fill("35");
    await len.press("Enter");
    await expect(ema.locator('[data-testid="ema-row"][data-length="35"]')).toHaveCount(1);
    await expect(ema.locator('[data-testid="ema-row"]')).toHaveCount(1);
    await closeDialog(page);

    const expected = [{ label: "EMA 35", color: "#ff00aa", lineWidth: 3, lineStyle: "dashed", visible: true }];
    for (const slot of [0, 1, 2, 3]) await expect.poll(async () => settingsOf(await emaLines(page, slot))).toEqual(expected);
    await page.screenshot({ path: `${SHOTS}/03-ema-changed-globally.png` });

    // Adding the same EMA from another chart is refused: still exactly one EMA 35 everywhere.
    ema = await openIndicators(page, 3);
    await ema.getByLabel("Custom EMA length").fill("35");
    await ema.getByRole("button", { name: "Add custom EMA" }).click();
    await expect(page.getByTestId("toasts").getByText("EMA not added")).toBeVisible();
    await expect(ema.locator('[data-testid="ema-row"]')).toHaveCount(1);

    // Hidden on one chart = hidden everywhere.
    await ema.getByRole("button", { name: "Hide EMA 35" }).click();
    await closeDialog(page);
    for (const slot of [0, 1, 2, 3]) await expect.poll(async () => (await emaLines(page, slot)).map((l) => l.visible)).toEqual([false]);
    ema = await openIndicators(page, 0);
    await ema.getByRole("button", { name: "Show EMA 35" }).click();
    await closeDialog(page);
    for (const slot of [0, 1, 2, 3]) await expect.poll(async () => (await emaLines(page, slot)).map((l) => l.visible)).toEqual([true]);
  });

  test("removing an EMA on chart C removes it from every chart", async ({ page, request }) => {
    await fourCharts(page, [{ length: 35 }, { length: 89 }]);
    const ema = await openIndicators(page, 2);
    await ema.getByRole("button", { name: "Remove EMA 35" }).click();
    await expect(ema.locator('[data-testid="ema-row"]')).toHaveCount(1);
    await closeDialog(page);
    for (const slot of [0, 1, 2, 3]) await expect.poll(async () => (await emaLines(page, slot)).map((l) => l.label)).toEqual(["EMA 89"]);
    await waitForSync(page);
    expect((await serverState(request)).state.emaProfile.emas.map((e: { length: number }) => e.length)).toEqual([89]);
  });

  test("EMA 9/20/50 + custom length and colour survive symbol/timeframe/layout changes, Reload application, a fresh browser and a restart", async ({ page, browser, request }, testInfo) => {
    test.setTimeout(240_000);
    await fourCharts(page);
    const ema = await openIndicators(page, 0);
    for (const n of [9, 20, 50]) await ema.getByRole("button", { name: `EMA ${n}`, exact: true }).click();
    await ema.getByLabel("Custom EMA length").fill("77");
    await ema.getByRole("button", { name: "Add custom EMA" }).click();
    await ema.locator('[data-testid="ema-row"][data-length="20"]').getByLabel("EMA 20 colour").fill("#00c2ff");
    await expect(ema.locator('[data-testid="ema-row"]')).toHaveCount(4);
    await closeDialog(page);

    const expected = settingsOf(await emaLines(page, 0));
    expect(expected.map((l) => l.label)).toEqual(["EMA 9", "EMA 20", "EMA 50", "EMA 77"]);
    expect(expected[1].color).toBe("#00c2ff");
    for (const slot of [1, 2, 3]) await expect.poll(async () => settingsOf(await emaLines(page, slot))).toEqual(expected);

    // Timeframe and instrument switches on chart B, then a 2-chart layout: the same EMA set everywhere.
    await page.getByTestId("chart-slot-1").getByRole("button", { name: "1h", exact: true }).click();
    await expect.poll(async () => (await eng(page, 1)).bars, { timeout: 45_000 }).toBeGreaterThan(50);
    expect(settingsOf(await emaLines(page, 1))).toEqual(expected);
    await page.evaluate(() => (window as any).__devx.store.getState().setSlot(1, { instrumentId: "crypto:binance:SOLUSDT" }));
    await expect.poll(async () => (await eng(page, 1)).bars, { timeout: 45_000 }).toBeGreaterThan(50);
    expect(settingsOf(await emaLines(page, 1))).toEqual(expected);
    await page.evaluate(() => (window as any).__devx.updateSettings({ layout: "two" }));
    await expect(page.getByTestId("chart-slot-2")).toHaveCount(0);
    for (const slot of [0, 1]) expect(settingsOf(await emaLines(page, slot))).toEqual(expected);

    // Saved to SQLite (autosave, no save button).
    await waitForSync(page);
    const saved = (await serverState(request)).state.emaProfile;
    expect(saved.emas.map((e: { length: number; color: string }) => `${e.length}:${e.color}`)).toEqual(["9:#38bdf8", "20:#00c2ff", "50:#a78bfa", "77:" + expected[3].color]);

    // Right-click → Reload application.
    const s = await eng(page, 0);
    const menu = await openMenu(page, s.plot.width * 0.5, s.panes[0].top + 40);
    await Promise.all([page.waitForEvent("load"), menu.getByTestId("ctx-reload").click()]);
    for (const slot of [0, 1]) await expect.poll(async () => settingsOf(await emaLines(page, slot)), { timeout: 30_000 }).toEqual(expected);
    await page.screenshot({ path: `${SHOTS}/04-ema-after-application-refresh.png` });

    // A fresh browser profile (no localStorage): the profile comes from SQLite.
    const fresh = await signedInContext(
      await browser.newContext({ viewport: { width: 1440, height: 900 }, baseURL: testInfo.project.use.baseURL }),
      new URL(testInfo.project.use.baseURL!).origin,
    );
    const freshPage = await fresh.newPage();
    await openWorkspace(freshPage);
    await expect.poll(async () => settingsOf(await emaLines(freshPage, 0)), { timeout: 30_000 }).toEqual(expected);
    await fresh.close();

    // Restart: a newly started DEVXTRADES process on the same database file.
    const server = await startFreshServer(3212);
    try {
      const ctx = await signedInContext(await browser.newContext({ viewport: { width: 1440, height: 900 }, baseURL: server.url }), server.url);
      const restarted = await ctx.newPage();
      await openWorkspace(restarted);
      for (const slot of [0, 1]) await expect.poll(async () => settingsOf(await emaLines(restarted, slot)), { timeout: 45_000 }).toEqual(expected);
      await ctx.close();
    } finally {
      stopServer(server.child);
    }
  });
});

test.describe("Refresh chart returns to live candles", () => {
  test.beforeEach(async ({}, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop right-click");
  });

  test("from history: fetches the latest candles, jumps to the newest one, resumes auto-follow, keeps zoom; live updates continue", async ({ page }) => {
    await singleChart(page);
    const history = await panIntoHistory(page);
    await expect(page.getByTestId("go-realtime")).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/05-chart-scrolled-into-history.png` });

    const menu = await openMenu(page, history.plot.width * 0.6, history.panes[0].top + 40);
    await menu.getByTestId("ctx-refresh").hover();
    await page.screenshot({ path: `${SHOTS}/06-refresh-chart-selected.png` });
    const response = page.waitForResponse((r) => r.url().includes("/api/v1/market/candles") && r.request().method() === "GET");
    // The live stream is open, so Refresh chart must not open a second WebSocket (no duplicate subscription).
    const newSockets: string[] = [];
    page.on("websocket", (ws) => newSockets.push(ws.url()));
    await menu.getByTestId("ctx-refresh").click();
    const body = (await (await response).json()) as { candles: Array<{ t: number }>; status: string };
    const newestFetched = body.candles[body.candles.length - 1].t;

    await expect
      .poll(async () => {
        const a = await eng(page);
        return a.autoFollow && a.visible.to === a.bars - 1 && (a.lastTime ?? 0) >= newestFetched;
      }, { timeout: 20_000 })
      .toBe(true);
    const live = await eng(page);
    expect(live.barWidth).toBeCloseTo(history.barWidth, 5); // zoom kept, not "fit all data"
    expect(live.visible.from).toBeGreaterThan(history.visible.from);
    const margin = live.offset - (live.bars - 1);
    expect(margin).toBeGreaterThan(0.5); // live candle sits inside the plot with right-side spacing
    expect(margin).toBeLessThan(15);
    await expect(page.getByTestId("go-realtime")).toHaveCount(0);
    await expect(page.getByTestId("chart-surface-0").locator("canvas")).toHaveAttribute("data-realtime", "1");
    await expect(page.getByTestId("toasts").getByText(/Chart refreshed/)).toBeVisible();
    expect(newSockets).toEqual([]);
    await page.screenshot({ path: `${SHOTS}/07-returned-to-latest-candles.png` });

    // A later market update arrives without a page reload and the chart keeps following it.
    await page.evaluate(() => ((window as any).__sameDocument = true));
    await expect.poll(async () => (await eng(page)).dataVersion, { timeout: 60_000 }).toBeGreaterThan(live.dataVersion);
    const later = await eng(page);
    expect(later.autoFollow).toBe(true);
    expect(later.visible.to).toBe(later.bars - 1);
    expect(await page.evaluate(() => (window as any).__sameDocument)).toBe(true);
    await page.screenshot({ path: `${SHOTS}/08-live-auto-follow-resumed.png` });
  });

  test("keeps EMAs, other indicators, drawings, theme, timeframe, zoom and panel sizes", async ({ page }) => {
    await singleChart(page);
    await page.getByTestId("chart-slot-0").getByRole("button", { name: "1h", exact: true }).click();
    await expect.poll(async () => (await eng(page)).bars, { timeout: 45_000 }).toBeGreaterThan(50);
    await page.evaluate(() => {
      const d = (window as any).__devx;
      const st = d.store.getState();
      const key = d.chartKey("crypto:binance:BTCUSDT", "1h");
      // Known starting point: earlier specs share this database and may have left objects on BTCUSDT 1h.
      if ((st.drawings[key] ?? []).length) st.setDrawings(key, []);
      for (const c of st.indicators[key] ?? []) d.store.getState().removeIndicator(key, c.id);
      d.store.getState().addIndicator(key, "rsi");
      st.updateWorkspace({ rightWidth: 330, rightOpen: true, bottomOpen: true, bottomHeights: { ...st.workspace.bottomHeights, alerts: 250 }, bottomTab: "alerts" });
      d.updateSettings({ theme: "light" });
    });
    let s = await eng(page);
    const main = s.panes[0];
    const add = await openMenu(page, s.plot.width * 0.55, main.top + main.height * 0.4);
    await add.getByTestId("ctx-add-hline").click();
    const at = await toPage(page, s.plot.width * 0.6, main.top + main.height * 0.5);
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, -200); // zoom in
    await panIntoHistory(page);
    s = await eng(page);

    const snapshot = () =>
      page.evaluate(() => {
        const d = (window as any).__devx;
        const st = d.store.getState();
        const key = d.chartKey(st.slots[0].instrumentId, st.slots[0].timeframe);
        const size = (id: string) => {
          const r = document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect();
          return r ? [Math.round(r.width), Math.round(r.height)] : null;
        };
        return {
          emas: st.emaProfile,
          indicators: st.indicators[key],
          drawings: st.drawings[key],
          theme: st.settings.theme,
          htmlLight: document.documentElement.classList.contains("light"),
          timeframe: st.slots[0].timeframe,
          chartType: st.settings.chartType,
          workspace: st.workspace,
          right: size("right-panel"),
          bottom: size("bottom-panel"),
        };
      });
    const before = await snapshot();
    expect(before.indicators.map((i: { indicatorId: string }) => i.indicatorId)).toEqual(["rsi"]);
    expect(before.drawings).toHaveLength(1);
    expect(before.htmlLight).toBe(true);

    const menu = await openMenu(page, s.plot.width * 0.7, main.top + 30);
    await menu.getByTestId("ctx-refresh").click();
    await expect(page.getByTestId("toasts").getByText(/Chart refreshed/)).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => (await eng(page)).autoFollow).toBe(true);
    const after = await eng(page);
    expect(after.barWidth).toBeCloseTo(s.barWidth, 5);
    expect(after.panes.map((p) => p.kind)).toEqual(s.panes.map((p) => p.kind));
    expect(after.drawings.map((d) => d.type)).toEqual(["horizontal"]);
    expect((await emaLines(page, 0)).map((l) => l.label)).toEqual(["EMA 9", "EMA 20", "EMA 50"]);
    expect(await snapshot()).toEqual(before);
    await page.screenshot({ path: `${SHOTS}/09-drawings-and-indicators-preserved.png` });
    await page.evaluate(() => (window as any).__devx.updateSettings({ theme: "dark" }));
  });
});

// The PWA service worker forwards /api requests itself; page.route only sees page requests, so the SW is blocked here.
// (It never serves cached market data either way: an unreachable API is an error in both paths.)
test.describe("Refresh chart with the market feed down", () => {
  test.use({ serviceWorkers: "block" });
  test.beforeEach(async ({}, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop right-click");
  });

  test("disconnected feed: Refresh chart shows the error, keeps the cached candles at the right edge, never shows LIVE", async ({ page }) => {
    // No live stream for this page (as if the exchange socket is unreachable).
    await page.routeWebSocket(/binance/i, (ws) => ws.close());
    await singleChart(page);
    const cached = await panIntoHistory(page);

    await page.route("**/api/v1/market/**", (route) => route.abort("internetdisconnected"));
    const menu = await openMenu(page, cached.plot.width * 0.6, cached.panes[0].top + 40);
    await menu.getByTestId("ctx-refresh").click();
    await expect(page.getByTestId("toasts").getByText("Refresh failed")).toBeVisible({ timeout: 20_000 });
    const after = await eng(page);
    expect(after.bars).toBe(cached.bars); // chart not blanked
    expect(after.lastTime).toBe(cached.lastTime);
    expect(after.autoFollow).toBe(true); // moved to the latest AVAILABLE candle
    expect(after.visible.to).toBe(after.bars - 1);
    const badge = page.getByTestId("feed-status-0");
    await expect(badge).toHaveAttribute("data-status", "disconnected");
    await expect(badge).toContainText("DISCONNECTED");
    await expect(badge).not.toContainText("LIVE");
    // The app-wide badge in the top bar does not claim LIVE either while the market API is unreachable.
    await expect(page.getByTestId("app-feed-status")).toHaveAttribute("data-status", "disconnected");

    // Scrolled back into history, the button names the real feed state instead of "real-time".
    await panIntoHistory(page);
    const rt = page.getByTestId("go-realtime");
    await expect(rt).toContainText("DISCONNECTED");
    await expect(rt).toHaveClass(/realtime-btn-warn/);
    await page.screenshot({ path: `${SHOTS}/10-disconnected-refresh.png` });
    await rt.click();
    await expect.poll(async () => (await eng(page)).autoFollow).toBe(true);

    // Provider reachable again: refresh recovers and the DISCONNECTED state clears.
    await page.unroute("**/api/v1/market/**");
    await page.getByRole("button", { name: "Refresh chart" }).click();
    await expect(page.getByTestId("toasts").getByText(/Chart refreshed/)).toBeVisible({ timeout: 20_000 });
    await expect(badge).not.toHaveAttribute("data-status", "disconnected");
    await expect(page.getByTestId("app-feed-status")).toHaveCount(0);
  });
});
