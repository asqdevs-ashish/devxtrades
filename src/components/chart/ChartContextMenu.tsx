"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../icons";

export interface MenuItem {
  id: string;
  label: string;
  icon?: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export type MenuEntry = MenuItem | "separator" | { heading: string };

/**
 * TradingView-style chart context menu: opens at the pointer, stays inside the viewport,
 * closes on outside click / Escape / scroll, and is fully keyboard operable (arrows, Home/End, Enter, letters).
 */
export function ChartContextMenu({
  x,
  y,
  entries,
  onClose,
  label = "Chart actions",
}: {
  x: number;
  y: number;
  entries: MenuEntry[];
  onClose: () => void;
  label?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: x, top: y, ready: false });
  const items = entries.filter((e): e is MenuItem => typeof e === "object" && "id" in e);
  const [focus, setFocus] = useState(() => items.findIndex((i) => !i.disabled));

  // Measure, then flip / clamp so the whole menu is on screen.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 6;
    let left = x;
    let top = y;
    if (left + r.width > vw - margin) left = Math.max(margin, x - r.width);
    if (top + r.height > vh - margin) top = Math.max(margin, vh - margin - r.height);
    left = Math.max(margin, Math.min(left, vw - margin - r.width));
    setPos({ left, top, ready: true });
  }, [x, y]);

  useEffect(() => {
    const el = ref.current;
    if (!el || focus < 0) return;
    const btn = el.querySelector<HTMLButtonElement>(`[data-index="${focus}"]`);
    btn?.focus({ preventScroll: true });
  }, [focus, pos.ready]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    const onBlur = () => onClose();
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onBlur);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onBlur);
      window.removeEventListener("blur", onBlur);
    };
  }, [onClose]);

  const move = (dir: 1 | -1) => {
    if (!items.length) return;
    let i = focus;
    for (let n = 0; n < items.length; n++) {
      i = (i + dir + items.length) % items.length;
      if (!items[i].disabled) break;
    }
    setFocus(i);
  };

  // Menu-item index of every entry (headings and separators are skipped by keyboard navigation).
  const indexOf = new Map<MenuItem, number>(items.map((item, i) => [item, i]));
  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      data-testid="chart-context-menu"
      className="ctx-menu"
      style={{ left: pos.left, top: pos.top, visibility: pos.ready ? "visible" : "hidden" }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          move(1);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          move(-1);
        } else if (e.key === "Home") {
          e.preventDefault();
          setFocus(items.findIndex((i) => !i.disabled));
        } else if (e.key === "End") {
          e.preventDefault();
          for (let i = items.length - 1; i >= 0; i--) if (!items[i].disabled) return setFocus(i);
        } else if (e.key === "Tab") {
          e.preventDefault();
          move(e.shiftKey ? -1 : 1);
        } else if (e.key.length === 1 && /\S/.test(e.key)) {
          const ch = e.key.toLowerCase();
          const start = focus;
          for (let n = 1; n <= items.length; n++) {
            const i = (start + n) % items.length;
            if (!items[i].disabled && items[i].label.toLowerCase().startsWith(ch)) {
              setFocus(i);
              break;
            }
          }
        }
      }}
    >
      {entries.map((entry, k) => {
        if (entry === "separator") return <div key={`sep-${k}`} role="separator" className="ctx-sep" />;
        if ("heading" in entry) {
          return (
            <div key={`h-${k}`} className="ctx-heading" role="presentation">
              {entry.heading}
            </div>
          );
        }
        const i = indexOf.get(entry) ?? -1;
        return (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            data-index={i}
            data-testid={`ctx-${entry.id}`}
            tabIndex={focus === i ? 0 : -1}
            disabled={entry.disabled}
            className={`ctx-item ${entry.danger ? "ctx-danger" : ""}`}
            onMouseEnter={() => !entry.disabled && setFocus(i)}
            onClick={() => {
              onClose();
              entry.onSelect();
            }}
          >
            <span className="ctx-icon">{entry.icon ? <Icon name={entry.icon} size={13} /> : null}</span>
            <span className="flex-1 truncate">{entry.label}</span>
            {entry.shortcut ? <span className="ctx-shortcut">{entry.shortcut}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
