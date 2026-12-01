import { chromium } from "playwright";
import fs from "node:fs";

const BASE = process.env.BASE_URL || "http://localhost:3210";
const outDir = "test-results";
fs.mkdirSync(outDir, { recursive: true });

const errors = [];
const browser = await chromium.launch();

async function run(viewport, name) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`[${name}] console: ${msg.text()}`);
  });
  page.on("pageerror", (err) => errors.push(`[${name}] pageerror: ${err.message}`));

  await page.goto(BASE, { waitUntil: "networkidle", timeout: 45000 });
  await page.waitForSelector("canvas", { timeout: 20000 });
  await page.waitForTimeout(3500);

  const info = await page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    if (!canvas) return { ok: false, reason: "no canvas" };
    const ctx = canvas.getContext("2d");
    const sample = ctx.getImageData(0, 0, Math.min(canvas.width, 400), Math.min(canvas.height, 300)).data;
    let nonBg = 0;
    for (let i = 0; i < sample.length; i += 400) {
      if (sample[i] > 20 || sample[i + 1] > 20 || sample[i + 2] > 20) nonBg++;
    }
    return { ok: true, width: canvas.width, height: canvas.height, nonBg, title: document.title };
  });

  await page.screenshot({ path: `${outDir}/${name}.png`, fullPage: false });

  if (name === "desktop") {
    // Draw a horizontal line via the toolbar button, then click the chart.
    const hline = page.locator('button[title="Horizontal line"]').first();
    if (await hline.count()) {
      await hline.click();
      const box = await page.locator("canvas").first().boundingBox();
      if (box) {
        await page.mouse.click(box.x + box.width * 0.45, box.y + box.height * 0.4);
        await page.waitForTimeout(800);
      }
    }
    // Open the indicator manager and confirm the EMA list renders.
    await page.getByRole("button", { name: /Indicators/ }).first().click();
    await page.waitForTimeout(600);
    const modal = await page.locator('[role="dialog"]').count();
    await page.screenshot({ path: `${outDir}/indicators.png` });
    if (modal) await page.keyboard.press("Escape");

    // Paper trading tab
    await page.getByRole("button", { name: "Paper trading" }).first().click();
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${outDir}/paper.png` });

    // Backtest run
    await page.getByRole("button", { name: "Strategy tester" }).first().click();
    await page.waitForTimeout(500);
    const runBtn = page.getByRole("button", { name: /Run backtest/ }).first();
    if (await runBtn.count()) {
      await runBtn.click();
      await page.waitForTimeout(3500);
      await page.screenshot({ path: `${outDir}/backtest.png` });
    }
    await page.getByRole("button", { name: "Data & health" }).first().click();
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${outDir}/data.png` });
  }

  await context.close();
  return info;
}

const desktop = await run({ width: 1440, height: 900 }, "desktop");
const mobile = await run({ width: 390, height: 844 }, "mobile");

// Secondary pages
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
page.on("pageerror", (err) => errors.push(`[pages] pageerror: ${err.message}`));
for (const [path, name] of [
  ["/markets", "markets"],
  ["/screener", "screener"],
  ["/status", "status"],
  ["/calendar", "calendar"],
  ["/journal", "journal"],
]) {
  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle", timeout: 45000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${outDir}/${name}.png` });
}
await context.close();
await browser.close();

console.log(JSON.stringify({ desktop, mobile, errors }, null, 2));