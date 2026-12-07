import { mkdirSync } from "node:fs";
import { expect, signedInContext, test, type Page } from "./fixtures";

/**
 * Responsive audit at the nine target viewports (plus phone landscape): no horizontal scrolling on the sign-in page,
 * chart workspace, settings and other screens; the top bar fits (every control reachable); phones get the intended
 * workspace (full-width chart, bottom navigation, drawing-tools / indicator / watchlist sheets, menu sheet with theme
 * and sign-out). Screenshots: test-results/production-readiness/responsive/.
 */
const SHOTS = "test-results/production-readiness";
const VIEWPORTS: Array<[string, number, number]> = [
  ["1920x1080", 1920, 1080],
  ["1600x900", 1600, 900],
  ["1366x768", 1366, 768],
  ["1280x720", 1280, 720],
  ["1024x768", 1024, 768],
  ["768x1024", 768, 1024],
  ["430x932", 430, 932],
  ["390x844", 390, 844],
  ["360x800", 360, 800],
  ["844x390-landscape", 844, 390],
];

async function overflowX(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

/** Every visible top-bar control lies inside the viewport (nothing pushed off-screen). */
async function headerFits(page: Page) {
  return page.evaluate(() => {
    const header = document.querySelector("header");
    if (!header) return { ok: false, offscreen: ["no header"] };
    const offscreen = [...header.querySelectorAll<HTMLElement>("a,button")]
      .filter((el) => el.offsetParent !== null)
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.right > window.innerWidth + 1 || r.left < -1;
      })
      .map((el) => el.getAttribute("aria-label") || el.textContent?.trim() || el.tagName);
    return { ok: offscreen.length === 0 && header.scrollWidth <= header.clientWidth + 1, offscreen };
  });
}

