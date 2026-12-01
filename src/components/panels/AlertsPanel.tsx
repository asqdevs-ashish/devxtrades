"use client";

import { useMemo, useState } from "react";
import type { Alert } from "@/lib/alerts";
import { describeGroup } from "@/lib/alerts";
import type { Comparator, Condition, ConditionGroup, Operand } from "@/lib/backtest/types";
import { getInstrument } from "@/lib/market/instruments";
import { TIMEFRAMES } from "@/lib/market/timeframes";
import { useAppStore } from "@/store/useAppStore";
import { toast } from "@/components/toast";
import { SymbolSearch } from "@/components/SymbolSearch";
import { Btn, EmptyState, Select } from "@/components/ui";
import { Icon } from "@/components/icons";

type OperandKind = "price" | "ema" | "sma" | "rsi" | "macd" | "constant";

function operandFor(kind: OperandKind, length: number, plot: string, constant: number): Operand {
  switch (kind) {
    case "price":
      return { kind: "price", field: "close" };
    case "constant":
      return { kind: "constant", value: constant };
    case "rsi":
      return { kind: "indicator", indicator: "rsi", params: { length }, plot: "rsi" };
    case "macd":
      return { kind: "indicator", indicator: "macd", params: { fast: 12, slow: 26, signal: 9 }, plot };
    case "sma":
      return { kind: "indicator", indicator: "sma", params: { length, source: "close" }, plot: "ma" };
    case "ema":
    default:
      return { kind: "indicator", indicator: "ema", params: { length, source: "close" }, plot: "ma" };
  }
}

interface RowState {
  id: string;
  kind: OperandKind;
  length: number;
  plot: string;
  constant: number;
  op: Comparator;
  rightKind: OperandKind;
  rightLength: number;
  rightPlot: string;
  rightConstant: number;
}

const newRow = (id: string): RowState => ({
  id,
  kind: "ema",
  length: 9,
  plot: "ma",
  constant: 0,
  op: "crosses_above",
  rightKind: "ema",
  rightLength: 20,
  rightPlot: "ma",
  rightConstant: 0,
});

