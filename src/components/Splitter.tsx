"use client";

import { useRef, useState } from "react";

/**
 * Draggable divider between two workspace areas.
 * - `onDrag(delta)` reports the pointer movement since the drag started (px), every frame.
 * - `onDragEnd(delta)` fires once on release: persist sizes there, never in onDrag.
 * - Arrow keys move it in 16 px steps (Shift: 64 px); double-click calls `onReset`.
 * Pointer capture keeps the gesture on the splitter, so the chart underneath never pans or zooms.
 */
export function Splitter({
  orientation,
  onDrag,
  onDragEnd,
  onReset,
  label,
  className = "",
  testId,
  value,
  min,
  max,
}: {
  /** "vertical": a vertical bar that resizes widths (drag left/right). "horizontal": resizes heights. */
  orientation: "vertical" | "horizontal";
  onDrag: (delta: number) => void;
  onDragEnd: (delta: number) => void;
  onReset?: () => void;
  label: string;
  className?: string;
  testId?: string;
  value?: number;
  min?: number;
  max?: number;
}) {
  const start = useRef<{ pos: number; id: number } | null>(null);
  const last = useRef(0);
  const raf = useRef(0);
  const [active, setActive] = useState(false);
  const vertical = orientation === "vertical";

  const end = (commit: boolean) => {
    if (!start.current) return;
    cancelAnimationFrame(raf.current);
    raf.current = 0;
    start.current = null;
    setActive(false);
    document.body.classList.remove("is-resizing", "is-resizing-col", "is-resizing-row");
    if (commit) onDragEnd(last.current);
    else onDrag(0);
  };

  return (
    <div
      role="separator"
      aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-label={label}
      aria-valuenow={value !== undefined ? Math.round(value) : undefined}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      title={`${label} (drag · double-click to reset)`}
      data-testid={testId}
      data-active={active ? "true" : undefined}
      className={`splitter ${vertical ? "splitter-v" : "splitter-h"} ${className}`}
      onPointerDown={(e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        start.current = { pos: vertical ? e.clientX : e.clientY, id: e.pointerId };
        last.current = 0;
        setActive(true);
        document.body.classList.add("is-resizing", vertical ? "is-resizing-col" : "is-resizing-row");
      }}
      onPointerMove={(e) => {
        if (!start.current || start.current.id !== e.pointerId) return;
        last.current = (vertical ? e.clientX : e.clientY) - start.current.pos;
        if (raf.current) return;
        raf.current = requestAnimationFrame(() => {
          raf.current = 0;
          onDrag(last.current);
        });
      }}
      onPointerUp={() => end(true)}
      onPointerCancel={() => end(true)}
      onLostPointerCapture={() => end(true)}
      onDoubleClick={() => onReset?.()}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 64 : 16;
        let delta = 0;
        if (vertical && e.key === "ArrowLeft") delta = -step;
        else if (vertical && e.key === "ArrowRight") delta = step;
        else if (!vertical && e.key === "ArrowUp") delta = -step;
        else if (!vertical && e.key === "ArrowDown") delta = step;
        else if (e.key === "Enter" && onReset) {
          e.preventDefault();
          onReset();
          return;
        }
        if (!delta) return;
        e.preventDefault();
        onDrag(delta);
        onDragEnd(delta);
      }}
    >
      <span className="splitter-grip" aria-hidden="true" />
    </div>
  );
}
