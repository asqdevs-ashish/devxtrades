import { spawn, execSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { testAuthEnv } from "./testAuth";

/**
 * Starts a SEPARATE `next start` (the build made by the main webServer) with the test-only preload
 * e2e/support/twelvedata-mock.mjs, its own SQLite file and its own upstream log. Used by the Twelve Data credit specs.
 */
const MOCK = pathToFileURL(path.resolve("e2e/support/twelvedata-mock.mjs")).href;

export interface UpstreamCall {
  t: number;
  minute: string;
  path: string;
  symbol: string;
  interval?: string;
  outputsize?: string;
  end_date?: string;
  result: number | string;
  httpStatus?: number;
  creditsUsed?: string | null;
  creditsLeft?: string | null;
}

export interface TdServer {
  url: string;
  child: ChildProcess;
  logFile: string;
  output: () => string;
  calls: () => UpstreamCall[];
}

export function stopServer(child: ChildProcess | null | undefined) {
  if (!child?.pid) return;
  if (process.platform === "win32") {
    try {
      execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: "ignore" });
    } catch {
      /* already gone */
    }
  } else child.kill("SIGTERM");
}

export async function startTdServer(
  port: number,
  name: string,
  env: Record<string, string>,
  opts: { db?: string; freshDb?: boolean; /** Extra test-only preloads, e.g. e2e/support/biquote-mock.mjs. */ imports?: string[] } = {},
): Promise<TdServer> {
  mkdirSync("data/e2e", { recursive: true });
  const db = opts.db ?? `data/e2e/${name}.db`;
  const logFile = `data/e2e/${name}-upstream.jsonl`;
  const stale = opts.freshDb === false ? [logFile] : [db, `${db}-wal`, `${db}-shm`, logFile];
  for (const f of stale) if (existsSync(f)) rmSync(f);
  writeFileSync(logFile, "");
  let out = "";
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: "production",
      NODE_OPTIONS: [process.env.NODE_OPTIONS ?? "", `--import=${MOCK}`, ...(opts.imports ?? []).map((p) => `--import=${pathToFileURL(path.resolve(p)).href}`)].join(" ").trim(),
      TD_MOCK_LOG: path.resolve(logFile),
      SQLITE_DATABASE_PATH: db,
      DATABASE_MODE: "sqlite",
      TURSO_DATABASE_URL: "",
      TURSO_AUTH_TOKEN: "",
      DEVXTRADES_DISABLE_WORKER: "true",
      ...testAuthEnv(),
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", (d) => (out += String(d)));
  child.stderr?.on("data", (d) => (out += String(d)));
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${url}/api/health`)).ok) {
        return {
          url,
          child,
          logFile,
          output: () => out,
          calls: () =>
            readFileSync(logFile, "utf8")
              .split("\n")
              .filter(Boolean)
              .map((l) => JSON.parse(l) as UpstreamCall),
        };
      }
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  stopServer(child);
  throw new Error(`Twelve Data test server did not start:\n${out}`);
}

export function perMinute(calls: UpstreamCall[]): Record<string, number> {
  const m: Record<string, number> = {};
  for (const c of calls) m[c.minute] = (m[c.minute] ?? 0) + 1;
  return m;
}

export function byEndpoint(calls: UpstreamCall[]): Record<string, number> {
  const m: Record<string, number> = {};
  for (const c of calls) {
    const k = `${c.path} ${c.symbol}${c.interval ? ` ${c.interval}` : ""}${c.end_date ? " (paged)" : ""}`;
    m[k] = (m[k] ?? 0) + 1;
  }
  return m;
}

export async function tdUsage(url: string): Promise<Record<string, any>> {
  const res = await fetch(`${url}/api/v1/market/status`);
  const body = (await res.json()) as { providers: Array<{ provider: string; usage: Record<string, any>; plan?: Record<string, unknown> }> };
  const p = body.providers.find((x) => x.provider === "twelvedata")!;
  return { ...p.usage, plan: p.plan };
}

/** Wait until at least `ms` remain before the next minute boundary, so a burst is not split across two minutes. */
export async function awayFromMinuteEdge(ms = 25_000) {
  const into = Date.now() % 60_000;
  if (60_000 - into < ms) await new Promise((r) => setTimeout(r, 60_000 - into + 1_500));
}

export function writeReport(label: string, report: Record<string, unknown>, key: string, value: unknown) {
  report[key] = value;
  mkdirSync("test-results/td-credits", { recursive: true });
  writeFileSync(`test-results/td-credits/${label}.json`, JSON.stringify(report, null, 2));
  console.log(`[td-credits:${label}] ${key}: ${JSON.stringify(value)}`);
}