export function AlertsPanel({ defaultInstrumentId, defaultTimeframe }: { defaultInstrumentId: string; defaultTimeframe: string }) {
  const alerts = useAppStore((s) => s.alerts);
  const events = useAppStore((s) => s.alertEvents);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const upsertAlert = useAppStore((s) => s.upsertAlert);
  const deleteAlert = useAppStore((s) => s.deleteAlert);
  const setAlertEnabled = useAppStore((s) => s.setAlertEnabled);

  const [instrumentId, setInstrumentId] = useState(defaultInstrumentId);
  const [timeframe, setTimeframe] = useState(defaultTimeframe);
  const [name, setName] = useState("");
  const [logic, setLogic] = useState<"AND" | "OR">("AND");
  const [rows, setRows] = useState<RowState[]>([newRow("r1")]);
  const [showSearch, setShowSearch] = useState(false);
  const [cooldownMin, setCooldownMin] = useState(5);
  const instrument = getInstrument(instrumentId);

  const root = useMemo<ConditionGroup>(() => {
    const items: Condition[] = rows.map((r) => ({
      id: r.id,
      left: operandFor(r.kind, r.length, r.plot, r.constant),
      op: r.op,
      right: operandFor(r.rightKind, r.rightLength, r.rightPlot, r.rightConstant),
    }));
    return { id: "alert-root", logic, items };
  }, [rows, logic]);

  const create = () => {
    if (!instrument) return;
    const alert: Alert = {
      id: `al_${Date.now()}`,
      name: name.trim() || `${instrument.symbol} ${describeGroup(root).slice(0, 42)}`,
      instrumentId,
      symbol: instrument.symbol,
      timeframe,
      root,
      channels: ["in_app", ...(settings.notificationsEnabled ? (["browser"] as const) : [])],
      enabled: true,
      createdAt: Date.now(),
      lastTriggeredAt: null,
      triggerCount: 0,
      cooldownMs: Math.max(1, cooldownMin) * 60_000,
      expiresAt: null,
    };
    upsertAlert(alert);
    toast("Alert created", `${alert.name}: checked by the server every 30s`, "info");
    setName("");
    setRows([newRow(`r${Date.now()}`)]);
  };

  const requestNotifications = async () => {
    if (!("Notification" in window)) {
      toast("Notifications unavailable", "This browser does not expose the Notification API.", "warn");
      return;
    }
    const perm = await Notification.requestPermission();
    updateSettings({ notificationsEnabled: perm === "granted" });
    toast(
      perm === "granted" ? "Browser notifications enabled" : "Notifications blocked",
      perm === "granted" ? "Alerts will also appear as system notifications while DEVXTRADES is open. For alerts with the app closed, enable Web Push in Settings." : "You can re-enable them in browser settings.",
      perm === "granted" ? "up" : "warn",
    );
  };

  return (
    <div className="grid min-h-0 gap-3 lg:grid-cols-[1.1fr_1fr]">
      <div className="flex min-h-0 flex-col rounded-md border border-[var(--border)]">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-3 py-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Alerts ({alerts.filter((a) => a.enabled).length}/{alerts.length} active)
          </h3>
          <button
            className={`btn ${settings.notificationsEnabled ? "btn-active" : ""}`}
            onClick={requestNotifications}
            title="Enable browser notifications"
          >
            <Icon name="bell" size={12} /> Browser notifications
          </button>
        </div>
        <div className="scroll-area min-h-0 flex-1">
          {alerts.length === 0 ? (
            <EmptyState
              title="No alerts yet"
              hint="Create an alert on the right. Conditions combine EMA, RSI, MACD and price comparisons with AND/OR logic."
            />
          ) : (
            <table className="grid-table">
              <thead>
                <tr>
                  <th>Alert</th>
                  <th>Condition</th>
                  <th className="text-right">Fired</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {alerts.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <div className="font-medium">{a.name}</div>
                      <div className="text-[10px] text-[var(--text-muted)]">
                        {a.symbol} · {a.timeframe} · {a.lastState ?? "waiting"}
                        {a.lastMessage ? ` · ${a.lastMessage.slice(0, 60)}` : ""}
                      </div>
                    </td>
                    <td className="max-w-[260px] text-[10px] text-[var(--text-dim)]">{describeGroup(a.root)}</td>
                    <td className="num text-right">{a.triggerCount}</td>
                    <td>
                      <div className="flex items-center justify-end gap-1">
                        <button
                          className="tool-grid-btn"
                          title={a.enabled ? "Disable" : "Enable"}
                          onClick={() => setAlertEnabled(a.id, !a.enabled)}
                        >
                          <Icon name={a.enabled ? "eye" : "eye"} size={13} style={{ opacity: a.enabled ? 1 : 0.35 }} />
                        </button>
                        <button className="tool-grid-btn" title="Delete" onClick={() => deleteAlert(a.id)}>
                          <Icon name="trash" size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="border-t border-[var(--border)] px-3 py-2">
          <h4 className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Trigger history</h4>
          <div className="scroll-area max-h-[120px]">
            {events.length === 0 ? (
              <p className="text-[11px] text-[var(--text-muted)]">No triggers yet.</p>
            ) : (
              events.slice(0, 20).map((e) => (
                <div key={e.id} className="flex items-center justify-between border-b border-[var(--border)]/50 py-1 text-[11px]">
                  <span className="truncate">{e.message}</span>
                  <span className="num shrink-0 pl-2 text-[10px] text-[var(--text-muted)]">
                    {new Date(e.ts).toLocaleTimeString()}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="scroll-area max-h-[62vh] rounded-md border border-[var(--border)] p-3">
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">New alert</h3>
        <div className="grid grid-cols-2 gap-2">
          <label className="col-span-2 flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
            Name
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="EMA 9 crosses 20" />
          </label>
          <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
            Instrument
            <button className="input text-left" onClick={() => setShowSearch(true)}>
              {instrument?.symbol ?? instrumentId}
            </button>
          </label>
          <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
            Timeframe
            <Select
              value={timeframe}
              onChange={setTimeframe}
              options={TIMEFRAMES.map((t) => ({ value: t.id, label: t.label }))}
            />
          </label>
          <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
            Logic
            <Select
              value={logic}
              onChange={(v) => setLogic(v)}
              options={[
                { value: "AND", label: "All conditions (AND)" },
                { value: "OR", label: "Any condition (OR)" },
              ]}
            />
          </label>
          <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
            Cooldown (minutes)
            <input
              type="number"
              min={1}
              className="input num"
              value={cooldownMin}
              onChange={(e) => setCooldownMin(Number(e.target.value) || 1)}
            />
          </label>
        </div>

        <div className="mt-3 space-y-2">
          {rows.map((row, idx) => (
            <div key={row.id} className="rounded border border-[var(--border)] p-2">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Condition {idx + 1}</span>
                {rows.length > 1 ? (
                  <button className="tool-grid-btn h-5 w-5" onClick={() => setRows(rows.filter((r) => r.id !== row.id))}>
                    <Icon name="x" size={11} />
                  </button>
                ) : null}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <OperandEditor
                  value={row}
                  onChange={(patch) => setRows(rows.map((r) => (r.id === row.id ? { ...r, ...patch } : r)))}
                  side="left"
                />
                <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
                  Operator
                  <Select
                    value={row.op}
                    onChange={(v) => setRows(rows.map((r) => (r.id === row.id ? { ...r, op: v } : r)))}
                    options={[
                      { value: "crosses_above", label: "crosses above" },
                      { value: "crosses_below", label: "crosses below" },
                      { value: "greater_than", label: "is above (>) " },
                      { value: "less_than", label: "is below (<)" },
                    ]}
                  />
                </label>
                <OperandEditor
                  value={row}
                  onChange={(patch) => setRows(rows.map((r) => (r.id === row.id ? { ...r, ...patch } : r)))}
                  side="right"
                />
              </div>
            </div>
          ))}
        </div>
        <div className="mt-2 flex gap-2">
          <Btn onClick={() => setRows([...rows, newRow(`r${Date.now()}`)])}>
            <Icon name="plus" size={12} /> Add condition
          </Btn>
          <Btn variant="primary" onClick={create}>
            <Icon name="bell" size={12} /> Create alert
          </Btn>
        </div>
        <p className="mt-3 text-[10px] leading-relaxed text-[var(--text-muted)]">
          Alerts are evaluated by the DEVXTRADES server process every 30 seconds, also while no browser tab is open.
          They pause while the Node process is stopped or Windows sleeps. Delivery: in-app, desktop notification, and Web
          Push once enabled in Settings → Notifications. Email/webhook delivery is not implemented.
        </p>
      </div>

      <SymbolSearch
        open={showSearch}
        onClose={() => setShowSearch(false)}
        onSelect={(i) => setInstrumentId(i.id)}
      />
    </div>
  );
}

function OperandEditor({
  value,
  onChange,
  side,
}: {
  value: RowState;
  onChange: (patch: Partial<RowState>) => void;
  side: "left" | "right";
}) {
  const kind = side === "left" ? value.kind : value.rightKind;
  const length = side === "left" ? value.length : value.rightLength;
  const constant = side === "left" ? value.constant : value.rightConstant;
  const setKind = (k: OperandKind) =>
    onChange(side === "left" ? { kind: k } : { rightKind: k });
  const setLength = (n: number) => onChange(side === "left" ? { length: n } : { rightLength: n });
  const setConstant = (n: number) => onChange(side === "left" ? { constant: n } : { rightConstant: n });

  return (
    <div className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
      <span>{side === "left" ? "Left side" : "Right side"}</span>
      <div className="flex gap-1">
        <select className="input px-1 py-0.5" value={kind} onChange={(e) => setKind(e.target.value as OperandKind)}>
          <option value="price">Price</option>
          <option value="ema">EMA</option>
          <option value="sma">SMA</option>
          <option value="rsi">RSI</option>
          <option value="macd">MACD</option>
          <option value="constant">Number</option>
        </select>
        {kind === "constant" ? (
          <input
            type="number"
            className="input num w-16 px-1 py-0.5"
            value={constant}
            onChange={(e) => setConstant(Number(e.target.value))}
          />
        ) : kind === "price" ? null : (
          <input
            type="number"
            min={1}
            className="input num w-16 px-1 py-0.5"
            value={length}
            onChange={(e) => setLength(Number(e.target.value) || 1)}
            title="Length"
          />
        )}
      </div>
      {kind === "macd" ? (
        <select
          className="input px-1 py-0.5"
          value={side === "left" ? value.plot : value.rightPlot}
          onChange={(e) => onChange(side === "left" ? { plot: e.target.value } : { rightPlot: e.target.value })}
        >
          <option value="macd">MACD line</option>
          <option value="signal">Signal</option>
          <option value="hist">Histogram</option>
        </select>
      ) : null}
    </div>
  );
}