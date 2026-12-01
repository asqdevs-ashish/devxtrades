import type { APIRequestContext, Page } from "@playwright/test";

export const STORAGE_KEY = "devxtrades-v1";

/** Workspace state as stored in SQLite (authoritative). */
export async function serverState(request: APIRequestContext) {
  const res = await request.get("/api/v1/state");
  return (await res.json()) as { state: Record<string, any>; version: number; updatedAt: number | null };
}

/** Browser cache copy of the workspace. */
export async function localState(page: Page) {
  const raw = await page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEY);
  return raw ? JSON.parse(raw).state : null;
}

/** Waits until the workspace finished loading from SQLite and the chart canvas exists. */
export async function openWorkspace(page: Page, path = "/") {
  await page.goto(path);
  await page.locator("canvas").first().waitFor({ state: "visible", timeout: 30_000 });
  await page.waitForTimeout(1500);
}

/** Waits for the debounced (800 ms) state sync to reach the server. */
export async function waitForSync(page: Page) {
  await page.waitForTimeout(1600);
}

export async function canvasPainted(page: Page) {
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

export function drawingCount(state: { drawings?: Record<string, unknown[]> } | null): number {
  return Object.values(state?.drawings ?? {}).reduce((n, list) => n + (list?.length ?? 0), 0);
}
