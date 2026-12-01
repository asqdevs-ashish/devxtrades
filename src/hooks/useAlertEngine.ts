"use client";

import { useEffect, useRef } from "react";
import { useAppStore } from "@/store/useAppStore";
import { evaluateAlert, shouldFire } from "@/lib/alerts";
import { fetchCandles, fetchQuotes } from "@/lib/client/api";
import { toast } from "@/components/toast";

const EVAL_INTERVAL = 20_000;

/**
 * Client-side alert evaluation loop.
 * Runs while the PWA is open (foreground or background tab). It does NOT run when the
 * app is fully closed — server-side alert workers are not part of this build.
 */
export function useAlertEngine() {
  const running = useRef(false);

  useEffect(() => {
    const tick = async () => {
      if (running.current) return;
      const state = useAppStore.getState();
      const enabled = state.alerts.filter((a) => a.enabled);
      if (!enabled.length) return;
      running.current = true;
      try {
        for (const alert of enabled) {
          if (!shouldFire(alert, Date.now())) continue;
          try {
            const [series, quotes] = await Promise.all([
              fetchCandles({
                instrumentId: alert.instrumentId,
                timeframe: alert.timeframe,
                limit: 300,
                mode: state.settings.dataMode,
              }),
              fetchQuotes([alert.instrumentId], state.settings.dataMode),
            ]);
            const result = evaluateAlert(alert, { candles: series.candles, quote: quotes[0] ?? null });
            if (!result.triggered) continue;
            const now = Date.now();
            const event = {
              id: `ev_${now}_${Math.random().toString(36).slice(2, 6)}`,
              alertId: alert.id,
              alertName: alert.name,
              instrumentId: alert.instrumentId,
              symbol: alert.symbol,
              message: result.message,
              price: quotes[0]?.price ?? series.candles[series.candles.length - 1]?.c ?? 0,
              ts: now,
              delivered: ["in_app"] as Array<"in_app" | "browser">,
            };
            useAppStore.getState().recordAlertEvent(event);
            useAppStore.setState({
              alerts: useAppStore.getState().alerts.map((a) =>
                a.id === alert.id
                  ? { ...a, lastTriggeredAt: now, triggerCount: a.triggerCount + 1, lastState: "triggered", lastMessage: result.message }
                  : a,
              ),
            });
            toast(`Alert: ${alert.name}`, result.message, "warn");
            if (state.settings.notificationsEnabled && typeof Notification !== "undefined" && Notification.permission === "granted") {
              try {
                new Notification(`MarketPulse — ${alert.symbol}`, { body: result.message, tag: alert.id });
              } catch {
                /* notification delivery is best-effort */
              }
            }
          } catch {
            useAppStore.setState({
              alerts: useAppStore.getState().alerts.map((a) =>
                a.id === alert.id ? { ...a, lastState: "error", lastMessage: "Evaluation failed" } : a,
              ),
            });
          }
        }
      } finally {
        running.current = false;
      }
    };
    const interval = setInterval(tick, EVAL_INTERVAL);
    const timeout = setTimeout(tick, 4000);
    return () => {
      clearInterval(interval);
      clearTimeout(timeout);
    };
  }, []);
}