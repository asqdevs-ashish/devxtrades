import { evaluateAlert, shouldFire, type Alert } from "@/lib/alerts";
import { fetchQuoteFor, fetchSeries } from "@/lib/providers";
import { getStore, onVercel } from "./db";
import { readSlice } from "./appState";
import { sendPushToAll } from "./push";

/**
 * Server-side alert evaluation.
 *
 *  Local (`npm run dev` / `npm start`): a 30 s loop started from `instrumentation.ts` when the server boots. It runs
 *  whether or not a browser tab is open, but not while the Node process is stopped or Windows is asleep.
 *
 *  Vercel: there is no long-running process, so the loop is NOT started (a timer inside a Function instance would
 *  run at random and in several instances at once). Instead GET /api/cron/alerts runs ONE cycle per call, protected
 *  by CRON_SECRET and by a database lock (job_locks) so overlapping calls never evaluate twice. Who calls it and how
 *  often depends on the plan — see VERCEL_DEPLOYMENT_HINGLISH.md ("Alerts on Vercel"). While a DEVXTRADES tab is open
 *  the browser's own alert engine (useAlertEngine) also checks alerts.
 *
 * Duplicate prevention: a condition fires on its rising edge (false → true) and then respects the alert's
 * cooldown; expired or disabled alerts are skipped. Each trigger is written to `alert_history`.
 */
const INTERVAL_MS = 30_000;

interface WorkerState {
  timer?: NodeJS.Timeout;
  running: boolean;
  startedAt?: number;
  lastRunAt?: number;
  lastRunMs?: number;
  lastError?: string;
  evaluated: number;
  triggered: number;
  /** The alert cycle of the most recently loaded build of this module (see below). */
  cycle?: () => Promise<unknown>;
}

const g = globalThis as unknown as { __devxAlertWorker?: WorkerState };
g.__devxAlertWorker ??= { running: false, evaluated: 0, triggered: 0 };
const state = g.__devxAlertWorker;

interface RuntimeRow {
  id: string;
  last_triggered_at: number | null;
  last_state: number | null;
}

export async function runAlertCycle(now = Date.now()): Promise<{ evaluated: number; fired: string[] }> {
  const alerts = ((await readSlice<Alert[]>("alerts")) ?? []).filter((a) => a && a.enabled);
  const db = await getStore();
  const fired: string[] = [];
  let evaluated = 0;
  for (const alert of alerts) {
    const runtime = await db.get<RuntimeRow>("SELECT id, last_triggered_at, last_state FROM alerts WHERE id = ?", [alert.id]);
    const effective: Alert = {
      ...alert,
      lastTriggeredAt: Math.max(alert.lastTriggeredAt ?? 0, runtime?.last_triggered_at ?? 0) || null,
    };
    if (!shouldFire(effective, now)) continue;
    try {
      const [series, quote] = await Promise.all([
        // Low priority: on credit-metered providers (Twelve Data) background checks never take the credits a chart needs.
        fetchSeries({ instrumentId: alert.instrumentId, timeframe: alert.timeframe, limit: 400, priority: "low" }),
        fetchQuoteFor(alert.instrumentId, undefined, null, { priority: "low" }),
      ]);
      evaluated++;
      if (
        !series.candles.length ||
        series.status === "error" ||
        series.status === "not_configured" ||
        series.status === "unavailable" ||
        series.status === "rate_limited" ||
        series.status === "disconnected"
      ) {
        await db.run("UPDATE alerts SET last_evaluated_at = ? WHERE id = ?", [now, alert.id]);
        continue;
      }
      const usableQuote = quote.status === "live" || quote.status === "historical" ? quote : null;
      const result = evaluateAlert(alert, { candles: series.candles, quote: usableQuote });
      const wasTriggered = runtime?.last_state === 1;
      if (!result.triggered || wasTriggered) {
        await db.run("UPDATE alerts SET last_evaluated_at = ?, last_state = ? WHERE id = ?", [now, result.triggered ? 1 : 0, alert.id]);
        continue;
      }

      const price = usableQuote && Number.isFinite(usableQuote.price) ? usableQuote.price : series.candles[series.candles.length - 1].c;
      const id = `srv_${now}_${Math.random().toString(36).slice(2, 7)}`;
      // Trigger record + runtime state in one transaction: a retried / overlapping run cannot record it twice.
      await db.batch([
        {
          sql: "INSERT INTO alert_history (id, alert_id, instrument_id, message, price, source, triggered_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
          args: [id, alert.id, alert.instrumentId, `${alert.name}: ${result.message}`, price, `${series.provider}/${series.status}`, now],
        },
        { sql: "UPDATE alerts SET last_evaluated_at = ?, last_state = 1, last_triggered_at = ? WHERE id = ?", args: [now, now, alert.id] },
      ]);
      fired.push(alert.id);
      state.triggered++;
      await sendPushToAll({ title: `DEVXTRADES · ${alert.symbol}`, body: result.message, tag: alert.id, url: "/alerts" }).catch(() => 0);
    } catch (err) {
      state.lastError = err instanceof Error ? err.message : String(err);
    }
  }
  state.evaluated += evaluated;
  return { evaluated, fired };
}

