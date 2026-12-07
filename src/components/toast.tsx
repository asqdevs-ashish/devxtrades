"use client";

import { create } from "zustand";
import { Icon } from "./icons";

interface Toast {
  id: string;
  title: string;
  body?: string;
  tone: "info" | "up" | "down" | "warn";
}

interface ToastState {
  toasts: Toast[];
  push: (t: Omit<Toast, "id">) => void;
  dismiss: (id: string) => void;
}

export const useToastStore = create<ToastState>((set, get) => ({
  toasts: [],
  push: (t) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    set({ toasts: [...get().toasts, { ...t, id }].slice(-4) });
    setTimeout(() => get().dismiss(id), 8000);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));

export function toast(title: string, body?: string, tone: Toast["tone"] = "info") {
  useToastStore.getState().push({ title, body, tone });
}

export function Toaster() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);
  if (!toasts.length) return null;
  return (
    <div aria-live="polite" data-testid="toasts" className="pointer-events-none fixed right-2 top-12 z-[80] flex w-[min(360px,calc(100vw-16px))] flex-col gap-1.5">
      {toasts.map((t) => {
        const color =
          t.tone === "up" ? "var(--up)" : t.tone === "down" ? "var(--down)" : t.tone === "warn" ? "var(--warn)" : "var(--accent)";
        return (
          <div
            key={t.id}
            className="pointer-events-auto flex items-start gap-2 rounded-md border bg-[var(--panel)] px-3 py-2 shadow-xl"
            style={{ borderColor: color }}
          >
            <span style={{ color }} className="mt-0.5">
              <Icon name={t.tone === "warn" ? "bell" : t.tone === "down" ? "x" : "check"} size={14} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-medium">{t.title}</p>
              {t.body ? <p className="mt-0.5 break-words text-[11px] text-[var(--text-muted)]">{t.body}</p> : null}
            </div>
            <button className="tool-grid-btn h-4 w-4" onClick={() => dismiss(t.id)} aria-label="Dismiss">
              <Icon name="x" size={11} />
            </button>
          </div>
        );
      })}
    </div>
  );
}