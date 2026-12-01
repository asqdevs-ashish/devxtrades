import { expect, test } from "@playwright/test";
import { openWorkspace, serverState, waitForSync } from "./helpers";

test.describe("PWA", () => {
  test("manifest, icons and service worker are installable primitives", async ({ page, request }) => {
    await page.goto("/");
    const manifestHref = await page.locator('link[rel="manifest"]').getAttribute("href");
    expect(manifestHref).toBeTruthy();

    const manifest = await request.get(manifestHref!);
    expect(manifest.ok()).toBeTruthy();
    const json = await manifest.json();
    expect(json.display).toBe("standalone");
    expect(json.name).toBe("DEVXTRADES");
    expect(json.short_name).toBe("DEVXTRADES");
    const sizes = json.icons.map((i: { sizes: string }) => i.sizes);
    expect(sizes).toContain("192x192");
    expect(sizes).toContain("512x512");
    expect(json.icons.some((i: { purpose?: string }) => i.purpose === "maskable")).toBeTruthy();

    for (const icon of json.icons) {
      const res = await request.get(icon.src);
      expect(res.ok(), `icon ${icon.src} must exist`).toBeTruthy();
    }
    await expect(page).toHaveTitle("DEVXTRADES");

    const swReady = await page.evaluate(async () => {
      if (!("serviceWorker" in navigator)) return false;
      const reg = await navigator.serviceWorker.ready;
      return Boolean(reg.active);
    });
    expect(swReady).toBeTruthy();
  });

  test("offline banner appears, the shell survives a reload, and recovery clears it", async ({ page, context }) => {
    await openWorkspace(page);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await page.locator("canvas").first().waitFor();
    await page.waitForTimeout(1500);

    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await expect(page.getByText(/Offline — cached layout only/)).toBeVisible();

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator("canvas").first().waitFor({ timeout: 30_000 });
    expect(await page.locator("canvas").count()).toBeGreaterThan(0);

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.waitForTimeout(500);
    await expect(page.getByText(/Offline — cached layout only/)).toHaveCount(0);
  });
});

test.describe("Paper trading & alerts", () => {
  test("market paper order creates a position (persisted in SQLite)", async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop bottom panel");
    await openWorkspace(page);
    await page.getByRole("button", { name: "Paper trading" }).first().click();
    const submit = page.getByRole("button", { name: /Submit long 1/ }).first();
    await expect(submit).toBeEnabled({ timeout: 20_000 });
    await submit.click();
    await waitForSync(page);
    const { state } = await serverState(request);
    expect(state.paper.positions.length).toBeGreaterThan(0);
  });

  test("alert creation reaches the server alert worker", async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop bottom panel");
    await openWorkspace(page);
    await page.getByRole("button", { name: "Alerts", exact: true }).first().click();
    await page.getByPlaceholder("EMA 9 crosses 20").fill("Playwright EMA alert");
    await page.getByRole("button", { name: /Create alert/ }).click();
    await waitForSync(page);
    const { state } = await serverState(request);
    expect(state.alerts.some((a: { name: string }) => a.name === "Playwright EMA alert")).toBeTruthy();
    const worker = await (await request.get("/api/v1/alerts/worker")).json();
    expect(worker.active).toBeTruthy();
    const cycle = await (await request.post("/api/v1/alerts/worker")).json();
    expect(cycle.evaluated).toBeGreaterThanOrEqual(1);
  });
});