test.describe("responsive audit", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "viewports are set explicitly");
  });

  for (const [name, width, height] of VIEWPORTS) {
    test(`${name}: sign-in, workspace, settings and screens fit without horizontal scrolling`, async ({ browser }, testInfo) => {
      test.setTimeout(150_000);
      mkdirSync(`${SHOTS}/responsive`, { recursive: true });
      const phone = width < 768;
      const touch = phone || name.includes("landscape");
      const origin = new URL(testInfo.project.use.baseURL!).origin;

      // Sign-in page (not signed in).
      const anon = await browser.newContext({ viewport: { width, height }, isMobile: touch, hasTouch: touch });
      const login = await anon.newPage();
      await login.goto(`${origin}/login`);
      await expect(login.getByTestId("login-submit")).toBeVisible();
      await expect(login.getByTestId("login-submit")).toBeInViewport();
      expect(await overflowX(login), `login overflows at ${name}`).toBeLessThanOrEqual(1);
      await login.screenshot({ path: `${SHOTS}/responsive/${name}-login.png` });
      await anon.close();

      const ctx = await signedInContext(await browser.newContext({ viewport: { width, height }, isMobile: touch, hasTouch: touch }), origin);
      const page = await ctx.newPage();
      await page.goto("/");
      await page.locator("canvas").first().waitFor({ state: "visible", timeout: 30_000 });
      await page.waitForTimeout(2500);
      expect(await overflowX(page), `workspace overflows at ${name}`).toBeLessThanOrEqual(1);
      const fit = await headerFits(page);
      expect(fit.offscreen, `top bar controls off-screen at ${name}`).toEqual([]);
      expect(fit.ok, `top bar overflows at ${name}`).toBe(true);
      // The chart uses the full width on phones.
      const canvas = (await page.locator('[data-testid="chart-surface-0"] canvas').boundingBox())!;
      if (phone) expect(canvas.width, "full-width chart").toBeGreaterThan(width - 4);
      // The chart stays the main surface at every size, a phone on its side included.
      const surface = (await page.getByTestId("chart-surface-0").boundingBox())!;
      expect(surface.height, `chart height at ${name}`).toBeGreaterThan(height * 0.35);
      await page.screenshot({ path: `${SHOTS}/responsive/${name}-workspace.png` });
      if (name.includes("landscape")) {
        // Short landscape: the bottom panel opens as an overlay (closed by default) instead of squeezing the chart.
        const panel = page.getByTestId("bottom-panel");
        await expect(panel).toHaveAttribute("data-overlay", "true");
        await expect(page.getByTestId("bottom-panel-body")).toHaveCount(0);
        await panel.getByRole("button", { name: /^Paper trading/ }).click();
        await expect(page.getByTestId("bottom-panel-body")).toBeVisible();
        const after = (await page.getByTestId("chart-surface-0").boundingBox())!;
        expect(Math.abs(after.height - surface.height), "the overlay does not resize the chart").toBeLessThanOrEqual(1);
        expect(await overflowX(page)).toBeLessThanOrEqual(1);
        await page.screenshot({ path: `${SHOTS}/responsive/${name}-bottom-panel-overlay.png` });
        await panel.getByRole("button", { name: "Collapse bottom panel" }).click();
        await expect(page.getByTestId("bottom-panel-body")).toHaveCount(0);
      }
      if (name === "390x844") await page.screenshot({ path: `${SHOTS}/08-mobile-portrait.png` });
      if (name === "844x390-landscape") await page.screenshot({ path: `${SHOTS}/09-mobile-landscape.png` });
      if (name === "1920x1080") await page.screenshot({ path: `${SHOTS}/10-desktop-workspace.png` });

      if (phone) {
        // Bottom navigation → watchlist sheet.
        await page.getByRole("button", { name: "Watchlist", exact: true }).click();
        await expect(page.locator(".sheet-inner").first()).toBeVisible();
        expect(await overflowX(page)).toBeLessThanOrEqual(1);
        await page.screenshot({ path: `${SHOTS}/responsive/${name}-watchlist-sheet.png` });
        await page.locator(".sheet-inner").first().getByRole("button", { name: "Close" }).click();
        // Drawing tools sheet.
        await page.getByRole("button", { name: /Draw/ }).first().click();
        await expect(page.getByRole("heading", { name: "Drawing tools" })).toBeVisible();
        await page.screenshot({ path: `${SHOTS}/responsive/${name}-drawing-sheet.png` });
        await page.locator(".sheet-inner").first().getByRole("button", { name: "Close" }).click();
        // Indicators sheet.
        await page.getByRole("button", { name: /^Indicators/ }).first().click();
        await expect(page.getByRole("dialog").first()).toBeVisible();
        const dlg = (await page.getByRole("dialog").first().boundingBox())!;
        expect(dlg.x).toBeGreaterThanOrEqual(-1);
        expect(dlg.x + dlg.width).toBeLessThanOrEqual(width + 1);
        await page.screenshot({ path: `${SHOTS}/responsive/${name}-indicators-sheet.png` });
        await page.keyboard.press("Escape");
        // Menu sheet: navigation, colour themes, account / sign-out.
        await page.getByRole("button", { name: "Menu" }).click();
        await expect(page.getByTestId("mobile-theme")).toBeVisible();
        await expect(page.getByTestId("mobile-logout")).toBeVisible();
        await page.screenshot({ path: `${SHOTS}/responsive/${name}-menu-sheet.png` });
        await page.getByRole("button", { name: "Close" }).first().click();
      } else {
        // Desktop: theme and account menus open inside the viewport.
        for (const [button, menu] of [
          ["quick-theme-button", "quick-theme-menu"],
          ["account-button", "account-menu"],
        ]) {
          const trigger = page.getByTestId(button);
          if (!(await trigger.isVisible())) continue;
          await trigger.click();
          const box = (await page.getByTestId(menu).boundingBox())!;
          expect(box.x, `${menu} left edge at ${name}`).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width, `${menu} right edge at ${name}`).toBeLessThanOrEqual(width + 1);
          await page.keyboard.press("Escape");
        }
      }

      for (const path of ["/settings?tab=appearance", "/settings?tab=security", "/markets", "/alerts", "/status"]) {
        await page.goto(path);
        await page.waitForTimeout(1200);
        expect(await overflowX(page), `${path} overflows at ${name}`).toBeLessThanOrEqual(1);
        expect((await headerFits(page)).offscreen, `top bar on ${path} at ${name}`).toEqual([]);
      }
      await page.goto("/settings?tab=appearance");
      await page.waitForTimeout(800);
      await page.screenshot({ path: `${SHOTS}/responsive/${name}-settings-appearance.png` });
      await ctx.close();
    });
  }
});
