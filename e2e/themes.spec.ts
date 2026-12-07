import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "./fixtures";
import { openWorkspace, serverState, waitForSync } from "./helpers";
import { THEME_PRESETS, hexRgb, themePalette, type ThemeMode, type ThemePresetId } from "../src/lib/theme/presets";
import { contrastRatio } from "../src/lib/theme/contrast";

/**
 * All 12 colour themes × Dark / Light on the real workspace: CSS variables, the canvas chart (engine colours and actual
 * pixels), context menu, dropdown, modal and top bar colours + contrast, that switching never resets zoom / drawings /
 * EMA colours, and that the choice persists (database + first paint after reload). Screenshots of every combination go
 * to test-results/production-readiness/themes/.
 */
const SHOTS = "test-results/production-readiness";
const MODES: ThemeMode[] = ["dark", "light"];
const DRAWING_COLOUR = "#ff00aa";

type Rgb = [number, number, number];
const toHex = ([r, g, b]: Rgb) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
function parseRgb(css: string): Rgb {
  const m = css.match(/rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
  if (!m) throw new Error(`not an rgb colour: ${css}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}
const close = (a: Rgb, b: Rgb, tol: number) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

async function engine(page: Page) {
  await page.waitForFunction(() => Boolean((window as any).__devx?.charts?.[0]), undefined, { timeout: 30_000 });
  return page.evaluate(() => (window as any).__devx.charts[0].debugState()) as Promise<{
    bars: number;
    barWidth: number;
    plot: { width: number; height: number };
    theme: { background: string; grid: string; text: string; up: string; down: string; drawing: string };
    indicators: Array<{ indicatorId: string; plots: Array<{ color: string }> }>;
  }>;
}

async function setTheme(page: Page, preset: ThemePresetId, mode: ThemeMode) {
  await page.evaluate(([p, m]) => (window as any).__devx.updateSettings({ themePreset: p, theme: m }), [preset, mode] as const);
  await expect.poll(() => page.evaluate(() => `${document.documentElement.dataset.theme}/${document.documentElement.dataset.mode}`)).toBe(`${preset}/${mode}`);
  const chartBg = themePalette(preset, mode).chartBg;
  await expect.poll(async () => (await engine(page)).theme.background).toBe(chartBg);
  await page.waitForTimeout(250); // next animation frame repainted the canvas
}

/** Most common colour of a 7×7 block around an empty chart spot (grid lines / watermark are the minority). */
async function canvasBackground(page: Page): Promise<Rgb> {
  return page.evaluate(() => {
    const eng = (window as any).__devx.charts[0];
    const pt = eng.findEmptyPoint() ?? { x: 40, y: 60 };
    const canvas = document.querySelector('[data-testid="chart-surface-0"] canvas') as HTMLCanvasElement;
    const ratio = canvas.width / canvas.getBoundingClientRect().width;
    const ctx = canvas.getContext("2d")!;
    const data = ctx.getImageData(Math.round(pt.x * ratio) - 3, Math.round(pt.y * ratio) - 3, 7, 7).data;
    const counts = new Map<string, number>();
    for (let i = 0; i < data.length; i += 4) {
      const k = `${data[i]},${data[i + 1]},${data[i + 2]}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    return best.split(",").map(Number) as [number, number, number];
  });
}

async function styleOf(page: Page, selector: string) {
  return page.locator(selector).first().evaluate((el) => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, color: cs.color };
  });
}

