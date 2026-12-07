import type { Candle, DataProvenance } from "@/lib/market/types";
import type { Series } from "@/lib/indicators/math";

export type ChartType =
  | "candles"
  | "hollow"
  | "bars"
  | "line"
  | "area"
  | "baseline"
  | "heikin-ashi"
  | "renko"
  | "range"
  | "linebreak";

export const CHART_TYPE_LABELS: Record<ChartType, string> = {
  candles: "Candles",
  hollow: "Hollow candles",
  bars: "Bars (OHLC)",
  line: "Line",
  area: "Area",
  baseline: "Baseline",
  "heikin-ashi": "Heikin Ashi",
  renko: "Renko",
  range: "Range bars",
  linebreak: "Line break",
};

/** Chart types whose prices are derived and therefore not directly executable. */
export const SYNTHETIC_TYPES: ChartType[] = ["renko", "range", "linebreak", "heikin-ashi", "baseline"];

export type ScaleMode = "linear" | "log" | "percent";

export type LineStyle = "solid" | "dashed" | "dotted";

export interface DrawingStyle {
  color: string;
  lineWidth: number;
  lineStyle: LineStyle;
  fillOpacity: number;
  textColor: string;
  fontSize: number;
}

export interface ChartPoint {
  time: number;
  price: number;
}

export type DrawingType =
  // lines
  | "horizontal"
  | "vertical"
  | "trendline"
  | "ray"
  | "extended"
  | "hray"
  | "hsegment"
  | "vsegment"
  | "arrow"
  // shapes
  | "rectangle"
  | "circle"
  | "ellipse"
  | "triangle"
  | "polygon"
  | "polyline"
  | "arc"
  // channels
  | "channel"
  | "priceChannel"
  | "regression"
  | "pitchfork"
  // fibonacci
  | "fibRetracement"
  | "fibExtension"
  | "fibExtensionLevels"
  | "fibFan"
  | "fibArcs"
  | "fibTimeZones"
  | "fibChannel"
  // gann
  | "gannFan"
  | "gannBox"
  | "gannSquare"
  // patterns
  | "elliottImpulse"
  | "elliottCorrection"
  | "abcd"
  | "headShoulders"
  // annotation
  | "text"
  | "note"
  | "callout"
  | "brush"
  | "highlighter"
  | "path"
  | "priceLabel"
  // measure
  | "measure"
  | "priceRange"
  | "dateRange"
  | "barsPattern"
  // trading
  | "longPosition"
  | "shortPosition";

export interface Drawing {
  id: string;
  type: DrawingType;
  points: ChartPoint[];
  style: DrawingStyle;
  text?: string;
  locked?: boolean;
  hidden?: boolean;
  createdAt: number;
  /** Fibonacci ratios the user chose to display. */
  fibRatios?: number[];
}

export interface IndicatorPlot {
  key: string;
  label: string;
  type: "line" | "histogram";
  color: string;
  dashed?: boolean;
  /** Line thickness in CSS px (default 1.5 for overlays, 1.4 in panes). */
  lineWidth?: number;
  /** Overrides `dashed` when set. */
  lineStyle?: LineStyle;
  /** Show the value in the chart legend (default true). */
  legend?: boolean;
  /** Show the last value as a coloured tag on the price scale. */
  axisLabel?: boolean;
  values: Series;
}

/** Saved configuration of one indicator instance (per chart, or a global EMA rendered on every chart). */
export interface IndicatorConfig {
  id: string;
  indicatorId: string;
  params: Record<string, number | string>;
  visible: boolean;
  colors?: Record<string, string>;
  /** Line styling (used by the global EMA profile). */
  style?: { lineWidth?: number; lineStyle?: LineStyle; legend?: boolean; axisLabel?: boolean };
  /** Set on configs generated from the global EMA profile (they are edited globally, never per chart). */
  global?: boolean;
}

export interface IndicatorInstance {
  /** Unique instance id (one indicator can be added multiple times, e.g. several EMAs). */
  id: string;
  indicatorId: string;
  label: string;
  placement: "overlay" | "pane";
  visible: boolean;
  plots: IndicatorPlot[];
  levels?: Array<{ value: number; color: string; label?: string }>;
  /** Horizontal price levels from level-style indicators. */
  priceLevels?: Array<{ price: number; label: string; color: string }>;
}

