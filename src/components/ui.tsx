"use client";

import type { ReactNode } from "react";
import { useEffect } from "react";
import { Icon } from "./icons";
import type { FeedStatus } from "@/lib/market/types";

export function Btn({
  children,
  active,
  variant,
  className = "",
  title,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  active?: boolean;
  variant?: "primary" | "danger";
}) {
  return (
    <button
      type="button"
      title={title}
      className={`btn ${active ? "btn-active" : ""} ${variant === "primary" ? "btn-primary" : ""} ${variant === "danger" ? "btn-danger" : ""} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function IconBtn({
  name,
  label,
  active,
  size = 15,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { name: string; label: string; active?: boolean; size?: number }) {
  return (
    <button type="button" title={label} aria-label={label} className={`tool-grid-btn ${active ? "active" : ""}`} {...rest}>
      <Icon name={name} size={size} />
    </button>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="flex flex-col gap-1 text-[11px] text-[var(--text-muted)]">
      <span>{label}</span>
      {children}
      {hint ? <span className="text-[10px] text-[var(--text-muted)]">{hint}</span> : null}
    </label>
  );
}

export function NumberInput({
  value,
  onChange,
  step = 1,
  min,
  max,
  className = "",
  placeholder,
}: {
  value: number | string;
  onChange: (v: number) => void;
  step?: number;
  min?: number;
  max?: number;
  className?: string;
  placeholder?: string;
}) {
  return (
    <input
      type="number"
      className={`input num ${className}`}
      value={value}
      step={step}
      min={min}
      max={max}
      placeholder={placeholder}
      onChange={(e) => {
        const n = Number(e.target.value);
        if (Number.isFinite(n)) onChange(n);
      }}
    />
  );
}

export function Select<T extends string>({
  value,
  onChange,
  options,
  className = "",
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: string }>;
  className?: string;
}) {
  return (
    <select className={`input ${className}`} value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  width = "720px",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  width?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="sheet" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet-inner" style={{ maxWidth: width }} role="dialog" aria-modal="true" aria-label={title}>
        <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
          <h2 className="text-[13px] font-semibold">{title}</h2>
          <button className="tool-grid-btn" onClick={onClose} aria-label="Close">
            <Icon name="x" size={16} />
          </button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

const STATUS_META: Record<FeedStatus, { label: string; color: string }> = {
  live: { label: "LIVE", color: "var(--up)" },
  delayed: { label: "DELAYED", color: "var(--warn)" },
  historical: { label: "HISTORICAL", color: "var(--accent)" },
  rate_limited: { label: "RATE LIMITED", color: "var(--down)" },
  stale: { label: "STALE", color: "var(--warn)" },
  closed: { label: "CLOSED", color: "var(--text-muted)" },
  connecting: { label: "CONNECTING", color: "var(--accent)" },
  disconnected: { label: "DISCONNECTED", color: "var(--down)" },
  error: { label: "ERROR", color: "var(--down)" },
  not_configured: { label: "NOT CONFIGURED", color: "var(--warn)" },
  unavailable: { label: "UNAVAILABLE", color: "var(--warn)" },
  demo: { label: "DEMO", color: "var(--demo)" },
};

export function StatusBadge({ status, detail }: { status: FeedStatus; detail?: string }) {
  const meta = STATUS_META[status] ?? STATUS_META.connecting;
  return (
    <span
      className="chip"
      title={detail}
      style={{
        color: meta.color,
        background: `color-mix(in srgb, ${meta.color} 14%, transparent)`,
      }}
    >
      <span
        className={status === "live" ? "live-dot" : ""}
        style={{ width: 6, height: 6, borderRadius: 999, background: meta.color, display: "inline-block" }}
      />
      {meta.label}
    </span>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
      <p className="text-[12px] font-medium text-[var(--text-dim)]">{title}</p>
      {hint ? <p className="max-w-md text-[11px] text-[var(--text-muted)]">{hint}</p> : null}
      {action}
    </div>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between px-3 py-2">
      <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">{children}</h3>
      {right}
    </div>
  );
}

export function Tabs<T extends string>({
  value,
  onChange,
  tabs,
}: {
  value: T;
  onChange: (v: T) => void;
  tabs: Array<{ value: T; label: string; badge?: number }>;
}) {
  return (
    <div className="flex min-w-0 items-center gap-1 overflow-x-auto border-b border-[var(--border)] px-1">
      {tabs.map((t) => (
        <button key={t.value} className={`tab ${value === t.value ? "tab-active" : ""}`} onClick={() => onChange(t.value)}>
          {t.label}
          {t.badge ? (
            <span className="ml-1 rounded bg-[var(--chip)] px-1 text-[10px] text-[var(--text-dim)]">{t.badge}</span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <label
      className={`flex items-center justify-between gap-3 text-[12px] text-[var(--text-dim)] ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}
    >
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="relative h-5 w-9 shrink-0 rounded-full border transition-colors"
        style={{
          background: checked ? "color-mix(in srgb, var(--accent) 40%, transparent)" : "var(--chip)",
          borderColor: checked ? "var(--accent)" : "var(--border-strong)",
        }}
      >
        <span
          className="absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all"
          style={{ left: checked ? 18 : 3, background: checked ? "var(--accent)" : "var(--text-muted)" }}
        />
      </button>
    </label>
  );
}

export function Pnl({ value, suffix = "", percent = false }: { value: number | null; suffix?: string; percent?: boolean }) {
  if (value === null || !Number.isFinite(value)) return <span className="num text-[var(--text-muted)]">—</span>;
  const color = value > 0 ? "var(--up)" : value < 0 ? "var(--down)" : "var(--text-dim)";
  return (
    <span className="num" style={{ color }}>
      {value > 0 ? "+" : ""}
      {value.toLocaleString(undefined, { maximumFractionDigits: percent ? 2 : 2, minimumFractionDigits: percent ? 2 : 2 })}
      {percent ? "%" : suffix}
    </span>
  );
}