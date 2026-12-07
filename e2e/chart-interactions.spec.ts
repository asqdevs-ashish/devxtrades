import { expect, test, type Page } from "./fixtures";
import { signedInContext } from "./fixtures";
import { DRAWING_TOOLS, VARIABLE_POINTS } from "../src/lib/chart/drawings";
import { localState, openWorkspace, serverState, waitForSync } from "./helpers";

/**
 * Real-interaction tests for the chart: every gesture goes through the mouse / keyboard / touch like a user would.
 * The engine's read-only debug state (window.__devx.charts[slot].debugState()) is used to check the result.
 */

type Pane = { id: string; kind: string; top: number; height: number; min: number; max: number; auto: boolean };
type EngineState = {
  tool: string;
  draftPoints: number;
  selectedId: string | null;
  barWidth: number;
  offset: number;
  bars: number;
  firstTime: number | null;
  lastTime: number | null;
  visible: { from: number; to: number; fromTime: number | null; toTime: number | null };
  autoFollow: boolean;
  plot: { width: number; height: number; axisWidth: number; timeHeight: number };
  panes: Pane[];
  drawings: Array<{ id: string; type: string; points: Array<{ time: number; price: number }>; locked: boolean; hidden: boolean }>;
};

const GROUP_LABEL: Record<string, string> = {
  Lines: "Lines",
  Shapes: "Shapes",
  Channels: "Channels & pitchfork",
  Fibonacci: "Fibonacci",
  Gann: "Gann",
  Patterns: "Patterns (Elliott, ABCD, H&S)",
  Annotation: "Text, notes & brushes",
  Measure: "Measure",
  Trading: "Long / short position",
};

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function eng(page: Page, slot = 0): Promise<EngineState> {
  // After a reload / layout change the chart mounts again: wait for its engine before reading it.
  await page.waitForFunction((s) => Boolean((window as any).__devx?.charts?.[s]), slot, { timeout: 30_000 });
  return page.evaluate((s) => (window as any).__devx.charts[s].debugState(), slot);
}

async function canvasBox(page: Page, slot = 0) {
  const box = await page.getByTestId(`chart-surface-${slot}`).locator("canvas").boundingBox();
  if (!box) throw new Error("chart canvas not visible");
  return box;
}

/** Opens the workspace, waits for candles and puts the chart in a known state (cursor, no drawings, dark theme). */
async function openChart(page: Page) {
  await openWorkspace(page);
  await expect.poll(async () => (await eng(page)).bars, { timeout: 30_000 }).toBeGreaterThan(50);
  await page.evaluate(() => {
    const d = (window as any).__devx;
    const st = d.store.getState();
    const slot = st.slots[0];
    const key = d.chartKey(slot.instrumentId, slot.timeframe);
    if ((st.drawings[key] ?? []).length) st.setDrawings(key, []);
    if (st.settings.drawingMode !== "return" || st.settings.theme !== "dark") d.updateSettings({ drawingMode: "return", theme: "dark" });
  });
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await eng(page)).drawings.length).toBe(0);
}

/** Canvas-relative → page coordinates. */
async function toPage(page: Page, x: number, y: number, slot = 0) {
  const box = await canvasBox(page, slot);
  return { x: box.x + x, y: box.y + y };
}

async function clickAt(page: Page, x: number, y: number, opts: { button?: "left" | "right" } = {}) {
  const p = await toPage(page, x, y);
  await page.mouse.click(p.x, p.y, opts);
}

async function dragOnCanvas(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 12) {
  const a = await toPage(page, from.x, from.y);
  const b = await toPage(page, to.x, to.y);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps });
  await page.mouse.up();
}

async function pickTool(page: Page, label: string, group: string) {
  if (label === "Horizontal line") {
    await page.getByRole("button", { name: "Horizontal line", exact: true }).click();
    return;
  }
  await page.getByRole("button", { name: `More ${GROUP_LABEL[group]} tools` }).click();
  await page.getByRole("menuitem", { name: new RegExp(`^${esc(label)}\\s*(\\d+ pt|n pts|drag)$`) }).click();
}

/** Points spread over the main price pane (right of the drawing inspector, below the draft hint). */
function mainPoints(s: EngineState) {
  const main = s.panes[0];
  const w = s.plot.width;
  const ys = [0.32, 0.62, 0.4, 0.7, 0.36, 0.58, 0.45];
  const xs = [0.32, 0.4, 0.48, 0.56, 0.64, 0.72, 0.8];
  return xs.map((fx, i) => ({ x: Math.round(w * fx), y: Math.round(main.top + main.height * ys[i]) }));
}

async function clearDrawings(page: Page) {
  await page.evaluate(() => {
    const d = (window as any).__devx;
    const st = d.store.getState();
    const key = d.chartKey(st.slots[0].instrumentId, st.slots[0].timeframe);
    if ((st.drawings[key] ?? []).length) st.setDrawings(key, []);
  });
  await expect.poll(async () => (await eng(page)).drawings.length).toBe(0);
}

