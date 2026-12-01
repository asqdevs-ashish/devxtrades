import type { ChartPoint, Drawing, DrawingType, LineStyle } from "./types";

export interface ToolDef {
  type: DrawingType | "cursor" | "crosshair";
  label: string;
  group: string;
  /** Clicks needed. 0 = drag (brush/highlighter). -1 = variable: double-click or Enter to finish. */
  points: number;
  hint: string;
  /** Short label for compact toolbars / mobile sheet. */
  short?: string;
}

export const VARIABLE_POINTS = -1;

export const DRAWING_TOOLS: ToolDef[] = [
  { type: "cursor", label: "Cursor", group: "Cursor", points: 0, hint: "Select, move and resize objects (Esc)" },
  { type: "crosshair", label: "Crosshair", group: "Cursor", points: 0, hint: "Crosshair cursor" },
  // Lines
  { type: "trendline", label: "Trendline", short: "Trend", group: "Lines", points: 2, hint: "Click start, then end" },
  { type: "horizontal", label: "Horizontal line", short: "H-line", group: "Lines", points: 1, hint: "Click once to place a price level" },
  { type: "vertical", label: "Vertical line", short: "V-line", group: "Lines", points: 1, hint: "Click once to mark a time" },
  { type: "ray", label: "Ray", group: "Lines", points: 2, hint: "Extends to the right through the second point" },
  { type: "extended", label: "Extended line", short: "Extended", group: "Lines", points: 2, hint: "Extends in both directions" },
  { type: "hray", label: "Horizontal ray", short: "H-ray", group: "Lines", points: 2, hint: "Horizontal from the first point to the right" },
  { type: "hsegment", label: "Horizontal segment", short: "H-seg", group: "Lines", points: 2, hint: "Price level between two times" },
  { type: "vsegment", label: "Vertical segment", short: "V-seg", group: "Lines", points: 2, hint: "Time marker between two prices" },
  { type: "arrow", label: "Arrow", group: "Lines", points: 2, hint: "Directional line" },
  // Shapes
  { type: "rectangle", label: "Rectangle", group: "Shapes", points: 2, hint: "Click two opposite corners" },
  { type: "circle", label: "Circle", group: "Shapes", points: 2, hint: "Centre, then a point on the edge" },
  { type: "ellipse", label: "Ellipse", group: "Shapes", points: 2, hint: "Two opposite corners of the bounding box" },
  { type: "triangle", label: "Triangle", group: "Shapes", points: 3, hint: "Click three corners" },
  { type: "polygon", label: "Polygon", group: "Shapes", points: VARIABLE_POINTS, hint: "Click vertices; double-click or Enter to close" },
  { type: "polyline", label: "Polyline", group: "Shapes", points: VARIABLE_POINTS, hint: "Click points; double-click or Enter to finish" },
  { type: "arc", label: "Arc", group: "Shapes", points: 3, hint: "Start, bend point, end" },
  // Channels
  { type: "channel", label: "Parallel channel", short: "Channel", group: "Channels", points: 3, hint: "Two points for the base line, one for the width" },
  { type: "priceChannel", label: "Price channel", short: "Price ch.", group: "Channels", points: 2, hint: "Highest high / lowest low between two times" },
  { type: "regression", label: "Regression trend", short: "Regression", group: "Channels", points: 2, hint: "Least-squares line of closes ±2σ between two times" },
  { type: "pitchfork", label: "Pitchfork", group: "Channels", points: 3, hint: "Handle, then the two reaction points (Andrews)" },
  // Fibonacci
  { type: "fibRetracement", label: "Fib retracement", short: "Fib retr.", group: "Fibonacci", points: 2, hint: "Swing start, then swing end" },
  { type: "fibExtensionLevels", label: "Fib extension", short: "Fib ext.", group: "Fibonacci", points: 2, hint: "Swing start, swing end; levels beyond 100%" },
  { type: "fibExtension", label: "Trend-based fib extension", short: "Trend ext.", group: "Fibonacci", points: 3, hint: "Swing A, swing B, retracement C; levels project from C" },
  { type: "fibFan", label: "Fib speed fan", short: "Fib fan", group: "Fibonacci", points: 2, hint: "Two anchors; rays through the fib levels" },
  { type: "fibArcs", label: "Fib arcs", group: "Fibonacci", points: 2, hint: "Two anchors; arcs at fib distances from the second" },
  { type: "fibTimeZones", label: "Fib time zones", short: "Fib time", group: "Fibonacci", points: 2, hint: "Start bar and unit length; lines at 1,2,3,5,8,13…" },
  { type: "fibChannel", label: "Fib channel", short: "Fib ch.", group: "Fibonacci", points: 3, hint: "Base line (2 points) and width point" },
  // Gann
  { type: "gannFan", label: "Gann fan", group: "Gann", points: 2, hint: "Origin, then the 1×1 point" },
  { type: "gannBox", label: "Gann box", group: "Gann", points: 2, hint: "Two opposite corners; grid at 0.25/0.382/0.5/0.618/0.75" },
  { type: "gannSquare", label: "Gann square", group: "Gann", points: 2, hint: "Two opposite corners; 1/8 grid with diagonals" },
  // Patterns
  { type: "elliottImpulse", label: "Elliott impulse (12345)", short: "Elliott 5", group: "Patterns", points: 6, hint: "Click 0, 1, 2, 3, 4, 5" },
  { type: "elliottCorrection", label: "Elliott correction (ABC)", short: "Elliott ABC", group: "Patterns", points: 4, hint: "Click 0, A, B, C" },
  { type: "abcd", label: "ABCD pattern", short: "ABCD", group: "Patterns", points: 4, hint: "Click A, B, C, D (ratios shown)" },
  { type: "headShoulders", label: "Head & shoulders", short: "H&S", group: "Patterns", points: 7, hint: "Click 7 points: start, LS, neck, head, neck, RS, end" },
  // Annotation
  { type: "text", label: "Text", group: "Annotation", points: 1, hint: "Click, then type" },
  { type: "note", label: "Note", group: "Annotation", points: 1, hint: "Pinned note anchored to a bar" },
  { type: "callout", label: "Callout", group: "Annotation", points: 2, hint: "Anchor point, then label position" },
  { type: "priceLabel", label: "Price label", short: "Price lbl", group: "Annotation", points: 1, hint: "Click to label a price" },
  { type: "brush", label: "Brush", group: "Annotation", points: 0, hint: "Drag to draw freehand" },
  { type: "highlighter", label: "Highlighter", short: "Highlight", group: "Annotation", points: 0, hint: "Drag to highlight (wide, translucent)" },
  { type: "path", label: "Path", group: "Annotation", points: VARIABLE_POINTS, hint: "Click points; double-click or Enter to finish (arrow at end)" },
  // Measure
  { type: "priceRange", label: "Price range", short: "Price rng", group: "Measure", points: 2, hint: "Price difference and %" },
  { type: "dateRange", label: "Date range", short: "Date rng", group: "Measure", points: 2, hint: "Bars and time between two points" },
  { type: "measure", label: "Date & price range", short: "Measure", group: "Measure", points: 2, hint: "Price, %, bars and time" },
  { type: "barsPattern", label: "Bars pattern", short: "Bars pat.", group: "Measure", points: 3, hint: "Source start, source end, then where to project the copy" },
  // Trading
  { type: "longPosition", label: "Long position", short: "Long", group: "Trading", points: 3, hint: "Entry, stop loss, take profit" },
  { type: "shortPosition", label: "Short position", short: "Short", group: "Trading", points: 3, hint: "Entry, stop loss, take profit" },
];

