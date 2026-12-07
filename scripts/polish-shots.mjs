#!/usr/bin/env node
/**
 * Captures real screenshots of the running production build for test-results/final-polish/.
 *
 *   node scripts/polish-shots.mjs before http://127.0.0.1:3220
 *   node scripts/polish-shots.mjs after  http://127.0.0.1:3220
 *
 * Nothing is edited after capture: every PNG is exactly what Chromium rendered.
 * Run it against an isolated database (SQLITE_DATABASE_PATH=data/e2e/...) — it changes theme/layout settings.
 */
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const phase = process.argv[2] ?? "after";
const base = process.argv[3] ?? "http://127.0.0.1:3220";
const outDir = resolve("test-results", "final-polish", phase);
mkdirSync(outDir, { recursive: true });
const log = [];
const note = (msg) => {
  log.push(msg);
  console.log(msg);
};

const browser = await chromium.launch();

async function setSettings(page, patch) {
  // Writes through the real store (window.__devx is exposed by the app for diagnostics) or falls back to UI clicks.
  await page.evaluate((p) => {
    const api = window.__devx;
    if (api?.updateSettings) api.updateSettings(p);
  }, patch);
}

async function openDesktop(theme = "dark") {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 950 }, colorScheme: theme });
  const page = await ctx.newPage();
  await page.goto(base + "/");
  await page.locator("canvas").first().waitFor({ state: "visible", timeout: 40_000 });
  await page.waitForTimeout(4000);
  return { ctx, page };
}

async function chartBox(page) {
  return page.locator("canvas").first().boundingBox();
}

async function shot(page, name, opts = {}) {
  const path = resolve(outDir, name);
  await page.screenshot({ path, ...opts });
  note(`saved ${phase}/${name}`);
}

const toolLabel = async (page) =>
  page.evaluate(() => {
    const active = document.querySelector('[role="toolbar"] .tool-grid-btn.active');
    return active?.getAttribute("aria-label") ?? null;
  });

// ── Desktop dark ───────────────────────────────────────────────────────────
{
  const { ctx, page } = await openDesktop("dark");
  if (phase === "after") await setSettings(page, { theme: "dark" });
  await page.waitForTimeout(500);
  await shot(page, "01-desktop-dark.png");
  const box = await chartBox(page);
  await shot(page, "02-chart-and-drawing-toolbar.png", {
    clip: { x: 0, y: box.y - 70, width: Math.min(1600, box.x + box.width), height: box.height + 70 },
  });
  // Right panel
  const aside = page.locator("aside").first();
  if (await aside.isVisible().catch(() => false)) {
    const ab = await aside.boundingBox();
    await shot(page, "03-right-panel.png", { clip: ab });
  }
  // Bottom panel
  const bottom = page.getByRole("button", { name: "Strategy tester" }).first();
  if (await bottom.isVisible().catch(() => false)) {
    await bottom.click();
    await page.waitForTimeout(800);
    const bb = await page.getByRole("button", { name: "Strategy tester" }).first().boundingBox();
    await shot(page, "04-bottom-panel.png", { clip: { x: 0, y: bb.y - 10, width: 1600, height: 950 - bb.y + 10 } });
    await page.getByRole("button", { name: "Alerts", exact: true }).first().click().catch(() => undefined);
  }

  // Fibonacci: does the tool return to cursor after completing?
  await page.getByRole("button", { name: "Fibonacci", exact: true }).click();
  const at = (fx, fy) => page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
  await at(0.35, 0.25);
  await at(0.62, 0.6);
  await page.waitForTimeout(400);
  const afterFib = await toolLabel(page);
  note(`after completing Fibonacci, active tool = ${afterFib}`);
  await shot(page, "05-fibonacci-completed.png");

  if (phase === "after") {
    // Horizontal line + rectangle
    await page.getByRole("button", { name: "Horizontal line", exact: true }).click();
    await at(0.5, 0.18);
    await page.getByRole("button", { name: "Shapes", exact: true }).click();
    await at(0.66, 0.4);
    await at(0.8, 0.62);
    await page.waitForTimeout(300);
    await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.85); // deselect
    await page.waitForTimeout(300);
    await shot(page, "06-hline-and-rectangle.png");

    // Context menu
    await page.mouse.click(box.x + box.width * 0.55, box.y + box.height * 0.45, { button: "right" });
    await page.waitForTimeout(300);
    await shot(page, "07-context-menu-dark.png");
    await page.keyboard.press("Escape");

    // Price-axis zoom
    const axisX = box.x + box.width - 30;
    const axisY = box.y + box.height * 0.4;
    await page.mouse.move(axisX, axisY);
    for (let i = 0; i < 4; i++) {
      await page.mouse.wheel(0, -120);
      await page.waitForTimeout(60);
    }
    await page.waitForTimeout(300);
    await shot(page, "08-price-scale-zoomed.png");
    await page.mouse.dblclick(axisX, axisY);
    await page.waitForTimeout(200);
  } else {
    // Baseline: wheel over the price axis
    const before = await page.evaluate(() => document.querySelector("canvas").toDataURL().length);
    const axisX = box.x + box.width - 30;
    await page.mouse.move(axisX, box.y + box.height * 0.4);
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -120);
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => document.querySelector("canvas").toDataURL().length);
    note(`baseline: wheel over price axis changed canvas = ${before !== after}`);
    await shot(page, "08-price-axis-wheel-baseline.png");
    // Baseline: right-click opens browser menu (no custom menu)
    await page.mouse.click(box.x + box.width * 0.55, box.y + box.height * 0.45, { button: "right" });
    await page.waitForTimeout(300);
    const menu = await page.locator('[role="menu"]').count();
    note(`baseline: custom context menu present = ${menu > 0}`);
    await page.keyboard.press("Escape");
  }
  await ctx.close();
}

