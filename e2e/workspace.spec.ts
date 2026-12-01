import { expect, test } from "@playwright/test";
import { canvasPainted, drawingCount, localState, openWorkspace, serverState, waitForSync } from "./helpers";

test.describe("DEVXTRADES workspace", () => {
  test("chart renders live Binance candles with source labels and no console errors", async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(e.message));

    await openWorkspace(page);
    await page.waitForTimeout(2500);
    expect(await canvasPainted(page)).toBeTruthy();
    await expect(page.getByText("LIVE", { exact: true }).filter({ visible: true }).first()).toBeVisible();
    if (testInfo.project.name === "desktop") {
      await expect(page.getByTestId("chart-source")).toContainText("Binance spot");
      expect(errors.filter((e) => !e.includes("WebSocket"))).toEqual([]);
    }
  });

  test("timeframe change is persisted to SQLite", async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "timeframe bar is compacted on mobile");
    await openWorkspace(page);
    await page.getByRole("button", { name: "5m", exact: true }).first().click();
    await waitForSync(page);
    const { state } = await serverState(request);
    expect(state.slots[0].timeframe).toBe("5m");
    await page.getByRole("button", { name: "15m", exact: true }).first().click();
    await waitForSync(page);
  });

  test("unsupported timeframes are disabled for end-of-day sources", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop toolbar");
    await openWorkspace(page);
    await page.getByRole("button", { name: /BTC\/USDT/ }).first().click();
    await page.getByPlaceholder(/Search/i).last().fill("USD/INR");
    await page.getByText("US Dollar / Indian Rupee").first().click();
    await page.waitForTimeout(3000);
    // ECB reference rates are daily: intraday buttons must be disabled, not silently mislabelled.
    await expect(page.getByRole("button", { name: "1m", exact: true }).first()).toBeDisabled();
    await page.getByRole("button", { name: "1D", exact: true }).first().click();
    await page.waitForTimeout(3000);
    await expect(page.getByText("HISTORICAL").first()).toBeVisible();
    // restore default instrument
    await page.getByRole("button", { name: /USD\/INR/ }).first().click();
    await page.getByPlaceholder(/Search/i).last().fill("BTCUSDT");
    await page.getByText(/BTC \/ USDT · Binance spot/).first().click();
    await waitForSync(page);
  });

  test("drawings persist after wiping the browser copy (restored from SQLite)", async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop drawing toolbar");
    await openWorkspace(page);
    const canvas = page.locator("canvas").first();
    const box = (await canvas.boundingBox())!;
    const at = (fx: number, fy: number) => page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    const before = drawingCount((await serverState(request)).state);

    await page.getByRole("button", { name: "Horizontal line", exact: true }).click();
    await at(0.4, 0.3);
    await expect(page.getByText("Horizontal line", { exact: true }).last()).toBeVisible();

    await page.getByRole("button", { name: "Shapes", exact: true }).click(); // remembered tool: rectangle
    await at(0.3, 0.55);
    await at(0.55, 0.75);

    // (clicks stay right of the drawing inspector, which floats bottom-left after each new object)
    await page.getByRole("button", { name: "Lines", exact: true }).click(); // trendline
    await at(0.45, 0.7);
    await at(0.75, 0.35);

    await page.getByRole("button", { name: "Fibonacci", exact: true }).click(); // retracement
    await at(0.35, 0.25);
    await at(0.7, 0.6);

    await waitForSync(page);
    const saved = drawingCount((await serverState(request)).state);
    expect(saved).toBe(before + 4);

    // Wipe the browser copy entirely; the workspace must come back from the database.
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.locator("canvas").first().waitFor();
    await page.waitForTimeout(2000);
    expect(drawingCount(await localState(page))).toBe(before + 4);
  });

  test("advanced tools (Gann fan, pitchfork, long position) plus undo/redo", async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop drawing toolbar");
    await openWorkspace(page);
    const canvas = page.locator("canvas").first();
    const box = (await canvas.boundingBox())!;
    const at = (fx: number, fy: number) => page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    const start = drawingCount((await serverState(request)).state);

    await page.getByRole("button", { name: "Gann", exact: true }).click();
    await at(0.35, 0.45);
    await at(0.45, 0.3);

    await page.getByRole("button", { name: "Channels & pitchfork", exact: true }).click();
    await page.getByRole("button", { name: "Channels & pitchfork", exact: true }).click(); // open flyout
    await page.getByRole("menuitem", { name: /Pitchfork/ }).click();
    await at(0.4, 0.6);
    await at(0.55, 0.3);
    await at(0.6, 0.62);

    await page.getByRole("button", { name: "Long / short position", exact: true }).click();
    await at(0.5, 0.5);
    await at(0.5, 0.65);
    await at(0.6, 0.25);
    await expect(page.getByText("Long position", { exact: true }).last()).toBeVisible();

    await waitForSync(page);
    expect(drawingCount((await serverState(request)).state)).toBe(start + 3);

    await page.getByRole("button", { name: /Undo drawing/ }).click();
    await waitForSync(page);
    expect(drawingCount((await serverState(request)).state)).toBe(start + 2);
    await page.getByRole("button", { name: /Redo drawing/ }).click();
    await waitForSync(page);
    expect(drawingCount((await serverState(request)).state)).toBe(start + 3);
  });

  test("indicator manager adds an EMA instance", async ({ page }) => {
    await openWorkspace(page);
    const before = await localState(page);
    const key = Object.keys(before?.indicators ?? {})[0];
    const beforeCount = key ? before.indicators[key].length : 5;

    await page.getByRole("button", { name: /Indicators/ }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByRole("button", { name: "EMA 200", exact: true }).first().click();
    await page.waitForTimeout(400);
    await page.keyboard.press("Escape");

    const after = await localState(page);
    const afterKey = Object.keys(after.indicators ?? {})[0];
    expect(after.indicators[afterKey].length).toBeGreaterThan(beforeCount);
  });

  test("mobile navigation exposes the watchlist sheet and drawing sheet", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "mobile only");
    await openWorkspace(page);
    await page.getByRole("button", { name: /Watchlist/ }).click();
    await expect(page.getByRole("heading", { name: "Watchlist" })).toBeVisible();
    await page.goto("/");
    await page.locator("canvas").first().waitFor();
    await page.getByRole("button", { name: /Draw/ }).first().click();
    await expect(page.getByRole("heading", { name: "Drawing tools" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Pitchfork" })).toBeVisible();
  });

  test("screener runs against live crypto data", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "screener table is wide");
    await page.goto("/screener");
    await page.getByRole("button", { name: "EMA 9 > EMA 20" }).click();
    await page.getByRole("button", { name: /Run screen/ }).click();
    await expect(page.getByText(/Results \(\d+\)/)).toBeVisible({ timeout: 45_000 });
  });
});