export interface ChartTheme {
  background: string;
  grid: string;
  text: string;
  textMuted: string;
  border: string;
  up: string;
  down: string;
  /** Volume bars (#rrggbbaa). */
  volumeUp: string;
  volumeDown: string;
  crosshair: string;
  selection: string;
  /** Secondary accent: volume-profile POC, highlights. */
  accent2: string;
  watermark: string;
  /** Crosshair / axis tag background and text (kept high-contrast in both themes). */
  labelBg: string;
  labelText: string;
  /** Hover tooltip box. */
  tooltipBg: string;
  tooltipText: string;
  /** Pane separator / axis hover highlight. */
  hover: string;
  /** Line between the price pane and indicator panes. */
  paneSeparator: string;
  /** Default colour for new drawings in this theme. */
  drawing: string;
  /** Theme colours for drawing types that have their own default (Gann, Elliott …). */
  drawingPalette: string[];
  /** Theme colours for new indicator lines. */
  indicatorPalette: string[];
}

/** Vertical scale of one pane. `auto` fits the visible data; otherwise min/max were set by the user. */
export interface PriceScaleState {
  auto: boolean;
  min: number;
  max: number;
}

/** Serializable chart view: restored after reload, symbol switch-back and Reload Application. */
export interface ChartViewState {
  barWidth: number;
  /** Bars between the last bar and the right edge (used while following real-time). */
  rightOffset: number;
  /** Time at the right edge (used when the user is looking at history). */
  rightEdgeTime: number | null;
  autoFollow: boolean;
  /** Manual price scales by pane id ("main", "__volume", indicator ids). Auto panes are omitted. */
  priceScales: Record<string, PriceScaleState>;
}

/** Drawing behaviour after an object is completed. */
export type DrawingMode = "return" | "stay";

export interface DraftProgress {
  tool: string;
  placed: number;
  /** -1 for open-ended tools (polygon / polyline / path), 0 for drag tools. */
  needed: number;
}

export interface ChartContextInfo {
  clientX: number;
  clientY: number;
  /** Price under the pointer in the main pane (null when the pointer is on another pane or axis). */
  price: number | null;
  time: number | null;
  paneId: string | null;
  drawingId: string | null;
  region: "plot" | "priceAxis" | "timeAxis" | "corner";
}

export interface RiskSettings {
  accountBalance: number;
  riskPercent: number;
  accountCurrency: string;
  /** Units per 1.00 lot / contract (FX 100,000). */
  contractSize?: number;
  /** FX pip size (0.0001 or 0.01). */
  pipSize?: number | null;
  /** Quote currency of the instrument, for P/L labelling. */
  quoteCurrency?: string;
}

export interface ChartView {
  /** Fractional index of the bar at the right edge. */
  offset: number;
  barWidth: number;
}

export interface HoverInfo {
  index: number;
  candle: Candle;
  price: number;
  x: number;
  y: number;
  paneId: string;
}

export interface ChartMeta extends Partial<DataProvenance> {
  symbol: string;
  timeframe: string;
  precision: number;
}

export interface ChartOptions {
  theme: ChartTheme;
  chartType: ChartType;
  scaleMode: ScaleMode;
  showGrid: boolean;
  showVolume: boolean;
  showSessions: boolean;
  showVolumeProfile: boolean;
  showCrosshair: boolean;
  drawingsVisible: boolean;
  drawingsLocked: boolean;
  /** Snap drawing points to the nearest OHLC value of the bar. */
  magnet?: boolean;
  risk: RiskSettings;
  precision: number;
  /** "return": switch back to the cursor after each completed drawing (default). "stay": keep the tool active. */
  drawingMode: DrawingMode;
  /** Relative pane heights by pane kind ("main", "__volume", indicator id such as "rsi"). */
  paneWeights: Record<string, number>;
}

export interface PaneRect {
  id: string;
  top: number;
  height: number;
  min: number;
  max: number;
}

export const DEFAULT_STYLE: DrawingStyle = {
  color: "#3b82f6",
  lineWidth: 1.5,
  lineStyle: "solid",
  fillOpacity: 0.12,
  textColor: "#e2e8f0",
  fontSize: 12,
};

export const FIB_RATIOS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618];