// ── Desktop light ──────────────────────────────────────────────────────────
{
  const { ctx, page } = await openDesktop("light");
  await page.getByRole("button", { name: "Toggle theme" }).click().catch(() => undefined);
  await page.waitForTimeout(1200);
  const isLight = await page.evaluate(() => document.documentElement.classList.contains("light"));
  if (!isLight) {
    await page.getByRole("button", { name: "Toggle theme" }).click().catch(() => undefined);
    await page.waitForTimeout(800);
  }
  await shot(page, "10-desktop-light.png");
  if (phase === "after") {
    const box = await chartBox(page);
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5, { button: "right" });
    await page.waitForTimeout(300);
    await shot(page, "11-context-menu-light.png");
    await page.keyboard.press("Escape");
  }
  // back to dark for the following shots
  await page.getByRole("button", { name: "Toggle theme" }).click().catch(() => undefined);
  await page.waitForTimeout(1500);
  await ctx.close();
}

// ── After-only: layouts and resized panels / panes ─────────────────────────
if (phase === "after") {
  const { ctx, page } = await openDesktop("dark");
  const eng = (slot = 0) => page.evaluate((s) => window.__devx.charts[s].debugState(), slot);
  const drag = async (from, to, steps = 12) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps });
    await page.mouse.up();
  };
  await page.evaluate(() => {
    const d = window.__devx;
    const st = d.store.getState();
    st.updateWorkspace({ rightOpen: true, bottomOpen: true, bottomTab: "alerts", rightWidth: 272, bottomHeights: {}, chartSplitX: 0.5, chartSplitY: 0.5 });
    d.updateSettings({ paneWeights: {}, layout: "single", theme: "dark" });
  });
  await page.waitForTimeout(800);

  // Right panel resized (drag the splitter 150 px to the left).
  const sr = await page.getByTestId("split-right").boundingBox();
  await drag({ x: sr.x + sr.width / 2, y: sr.y + 260 }, { x: sr.x + sr.width / 2 - 150, y: sr.y + 260 });
  await page.waitForTimeout(500);
  note(`right panel width after drag = ${Math.round((await page.getByTestId("right-panel").boundingBox()).width)} px`);
  await shot(page, "14-right-panel-resized.png");

  // Bottom panel resized (drag 120 px up).
  const sb = await page.getByTestId("split-bottom").boundingBox();
  await drag({ x: sb.x + 400, y: sb.y + sb.height / 2 }, { x: sb.x + 400, y: sb.y + sb.height / 2 - 120 });
  await page.waitForTimeout(500);
  note(`bottom panel height after drag = ${Math.round((await page.getByTestId("bottom-panel-body").boundingBox()).height)} px`);
  await shot(page, "15-bottom-panel-resized.png");
  await page.getByTestId("split-bottom").dblclick();
  await page.getByTestId("split-right").dblclick();
  await page.waitForTimeout(500);

  // Several indicator panes (Volume, RSI, MACD), then resize two separators with the mouse.
  await page.evaluate(() => {
    const d = window.__devx;
    const st = d.store.getState();
    const slot = st.slots[0];
    const key = d.chartKey(slot.instrumentId, slot.timeframe);
    const have = (st.indicators[key] ?? []).map((i) => i.indicatorId);
    if (!have.includes("rsi")) st.addIndicator(key, "rsi");
    if (!have.includes("macd")) st.addIndicator(key, "macd");
  });
  await page.waitForTimeout(1200);
  let s = await eng();
  const box = await page.getByTestId("chart-surface-0").locator("canvas").boundingBox();
  note(`panes before resize: ${s.panes.map((p) => `${p.kind}=${Math.round(p.height)}`).join(", ")}`);
  const sep = (i) => (s.panes[i].top + s.panes[i].height + s.panes[i + 1].top) / 2;
  await drag({ x: box.x + s.plot.width * 0.5, y: box.y + sep(0) }, { x: box.x + s.plot.width * 0.5, y: box.y + sep(0) - 60 });
  s = await eng();
  if (s.panes.length > 2) {
    await drag({ x: box.x + s.plot.width * 0.5, y: box.y + sep(1) }, { x: box.x + s.plot.width * 0.5, y: box.y + sep(1) + 30 });
  }
  await page.waitForTimeout(400);
  s = await eng();
  note(`panes after resize: ${s.panes.map((p) => `${p.kind}=${Math.round(p.height)}`).join(", ")}`);
  await page.mouse.move(box.x + s.plot.width * 0.6, box.y + s.panes[0].top + s.panes[0].height * 0.5);
  await page.waitForTimeout(300);
  await shot(page, "16-indicator-panes-resized.png");

  // Two-chart and four-chart layouts.
  await page.evaluate(() => window.__devx.updateSettings({ layout: "two" }));
  await page.waitForTimeout(4500);
  await shot(page, "12-two-chart-layout.png");
  await page.evaluate(() => window.__devx.updateSettings({ layout: "four" }));
  await page.waitForTimeout(6000);
  await shot(page, "13-four-chart-layout.png");

  // Restore.
  await page.evaluate(() => {
    const d = window.__devx;
    const st = d.store.getState();
    const slot = st.slots[0];
    const key = d.chartKey(slot.instrumentId, slot.timeframe);
    for (const i of st.indicators[key] ?? []) if (i.indicatorId === "rsi" || i.indicatorId === "macd") st.removeIndicator(key, i.id);
    d.updateSettings({ layout: "single", paneWeights: {} });
  });
  await page.waitForTimeout(1800);
  await ctx.close();
}

// ── Mobile ─────────────────────────────────────────────────────────────────
for (const [name, vp] of [
  ["20-mobile-portrait.png", { width: 390, height: 844 }],
  ["21-mobile-landscape.png", { width: 844, height: 390 }],
]) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto(base + "/");
  await page.locator("canvas").first().waitFor({ state: "visible", timeout: 40_000 });
  await page.waitForTimeout(4000);
  await shot(page, name);
  if (phase === "after" && name.startsWith("20-")) {
    const box = await page.locator("canvas").first().boundingBox();
    const cdp = await ctx.newCDPSession(page);
    const x = box.x + box.width * 0.5;
    const y = box.y + box.height * 0.3;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await page.waitForTimeout(800);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(400);
    note(`mobile long-press menu visible = ${await page.getByTestId("chart-context-menu").isVisible().catch(() => false)}`);
    await shot(page, "22-mobile-long-press-menu.png");
  }
  await ctx.close();
}

await browser.close();
writeFileSync(resolve(outDir, "notes.txt"), log.join("\n") + "\n");
