import { expect, test } from "@playwright/test";

const STORAGE_KEY = "marketpulse-v1";

test.describe("PWA", () => {
  test("manifest, icons and service worker are installable primitives", async ({ page, request }) => {
    await page.goto("/");
    const manifestHref = await page.locator('link[rel="manifest"]').getAttribute("href");
    expect(manifestHref).toBeTruthy();

    const manifest = await request.get(manifestHref!);
    expect(manifest.ok()).toBeTruthy();
    const json = await manifest.json();
    expect(json.display).toBe("standalone");
    expect(json.name).toContain("MarketPulse");
    const sizes = json.icons.map((i: { sizes: string }) => i.sizes);
    expect(sizes).toContain("192x192");
    expect(sizes).toContain("512x512");

    for (const icon of json.icons) {
      const res = await request.get(icon.src);
      expect(res.ok(), `icon ${icon.src} must exist`).toBeTruthy();
    }

    const swReady = await page.evaluate(async () => {
      if (!("serviceWorker" in navigator)) return false;
      const reg = await navigator.serviceWorker.ready;
      return Boolean(reg.active);
    });
    expect(swReady).toBeTruthy();
  });

  test("offline banner appears, the shell survives a reload, and recovery clears it", async ({ page, context }) => {
    await page.goto("/");
    await page.waitForTimeout(3000);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });

    await context.setOffline(true);
    // Playwright's offline emulation does not always dispatch the browser event.
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await expect(page.getByText(/Offline — cached layout only/)).toBeVisible();

    // A reload while offline must still render the application shell.
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2500);
    expect(await page.locator("canvas").count()).toBeGreaterThan(0);
    const text = (await page.locator("body").innerText()).toLowerCase();
    expect(text).not.toMatch(/\$\d{4,}/);

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.waitForTimeout(500);
    await expect(page.getByText(/Offline — cached layout only/)).toHaveCount(0);
  });
});

test.describe("Paper trading & alerts", () => {
  test("market paper order creates a position", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop bottom panel");
    await page.goto("/");
    await page.waitForTimeout(3000);
    await page.getByRole("button", { name: "Paper trading" }).first().click();
    await page.waitForTimeout(1500);
    const submit = page.getByRole("button", { name: /Submit long 1/ }).first();
    await expect(submit).toBeEnabled();
    await submit.click();
    await page.waitForTimeout(1200);
    const state = await page.evaluate((key) => JSON.parse(window.localStorage.getItem(key)!), STORAGE_KEY);
    expect(state.state.paper.positions.length).toBeGreaterThan(0);
  });

  test("alert creation is persisted", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop bottom panel");
    await page.goto("/");
    await page.waitForTimeout(2000);
    await page.getByPlaceholder("EMA 9 crosses 20").fill("Playwright EMA alert");
    await page.getByRole("button", { name: /Create alert/ }).click();
    await page.waitForTimeout(800);
    const state = await page.evaluate((key) => JSON.parse(window.localStorage.getItem(key)!), STORAGE_KEY);
    expect(state.state.alerts.some((a: { name: string }) => a.name === "Playwright EMA alert")).toBeTruthy();
  });
});