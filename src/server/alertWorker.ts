import { evaluateAlert, shouldFire, type Alert } from "@/lib/alerts";
import { fetchQuoteFor, fetchSeries } from "@/lib/providers";
import { getDb } from "./db";
import { readSlice } from "./appState";
import { sendPushToAll } from "./push";

/**
 * Server-side alert evaluation loop, started from `instrumentation.ts` when the Next.js server boots
 * (`npm run dev` or `npm start`). It runs whether or not a browser tab is open.
 *
 * It CANNOT run while the DEVXTRADES Node process is stopped or Windows is asleep — there is no cloud component.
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
  const alerts = (readSlice<Alert[]>("alerts") ?? []).filter((a) => a && a.enabled);
  const db = getDb();
  const fired: string[] = [];
  let evaluated = 0;
  for (const alert of alerts) {
    const runtime = db.prepare("SELECT id, last_triggered_at, last_state FROM alerts WHERE id = ?").get(alert.id) as RuntimeRow | undefined;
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
        db.prepare("UPDATE alerts SET last_evaluated_at = ? WHERE id = ?").run(now, alert.id);
        continue;
      }
      const usableQuote = quote.status === "live" || quote.status === "historical" ? quote : null;
      const result = evaluateAlert(alert, { candles: series.candles, quote: usableQuote });
      const wasTriggered = runtime?.last_state === 1;
      db.prepare("UPDATE alerts SET last_evaluated_at = ?, last_state = ? WHERE id = ?").run(now, result.triggered ? 1 : 0, alert.id);
      if (!result.triggered || wasTriggered) continue;

      const price = usableQuote && Number.isFinite(usableQuote.price) ? usableQuote.price : series.candles[series.candles.length - 1].c;
      const id = `srv_${now}_${Math.random().toString(36).slice(2, 7)}`;
      db.prepare(
        "INSERT INTO alert_history (id, alert_id, instrument_id, message, price, source, triggered_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(id, alert.id, alert.instrumentId, `${alert.name}: ${result.message}`, price, `${series.provider}/${series.status}`, now);
      db.prepare("UPDATE alerts SET last_triggered_at = ? WHERE id = ?").run(now, alert.id);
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
  state.startedAt = Date.now();
  const tick = async () => {
    if (state.running) return;
    state.running = true;
    const t0 = Date.now();
    try {
      await (state.cycle ?? runAlertCycle)();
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
state.cycle = runAlertCycle;

export function workerStatus() {
  return {
    active: Boolean(state.timer),
    intervalMs: INTERVAL_MS,
    startedAt: state.startedAt ?? null,
    lastRunAt: state.lastRunAt ?? null,
    lastRunMs: state.lastRunMs ?? null,
    lastError: state.lastError ?? null,
    evaluated: state.evaluated,
    triggered: state.triggered,
  };
}

export function alertHistory(since = 0, limit = 200) {
  return getDb()
    .prepare(
      "SELECT id, alert_id AS alertId, instrument_id AS instrumentId, message, price, source, triggered_at AS ts FROM alert_history WHERE triggered_at > ? ORDER BY triggered_at DESC LIMIT ?",
    )
    .all(since, limit) as Array<{ id: string; alertId: string; instrumentId: string; message: string; price: number; source: string; ts: number }>;
}

export function alertRuntime() {
  return getDb().prepare("SELECT id, last_triggered_at AS lastTriggeredAt, last_evaluated_at AS lastEvaluatedAt, last_state AS lastState FROM alerts").all();
}
