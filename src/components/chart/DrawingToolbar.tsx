"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { DRAWING_TOOLS, TOOL_GROUPS, TOOL_MAP, type ToolDef } from "@/lib/chart/drawings";
import type { Drawing } from "@/lib/chart/types";
import { Icon } from "../icons";

/** Group button icon + the tool it starts with (TradingView-style: the button remembers the last tool used). */
const GROUP_META: Record<(typeof TOOL_GROUPS)[number], { icon: string; label: string; first: string }> = {
  Lines: { icon: "trend", label: "Lines", first: "trendline" },
  Shapes: { icon: "shapes", label: "Shapes", first: "rectangle" },
  Channels: { icon: "channelTool", label: "Channels & pitchfork", first: "channel" },
  Fibonacci: { icon: "fib", label: "Fibonacci", first: "fibRetracement" },
  Gann: { icon: "gann", label: "Gann", first: "gannFan" },
  Patterns: { icon: "pattern", label: "Patterns (Elliott, ABCD, H&S)", first: "elliottImpulse" },
  Annotation: { icon: "text", label: "Text, notes & brushes", first: "text" },
  Measure: { icon: "ruler", label: "Measure", first: "measure" },
  Trading: { icon: "position", label: "Long / short position", first: "longPosition" },
};

const REMEMBER_KEY = "devxtrades:tool-memory";