export const TOOL_MAP = new Map(DRAWING_TOOLS.map((t) => [t.type, t]));

/** Every drawable type (excludes the cursor/crosshair pseudo-tools). */
export const DRAWABLE_TYPES = new Set<string>(DRAWING_TOOLS.filter((t) => t.group !== "Cursor").map((t) => t.type));

export const TOOL_GROUPS = ["Lines", "Shapes", "Channels", "Fibonacci", "Gann", "Patterns", "Annotation", "Measure", "Trading"] as const;

/** Clicks needed to complete a tool (VARIABLE_POINTS for open-ended tools, 0 for drag tools). */
export function pointsNeeded(type: string): number {
  return TOOL_MAP.get(type as DrawingType)?.points ?? 2;
}

export const ELLIOTT_IMPULSE_LABELS = ["0", "1", "2", "3", "4", "5"];
export const ELLIOTT_CORRECTION_LABELS = ["0", "A", "B", "C"];
export const ABCD_LABELS = ["A", "B", "C", "D"];
export const HS_LABELS = ["", "LS", "", "Head", "", "RS", ""];
/** Fibonacci sequence used for time zones (bar multiples of the unit). */
export const FIB_TIME_SEQUENCE = [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144];
export const FIB_EXTENSION_RATIOS = [0, 0.618, 1, 1.272, 1.618, 2, 2.618, 3.618];
export const GANN_FAN_RATIOS: Array<[number, string]> = [
  [8, "8×1"],
  [4, "4×1"],
  [3, "3×1"],
  [2, "2×1"],
  [1, "1×1"],
  [1 / 2, "1×2"],
  [1 / 3, "1×3"],
  [1 / 4, "1×4"],
  [1 / 8, "1×8"],
];

/** Least-squares fit of closes; returns slope/intercept over x = 0..n-1 and the residual σ. */
export function linearRegression(values: number[]): { slope: number; intercept: number; sigma: number } | null {
  const n = values.length;
  if (n < 2) return null;
  let sx = 0;
  let sy = 0;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sx += i;
    sy += values[i];
    sxy += i * values[i];
    sxx += i * i;
  }
  const denom = n * sxx - sx * sx;
  if (denom === 0) return null;
  const slope = (n * sxy - sx * sy) / denom;
  const intercept = (sy - slope * sx) / n;
  let ss = 0;
  for (let i = 0; i < n; i++) ss += (values[i] - (intercept + slope * i)) ** 2;
  return { slope, intercept, sigma: Math.sqrt(ss / n) };
}

/** Position-tool maths shared by the chart and tests. Amounts are in the instrument's quote currency. */
export function positionStats(params: {
  entry: number;
  stop: number;
  target: number;
  accountBalance: number;
  riskPercent: number;
  contractSize?: number;
  pipSize?: number | null;
}): {
  risk: number;
  reward: number;
  rr: number;
  riskAmount: number;
  units: number;
  lots: number | null;
  profit: number;
  loss: number;
  stopPips: number | null;
  targetPips: number | null;
} {
  const risk = Math.abs(params.entry - params.stop);
  const reward = Math.abs(params.target - params.entry);
  const riskAmount = (params.accountBalance * params.riskPercent) / 100;
  const units = risk > 0 ? riskAmount / risk : 0;
  const lots = params.pipSize && params.contractSize ? units / params.contractSize : null;
  return {
    risk,
    reward,
    rr: risk > 0 ? reward / risk : 0,
    riskAmount,
    units,
    lots,
    profit: units * reward,
    loss: units * risk,
    stopPips: params.pipSize ? risk / params.pipSize : null,
    targetPips: params.pipSize ? reward / params.pipSize : null,
  };
}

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