test.describe("12 colour themes × dark / light", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop workspace (right-click menu); mobile layout has its own spec");
  });

  test("every theme paints the app and the chart, menus / modal / dropdown stay readable, nothing resets", async ({ page }) => {
    test.setTimeout(420_000);
    mkdirSync(`${SHOTS}/themes`, { recursive: true });
    await openWorkspace(page);
    await expect.poll(async () => (await engine(page)).bars, { timeout: 30_000 }).toBeGreaterThan(50);

    // A drawing with the user's own colour, to prove themes never recolour it.
    const key = await page.evaluate((colour) => {
      const d = (window as any).__devx;
      const st = d.store.getState();
      const slot = st.slots[0];
      const k = d.chartKey(slot.instrumentId, slot.timeframe);
      const eng = d.charts[0].debugState();
      const t = eng.lastTime;
      st.setDrawings(k, [
        {
          id: "theme-spec-line",
          type: "horizontal",
          points: [{ time: t, price: eng.lastClose }],
          style: { color: colour, lineWidth: 2, lineStyle: "solid", fillOpacity: 0.1, textColor: colour, fontSize: 12 },
          createdAt: Date.now(),
        },
      ]);
      d.updateSettings({ drawingMode: "return" });
      return k;
    }, DRAWING_COLOUR);
    const before = await engine(page);
    const emaBefore = before.indicators.filter((i) => i.indicatorId === "ema").map((i) => i.plots[0].color);
    expect(emaBefore.length).toBeGreaterThan(0);

    const distinct = new Set<string>();
    for (const preset of THEME_PRESETS) {
      for (const mode of MODES) {
        const tag = `${preset.id}/${mode}`;
        const p = themePalette(preset.id, mode);
        await setTheme(page, preset.id, mode);

        // CSS variables + top bar + panels.
        const rootBg = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--bg").trim());
        expect.soft(rootBg, `${tag} --bg`).toBe(p.bg);
        const header = await styleOf(page, "header");
        expect.soft(toHex(parseRgb(header.bg)), `${tag} top bar`).toBe(p.workspace);
        const vars = await page.evaluate(() => {
          const cs = getComputedStyle(document.documentElement);
          return { panel: cs.getPropertyValue("--panel").trim(), text: cs.getPropertyValue("--text").trim(), body: getComputedStyle(document.body).color };
        });
        expect.soft(vars.panel, `${tag} --panel`).toBe(p.panel);
        expect.soft(toHex(parseRgb(vars.body)), `${tag} body text`).toBe(p.text);
        expect.soft(contrastRatio(p.text, p.panel), `${tag} panel text contrast`).toBeGreaterThanOrEqual(4.5);

        // Canvas: engine colours and real pixels.
        const eng = await engine(page);
        expect.soft(eng.theme, `${tag} engine theme`).toMatchObject({ background: p.chartBg, grid: p.grid, up: p.up, down: p.down, text: p.text });
        const px = await canvasBackground(page);
        expect.soft(close(px, hexRgb(p.chartBg), 24), `${tag} canvas pixel ${toHex(px)} vs ${p.chartBg}`).toBe(true);
        distinct.add(toHex(px));
        expect.soft(contrastRatio(p.up, p.chartBg), `${tag} up candle contrast`).toBeGreaterThanOrEqual(3);
        expect.soft(contrastRatio(p.down, p.chartBg), `${tag} down candle contrast`).toBeGreaterThanOrEqual(3);

        // Nothing reset: zoom, data, EMA colours, the user's drawing colour.
        expect.soft(eng.barWidth, `${tag} zoom kept`).toBe(before.barWidth);
        expect.soft(eng.bars, `${tag} history kept`).toBeGreaterThanOrEqual(before.bars);
        expect.soft(eng.indicators.filter((i) => i.indicatorId === "ema").map((i) => i.plots[0].color), `${tag} EMA colours kept`).toEqual(emaBefore);
        const drawingColour = await page.evaluate((k) => (window as any).__devx.store.getState().drawings[k]?.[0]?.style.color, key);
        expect.soft(drawingColour, `${tag} drawing colour kept`).toBe(DRAWING_COLOUR);

        await page.screenshot({ path: `${SHOTS}/themes/${preset.id}-${mode}.png` });

        // Context menu (right-click on an empty chart spot).
        const spot = await page.evaluate(() => (window as any).__devx.charts[0].findEmptyPoint());
        const box = (await page.getByTestId("chart-surface-0").locator("canvas").boundingBox())!;
        await page.mouse.click(box.x + spot.x, box.y + spot.y, { button: "right" });
        const menu = page.getByTestId("chart-context-menu");
        await expect(menu).toBeVisible();
        const m = await menu.evaluate((el) => ({ bg: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color }));
        expect.soft(toHex(parseRgb(m.bg)), `${tag} context menu background`).toBe(p.panel);
        expect.soft(contrastRatio(toHex(parseRgb(m.color)), toHex(parseRgb(m.bg))), `${tag} context menu contrast`).toBeGreaterThanOrEqual(7);
        await page.keyboard.press("Escape");
        await expect(menu).toBeHidden();

        // Dropdown (top-bar colour theme menu).
        await page.getByTestId("quick-theme-button").click();
        const dd = page.getByTestId("quick-theme-menu");
        await expect(dd).toBeVisible();
        const d = await dd.evaluate((el) => ({ bg: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color }));
        expect.soft(toHex(parseRgb(d.bg)), `${tag} dropdown background`).toBe(p.panel);
        expect.soft(contrastRatio(toHex(parseRgb(d.color)), toHex(parseRgb(d.bg))), `${tag} dropdown contrast`).toBeGreaterThanOrEqual(7);
        await page.keyboard.press("Escape");
        await expect(dd).toBeHidden();

        // Modal (indicators dialog).
        await page.getByRole("button", { name: /^Indicators/ }).first().click();
        const dialog = page.getByRole("dialog").first();
        await expect(dialog).toBeVisible();
        const md = await dialog.evaluate((el) => ({ bg: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color }));
        expect.soft(toHex(parseRgb(md.bg)), `${tag} modal background`).toBe(p.panel);
        expect.soft(contrastRatio(toHex(parseRgb(md.color)), toHex(parseRgb(md.bg))), `${tag} modal contrast`).toBeGreaterThanOrEqual(7);
        await page.keyboard.press("Escape");
        await expect(dialog).toBeHidden();
      }
    }
    // 24 visibly different chart backgrounds (light variants may share pure white; dark ones must all differ).
    const darkBgs = new Set(THEME_PRESETS.map((t) => themePalette(t.id, "dark").chartBg));
    expect(darkBgs.size).toBe(12);
    expect(distinct.size).toBeGreaterThanOrEqual(16);

    // Full-workspace screenshots of a few themes for the report.
    for (const [preset, mode, n] of [
      ["graphite", "dark", "a"],
      ["nord", "light", "b"],
      ["solarized", "dark", "c"],
      ["emerald", "light", "d"],
    ] as Array<[ThemePresetId, ThemeMode, string]>) {
      await setTheme(page, preset, mode);
      await page.screenshot({ path: `${SHOTS}/07${n}-workspace-${preset}-${mode}.png` });
    }

    // Clean up: default theme, no test drawing.
    await page.evaluate((k) => {
      const d = (window as any).__devx;
      d.store.getState().setDrawings(k, []);
      d.updateSettings({ themePreset: "midnight", theme: "dark" });
    }, key);
    await waitForSync(page);
  });

  test("the chosen theme persists (database + first paint after reload) and switches without a page refresh", async ({ page, request }) => {
    await openWorkspace(page);
    const navigations: string[] = [];
    page.on("framenavigated", (f) => f === page.mainFrame() && navigations.push(f.url()));
    await page.getByTestId("quick-theme-button").click();
    await page.getByTestId("quick-theme-nord").click();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("nord");
    expect(navigations).toEqual([]); // no reload
    await page.evaluate(() => (window as any).__devx.updateSettings({ theme: "light" }));
    await waitForSync(page);
    expect((await serverState(request)).state.settings).toMatchObject({ themePreset: "nord", theme: "light", themeVersion: 1 });

    // First paint after reload already uses the saved theme (inline script + cache): no flash of the default.
    await page.reload({ waitUntil: "commit" });
    await page.waitForFunction(() => document.documentElement.dataset.theme !== undefined, undefined, { timeout: 15_000 });
    const early = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, bg: document.documentElement.style.getPropertyValue("--bg") }));
    expect(early).toEqual({ theme: "nord", bg: themePalette("nord", "light").bg });
    await expect.poll(async () => (await engine(page)).theme.background).toBe(themePalette("nord", "light").chartBg);

    // A fresh browser profile (no local cache) gets it from the database.
    await page.evaluate(() => {
      localStorage.removeItem("devxtrades-theme");
      localStorage.removeItem("devxtrades-v1");
    });
    await page.reload();
    await expect.poll(() => page.evaluate(() => `${document.documentElement.dataset.theme}/${document.documentElement.dataset.mode}`), { timeout: 30_000 }).toBe("nord/light");

    await page.evaluate(() => (window as any).__devx.updateSettings({ themePreset: "midnight", theme: "dark" }));
    await waitForSync(page);
  });

  test("Settings → Appearance: previews of all 12, hover / tap preview, Apply, Cancel, theme EMA colours on request", async ({ page }) => {
    mkdirSync(SHOTS, { recursive: true });
    await page.goto("/settings?tab=appearance");
    await expect(page.getByTestId("appearance-settings")).toBeVisible();
    await expect(page.locator('[data-testid^="theme-card-"]')).toHaveCount(12);
    await page.evaluate(() => (window as any).__devx.updateSettings({ themePreset: "midnight", theme: "dark" }));
    await page.mouse.move(2, 2);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOTS}/06a-theme-previews-dark.png`, fullPage: true });
    await page.evaluate(() => (window as any).__devx.updateSettings({ theme: "light" }));
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOTS}/06b-theme-previews-light.png`, fullPage: true });
    await page.evaluate(() => (window as any).__devx.updateSettings({ theme: "dark" }));

    const root = () => page.evaluate(() => document.documentElement.dataset.theme);
    // Hover previews the whole app, leaving reverts. Nothing is saved.
    await page.getByTestId("theme-card-dracula").hover();
    await expect.poll(root).toBe("dracula");
    await page.mouse.move(2, 2);
    await expect.poll(root).toBe("midnight");
    // Click = preview with Apply / Cancel.
    await page.getByTestId("theme-card-amber").click();
    await page.mouse.move(2, 2);
    await expect(page.getByTestId("theme-preview-bar")).toBeVisible();
    await expect.poll(root).toBe("amber");
    expect(await page.evaluate(() => (window as any).__devx.store.getState().settings.themePreset)).toBe("midnight");
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.mouse.move(2, 2); // the cursor may now rest on a card, which would preview it
    await expect.poll(root).toBe("midnight");
    await page.getByTestId("theme-card-forest").click();
    await page.getByTestId("theme-apply").click();
    await page.mouse.move(2, 2);
    await expect.poll(root).toBe("forest");
    expect(await page.evaluate(() => (window as any).__devx.store.getState().settings.themePreset)).toBe("forest");

    // EMA colours change only when asked.
    const emaColours = () => page.evaluate(() => (window as any).__devx.store.getState().emaProfile.emas.map((e: { color: string }) => e.color));
    const original = await emaColours();
    await page.getByTestId("apply-theme-ema-colours").click();
    const palette = themePalette("forest", "dark").indicatorPalette;
    await expect.poll(emaColours).toEqual(original.map((_: string, i: number) => palette[i % palette.length]));
    // Restore the user's colours exactly.
    await page.evaluate((cols) => {
      const st = (window as any).__devx.store.getState();
      st.setEmaList(st.emaProfile.emas.map((e: { color: string }, i: number) => ({ ...e, color: cols[i] })));
      (window as any).__devx.updateSettings({ themePreset: "midnight", theme: "dark" });
    }, original);
    await expect.poll(emaColours).toEqual(original);
    await waitForSync(page);
  });
});
