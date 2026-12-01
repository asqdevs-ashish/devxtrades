import type { ChartPoint, Drawing, DrawingType, LineStyle } from "./types";

export interface ToolDef {
  type: DrawingType | "cursor" | "crosshair";
  label: string;
  group: string;
  points: number;
  hint: string;
}

export const DRAWING_TOOLS: ToolDef[] = [
  { type: "cursor", label: "Cursor", group: "Cursor", points: 0, hint: "Select and move objects" },
  { type: "horizontal", label: "Horizontal line", group: "Lines", points: 1, hint: "Click once to place a price level" },
  { type: "vertical", label: "Vertical line", group: "Lines", points: 1, hint: "Click once to mark a time" },
  { type: "trendline", label: "Trendline", group: "Lines", points: 2, hint: "Click start, then end" },
  { type: "ray", label: "Ray", group: "Lines", points: 2, hint: "Extends to the right from the second point" },
  { type: "extended", label: "Extended line", group: "Lines", points: 2, hint: "Extends both directions" },
  { type: "hray", label: "Horizontal ray", group: "Lines", points: 2, hint: "Horizontal from the first point" },
  { type: "arrow", label: "Arrow", group: "Lines", points: 2, hint: "Directional line" },
  { type: "rectangle", label: "Rectangle", group: "Shapes", points: 2, hint: "Drag two corners" },
  { type: "ellipse", label: "Ellipse", group: "Shapes", points: 2, hint: "Drag two corners" },
  { type: "triangle", label: "Triangle", group: "Shapes", points: 3, hint: "Click three corners" },
  { type: "channel", label: "Parallel channel", group: "Channels", points: 3, hint: "Two points for the base, one for width" },
  { type: "fibRetracement", label: "Fib retracement", group: "Fibonacci", points: 2, hint: "Click swing high, then swing low" },
  { type: "fibExtension", label: "Fib extension", group: "Fibonacci", points: 3, hint: "Swing A, swing B, retracement C" },
  { type: "fibFan", label: "Fib fan", group: "Fibonacci", points: 2, hint: "Click two anchor points" },
  { type: "brush", label: "Brush", group: "Annotation", points: 0, hint: "Drag to draw freehand; double-click to finish" },
  { type: "text", label: "Text", group: "Annotation", points: 1, hint: "Click then type a note" },
  { type: "priceLabel", label: "Price label", group: "Annotation", points: 1, hint: "Click to label a price" },
  { type: "measure", label: "Measure", group: "Measure", points: 2, hint: "Drag to measure price and time" },
  { type: "longPosition", label: "Long position", group: "Trading", points: 3, hint: "Entry, stop, target" },
  { type: "shortPosition", label: "Short position", group: "Trading", points: 3, hint: "Entry, stop, target" },
];

export const TOOL_MAP = new Map(DRAWING_TOOLS.map((t) => [t.type, t]));

export function styleForLine(lineStyle: LineStyle, width: number): number[] {
  switch (lineStyle) {
    case "dashed":
      return [width * 4, width * 3];
    case "dotted":
      return [width, width * 2];
    default:
      return [];
  }
}

/** Approximate distance from a point to a segment, in pixels. */
export function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function pointInRect(px: number, py: number, x1: number, y1: number, x2: number, y2: number, pad = 4): boolean {
  const left = Math.min(x1, x2) - pad;
  const right = Math.max(x1, x2) + pad;
  const top = Math.min(y1, y2) - pad;
  const bottom = Math.max(y1, y2) + pad;
  return px >= left && px <= right && py >= top && py <= bottom;
}

/** Default editable fib ratios. */
export const DEFAULT_FIB_RATIOS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

export function nextDrawing(
  type: DrawingType,
  points: ChartPoint[],
  style: Drawing["style"],
  text?: string,
): Drawing {
  return {
    id: `d_${Math.random().toString(36).slice(2, 9)}`,
    type,
    points,
    style,
    text,
    createdAt: Date.now(),
    fibRatios: type.startsWith("fib") ? DEFAULT_FIB_RATIOS : undefined,
  };
}

/** Long/short position geometry: entry, stop, target. */
export function positionGeometry(drawing: Drawing): {
  entry: number;
  stop: number;
  target: number;
  risk: number;
  reward: number;
  ratio: number;
  direction: "long" | "short";
  entryTime: number;
  endTime: number;
} | null {
  if (drawing.points.length < 3) return null;
  const [entry, stop, target] = drawing.points;
  const direction = drawing.type === "longPosition" ? "long" : "short";
  const risk = Math.abs(entry.price - stop.price);
  const reward = Math.abs(target.price - entry.price);
  return {
    entry: entry.price,
    stop: stop.price,
    target: target.price,
    risk,
    reward,
    ratio: risk > 0 ? reward / risk : 0,
    direction,
    entryTime: entry.time,
    endTime: Math.max(target.time, entry.time),
  };
}

export function serializeDrawings(drawings: Drawing[]): string {
  return JSON.stringify(drawings);
}

export function deserializeDrawings(raw: string | null): Drawing[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (d): d is Drawing =>
        typeof d === "object" &&
        d !== null &&
        typeof d.type === "string" &&
        Array.isArray(d.points) &&
        d.points.every((p: unknown) => typeof p === "object" && p !== null && "time" in p && "price" in p),
    );
  } catch {
    return [];
  }
}