export function startAlertWorker(): void {
  if (state.timer) return;
  if (process.env.DEVXTRADES_DISABLE_WORKER === "true") return;
  if (onVercel()) {
    console.log("[devxtrades] Vercel: background alert loop not started (use /api/cron/alerts, see VERCEL_DEPLOYMENT_HINGLISH.md)");
    return;
  }
  state.startedAt = Date.now();
  const tick = async () => {
    if (state.running) return;
    state.running = true;
    const t0 = Date.now();
    try {
      await (state.cycle ?? runLockedAlertCycle)();
      state.lastError = undefined;
    } catch (err) {
      state.lastError = err instanceof Error ? err.message : String(err);
    } finally {
      state.lastRunAt = Date.now();
      state.lastRunMs = Date.now() - t0;
      state.running = false;
    }
  };
  state.timer = setInterval(tick, INTERVAL_MS);
  state.timer.unref?.();
  setTimeout(tick, 5_000).unref?.();
  console.log("[devxtrades] background alert worker started (30s interval)");
}

// The timer is created once per server process and lives on globalThis, but `next dev` re-evaluates this module
// after every code change. Each evaluation installs its own cycle here, so the timer always runs the NEWEST code.
// (Before, the timer kept calling the code that existed at boot; that stale code shared globalThis caches with the
// new code — it rebuilt provider configs in an older shape, which crashed twelveDataPlan() after a hot reload.)
state.cycle = runLockedAlertCycle;

export function workerStatus() {
  return {
    active: Boolean(state.timer),
    /** "loop": 30 s timer in this server process (local). "cron": one cycle per /api/cron/alerts call (Vercel). */
    mode: onVercel() ? "cron" : "loop",
    intervalMs: INTERVAL_MS,
    startedAt: state.startedAt ?? null,
    lastRunAt: state.lastRunAt ?? null,
    lastRunMs: state.lastRunMs ?? null,
    lastError: state.lastError ?? null,
    evaluated: state.evaluated,
    triggered: state.triggered,
  };
}

export async function alertHistory(since = 0, limit = 200) {
  return (await getStore()).all<{ id: string; alertId: string; instrumentId: string; message: string; price: number; source: string; ts: number }>(
    "SELECT id, alert_id AS alertId, instrument_id AS instrumentId, message, price, source, triggered_at AS ts FROM alert_history WHERE triggered_at > ? ORDER BY triggered_at DESC LIMIT ?",
    [since, limit],
  );
}

export async function alertRuntime() {
  return (await getStore()).all(
    "SELECT id, last_triggered_at AS lastTriggeredAt, last_evaluated_at AS lastEvaluatedAt, last_state AS lastState FROM alerts",
  );
}

// ─── Single-runner lock (shared by every server process / Vercel Function instance through the database) ───────

const LOCK_NAME = "alert-cycle";
/** A crashed run releases the lock after this long (Vercel Hobby functions stop after 300 s). */
const LOCK_TTL_MS = 290_000;

export interface LockedRunResult {
  ran: boolean;
  reason?: string;
  evaluated?: number;
  fired?: string[];
}

/**
 * Runs one alert cycle unless another run holds the lock. Progress and the outcome are recorded in job_locks, so the
 * Status page (and the next run) can see when alerts were last checked and whether that check failed.
 */
export async function runLockedAlertCycle(source = "worker"): Promise<LockedRunResult> {
  const db = await getStore();
  const now = Date.now();
  const holder = `${source}:${now.toString(36)}:${Math.random().toString(36).slice(2, 8)}`;
  await db.run("INSERT OR IGNORE INTO job_locks (name, locked_until) VALUES (?, 0)", [LOCK_NAME]);
  const claimed = await db.run(
    "UPDATE job_locks SET holder = ?, locked_until = ?, last_started_at = ? WHERE name = ? AND locked_until < ?",
    [holder, now + LOCK_TTL_MS, now, LOCK_NAME, now],
  );
  if (claimed.changes !== 1) return { ran: false, reason: "Another alert check is still running." };
  let status = "ok";
  let message = "";
  try {
    const res = await runAlertCycle(now);
    message = `evaluated ${res.evaluated}, fired ${res.fired.length}`;
    return { ran: true, ...res };
  } catch (err) {
    status = "error";
    message = err instanceof Error ? err.message : String(err);
    throw err;
  } finally {
    await db
      .run(
        "UPDATE job_locks SET locked_until = 0, last_finished_at = ?, last_status = ?, last_message = ? WHERE name = ? AND holder = ?",
        [Date.now(), status, message.slice(0, 500), LOCK_NAME, holder],
      )
      .catch(() => undefined);
  }
}

export async function lastScheduledRun(): Promise<{ startedAt: number | null; finishedAt: number | null; status: string | null; message: string | null } | null> {
  const row = await (await getStore()).get<{ last_started_at: number | null; last_finished_at: number | null; last_status: string | null; last_message: string | null }>(
    "SELECT last_started_at, last_finished_at, last_status, last_message FROM job_locks WHERE name = ?",
    [LOCK_NAME],
  );
  return row ? { startedAt: row.last_started_at, finishedAt: row.last_finished_at, status: row.last_status, message: row.last_message } : null;
}
