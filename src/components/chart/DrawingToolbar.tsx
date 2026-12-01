"use client";

import { useMemo, useState } from "react";
import { DRAWING_TOOLS, type ToolDef } from "@/lib/chart/drawings";
import { Icon } from "../icons";

const ICON_FOR: Record<string, string> = {
  cursor: "crosshair",
  crosshair: "crosshair",
  horizontal: "arrowUp",
  vertical: "arrowDown",
  trendline: "activity",
  ray: "activity",
  extended: "activity",
  hray: "activity",
  arrow: "external",
  rectangle: "grid",
  ellipse: "gauge",
  triangle: "chart",
  channel: "activity",
  fibRetracement: "chart",
  fibExtension: "chart",
  fibFan: "activity",
  brush: "pencil",
  text: "pencil",
  priceLabel: "book",
  measure: "gauge",
  longPosition: "arrowUp",
  shortPosition: "arrowDown",
};

const GROUP_ORDER = ["Cursor", "Lines", "Shapes", "Channels", "Fibonacci", "Annotation", "Measure", "Trading"];

export function DrawingToolbar({
  tool,
  onToolChange,
  locked,
  onToggleLock,
  hidden,
  onToggleHidden,
  onDelete,
  hasSelection,
}: {
  tool: string;
  onToolChange: (tool: string) => void;
  locked: boolean;
  onToggleLock: () => void;
  hidden: boolean;
  onToggleHidden: () => void;
  onDelete: () => void;
  hasSelection: boolean;
}) {
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const groups = useMemo(() => {
    const map = new Map<string, ToolDef[]>();
    for (const t of DRAWING_TOOLS) {
      if (t.group === "Cursor") continue;
      const list = map.get(t.group) ?? [];
      list.push(t);
      map.set(t.group, list);
    }
    return GROUP_ORDER.filter((g) => map.has(g)).map((g) => ({ group: g, tools: map.get(g) ?? [] }));
  }, []);

  return (
    <div className="flex h-full w-10 shrink-0 flex-col items-center gap-1 border-r border-[var(--border)] bg-[var(--bg-elev)] py-1.5">
      <button
        className={`tool-grid-btn ${tool === "cursor" ? "active" : ""}`}
        title="Cursor / select (Esc)"
        onClick={() => onToolChange("cursor")}
      >
        <Icon name="crosshair" size={15} />
      </button>
      <div className="my-1 h-px w-5 bg-[var(--border)]" />
      {["horizontal", "vertical", "trendline", "ray", "hray"].map((t) => (
        <button
          key={t}
          className={`tool-grid-btn ${tool === t ? "active" : ""}`}
          title={DRAWING_TOOLS.find((d) => d.type === t)?.label}
          onClick={() => onToolChange(t)}
        >
          <Icon name={ICON_FOR[t] ?? "chart"} size={15} />
        </button>
      ))}
      <button
        className={`tool-grid-btn ${["rectangle", "ellipse", "triangle"].includes(tool) ? "active" : ""}`}
        title="Shapes"
        onClick={() => setOpenGroup(openGroup === "Shapes" ? null : "Shapes")}
      >
        <Icon name="grid" size={15} />
      </button>
      <button
        className={`tool-grid-btn ${["fibRetracement", "fibExtension", "fibFan"].includes(tool) ? "active" : ""}`}
        title="Fibonacci tools"
        onClick={() => setOpenGroup(openGroup === "Fibonacci" ? null : "Fibonacci")}
      >
        <Icon name="chart" size={15} />
      </button>
      <button
        className={`tool-grid-btn ${tool === "brush" || tool === "text" ? "active" : ""}`}
        title="Text / brush"
        onClick={() => setOpenGroup(openGroup === "Annotation" ? null : "Annotation")}
      >
        <Icon name="pencil" size={15} />
      </button>
      <button
        className={`tool-grid-btn ${tool === "measure" ? "active" : ""}`}
        title="Measure"
        onClick={() => onToolChange("measure")}
      >
        <Icon name="gauge" size={15} />
      </button>
      <button
        className={`tool-grid-btn ${tool === "longPosition" ? "active" : ""}`}
        title="Long position"
        onClick={() => onToolChange("longPosition")}
      >
        <Icon name="arrowUp" size={15} />
      </button>
      <button
        className={`tool-grid-btn ${tool === "shortPosition" ? "active" : ""}`}
        title="Short position"
        onClick={() => onToolChange("shortPosition")}
      >
        <Icon name="arrowDown" size={15} />
      </button>

      {openGroup ? (
        <div className="absolute left-10 z-40 mt-1 grid w-[212px] grid-cols-2 gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--panel)] p-2 shadow-xl">
          {groups
            .find((g) => g.group === openGroup)
            ?.tools.map((t) => (
              <button
                key={t.type}
                className={`btn justify-start ${tool === t.type ? "btn-active" : ""}`}
                onClick={() => {
                  onToolChange(t.type);
                  setOpenGroup(null);
                }}
                title={t.hint}
              >
                {t.label}
              </button>
            ))}
        </div>
      ) : null}

      <div className="mt-auto flex flex-col items-center gap-1 border-t border-[var(--border)] pt-1">
        <button
          className={`tool-grid-btn ${locked ? "active" : ""}`}
          title={locked ? "Unlock drawings" : "Lock all drawings"}
          onClick={onToggleLock}
        >
          <Icon name="lock" size={15} />
        </button>
        <button
          className={`tool-grid-btn ${hidden ? "active" : ""}`}
          title={hidden ? "Show drawings" : "Hide all drawings"}
          onClick={onToggleHidden}
        >
          <Icon name="eye" size={15} />
        </button>
        <button
          className="tool-grid-btn disabled:opacity-40"
          title="Delete selected (Del)"
          onClick={onDelete}
          disabled={!hasSelection}
        >
          <Icon name="trash" size={15} />
        </button>
      </div>
    </div>
  );
}