async function openMenuAt(page: Page, x: number, y: number) {
  await clickAt(page, x, y, { button: "right" });
  const menu = page.getByTestId("chart-context-menu");
  await expect(menu).toBeVisible();
  return menu;
}

test.describe("Chart interactions", () => {
  test.describe.configure({ timeout: 120_000 });

  test("every drawing tool returns to the cursor after it is completed", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop drawing toolbar");
    test.setTimeout(300_000);
    await openChart(page);
    const tools = DRAWING_TOOLS.filter((t) => t.group !== "Cursor");
    expect(tools.length).toBeGreaterThan(40);
    for (const t of tools) {
      // Each tool is checked on its own (an empty chart), so pan/select/move are unambiguous.
      await clearDrawings(page);
      // Start at the latest bar (the previous tool's pan scrolled into history).
      const rt = page.getByTestId("go-realtime");
      if (await rt.isVisible()) await rt.click();
      await expect.poll(async () => (await eng(page)).autoFollow).toBe(true);
      await pickTool(page, t.label, t.group);
      await expect.poll(async () => (await eng(page)).tool, { message: `${t.label} selected` }).toBe(t.type);
      const s = await eng(page);
      const pts = mainPoints(s);
      if (t.points === 0) {
        // Brush / highlighter: press, drag, release.
        await dragOnCanvas(page, pts[0], pts[2], 10);
      } else {
        const n = t.points === VARIABLE_POINTS ? 3 : t.points;
        for (let i = 0; i < n; i++) {
          await clickAt(page, pts[i].x, pts[i].y);
          if (i < n - 1 || t.points === VARIABLE_POINTS) {
            // Multi-point tools stay active until the last point.
            const mid = await eng(page);
            expect(mid.tool, `${t.label} still active after point ${i + 1}`).toBe(t.type);
            expect(mid.draftPoints).toBe(i + 1);
          }
        }
        if (t.points === VARIABLE_POINTS) {
          await page.getByTestId("chart-surface-0").locator("canvas").focus();
          await page.keyboard.press("Enter");
        }
      }
      // 3–4. Completed, and the chart is back in Cursor mode.
      await expect.poll(async () => (await eng(page)).tool, { message: `${t.label} returns to cursor` }).toBe("cursor");
      const after = await eng(page);
      expect(after.drawings.length, `${t.label} created exactly one object`).toBe(1);
      const created = after.drawings[0];
      expect(created.type).toBe(t.type);
      await expect(page.getByRole("button", { name: "Cursor", exact: true })).toHaveClass(/active/);
      // Following real-time resumes once the object is finished (it is paused only while points are placed).
      expect(after.autoFollow, `${t.label}: still following real-time`).toBe(true);
      await expect(rt).toHaveCount(0);
      if (t.type === "text") await page.keyboard.press("Escape"); // leave the auto-focused label field

      // 5. A drag on empty chart space now pans (it does not start another object or move this one).
      const empty = await page.evaluate(() => (window as any).__devx.charts[0].findEmptyPoint());
      expect(empty, `${t.label}: empty spot to pan from`).not.toBeNull();
      const beforePan = await eng(page);
      await dragOnCanvas(page, empty!, { x: empty!.x + 70, y: empty!.y }, 8);
      const panned = await eng(page);
      expect(panned.offset, `${t.label}: chart panned`).toBeLessThan(beforePan.offset - 3);
      expect(panned.drawings.length).toBe(1);
      expect(panned.drawings[0].points).toEqual(created.points);
      expect(panned.tool).toBe("cursor");

      // 6. Click selects the drawing.
      const body = await page.evaluate((id) => (window as any).__devx.charts[0].findBodyPoint(id), created.id);
      expect(body, `${t.label}: body point`).not.toBeNull();
      await clickAt(page, body!.x, body!.y);
      await expect.poll(async () => (await eng(page)).selectedId, { message: `${t.label} selected by click` }).toBe(created.id);

      // 7–8. Dragging the body moves it: the stored coordinates change.
      await dragOnCanvas(page, body!, { x: body!.x + 26, y: body!.y + 30 }, 10);
      const moved = await eng(page);
      expect(moved.drawings[0].points, `${t.label} moved`).not.toEqual(created.points);
      expect(moved.drawings[0].points.length).toBe(created.points.length);
      await page.keyboard.press("Escape");
    }

    // Remove all drawings from the context menu; one undo brings them back.
    await pickTool(page, "Horizontal line", "Lines");
    const s0 = await eng(page);
    await clickAt(page, mainPoints(s0)[0].x, mainPoints(s0)[0].y);
    const s1 = await eng(page);
    const count = s1.drawings.length;
    expect(count).toBeGreaterThan(0);
    const menu = await openMenuAt(page, s1.plot.width * 0.9, s1.panes[0].top + 30);
    await menu.getByTestId("ctx-remove-drawings").click();
    await expect.poll(async () => (await eng(page)).drawings.length).toBe(0);
    await page.getByRole("button", { name: /Undo drawing/ }).click();
    await expect.poll(async () => (await eng(page)).drawings.length).toBe(count);
    await clearDrawings(page);
  });

  test("Escape and right-click cancel an unfinished drawing; keep-drawing mode stays active", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop drawing toolbar");
    await openChart(page);
    let s = await eng(page);
    const pts = mainPoints(s);

    await pickTool(page, "Trendline", "Lines");
    await clickAt(page, pts[0].x, pts[0].y);
    expect((await eng(page)).draftPoints).toBe(1);
    await expect(page.getByTestId("draft-hint")).toContainText("click point 2 of 2");
    await page.keyboard.press("Escape");
    s = await eng(page);
    expect(s.tool).toBe("cursor");
    expect(s.draftPoints).toBe(0);
    expect(s.drawings.length).toBe(0);
    await expect(page.getByTestId("draft-hint")).toHaveCount(0);

    await pickTool(page, "Triangle", "Shapes");
    await clickAt(page, pts[0].x, pts[0].y);
    await clickAt(page, pts[1].x, pts[1].y);
    await clickAt(page, pts[2].x + 40, pts[2].y, { button: "right" });
    s = await eng(page);
    expect(s.tool).toBe("cursor");
    expect(s.drawings.length).toBe(0);
    await expect(page.getByTestId("chart-context-menu")).toHaveCount(0); // the right-click only cancelled

    // Settings → Drawing behaviour → Keep Drawing Mode Active.
    await page.getByRole("button", { name: "Chart settings" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Chart settings" });
    await dialog.getByRole("radio", { name: /Keep Drawing Mode Active/ }).check();
    await dialog.getByRole("button", { name: "Close" }).click();
    expect((await localState(page)).settings.drawingMode).toBe("stay");

    await pickTool(page, "Horizontal line", "Lines");
    await clickAt(page, pts[0].x, pts[0].y);
    await clickAt(page, pts[1].x, pts[1].y);
    s = await eng(page);
    expect(s.tool).toBe("horizontal");
    expect(s.drawings.length).toBe(2);
    await page.keyboard.press("Escape");
    expect((await eng(page)).tool).toBe("cursor");

    // The setting survives a reload, then back to the default.
    await page.reload();
    await expect.poll(async () => (await eng(page)).bars, { timeout: 30_000 }).toBeGreaterThan(50);
    expect((await localState(page)).settings.drawingMode).toBe("stay");
    await page.goto("/settings");
    await page.getByRole("button", { name: /Chart & drawing/ }).click();
    const radio = page.getByRole("radio", { name: /Return to Cursor After Drawing/ });
    await radio.check();
    await expect(radio).toBeChecked();
    await waitForSync(page);
  });

  test("wheel on the price axis zooms prices only; wheel on the chart zooms time at the pointer", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "mouse wheel");
    await openChart(page);
    await page.evaluate(() => {
      (window as any).__wheel = [];
      window.addEventListener("wheel", (e) => (window as any).__wheel.push(e.defaultPrevented));
    });
    let s = await eng(page);
    const main = s.panes[0];
    const axisX = s.plot.width + 30;
    const midY = main.top + main.height / 2;
    const priceAt = (st: EngineState, y: number) => {
      const p = st.panes[0];
      return p.max - ((y - p.top) / p.height) * (p.max - p.min);
    };
    const anchorPrice = priceAt(s, midY - 40);
    const before = s;

    let at = await toPage(page, axisX, midY - 40);
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, -400);
    await expect.poll(async () => (await eng(page)).panes[0].auto).toBe(false);
    s = await eng(page);
    const rangeBefore = before.panes[0].max - before.panes[0].min;
    const rangeAfter = s.panes[0].max - s.panes[0].min;
    expect(rangeAfter).toBeLessThan(rangeBefore * 0.8);
    expect(Math.abs(priceAt(s, midY - 40) - anchorPrice)).toBeLessThan(rangeBefore * 0.02); // pointer price stays put
    expect(s.barWidth).toBeCloseTo(before.barWidth, 5); // time scale untouched
    expect(s.visible.from).toBe(before.visible.from);
    expect(s.visible.to).toBe(before.visible.to);
    // Other panes keep auto scale (each pane is independent).
    for (const p of s.panes.slice(1)) expect(p.auto).toBe(true);

    // Zoom out on the axis past the original range.
    await page.mouse.wheel(0, 900);
    s = await eng(page);
    expect(s.panes[0].max - s.panes[0].min).toBeGreaterThan(rangeAfter);

    // Wheel over the chart: horizontal zoom anchored at the pointer, price scale stays manual.
    const px = Math.round(s.plot.width * 0.6);
    const idxBefore = await page.evaluate((x) => (window as any).__devx.charts[0].indexForX(x), px);
    at = await toPage(page, px, midY);
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, -300);
    const zoomed = await eng(page);
    expect(zoomed.barWidth).toBeGreaterThan(s.barWidth * 1.3);
    const idxAfter = await page.evaluate((x) => (window as any).__devx.charts[0].indexForX(x), px);
    expect(Math.abs(idxAfter - idxBefore)).toBeLessThan(1);

    // The page itself never scrolls or zooms; every wheel was consumed by the chart.
    expect(await page.evaluate(() => [window.scrollY, document.documentElement.scrollTop, window.visualViewport?.scale ?? 1])).toEqual([0, 0, 1]);
    const prevented: boolean[] = await page.evaluate(() => (window as any).__wheel);
    expect(prevented.length).toBeGreaterThan(0);
    expect(prevented.every(Boolean)).toBe(true);

    // Double-click on the price axis restores auto scale.
    at = await toPage(page, axisX, midY);
    await page.mouse.dblclick(at.x, at.y);
    await expect.poll(async () => (await eng(page)).panes[0].auto).toBe(true);
  });

  test("price-axis drag keeps the new scale (no snap-back) and time-axis drag zooms time", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "mouse drag");
    await openChart(page);
    const s = await eng(page);
    const main = s.panes[0];
    const axisX = s.plot.width + 30;
    await dragOnCanvas(page, { x: axisX, y: main.top + main.height / 2 }, { x: axisX, y: main.top + main.height / 2 + 90 }, 15);
    const dragged = await eng(page);
    expect(dragged.panes[0].auto).toBe(false);
    const range = dragged.panes[0].max - dragged.panes[0].min;
    expect(range).toBeGreaterThan((s.panes[0].max - s.panes[0].min) * 1.3);
    // Live ticks keep arriving; the manual scale must not jump back.
    await page.waitForTimeout(3000);
    const later = await eng(page);
    expect(later.panes[0].auto).toBe(false);
    expect(later.panes[0].max - later.panes[0].min).toBeCloseTo(range, 6);
    // Corner button toggles back to auto.
    await page.mouse.dblclick((await toPage(page, axisX, main.top + 40)).x, (await toPage(page, axisX, main.top + 40)).y);
    await expect.poll(async () => (await eng(page)).panes[0].auto).toBe(true);

    // Time axis: drag left compresses (more bars), double-click resets.
    const timeY = s.plot.height + s.plot.timeHeight / 2;
    await dragOnCanvas(page, { x: s.plot.width * 0.5, y: timeY }, { x: s.plot.width * 0.5 + 120, y: timeY }, 10);
    const tz = await eng(page);
    expect(tz.barWidth).toBeLessThan(s.barWidth * 0.75);
    const at = await toPage(page, s.plot.width * 0.5, timeY);
    await page.mouse.dblclick(at.x, at.y);
    await expect.poll(async () => Math.abs((await eng(page)).barWidth - s.barWidth)).toBeLessThan(0.01);
  });

  test("panning into history stops auto-follow, keeps the view still, loads older bars; Go to real-time returns", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "mouse drag");
    await openChart(page);
    const s = await eng(page);
    const y = s.panes[0].top + 30;
    await dragOnCanvas(page, { x: s.plot.width * 0.3, y }, { x: s.plot.width * 0.3 + 420, y }, 14);
    const away = await eng(page);
    expect(away.autoFollow).toBe(false);
    await expect(page.getByTestId("go-realtime")).toBeVisible();
    await page.waitForTimeout(3000); // live ticks / new bars must not move the visible window
    const still = await eng(page);
    expect(still.visible.toTime).toBe(away.visible.toTime);

    // Fit all data (context menu) brings the oldest bar on screen, which requests older history.
    const menu = await openMenuAt(page, s.plot.width * 0.85, s.panes[0].top + 25);
    await menu.getByTestId("ctx-fit").click();
    await expect.poll(async () => (await eng(page)).bars, { timeout: 30_000 }).toBeGreaterThan(s.bars);
    const grown = await eng(page);
    expect(grown.firstTime!).toBeLessThan(s.firstTime!);
    expect(grown.lastTime!).toBeGreaterThanOrEqual(s.lastTime!);

    await dragOnCanvas(page, { x: s.plot.width * 0.3, y }, { x: s.plot.width * 0.3 + 300, y }, 10);
    await expect(page.getByTestId("go-realtime")).toBeVisible();
    await page.getByTestId("go-realtime").click();
    await expect.poll(async () => (await eng(page)).autoFollow).toBe(true);
    await expect(page.getByTestId("go-realtime")).toHaveCount(0);
    const back = await eng(page);
    expect(back.visible.to).toBe(back.bars - 1);
  });

  test("rays and extended lines are selectable far from their anchor points", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop drawing toolbar");
    await openChart(page);
    const s = await eng(page);
    const main = s.panes[0];
    const y1 = main.top + main.height * 0.4;
    const x1 = s.plot.width * 0.3;
    const x2 = s.plot.width * 0.4;
    const y2 = y1 + 12;
    const yAt = (x: number) => y1 + ((y2 - y1) * (x - x1)) / (x2 - x1);

    await pickTool(page, "Ray", "Lines");
    await clickAt(page, x1, y1);
    await clickAt(page, x2, y2);
    await page.keyboard.press("Escape"); // deselect
    const rayId = (await eng(page)).drawings[0].id;
    const farX = s.plot.width - 20;
    await clickAt(page, farX, yAt(farX));
    await expect.poll(async () => (await eng(page)).selectedId).toBe(rayId);
    // A ray does not extend to the left of its first point.
    await page.keyboard.press("Escape");
    await clickAt(page, s.plot.width * 0.12, yAt(s.plot.width * 0.12));
    expect((await eng(page)).selectedId).toBeNull();

    // Extended line: selectable on both far sides; drag its body moves the whole line (one undo step).
    await page.evaluate(() => {
      const d = (window as any).__devx;
      const st = d.store.getState();
      st.setDrawings(d.chartKey(st.slots[0].instrumentId, st.slots[0].timeframe), []);
    });
    await pickTool(page, "Extended line", "Lines");
    await clickAt(page, x1, y1);
    await clickAt(page, x2, y2);
    await page.keyboard.press("Escape");
    const extId = (await eng(page)).drawings[0].id;
    await clickAt(page, s.plot.width * 0.12, yAt(s.plot.width * 0.12));
    await expect.poll(async () => (await eng(page)).selectedId).toBe(extId);
    await page.keyboard.press("Escape");
    await clickAt(page, farX, yAt(farX));
    await expect.poll(async () => (await eng(page)).selectedId).toBe(extId);
  });

  test("moving an object is one undo step and survives switching symbols", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "mouse drag");
    await openChart(page);
    const s = await eng(page);
    const main = s.panes[0];
    const menu = await openMenuAt(page, s.plot.width * 0.6, main.top + main.height * 0.4);
    await menu.getByTestId("ctx-add-hline").click();
    await expect.poll(async () => (await eng(page)).drawings.length).toBe(1);
    const line = (await eng(page)).drawings[0];
    const original = line.points[0].price;
    const pastBefore = await page.evaluate(() => {
      const d = (window as any).__devx;
      const st = d.store.getState();
      return st.drawingHistory[d.chartKey(st.slots[0].instrumentId, st.slots[0].timeframe)]?.past.length ?? 0;
    });
    const body = await page.evaluate((id) => (window as any).__devx.charts[0].findBodyPoint(id), line.id);
    expect(body).not.toBeNull();
    await dragOnCanvas(page, body!, { x: body!.x + 30, y: body!.y + 70 }, 20);
    await expect.poll(async () => (await eng(page)).drawings[0].points[0].price).not.toBe(original);
    const pastAfter = await page.evaluate(() => {
      const d = (window as any).__devx;
      const st = d.store.getState();
      return st.drawingHistory[d.chartKey(st.slots[0].instrumentId, st.slots[0].timeframe)]?.past.length ?? 0;
    });
    expect(pastAfter).toBe(pastBefore + 1); // 20 drag frames → one history entry

    // Switch timeframe and back: history is kept per chart.
    await page.getByRole("button", { name: "1h", exact: true }).first().click();
    await expect.poll(async () => (await eng(page)).drawings.length, { timeout: 30_000 }).toBe(0);
    await page.getByRole("button", { name: "15m", exact: true }).first().click();
    await expect.poll(async () => (await eng(page)).drawings.length, { timeout: 30_000 }).toBe(1);
    await page.getByRole("button", { name: /Undo drawing/ }).click();
    await expect.poll(async () => (await eng(page)).drawings[0]?.points[0].price).toBe(original);
  });

  test("pane separator, right panel, bottom panel and chart split resize and persist", async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop panels");
    await openChart(page);
    await page.evaluate(() => (window as any).__devx.store.getState().updateWorkspace({ rightOpen: true, bottomOpen: true, bottomTab: "alerts", rightWidth: 272, bottomHeights: {} }));
    await page.evaluate(() => (window as any).__devx.updateSettings({ paneWeights: {}, layout: "single" }));
    await page.waitForTimeout(300);

    // Price pane / volume pane separator.
    let s = await eng(page);
    expect(s.panes.length).toBeGreaterThan(1);
    const sepY = (s.panes[0].top + s.panes[0].height + s.panes[1].top) / 2;
    const zoomBefore = s.barWidth;
    await dragOnCanvas(page, { x: s.plot.width * 0.5, y: sepY }, { x: s.plot.width * 0.5, y: sepY - 70 }, 10);
    const resized = await eng(page);
    expect(resized.panes[0].height).toBeLessThan(s.panes[0].height - 50);
    expect(resized.panes[1].height).toBeGreaterThan(s.panes[1].height + 50);
    expect(resized.barWidth).toBeCloseTo(zoomBefore, 5); // no accidental zoom
    expect(Object.keys((await localState(page)).settings.paneWeights ?? {}).length).toBeGreaterThan(0);

    // Right panel width.
    const panel = page.getByTestId("right-panel");
    const w0 = (await panel.boundingBox())!.width;
    const split = (await page.getByTestId("split-right").boundingBox())!;
    await page.mouse.move(split.x + split.width / 2, split.y + 200);
    await page.mouse.down();
    await page.mouse.move(split.x + split.width / 2 - 120, split.y + 200, { steps: 12 });
    // Mid-drag the store still holds the old width: only the released size is saved.
    expect((await localState(page)).workspace.rightWidth).toBe(272);
    await page.mouse.up();
    await expect.poll(async () => Math.round((await panel.boundingBox())!.width)).toBe(Math.round(w0 + 120));
    expect((await eng(page)).barWidth).toBeCloseTo(zoomBefore, 5);

    // Bottom panel height.
    const body = page.getByTestId("bottom-panel-body");
    const h0 = (await body.boundingBox())!.height;
    const bsplit = (await page.getByTestId("split-bottom").boundingBox())!;
    await page.mouse.move(bsplit.x + 300, bsplit.y + bsplit.height / 2);
    await page.mouse.down();
    await page.mouse.move(bsplit.x + 300, bsplit.y + bsplit.height / 2 - 70, { steps: 10 });
    await page.mouse.up();
    await expect.poll(async () => Math.round((await body.boundingBox())!.height)).toBe(Math.round(h0 + 70));
    // The strategy tester keeps its own height (it is not affected by the alerts resize).
    await page.getByRole("button", { name: "Strategy tester", exact: true }).click();
    const hTester = (await body.boundingBox())!.height;
    expect(Math.round(hTester)).not.toBe(Math.round(h0 + 70));
    expect((await localState(page)).workspace.bottomHeights.backtest).toBeUndefined();
    await page.getByRole("button", { name: "Alerts", exact: true }).first().click();

    // Persisted: reload restores all three sizes (SQLite copy too).
    await waitForSync(page);
    const server = (await serverState(request)).state;
    expect(server.workspace.rightWidth).toBe(Math.round(w0 + 120));
    await page.reload();
    await expect.poll(async () => (await eng(page)).bars, { timeout: 30_000 }).toBeGreaterThan(50);
    expect(Math.round((await page.getByTestId("right-panel").boundingBox())!.width)).toBe(Math.round(w0 + 120));
    expect(Math.round((await page.getByTestId("bottom-panel-body").boundingBox())!.height)).toBe(Math.round(h0 + 70));
    const restored = await eng(page);
    // The chart is shorter now (bottom panel grew), so compare the share of the price pane, not pixels.
    const share = (st: EngineState) => st.panes[0].height / st.panes.reduce((n, p) => n + p.height, 0);
    expect(Math.abs(share(restored) - share(resized))).toBeLessThan(0.01);

    // Collapse / expand the right panel.
    await page.getByRole("button", { name: "Collapse right panel" }).click();
    await expect(page.getByTestId("right-panel")).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("expand-right-panel")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("expand-right-panel").click();
    await expect(page.getByTestId("right-panel")).toBeVisible();

    // Two-chart layout: drag the split between the charts.
    await page.getByRole("button", { name: /Layout: 1 chart/ }).click();
    await expect(page.getByTestId("chart-slot-1")).toBeVisible();
    const left0 = (await page.getByTestId("chart-slot-0").boundingBox())!.width;
    const xs = (await page.getByTestId("split-charts-x").boundingBox())!;
    await page.mouse.move(xs.x + xs.width / 2, xs.y + 200);
    await page.mouse.down();
    await page.mouse.move(xs.x + xs.width / 2 + 150, xs.y + 200, { steps: 10 });
    await page.mouse.up();
    await expect.poll(async () => Math.round((await page.getByTestId("chart-slot-0").boundingBox())!.width)).toBeGreaterThan(Math.round(left0 + 140));
    await page.reload();
    await expect(page.getByTestId("chart-slot-1")).toBeVisible({ timeout: 30_000 });
    expect((await page.getByTestId("chart-slot-0").boundingBox())!.width).toBeGreaterThan(left0 + 140);

    // Restore defaults for the other specs.
    await page.getByTestId("split-charts-x").dblclick();
    await page.getByTestId("split-right").dblclick();
    await page.getByTestId("split-bottom").dblclick();
    await page.evaluate(() => (window as any).__devx.updateSettings({ layout: "single", paneWeights: {} }));
    await waitForSync(page);
  });

  test("context menu: mouse + keyboard, viewport clamping, browser menu outside the chart", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop right-click");
    await openChart(page);
    const s = await eng(page);
    const main = s.panes[0];
    const menu = await openMenuAt(page, s.plot.width * 0.5, main.top + main.height * 0.5);
    for (const id of ["refresh", "reload", "reset", "autoscale", "fit", "zoom-in", "zoom-out", "realtime", "add-alert", "add-hline", "add-vline", "remove-indicators", "settings", "fullscreen"]) {
      await expect(menu.getByTestId(`ctx-${id}`)).toBeVisible();
    }
    // Keyboard: first item focused, arrows move, Enter activates.
    await expect(menu.getByTestId("ctx-refresh")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByTestId("ctx-reload")).toBeFocused();
    await page.keyboard.press("End");
    await expect(menu.getByTestId("ctx-fullscreen")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("chart-context-menu")).toHaveCount(0);

    // Outside click closes it.
    await openMenuAt(page, s.plot.width * 0.5, main.top + main.height * 0.5);
    await page.mouse.click(5, 5);
    await expect(page.getByTestId("chart-context-menu")).toHaveCount(0);

    // Zoom in via keyboard-selected item.
    await openMenuAt(page, s.plot.width * 0.5, main.top + main.height * 0.5);
    await page.keyboard.press("z"); // type-ahead → "Zoom in"
    await expect(page.getByTestId("ctx-zoom-in")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await eng(page)).barWidth).toBeGreaterThan(s.barWidth * 1.1);

    // Near the bottom-right corner of a small window the menu flips/clamps to stay fully visible.
    await page.setViewportSize({ width: 1100, height: 640 });
    await page.waitForTimeout(400);
    const small = await eng(page);
    const corner = await openMenuAt(page, small.plot.width - 6, small.panes[0].top + small.panes[0].height - 6);
    const r = (await corner.boundingBox())!;
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width).toBeLessThanOrEqual(1100);
    expect(r.y + r.height).toBeLessThanOrEqual(640);
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1440, height: 900 });

    // Light theme menu is readable (panel background differs from text colour).
    await page.evaluate(() => (window as any).__devx.updateSettings({ theme: "light" }));
    const lm = await openMenuAt(page, s.plot.width * 0.5, main.top + 40);
    const colors = await lm.evaluate((el) => {
      const cs = getComputedStyle(el);
      const item = getComputedStyle(el.querySelector(".ctx-item")!);
      return { bg: cs.backgroundColor, fg: item.color };
    });
    expect(colors.bg).toBe("rgb(255, 255, 255)");
    expect(colors.fg).not.toBe(colors.bg);
    await page.keyboard.press("Escape");
    await page.evaluate(() => (window as any).__devx.updateSettings({ theme: "dark" }));

    // Right-click outside the chart keeps the browser's own menu (no custom menu, default not prevented).
    const prevented = await page.evaluate(() => {
      const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 300, clientY: 10 });
      const target = document.querySelector("header") ?? document.body;
      return !target.dispatchEvent(ev);
    });
    expect(prevented).toBe(false);
    await expect(page.getByTestId("chart-context-menu")).toHaveCount(0);
  });

  // Refresh chart now also returns to the newest candle (refresh-to-live), so the scroll position is intentionally not
  // kept; zoom (bar width), drawings and indicators still are. See e2e/ema-and-refresh.spec.ts for the full workflow.
  test("Refresh chart refetches data, goes to the newest candle and keeps drawings, indicators and zoom", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop right-click");
    await openChart(page);
    let s = await eng(page);
    const main = s.panes[0];
    let menu = await openMenuAt(page, s.plot.width * 0.55, main.top + main.height * 0.45);
    await menu.getByTestId("ctx-add-hline").click();
    const at = await toPage(page, s.plot.width * 0.6, main.top + main.height * 0.5);
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, -250);
    s = await eng(page);
    const indicatorsBefore = (await localState(page)).indicators;
    const emasBefore = (await localState(page)).emaProfile;

    menu = await openMenuAt(page, s.plot.width * 0.7, main.top + 30);
    const candles = page.waitForRequest((r) => r.url().includes("/api/v1/market/candles"));
    const status = page.waitForRequest((r) => r.url().includes("/api/v1/market/status"));
    const quote = page.waitForRequest((r) => r.url().includes("/api/v1/market/quote"));
    await menu.getByTestId("ctx-refresh").click();
    await Promise.all([candles, status, quote]);
    await expect(page.getByTestId("toasts").getByText("Chart refreshed")).toBeVisible({ timeout: 20_000 });
    const after = await eng(page);
    expect(after.drawings.length).toBe(1);
    expect(after.barWidth).toBeCloseTo(s.barWidth, 5);
    expect(after.autoFollow).toBe(true);
    expect(after.visible.to).toBe(after.bars - 1);
    expect((await localState(page)).indicators).toEqual(indicatorsBefore);
    expect((await localState(page)).emaProfile).toEqual(emasBefore);
    // The header button does the same.
    const again = page.waitForRequest((r) => r.url().includes("/api/v1/market/candles"));
    await page.getByRole("button", { name: "Refresh chart" }).click();
    await again;
  });

  test("Reload application restores symbol, timeframe, zoom, drawings and theme", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop right-click");
    await openChart(page);
    await page.getByRole("button", { name: "1h", exact: true }).first().click();
    await expect.poll(async () => (await eng(page)).bars, { timeout: 30_000 }).toBeGreaterThan(50);
    let s = await eng(page);
    const main = s.panes[0];
    const menu = await openMenuAt(page, s.plot.width * 0.5, main.top + main.height * 0.5);
    await menu.getByTestId("ctx-add-vline").click();
    const at = await toPage(page, s.plot.width * 0.5, main.top + main.height * 0.5);
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, 300); // zoom out
    // Pan well into history (zooming out at the pointer leaves empty space on the right first).
    await dragOnCanvas(page, { x: s.plot.width * 0.2, y: main.top + 30 }, { x: s.plot.width * 0.2 + 600, y: main.top + 30 }, 16);
    s = await eng(page);
    expect(s.autoFollow).toBe(false);

    const reload = await openMenuAt(page, s.plot.width * 0.7, main.top + 30);
    await Promise.all([page.waitForEvent("load"), reload.getByTestId("ctx-reload").click()]);
    await expect.poll(async () => (await eng(page)).bars, { timeout: 30_000 }).toBeGreaterThan(50);
    const restored = await eng(page);
    expect(restored.barWidth).toBeCloseTo(s.barWidth, 5);
    expect(restored.autoFollow).toBe(false);
    expect(restored.visible.toTime).toBe(s.visible.toTime);
    expect(restored.drawings.map((d) => d.type)).toEqual(["vertical"]);
    await expect(page.getByRole("button", { name: "1h", exact: true }).first()).toHaveClass(/btn-active/);

    await page.getByRole("button", { name: "15m", exact: true }).first().click();
    await waitForSync(page);
  });

  test("a change is kept even when the tab is closed immediately", async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop toolbar");
    const context = await signedInContext(
      await browser.newContext({ viewport: { width: 1440, height: 900 }, baseURL: testInfo.project.use.baseURL }),
      new URL(testInfo.project.use.baseURL!).origin,
    );
    const page = await context.newPage();
    await openChart(page);
    await page.getByRole("button", { name: "4h", exact: true }).first().click();
    await page.close(); // no wait for the debounced SQLite sync
    const next = await context.newPage();
    await openWorkspace(next);
    await expect(next.getByRole("button", { name: "4h", exact: true }).first()).toHaveClass(/btn-active/);
    // The pending local change is pushed to SQLite by the next session.
    await expect.poll(async () => (await serverState(next.request)).state.slots[0].timeframe, { timeout: 15_000 }).toBe("4h");
    await next.getByRole("button", { name: "15m", exact: true }).first().click();
    await waitForSync(next);
    await context.close();
  });

  test("Dark, Light and System themes switch without resetting the chart and persist", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "desktop top bar");
    await page.emulateMedia({ colorScheme: "dark" });
    await openChart(page);
    const s = await eng(page);
    const toggle = page.getByRole("button", { name: "Toggle theme" });
    const html = () => page.evaluate(() => ({ light: document.documentElement.classList.contains("light"), scheme: document.documentElement.style.colorScheme || getComputedStyle(document.documentElement).colorScheme }));

    await expect(toggle).toHaveAttribute("data-theme-setting", "dark");
    await toggle.click(); // → light
    await expect.poll(async () => (await html()).light).toBe(true);
    expect((await html()).scheme).toContain("light");
    const afterLight = await eng(page);
    expect(afterLight.barWidth).toBeCloseTo(s.barWidth, 5);
    expect(Math.abs(afterLight.offset - s.offset)).toBeLessThan(2);

    // No flash: the class is already set when the HTML is parsed (before React hydrates).
    await page.reload({ waitUntil: "commit" });
    await page.waitForSelector("html.light", { timeout: 5000 });
    await expect.poll(async () => (await eng(page)).bars, { timeout: 30_000 }).toBeGreaterThan(50);

    await page.getByRole("button", { name: "Toggle theme" }).click(); // → system (OS is dark)
    await expect(page.getByRole("button", { name: "Toggle theme" })).toHaveAttribute("data-theme-setting", "system");
    await expect.poll(async () => (await html()).light).toBe(false);
    await page.emulateMedia({ colorScheme: "light" });
    await expect.poll(async () => (await html()).light).toBe(true);
    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(async () => (await html()).light).toBe(false);

    await page.getByRole("button", { name: "Toggle theme" }).click(); // → dark
    await expect(page.getByRole("button", { name: "Toggle theme" })).toHaveAttribute("data-theme-setting", "dark");
    await waitForSync(page);
    expect((await localState(page)).settings.theme).toBe("dark");
  });

  test("touch: long-press opens the chart menu and a one-finger drag pans", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "touch device");
    await openChart(page);
    const s = await eng(page);
    const box = await canvasBox(page);
    const cdp = await page.context().newCDPSession(page);
    const refreshes: string[] = [];
    page.on("request", (r) => r.url().includes("/api/v1/market/candles") && refreshes.push(r.url()));
    const x = box.x + s.plot.width * 0.5;
    const y = box.y + s.panes[0].top + s.panes[0].height * 0.4;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await page.waitForTimeout(800);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    const menu = page.getByTestId("chart-context-menu");
    await expect(menu).toBeVisible();
    await expect(menu.getByTestId("ctx-add-hline")).toBeVisible();
    // Lifting the finger must not activate the menu item that opened under it.
    await page.waitForTimeout(600);
    await expect(menu).toBeVisible();
    expect(refreshes).toEqual([]);
    // A tap on an item runs it.
    await menu.getByTestId("ctx-add-hline").tap();
    await expect.poll(async () => (await eng(page)).drawings.map((d) => d.type)).toEqual(["horizontal"]);
    await clearDrawings(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await page.waitForTimeout(800);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);

    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (let i = 1; i <= 8; i++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + i * 15, y }] });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    const panned = await eng(page);
    expect(panned.offset).toBeLessThan(s.offset - 3);
    await expect(page.getByTestId("chart-context-menu")).toHaveCount(0); // a drag is not a long-press
  });
});
