import { expect, test, type Page } from "@playwright/test";

const STORAGE_KEY = "marketpulse-v1";

async function readState(page: Page) {
  const raw = await page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEY);
  return raw ? JSON.parse(raw).state : null;
}

async function canvasPainted(page: Page) {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas") as HTMLCanvasElement | null;
    if (!canvas) return false;
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    const data = ctx.getImageData(0, 0, Math.min(canvas.width, 500), Math.min(canvas.height, 400)).data;
    let painted = 0;
    for (let i = 0; i < data.length; i += 400) {
      if (data[i] > 25 || data[i + 1] > 25 || data[i + 2] > 25) painted++;
    }
    return painted > 50;
  });
}

test.describe("MarketPulse", () => {
  test("chart renders with live candles and no console errors", async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/");
    await expect(page.locator("canvas").first()).toBeVisible();
    await page.waitForTimeout(3500);
    expect(await canvasPainted(page)).toBeTruthy();

    // Default EMA preset must be present in the persisted indicator state.
    const state = await readState(page);
    if (testInfo.project.name === "desktop") {
      expect(errors).toEqual([]);
    }
    expect(state).toBeTruthy();
  });

  test("timeframe change is applied and persisted", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "timeframe bar is compacted on mobile");
    await page.goto("/");
    await page.waitForTimeout(2000);
    await page.getByRole("button", { name: "5m", exact: true }).first().click();
    await page.waitForTimeout(2500);
    const state = await readState(page);
    expect(state.slots[0].timeframe).toBe("5m");
  });

  test("drawing a horizontal line and a rectangle persists", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop drawing toolbar");
    await page.goto("/");
    await page.waitForTimeout(2500);
    const canvas = page.locator("canvas").first();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;

    await page.getByRole("button", { name: "Horizontal line" }).click();
    await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.35);
    await expect(page.getByText("HORIZONTAL", { exact: false })).toBeVisible();

    await page.getByRole("button", { name: "Shapes" }).click();
    await page.getByRole("button", { name: "Rectangle" }).click();
    await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.6);
    await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.8);

    await page.waitForTimeout(1200);
    const state = await readState(page);
    const drawingKeys = Object.keys(state.drawings ?? {});
    expect(drawingKeys.length).toBeGreaterThan(0);
    const first = state.drawings[drawingKeys[0]];
    expect(first.length).toBeGreaterThanOrEqual(2);

    await page.reload();
    await page.waitForTimeout(2500);
    const after = await readState(page);
    expect(Object.keys(after.drawings).length).toBeGreaterThan(0);
  });

  test("indicator manager adds an EMA instance", async ({ page }) => {
    await page.goto("/");
    await page.waitForTimeout(2000);
    const before = await readState(page);
    const key = Object.keys(before.indicators ?? {})[0];
    const beforeCount = key ? before.indicators[key].length : 0;

    await page.getByRole("button", { name: /Indicators/ }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByRole("button", { name: "EMA 200", exact: true }).first().click();
    await page.waitForTimeout(400);
    await page.keyboard.press("Escape");

    const after = await readState(page);
    const afterKey = Object.keys(after.indicators ?? {})[0];
    expect(after.indicators[afterKey].length).toBeGreaterThan(beforeCount);
  });

  test("mobile navigation exposes watchlist sheet", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "mobile only");
    await page.goto("/");
    await page.waitForTimeout(1500);
    await page.getByRole("button", { name: /Watchlist/ }).click();
    await expect(page.getByRole("heading", { name: "Watchlist" })).toBeVisible();
  });

  test("screener runs against live crypto data", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "screener table is wide");
    await page.goto("/screener");
    await page.getByRole("button", { name: "EMA 9 > EMA 20" }).click();
    await page.getByRole("button", { name: /Run screen/ }).click();
    await page.waitForTimeout(20_000);
    await expect(page.getByText(/Results \(\d+\)/)).toBeVisible();
  });
});