import { expect, test } from "./fixtures";
import { signedInContext } from "./fixtures";
import { mkdirSync } from "node:fs";

test.describe("Settings → Data Providers", () => {
  test("keyless provider test hits the real API; keyed providers show what is missing", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop settings layout is enough here");
    await page.goto("/settings");
    const binance = page.getByTestId("provider-binance").first();
    await binance.getByRole("button", { expanded: false }).first().click();
    await expect(binance.getByText("Public API – No key required").first()).toBeVisible();
    await binance.getByRole("button", { name: /Test connection/ }).click();
    await expect(binance.getByRole("status")).toContainText(/Reachable\. BTCUSDT last close/, { timeout: 20_000 });

    const oanda = page.getByTestId("provider-oanda").first();
    await expect(oanda).toContainText("NOT CONFIGURED");
  });

  test("a saved key is masked, survives reload and can be removed; nothing secret reaches the browser", async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop only");
    await page.goto("/settings");
    const card = page.getByTestId("provider-alphavantage").first();
    await card.getByRole("button", { expanded: false }).first().click();
    await card.getByLabel("Alpha Vantage (free key) API key").fill("E2E-FAKE-KEY-7777");
    await card.getByRole("button", { name: "Save" }).click();
    await expect(card.getByText(/stored ••••7777/)).toBeVisible({ timeout: 20_000 });

    const api = await (await request.get("/api/v1/settings/providers")).text();
    expect(api).not.toContain("E2E-FAKE-KEY-7777");
    expect(api).toContain("••••7777");

    await page.reload();
    const again = page.getByTestId("provider-alphavantage").first();
    await again.getByRole("button", { expanded: false }).first().click();
    await expect(again.getByText(/stored ••••7777/)).toBeVisible();

    page.once("dialog", (d) => d.accept());
    await again.getByRole("button", { name: /Remove/ }).click();
    await expect(again.getByText(/stored ••••7777/)).toHaveCount(0);
  });

  test("cross-site writes are rejected", async ({ request }) => {
    const res = await request.put("/api/v1/settings/providers/twelvedata", {
      headers: { Origin: "https://evil.example", "Content-Type": "application/json" },
      data: { credentials: { apiKey: "x" } },
    });
    expect(res.status()).toBe(403);
  });

  test("backup can be created from the Data tab", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop only");
    await page.goto("/settings");
    await page.getByRole("button", { name: /Data & backup/ }).click();
    await page.getByRole("button", { name: "Create backup" }).click();
    await expect(page.getByText(/devxtrades-.*-manual\.db/).first()).toBeVisible({ timeout: 15_000 });
  });
});

const SIZES: Array<[string, number, number]> = [
  ["1920x1080", 1920, 1080],
  ["1366x768", 1366, 768],
  ["1280x720", 1280, 720],
  ["768x1024", 768, 1024],
  ["390x844", 390, 844],
  ["360x800", 360, 800],
];

test.describe("responsive layout", () => {
  for (const [name, width, height] of SIZES) {
    test(`no horizontal overflow at ${name} (chart + settings)`, async ({ browser }, testInfo) => {
      test.skip(testInfo.project.name === "mobile", "sizes are set explicitly");
      const context = await signedInContext(
        await browser.newContext({ viewport: { width, height }, isMobile: width < 768, hasTouch: width < 768 }),
        new URL(testInfo.project.use.baseURL!).origin,
      );
      const page = await context.newPage();
      mkdirSync("test-results/screens", { recursive: true });
      for (const path of ["/", "/settings"]) {
        await page.goto(path);
        if (path === "/") await page.locator("canvas").first().waitFor({ timeout: 30_000 });
        await page.waitForTimeout(2500);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, `${path} overflows horizontally at ${name}`).toBeLessThanOrEqual(1);
        await page.screenshot({ path: `test-results/screens/${name}${path === "/" ? "-chart" : "-settings"}.png` });
      }
      await context.close();
    });
  }
});