export function DrawingToolbar({
  tool,
  onToolChange,
  locked,
  onToggleLock,
  hidden,
  onToggleHidden,
  magnet,
  onToggleMagnet,
  onDelete,
  hasSelection,
  drawings,
  onUpdateDrawing,
  onDeleteDrawing,
  onSelectDrawing,
  onClearAll,
}: {
  tool: string;
  onToolChange: (tool: string) => void;
  locked: boolean;
  onToggleLock: () => void;
  hidden: boolean;
  onToggleHidden: () => void;
  magnet: boolean;
  onToggleMagnet: () => void;
  onDelete: () => void;
  hasSelection: boolean;
  drawings: Drawing[];
  onUpdateDrawing: (id: string, patch: Partial<Drawing>) => void;
  onDeleteDrawing: (id: string) => void;
  onSelectDrawing: (id: string) => void;
  onClearAll: () => void;
}) {
  const [openGroup, setOpenGroupState] = useState<string | null>(null);
  const [flyoutTop, setFlyoutTop] = useState(0);
  const [flyoutLeft, setFlyoutLeft] = useState(40);
  const [showTree, setShowTree] = useState(false);
  const [memory, setMemory] = useState<Record<string, string>>(() => {
    try {
      return typeof window === "undefined" ? {} : JSON.parse(window.localStorage.getItem(REMEMBER_KEY) ?? "{}");
    } catch {
      return {};
    }
  });
  const rootRef = useRef<HTMLDivElement | null>(null);

  /** Opens a group flyout next to the button that was clicked (position read in the event handler). */
  const toggleGroup = (group: string | null, anchor?: HTMLElement) => {
    if (group && anchor) {
      const r = anchor.getBoundingClientRect();
      setFlyoutTop(Math.max(8, Math.min(r.top - 6, window.innerHeight - 360)));
      setFlyoutLeft(r.right + 4);
    }
    setOpenGroupState(group);
  };
  const setOpenGroup = (group: string | null) => setOpenGroupState(group);

  useEffect(() => {
    if (!openGroup && !showTree) return;
    const close = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpenGroup(null);
        setShowTree(false);
      }
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [openGroup, showTree]);

  const groups = useMemo(() => {
    const map = new Map<string, ToolDef[]>();
    for (const t of DRAWING_TOOLS) {
      if (t.group === "Cursor") continue;
      map.set(t.group, [...(map.get(t.group) ?? []), t]);
    }
    return TOOL_GROUPS.map((g) => ({ group: g, tools: map.get(g) ?? [] }));
  }, []);

  const choose = (group: string, type: string) => {
    onToolChange(type);
    setOpenGroup(null);
    const next = { ...memory, [group]: type };
    setMemory(next);
    try {
      localStorage.setItem(REMEMBER_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  const activeGroup = TOOL_MAP.get(tool as never)?.group;

  return (
    <div
      ref={rootRef}
      className="relative flex h-full w-10 shrink-0 flex-col items-center gap-0.5 overflow-y-auto overflow-x-visible border-r border-[var(--border)] bg-[var(--bg-elev)] py-1.5"
      role="toolbar"
      aria-label="Drawing tools"
      aria-orientation="vertical"
    >
      <button
        className={`tool-grid-btn ${tool === "cursor" ? "active" : ""}`}
        title="Cursor: select, move, resize (Esc)"
        aria-label="Cursor"
        onClick={() => onToolChange("cursor")}
      >
        <Icon name="crosshair" size={15} />
      </button>
      <button
        className={`tool-grid-btn ${tool === "horizontal" ? "active" : ""}`}
        title="Horizontal line"
        aria-label="Horizontal line"
        onClick={() => onToolChange("horizontal")}
      >
        <Icon name="hline" size={15} />
      </button>
      <div className="my-0.5 h-px w-5 bg-[var(--border)]" />
      {groups.map(({ group, tools }) => {
        const meta = GROUP_META[group];
        const remembered = memory[group] && tools.some((t) => t.type === memory[group]) ? memory[group] : meta.first;
        const isActive = activeGroup === group;
        const current = isActive ? tool : remembered;
        return (
          <div key={group} className="relative">
            <button
              className={`tool-grid-btn ${isActive ? "active" : ""}`}
              title={`${meta.label}: ${TOOL_MAP.get(current as never)?.label ?? ""}`}
              aria-label={meta.label}
              aria-haspopup="menu"
              aria-expanded={openGroup === group}
              data-testid={`tool-group-${group}`}
              onClick={(e) => {
                if (isActive) toggleGroup(openGroup === group ? null : group, e.currentTarget);
                else onToolChange(current);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                toggleGroup(openGroup === group ? null : group, e.currentTarget);
              }}
            >
              <Icon name={meta.icon} size={15} />
            </button>
            <button
              className="absolute bottom-0 right-0 h-2.5 w-2.5 text-[var(--text-muted)] hover:text-[var(--text)]"
              aria-label={`More ${meta.label} tools`}
              onClick={(e) => toggleGroup(openGroup === group ? null : group, e.currentTarget.parentElement ?? e.currentTarget)}
            >
              <svg viewBox="0 0 6 6" width="6" height="6" aria-hidden="true">
                <path d="M6 0v6H0z" fill="currentColor" />
              </svg>
            </button>
            {openGroup === group ? (
              <div
                role="menu"
                className="fixed z-50 w-[230px] rounded-md border border-[var(--border-strong)] bg-[var(--panel)] p-1 shadow-xl"
                style={{ left: flyoutLeft, top: flyoutTop }}
              >
                <div className="px-2 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">{meta.label}</div>
                {tools.map((t) => (
                  <button
                    key={t.type}
                    role="menuitem"
                    className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-[12px] ${
                      tool === t.type ? "bg-[var(--chip)] text-[var(--accent)]" : "text-[var(--text-dim)] hover:bg-[var(--panel-2)] hover:text-[var(--text)]"
                    }`}
                    onClick={() => choose(group, t.type)}
                    title={t.hint}
                  >
                    <span>{t.label}</span>
                    <span className="text-[10px] text-[var(--text-muted)]">{t.points < 0 ? "n pts" : t.points === 0 ? "drag" : `${t.points} pt`}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        );
      })}

      <div className="mt-auto flex flex-col items-center gap-0.5 border-t border-[var(--border)] pt-1">
        <button
          className={`tool-grid-btn ${magnet ? "active" : ""}`}
          title={magnet ? "Magnet on: points snap to OHLC" : "Magnet: snap points to bar OHLC"}
          aria-label="Magnet"
          aria-pressed={magnet}
          onClick={onToggleMagnet}
        >
          <Icon name="magnet" size={15} />
        </button>
        <button
          className={`tool-grid-btn ${locked ? "active" : ""}`}
          title={locked ? "Unlock all drawings" : "Lock all drawings"}
          aria-label="Lock drawings"
          aria-pressed={locked}
          onClick={onToggleLock}
        >
          <Icon name="lock" size={15} />
        </button>
        <button
          className={`tool-grid-btn ${hidden ? "active" : ""}`}
          title={hidden ? "Show drawings" : "Hide all drawings"}
          aria-label="Hide drawings"
          aria-pressed={hidden}
          onClick={onToggleHidden}
        >
          <Icon name="eye" size={15} />
        </button>
        <div className="relative">
          <button
            className={`tool-grid-btn ${showTree ? "active" : ""}`}
            title="Object tree: manage drawings"
            aria-label="Manage drawings"
            onClick={() => setShowTree((v) => !v)}
          >
            <Icon name="tree" size={15} />
          </button>
          {showTree ? (
            <div className="fixed bottom-10 z-50 ml-10 max-h-[60vh] w-[260px] overflow-y-auto rounded-md border border-[var(--border-strong)] bg-[var(--panel)] p-1 shadow-xl">
              <div className="flex items-center justify-between px-2 pb-1 pt-0.5">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Drawings ({drawings.length})
                </span>
                {drawings.length ? (
                  <button
                    className="text-[10px] text-[var(--down)] hover:underline"
                    onClick={() => {
                      if (window.confirm(`Delete all ${drawings.length} drawings on this chart? (Undo with Ctrl+Z)`)) onClearAll();
                    }}
                  >
                    Delete all
                  </button>
                ) : null}
              </div>
              {drawings.length === 0 ? <p className="px-2 py-2 text-[11px] text-[var(--text-muted)]">No drawings on this chart.</p> : null}
              {[...drawings].reverse().map((d) => (
                <div key={d.id} className="flex items-center gap-1 rounded px-1.5 py-1 hover:bg-[var(--panel-2)]">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: d.style.color }} />
                  <button className="min-w-0 flex-1 truncate text-left text-[11px] text-[var(--text-dim)]" onClick={() => onSelectDrawing(d.id)}>
                    {TOOL_MAP.get(d.type)?.label ?? d.type}
                    {d.text ? ` · ${d.text}` : ""}
                  </button>
                  <button
                    className={`tool-grid-btn h-6 w-6 ${d.hidden ? "active" : ""}`}
                    aria-label={d.hidden ? "Show" : "Hide"}
                    onClick={() => onUpdateDrawing(d.id, { hidden: !d.hidden })}
                  >
                    <Icon name="eye" size={12} />
                  </button>
                  <button
                    className={`tool-grid-btn h-6 w-6 ${d.locked ? "active" : ""}`}
                    aria-label={d.locked ? "Unlock" : "Lock"}
                    onClick={() => onUpdateDrawing(d.id, { locked: !d.locked })}
                  >
                    <Icon name="lock" size={12} />
                  </button>
                  <button className="tool-grid-btn h-6 w-6" aria-label="Delete" onClick={() => onDeleteDrawing(d.id)}>
                    <Icon name="trash" size={12} />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
        <button
          className="tool-grid-btn disabled:opacity-40"
          title="Delete selected (Del)"
          aria-label="Delete selected drawing"
          onClick={onDelete}
          disabled={!hasSelection}
        >
          <Icon name="trash" size={15} />
        </button>
      </div>
    </div>
  );
}
