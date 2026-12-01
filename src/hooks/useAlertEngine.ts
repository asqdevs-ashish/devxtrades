"use client";

import { useEffect, useRef } from "react";
import { useAppStore } from "@/store/useAppStore";
import { toast } from "@/components/toast";

const POLL_MS = 15_000;
const SEEN_KEY = "devxtrades:last-alert-event";

interface ServerEvent {
  id: string;
  alertId: string;
  instrumentId: string;
  message: string;
  price: number;
  source: string;
  ts: number;
}

/**
 * Alerts are evaluated by the SERVER worker (src/server/alertWorker.ts) every 30s, independent of open tabs.
 * This hook only displays what the server fired: it polls new events, records them in the workspace history,
 * shows a toast and (if allowed and Web Push is not active) a local browser notification.
 */
export function useAlertEngine() {
  const since = useRef<number>(0);

  useEffect(() => {
    try {
      since.current = Number(localStorage.getItem(SEEN_KEY) ?? 0) || Date.now() - 60_000;
    } catch {
      since.current = Date.now() - 60_000;
    }
    let cancelled = false;

    const poll = async () => {
      try {
        const res = await fetch(`/api/v1/alerts/events?since=${since.current}`, { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          events: ServerEvent[];
          runtime: Array<{ id: string; lastTriggeredAt: number | null; lastState: number | null }>;
        };
        const state = useAppStore.getState();
        const runtime = new Map(data.runtime.map((r) => [r.id, r]));
        const events = [...data.events].sort((x, y) => x.ts - y.ts);
        let pushActive = false;
        try {
          pushActive = localStorage.getItem("devxtrades:push") === "1";
        } catch {
          pushActive = false;
        }
        for (const ev of events) {
          const alert = state.alerts.find((a) => a.id === ev.alertId);
          state.recordAlertEvent({
            id: ev.id,
            alertId: ev.alertId,
            alertName: alert?.name ?? "Alert",
            instrumentId: ev.instrumentId,
            symbol: alert?.symbol ?? ev.instrumentId,
            message: ev.message,
            price: ev.price,
            ts: ev.ts,
            delivered: ["in_app"],
          });
          toast(`Alert: ${alert?.name ?? ev.instrumentId}`, ev.message, "warn");
          if (
            !pushActive &&
            state.settings.notificationsEnabled &&
            typeof Notification !== "undefined" &&
            Notification.permission === "granted"
          ) {
            try {
              new Notification(`DEVXTRADES · ${alert?.symbol ?? ""}`, { body: ev.message, tag: ev.alertId });
            } catch {
              /* best effort */
            }
          }
          since.current = Math.max(since.current, ev.ts);
        }
        // Mirror server trigger times/counts into the alert list for display.
        if (events.length || state.alerts.some((a) => (runtime.get(a.id)?.lastTriggeredAt ?? null) !== (a.lastTriggeredAt ?? null))) {
          useAppStore.setState({
            alerts: useAppStore.getState().alerts.map((a) => {
              const r = runtime.get(a.id);
              if (!r?.lastTriggeredAt) return a;
              const fired = events.filter((e) => e.alertId === a.id).length;
              return {
                ...a,
                lastTriggeredAt: r.lastTriggeredAt,
                triggerCount: a.triggerCount + fired,
                lastState: r.lastState === 1 ? ("triggered" as const) : ("idle" as const),
              };
            }),
          });
        }
        try {
          localStorage.setItem(SEEN_KEY, String(since.current));
        } catch {
          /* ignore */
        }
      } catch {
        /* server unreachable: offline banner covers this */
      }
    };
    const t = setTimeout(poll, 2_000);
    const i = setInterval(poll, POLL_MS);
    return () => {
      cancelled = true;
      clearTimeout(t);
      clearInterval(i);
    };
  }, []);
}
