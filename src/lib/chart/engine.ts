import type { Candle } from "@/lib/market/types";
import { sessionSegments, FOREX_SESSIONS, pipSizeFor } from "@/lib/market/sessions";
import { applyChartType } from "./converters";
import { valueArea } from "@/lib/indicators/math";
import { chartThemeFor, THEME_DEFAULT_TEXT_COLOURS } from "@/lib/theme/chartTheme";
import { DEFAULT_THEME_PRESET } from "@/lib/theme/presets";
import {
  ABCD_LABELS,
  distToSegment,
  ELLIOTT_CORRECTION_LABELS,
  ELLIOTT_IMPULSE_LABELS,
  FIB_EXTENSION_RATIOS,
  FIB_TIME_SEQUENCE,
  GANN_FAN_RATIOS,
  HS_LABELS,
  linearRegression,
  pointInRect,
  pointsNeeded,
  positionStats,
  styleForLine,
  VARIABLE_POINTS,
} from "./drawings";
import type {
  ChartContextInfo,
  ChartMeta,
  ChartOptions,
  ChartPoint,
  ChartTheme,
  ChartType,
  ChartViewState,
  DraftProgress,
  Drawing,
  HoverInfo,
  IndicatorInstance,
  PaneRect,
  PriceScaleState,
  ScaleMode,
} from "./types";

const AXIS_W = 76;
const TIME_H = 26;
const LEGEND_H = 22;
const MIN_MAIN_H = 120;
const MIN_SUB_H = 40;
/** Pixel band around a pane boundary that grabs the separator. */
const SEPARATOR_GRAB = 4;
const MIN_BAR_W = 0.5;
const MAX_BAR_W = 80;
const LONG_PRESS_MS = 550;

/**
 * Text colours stored as "theme default" (any preset's default text, plus those of earlier versions): rendered with
 * the current theme's text colour, so a label written in one theme stays readable in every other theme.
 */
const THEME_TEXT_DEFAULTS = THEME_DEFAULT_TEXT_COLOURS;

/** Midnight dark / light (the default preset). Pass a preset's theme via setOptions({ theme }) — see chartTheme.ts. */
export function themeFor(mode: "dark" | "light"): ChartTheme {
  return chartThemeFor(DEFAULT_THEME_PRESET, mode);
}

export interface EngineCallbacks {
  onHover?: (info: HoverInfo | null) => void;
  /** `commit` is false for intermediate states of a drag (preview only) and true once per finished user action. */
  onDrawingsChange?: (drawings: Drawing[], commit: boolean) => void;
  onSelectionChange?: (id: string | null) => void;
  onDraftChange?: (progress: DraftProgress | null) => void;
  /** Engine changed the active tool itself (auto-return to cursor, Escape, right-click cancel). */
  onToolChange?: (tool: string) => void;
  onViewChange?: (visibleBars: number) => void;
  /** Debounced: fired once the user stopped panning / zooming / scaling. */
  onViewStateChange?: (view: ChartViewState) => void;
  onRealtimeChange?: (atRealtime: boolean) => void;
  onPaneWeightsChange?: (weights: Record<string, number>) => void;
  onRequestText?: (drawing: Drawing) => void;
  onContextMenu?: (info: ChartContextInfo) => void;
  /** The user scrolled to the oldest loaded bar: ask the data layer for older history. */
  onNeedHistory?: (oldestTime: number) => void;
}

type Region =
  | { kind: "plot"; paneIndex: number }
  | { kind: "priceAxis"; paneIndex: number }
  | { kind: "timeAxis" }
  | { kind: "corner" }
  | { kind: "separator"; index: number }
  | { kind: "none" };

interface HitGeometry {
  segs: Array<[number, number, number, number]>;
  rects: Array<[number, number, number, number]>;
  polys: Array<Array<{ x: number; y: number }>>;
  circles: Array<[number, number, number]>;
  ellipses: Array<[number, number, number, number]>;
  /** Half-circle rings: cx, cy, r, side (-1 upper half, 1 lower half). */
  rings: Array<[number, number, number, number]>;
}

interface DragState {
  mode: "pan" | "point" | "object" | "priceAxis" | "timeAxis" | "separator";
  startX: number;
  startY: number;
  startOffset: number;
  startBarWidth: number;
  moved: boolean;
  pointIndex?: number;
  original?: Drawing;
  paneId?: string;
  startScale?: { min: number; max: number };
  separatorIndex?: number;
  startHeights?: number[];
  log?: boolean;
}

export class ChartEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private callbacks: EngineCallbacks;
  private options: ChartOptions;
  private theme: ChartTheme;
  private bars: Candle[] = [];
  private rawBars: Candle[] = [];
  private synthetic = false;
  private meta: ChartMeta;
  private indicators: IndicatorInstance[] = [];
  private drawings: Drawing[] = [];
  private selectedId: string | null = null;
  private hoverDrawingId: string | null = null;
  /** Pane index whose price axis is under the pointer (hover affordance), or -1 for the time axis. */
  private axisHover: number | null = null;
  private tool: string = "cursor";
  private draft: ChartPoint[] = [];
  private draftType: ChartType | string | null = null;
  /** First point of a two-point tool placed with press-drag-release. */
  private draftPress: { x: number; y: number } | null = null;
  private isBrushing = false;
  private dragging: DragState | null = null;
  private hover: { x: number; y: number; index: number } | null = null;
  private view = { offset: 0, barWidth: 7 };
  private scaleMode: ScaleMode = "linear";
  private priceScales = new Map<string, PriceScaleState>();
  private panes: PaneRect[] = [];
  private paneKinds: string[] = [];
  private width = 0;
  private height = 0;
  private dpr = 1;
  private raf = 0;
  private pointers = new Map<number, { x: number; y: number }>();
  private pinchStart: { distance: number; barWidth: number; midX: number; anchorIndex: number } | null = null;
  private longPress: { timer: ReturnType<typeof setTimeout>; x: number; y: number } | null = null;
  /** When a touch long-press last opened the menu (the browser's own contextmenu event that follows is ignored). */
  private lastLongPressMenuAt = 0;
  private timeFormatter: Intl.DateTimeFormat;
  private dateFormatter: Intl.DateTimeFormat;
  private fullFormatter: Intl.DateTimeFormat;
  private autoFollow = true;
  private dataVersion = 0;
  private lastRealtime: boolean | null = null;
  private destroyed = false;
  private syncedTime: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private viewEmitTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingView: ChartViewState | null = null;
  private historyRequestedFor: number | null = null;
  private readonly onPointerDown: (e: PointerEvent) => void;
  private readonly onPointerMove: (e: PointerEvent) => void;
  private readonly onPointerUp: (e: PointerEvent) => void;
  private readonly onPointerLeave: (e: PointerEvent) => void;
  private readonly onWheel: (e: WheelEvent) => void;
  private readonly onDblClick: (e: MouseEvent) => void;
  private readonly onKey: (e: KeyboardEvent) => void;
  private readonly onContext: (e: MouseEvent) => void;
  private readonly onTouchEnd: (e: TouchEvent) => void;
  /** True between a long-press opening the menu and the finger lifting. */
  private longPressOpen = false;

  constructor(
    canvas: HTMLCanvasElement,
    options: Partial<ChartOptions> & { themeMode?: "dark" | "light" },
    meta: ChartMeta,
    callbacks: EngineCallbacks = {},
  ) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable");
    this.ctx = ctx;
    this.callbacks = callbacks;
    this.meta = meta;
    this.theme = options.theme ?? themeFor(options.themeMode ?? "dark");
    this.options = {
      theme: this.theme,
      chartType: "candles",
      scaleMode: "linear",
      showGrid: true,
      showVolume: true,
      showSessions: false,
      showVolumeProfile: false,
      showCrosshair: true,
      drawingsVisible: true,
      drawingsLocked: false,
      risk: { accountBalance: 10_000, riskPercent: 1, accountCurrency: "USD" },
      precision: 2,
      drawingMode: "return",
      paneWeights: {},
      ...options,
    };
    this.scaleMode = this.options.scaleMode;
    this.timeFormatter = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
    this.dateFormatter = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
    this.fullFormatter = new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

    this.onPointerDown = (e) => this.handlePointerDown(e);
    this.onPointerMove = (e) => this.handlePointerMove(e);
    this.onPointerUp = (e) => this.handlePointerUp(e);
    this.onPointerLeave = (e) => this.handlePointerLeave(e);
    this.onWheel = (e) => this.handleWheel(e);
    this.onDblClick = (e) => this.handleDoubleClick(e);
    this.onKey = (e) => this.handleKey(e);
    this.onContext = (e) => this.handleContextMenu(e);
    // The menu opens under the finger: the release must not become a click on the first menu item.
    this.onTouchEnd = (e) => {
      if (!this.longPressOpen) return;
      this.longPressOpen = false;
      if (e.cancelable) e.preventDefault();
    };

    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointercancel", this.onPointerUp);
    canvas.addEventListener("pointerleave", this.onPointerLeave);
    canvas.addEventListener("wheel", this.onWheel, { passive: false });
    canvas.addEventListener("dblclick", this.onDblClick);
    canvas.addEventListener("keydown", this.onKey);
    canvas.addEventListener("contextmenu", this.onContext);
    canvas.addEventListener("touchend", this.onTouchEnd, { passive: false });
    canvas.tabIndex = 0;

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(canvas.parentElement ?? canvas);
    }
    this.resize();
  }

  // ── Public API ────────────────────────────────────────────────────────────
  setOptions(next: Partial<ChartOptions> & { themeMode?: "dark" | "light" }): void {
    if (next.theme) this.theme = next.theme;
    else if (next.themeMode) this.theme = themeFor(next.themeMode);
    const changedType = next.chartType !== undefined && next.chartType !== this.options.chartType;
    const changedScale = next.scaleMode !== undefined && next.scaleMode !== this.options.scaleMode;
    this.options = { ...this.options, ...next, theme: this.theme };
    this.scaleMode = this.options.scaleMode;
    if (changedScale) this.priceScales.delete("main");
    if (changedType) this.applyType(this.options.chartType);
    this.requestRender();
  }

  setChartType(type: ChartType): void {
    this.options = { ...this.options, chartType: type };
    this.applyType(type);
    this.requestRender();
  }

  setScaleMode(mode: ScaleMode): void {
    this.scaleMode = mode;
    this.options = { ...this.options, scaleMode: mode };
    this.priceScales.delete("main");
    this.requestRender();
  }

  /**
   * View to apply the next time data for a new instrument/timeframe arrives (restored zoom, scroll and price scale).
   * Pass null to fall back to the default view.
   */
  setPendingView(view: ChartViewState | null): void {
    this.pendingView = view;
  }

  setData(candles: Candle[], meta?: Partial<ChartMeta>): void {
    this.dataVersion++;
    const previousId = this.meta.instrumentId;
    const previousTimeframe = this.meta.timeframe;
    const prevBars = this.bars;
    const prevLen = prevBars.length;
    const prevOffset = this.view.offset;
    // Anchor the current right edge on a bar time so prepended history or trimmed bars never shift the view.
    let anchor: { time: number; frac: number } | null = null;
    if (prevLen) {
      const idx = Math.max(0, Math.min(prevLen - 1, Math.floor(prevOffset)));
      anchor = { time: prevBars[idx].t, frac: prevOffset - idx };
    }
    this.rawBars = candles;
    if (meta) this.meta = { ...this.meta, ...meta };
    const { candles: converted, synthetic } = applyChartType(this.rawBars, this.options.chartType);
    this.bars = converted;
    this.synthetic = synthetic;
    const keyChanged =
      (meta?.instrumentId !== undefined && meta.instrumentId !== previousId) ||
      (meta?.timeframe !== undefined && meta.timeframe !== previousTimeframe);
    if (keyChanged || prevLen === 0) {
      this.priceScales.clear();
      this.historyRequestedFor = null;
      // The saved view of this chart is applied to its first real bars (an empty placeholder keeps it waiting).
      const pending = this.bars.length ? this.pendingView : null;
      if (this.bars.length) this.pendingView = null;
      if (pending) this.applyViewState(pending, false);
      else this.resetView(false);
    } else if (this.autoFollow) {
      // Keep the same right margin while new bars arrive.
      const margin = prevOffset - (prevLen - 1);
      this.view.offset = this.bars.length - 1 + margin;
    } else if (anchor) {
      const k = this.exactIndexForTime(anchor.time);
      if (k >= 0) this.view.offset = k + anchor.frac;
    }
    if (this.historyRequestedFor !== null && this.bars.length && this.bars[0].t < this.historyRequestedFor) {
      this.historyRequestedFor = null;
    }
    this.clampOffset();
    this.requestRender();
  }

  setIndicators(indicators: IndicatorInstance[]): void {
    this.indicators = indicators;
    // Forget manual scales of panes that no longer exist.
    for (const id of [...this.priceScales.keys()]) {
      if (id !== "main" && id !== "__volume" && !indicators.some((i) => i.id === id)) this.priceScales.delete(id);
    }
    this.requestRender();
  }

  /** Crosshair time shared by sibling charts in a multi-chart layout. */
  setSyncedTime(time: number | null): void {
    if (this.syncedTime === time) return;
    this.syncedTime = time;
    this.requestRender();
  }

  setDrawings(drawings: Drawing[]): void {
    // While the user drags an object the engine owns the live copy; external echoes are ignored until release.
    if (this.dragging && (this.dragging.mode === "object" || this.dragging.mode === "point")) return;
    this.drawings = drawings;
    if (this.selectedId && !drawings.some((d) => d.id === this.selectedId)) {
      this.selectedId = null;
      this.callbacks.onSelectionChange?.(null);
    }
    this.requestRender();
  }

  setTool(tool: string): void {
    if (tool === this.tool && !this.draft.length) return;
    this.tool = tool;
    this.draft = [];
    this.draftType = null;
    this.draftPress = null;
    this.isBrushing = false;
    this.callbacks.onDraftChange?.(tool === "cursor" || tool === "crosshair" ? null : { tool, placed: 0, needed: pointsNeeded(tool) });
    this.updateCursor();
    this.requestRender();
  }

  getTool(): string {
    return this.tool;
  }

  select(id: string | null): void {
    this.selectedId = id;
    this.callbacks.onSelectionChange?.(id);
    this.requestRender();
  }

  updateSelected(patch: Partial<Drawing>): void {
    if (!this.selectedId) return;
    this.updateDrawing(this.selectedId, patch);
  }

  updateDrawing(id: string, patch: Partial<Drawing>): void {
    const next = this.drawings.map((d) => (d.id === id ? { ...d, ...patch } : d));
    this.drawings = next;
    this.callbacks.onDrawingsChange?.(next, true);
    this.requestRender();
  }

  deleteSelected(): void {
    if (!this.selectedId) return;
    const next = this.drawings.filter((d) => d.id !== this.selectedId);
    this.selectedId = null;
    this.drawings = next;
    this.callbacks.onSelectionChange?.(null);
    this.callbacks.onDrawingsChange?.(next, true);
    this.requestRender();
  }

  duplicateSelected(): void {
    if (!this.selectedId) return;
    const original = this.drawings.find((d) => d.id === this.selectedId);
    if (!original) return;
    // Offset the copy by a few bars / pixels so it is visibly a new object.
    const shiftBars = 3;
    const dy = 14;
    const copy: Drawing = {
      ...original,
      id: newDrawingId(),
      locked: false,
      points: original.points.map((p) => ({
        time: this.timeAtIndex(this.indexForTime(p.time) + shiftBars),
        price: this.priceForY(this.yForPrice(p.price) + dy),
      })),
      createdAt: Date.now(),
    };
    const next = [...this.drawings, copy];
    this.drawings = next;
    this.selectedId = copy.id;
    this.callbacks.onDrawingsChange?.(next, true);
    this.callbacks.onSelectionChange?.(copy.id);
    this.requestRender();
  }

  /** Adds a finished drawing (used by the context menu: "Add horizontal line" etc.). */
  addDrawing(type: Drawing["type"], points: ChartPoint[], text?: string): Drawing {
    const drawing = this.buildDrawing(type, points, text);
    const next = [...this.drawings, drawing];
    this.drawings = next;
    this.selectedId = drawing.id;
    this.callbacks.onDrawingsChange?.(next, true);
    this.callbacks.onSelectionChange?.(drawing.id);
    this.requestRender();
    return drawing;
  }

  cancelDraft(): void {
    this.draft = [];
    this.draftType = null;
    this.draftPress = null;
    this.isBrushing = false;
    this.callbacks.onDraftChange?.(this.tool === "cursor" || this.tool === "crosshair" ? null : { tool: this.tool, placed: 0, needed: pointsNeeded(this.tool) });
    this.requestRender();
  }

  hasDraft(): boolean {
    return this.draft.length > 0;
  }

  /** Default zoom (≈120 bars), scrolled to the latest bar, every pane auto-scaled. */
  resetView(notify = true): void {
    const visible = 120;
    this.view.barWidth = clamp((this.width - AXIS_W) / visible, MIN_BAR_W, MAX_BAR_W);
    this.view.offset = Math.max(0, this.bars.length - 1) + this.rightPadding();
    this.autoFollow = true;
    this.priceScales.clear();
    this.requestRender();
    if (notify) this.viewChanged();
  }

  /**
   * Go to real-time: the newest bar moves to the right edge (with the normal right margin) and live follow resumes.
   * Bar spacing (zoom) is kept. A manual price scale is kept when the newest bar is inside it; otherwise the price
   * pane returns to auto scale so the live candle is actually on screen.
   */
  scrollToRealtime(): void {
    this.view.offset = this.bars.length - 1 + this.rightPadding();
    this.autoFollow = true;
    const manual = this.priceScales.get("main");
    const last = this.bars[this.bars.length - 1];
    if (manual && last && (last.h < manual.min || last.l > manual.max)) this.priceScales.delete("main");
    this.clampOffset();
    this.requestRender();
    this.viewChanged();
  }

  /** Every loaded bar in view. */
  fitContent(): void {
    if (!this.bars.length) return;
    const plotW = this.width - AXIS_W;
    const pad = 4;
    this.view.barWidth = clamp(plotW / (this.bars.length + pad), MIN_BAR_W, MAX_BAR_W);
    this.view.offset = this.bars.length - 1 + Math.max(1, Math.round(pad / 2));
    this.autoFollow = true;
    this.priceScales.delete("main");
    this.clampOffset();
    this.requestRender();
    this.viewChanged();
  }

  /** Horizontal zoom by a factor (>1 zooms in). Anchored on the right edge while following real-time, else the centre. */
  zoomBy(factor: number): void {
    const plotW = this.width - AXIS_W;
    const anchorX = this.autoFollow ? plotW - this.view.barWidth / 2 : plotW / 2;
    this.zoomAt(anchorX, factor);
    this.viewChanged();
  }

  /** Auto-scale one pane (or all panes when omitted). */
  autoScale(paneId?: string): void {
    if (paneId) this.priceScales.delete(paneId);
    else this.priceScales.clear();
    this.requestRender();
    this.viewChanged();
  }

  isAutoScale(paneId = "main"): boolean {
    return !this.priceScales.has(paneId);
  }

  isAtRealtime(): boolean {
    return this.autoFollow;
  }

  getVisibleRange(): { from: number; to: number } {
    const plotW = this.width - AXIS_W;
    const first = Math.max(0, Math.floor(this.indexForX(0)));
    const last = Math.min(this.bars.length - 1, Math.ceil(this.indexForX(plotW)));
    return { from: first, to: Math.max(first, last) };
  }

  getViewState(): ChartViewState {
    const scales: Record<string, PriceScaleState> = {};
    for (const [id, s] of this.priceScales) scales[id] = { ...s };
    return {
      barWidth: this.view.barWidth,
      rightOffset: this.view.offset - (this.bars.length - 1),
      rightEdgeTime: this.bars.length ? this.timeAtIndex(this.view.offset) : null,
      autoFollow: this.autoFollow,
      priceScales: scales,
    };
  }

  applyViewState(v: ChartViewState, notify = true): void {
    if (!v || !Number.isFinite(v.barWidth)) return;
    this.view.barWidth = clamp(v.barWidth, MIN_BAR_W, MAX_BAR_W);
    if (v.autoFollow || v.rightEdgeTime === null) {
      this.view.offset = this.bars.length - 1 + (Number.isFinite(v.rightOffset) ? v.rightOffset : this.rightPadding());
      this.autoFollow = true;
    } else {
      this.view.offset = this.indexForTime(v.rightEdgeTime);
      this.autoFollow = false;
    }
    this.priceScales.clear();
    for (const [id, s] of Object.entries(v.priceScales ?? {})) {
      if (s && !s.auto && Number.isFinite(s.min) && Number.isFinite(s.max) && s.max > s.min) this.priceScales.set(id, { ...s });
    }
    this.clampOffset();
    this.autoFollow = v.autoFollow || this.lastBarVisible();
    this.requestRender();
    if (notify) this.viewChanged();
  }

  /** Diagnostics for automated tests and the status page: current scales, ranges and geometry. */
  debugState() {
    this.layoutPanes();
    const { from, to } = this.getVisibleRange();
    return {
      tool: this.tool,
      draftPoints: this.draft.length,
      selectedId: this.selectedId,
      barWidth: this.view.barWidth,
      offset: this.view.offset,
      bars: this.bars.length,
      firstTime: this.bars[0]?.t ?? null,
      lastTime: this.bars[this.bars.length - 1]?.t ?? null,
      visible: { from, to, fromTime: this.bars[from]?.t ?? null, toTime: this.bars[to]?.t ?? null },
      autoFollow: this.autoFollow,
      /** Incremented on every setData (initial load, refresh, live tick batch). */
      dataVersion: this.dataVersion,
      lastClose: this.bars[this.bars.length - 1]?.c ?? null,
      indicators: this.indicators.map((i) => ({
        id: i.id,
        indicatorId: i.indicatorId,
        label: i.label,
        placement: i.placement,
        visible: i.visible,
        plots: i.plots.map((p) => {
          let last: number | null = null;
          let count = 0;
          for (let k = p.values.length - 1; k >= 0; k--) {
            const v = p.values[k];
            if (v === null || v === undefined || !Number.isFinite(v)) continue;
            if (last === null) last = v;
            count++;
          }
          return { key: p.key, label: p.label, color: p.color, lineWidth: p.lineWidth ?? null, lineStyle: p.lineStyle ?? null, legend: p.legend !== false, axisLabel: Boolean(p.axisLabel), last, count, length: p.values.length };
        }),
      })),
      plot: { width: this.width - AXIS_W, height: this.height - TIME_H, axisWidth: AXIS_W, timeHeight: TIME_H },
      panes: this.panes.map((p, i) => ({ id: p.id, kind: this.paneKinds[i], top: p.top, height: p.height, min: p.min, max: p.max, auto: !this.priceScales.has(p.id) })),
      drawings: this.drawings.map((d) => ({ id: d.id, type: d.type, points: d.points.map((p) => ({ ...p })), locked: Boolean(d.locked), hidden: Boolean(d.hidden) })),
      /** Colours the canvas is painted with right now (theme tests compare them with the selected palette). */
      theme: { background: this.theme.background, grid: this.theme.grid, text: this.theme.text, up: this.theme.up, down: this.theme.down, drawing: this.theme.drawing },
    };
  }

  /** Canvas-relative pixel of a (time, price) point in the main pane. */
  project(time: number, price: number): { x: number; y: number } {
    this.layoutPanes();
    return { x: this.xForIndex(this.indexForTime(time)), y: this.yForPrice(price) };
  }

  /** Finds a canvas pixel that selects the drawing's body (not a handle); used by tests to grab objects. */
  findBodyPoint(id: string): { x: number; y: number } | null {
    this.layoutPanes();
    const d = this.drawings.find((x) => x.id === id);
    if (!d) return null;
    const plotW = this.width - AXIS_W;
    const main = this.mainPane();
    const step = 6;
    for (let y = main.top + 8; y < main.top + main.height - 8; y += step) {
      for (let x = 10; x < plotW - 10; x += step) {
        const hit = this.hitTest(x, y);
        if (hit && hit.drawing.id === id && hit.pointIndex === null) return { x, y };
      }
    }
    return null;
  }

  /** Finds a canvas pixel in the main pane where nothing is hit (a drag there pans); used by tests. */
  findEmptyPoint(): { x: number; y: number } | null {
    this.layoutPanes();
    const plotW = this.width - AXIS_W;
    const main = this.mainPane();
    const step = 8;
    for (let y = main.top + LEGEND_H + 6; y < main.top + main.height - 8; y += step) {
      for (let x = Math.round(plotW * 0.25); x < plotW - 20; x += step) {
        if (!this.hitTest(x, y) && !this.hitTest(x + 90, y) && !this.hitTest(x - 6, y)) return { x, y };
      }
    }
    return null;
  }

  exportImage(): string {
    this.render();
    return this.canvas.toDataURL("image/png");
  }

  resize(): void {
    const parent = this.canvas.parentElement;
    const rect = parent?.getBoundingClientRect();
    const w = Math.max(200, Math.floor(rect?.width ?? this.canvas.clientWidth ?? 600));
    const h = Math.max(160, Math.floor(rect?.height ?? this.canvas.clientHeight ?? 400));
    const dpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1) : 1;
    if (w === this.width && h === this.height && dpr === this.dpr) return;
    const prevPlotW = this.width - AXIS_W;
    this.dpr = dpr;
    this.width = w;
    this.height = h;
    this.canvas.width = Math.floor(w * this.dpr);
    this.canvas.height = Math.floor(h * this.dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    // The right edge stays put; a resize never changes the zoom level.
    void prevPlotW;
    this.clampOffset();
    this.render();
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    if (this.viewEmitTimer) {
      clearTimeout(this.viewEmitTimer);
      this.viewEmitTimer = null;
      if (this.bars.length) this.callbacks.onViewStateChange?.(this.getViewState());
    }
    this.cancelLongPress();
    this.resizeObserver?.disconnect();
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerUp);
    this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
    this.canvas.removeEventListener("wheel", this.onWheel);
    this.canvas.removeEventListener("dblclick", this.onDblClick);
    this.canvas.removeEventListener("keydown", this.onKey);
    this.canvas.removeEventListener("contextmenu", this.onContext);
    this.canvas.removeEventListener("touchend", this.onTouchEnd);
  }

  /** Flushes a pending (debounced) view-state notification immediately, e.g. before a reload. */
  flushViewState(): void {
    // Only a change that has not been reported yet is flushed: an idle or still-empty chart never overwrites the
    // view that was saved for it.
    if (!this.viewEmitTimer) return;
    clearTimeout(this.viewEmitTimer);
    this.viewEmitTimer = null;
    if (this.bars.length) this.callbacks.onViewStateChange?.(this.getViewState());
  }

  // ── Internals ─────────────────────────────────────────────────────────────
  private rightPadding(): number {
    return Math.max(3, Math.round(60 / Math.max(2, this.view.barWidth)));
  }

  private applyType(type: ChartType): void {
    const { candles, synthetic } = applyChartType(this.rawBars, type);
    const followed = this.autoFollow;
    const margin = this.view.offset - (this.bars.length - 1);
    this.bars = candles;
    this.synthetic = synthetic;
    if (!candles.length) return;
    if (this.view.offset === 0) this.resetView(false);
    else if (followed) this.view.offset = candles.length - 1 + margin;
    this.clampOffset();
  }

  private requestRender(): void {
    if (this.destroyed || this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.render();
    });
  }

  /** Called after every user-driven view change: real-time flag, history paging and a debounced persist. */
  private viewChanged(): void {
    this.callbacks.onViewChange?.(this.visibleBars());
    this.emitRealtime();
    this.maybeRequestHistory();
    if (this.viewEmitTimer) clearTimeout(this.viewEmitTimer);
    this.viewEmitTimer = setTimeout(() => {
      this.viewEmitTimer = null;
      if (!this.destroyed) this.callbacks.onViewStateChange?.(this.getViewState());
    }, 450);
  }

  private emitRealtime(): void {
    if (this.lastRealtime === this.autoFollow) return;
    this.lastRealtime = this.autoFollow;
    this.callbacks.onRealtimeChange?.(this.autoFollow);
  }

  private maybeRequestHistory(): void {
    if (!this.bars.length || !this.callbacks.onNeedHistory) return;
    const firstVisible = this.indexForX(0);
    if (firstVisible > 15) return;
    const oldest = this.bars[0].t;
    if (this.historyRequestedFor === oldest) return;
    this.historyRequestedFor = oldest;
    this.callbacks.onNeedHistory(oldest);
  }

  private lastBarVisible(): boolean {
    if (!this.bars.length) return true;
    const plotW = this.width - AXIS_W;
    const x = this.xForIndex(this.bars.length - 1);
    return x <= plotW - this.view.barWidth * 0.25 + 0.5 && x >= 0;
  }

  /** Keeps a handful of bars on screen at both ends so the chart can never be scrolled into emptiness. */
  private clampOffset(): void {
    if (!this.bars.length) return;
    const visible = this.visibleBars();
    const keep = Math.min(5, Math.max(1, this.bars.length - 1));
    const min = keep - 1;
    const max = this.bars.length - 1 + Math.max(this.rightPadding(), visible - keep);
    this.view.offset = clamp(this.view.offset, min, max);
  }

  private formatPrice(price: number): string {
    const p = this.meta.precision ?? 2;
    return price.toFixed(p);
  }

  private formatAxisPrice(price: number): string {
    const p = this.meta.precision ?? 2;
    if (!Number.isFinite(price)) return "";
    if (Math.abs(price) >= 100_000) return price.toLocaleString(undefined, { maximumFractionDigits: 0 });
    return price.toFixed(p);
  }

  private visibleBars(): number {
    return Math.max(1, (this.width - AXIS_W) / this.view.barWidth);
  }

  private xForIndex(index: number): number {
    const plotW = this.width - AXIS_W;
    return plotW - (this.view.offset - index) * this.view.barWidth - this.view.barWidth / 2;
  }

  private indexForX(x: number): number {
    const plotW = this.width - AXIS_W;
    return this.view.offset + (x - plotW + this.view.barWidth / 2) / this.view.barWidth;
  }

  private stepMs(): number {
    if (this.bars.length < 2) return 60_000;
    const a = this.bars[this.bars.length - 1].t - this.bars[this.bars.length - 2].t;
    return a > 0 ? a : 60_000;
  }

  private indexForTime(time: number): number {
    if (!this.bars.length) return 0;
    const first = this.bars[0];
    const last = this.bars[this.bars.length - 1];
    if (time >= last.t) return this.bars.length - 1 + (time - last.t) / this.stepMs();
    if (time <= first.t) return -(first.t - time) / this.stepMs();
    let lo = 0;
    let hi = this.bars.length - 1;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (this.bars[mid].t <= time) lo = mid;
      else hi = mid;
    }
    const span = this.bars[hi].t - this.bars[lo].t || 1;
    return lo + (time - this.bars[lo].t) / span;
  }

  /** Index of the bar with exactly this time, or -1. */
  private exactIndexForTime(time: number): number {
    let lo = 0;
    let hi = this.bars.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const t = this.bars[mid].t;
      if (t === time) return mid;
      if (t < time) lo = mid + 1;
      else hi = mid - 1;
    }
    return -1;
  }

  /** Time of a bar index, rounded to the nearest bar. Extrapolates past both ends so objects can sit in the future. */
  private timeForIndex(index: number): number {
    return this.timeAtIndex(Math.round(index));
  }

  /** Time for a (fractional) index: interpolated inside the data, extrapolated with the bar step outside it. */
  private timeAtIndex(index: number): number {
    if (!this.bars.length) return Date.now();
    const lastIdx = this.bars.length - 1;
    if (index >= lastIdx) return this.bars[lastIdx].t + (index - lastIdx) * this.stepMs();
    if (index <= 0) return this.bars[0].t + index * this.stepMs();
    const lo = Math.floor(index);
    const frac = index - lo;
    const a = this.bars[lo].t;
    const b = this.bars[Math.min(lastIdx, lo + 1)].t;
    return frac === 0 ? a : a + (b - a) * frac;
  }

  private autoRange(paneId: string): { min: number; max: number } {
    const { from, to } = this.getVisibleRange();
    if (to < from || !this.bars.length) return { min: 0, max: 1 };
    if (paneId === "main") {
      let min = Infinity;
      let max = -Infinity;
      for (let i = from; i <= to; i++) {
        const c = this.bars[i];
        if (!c) continue;
        if (c.l < min) min = c.l;
        if (c.h > max) max = c.h;
      }
      for (const ind of this.indicators) {
        if (!ind.visible || ind.placement !== "overlay") continue;
        for (const plot of ind.plots) {
          for (let i = from; i <= to; i++) {
            const v = plot.values[i];
            if (v === null || v === undefined || !Number.isFinite(v)) continue;
            if (v < min) min = v;
            if (v > max) max = v;
          }
        }
        for (const lvl of ind.priceLevels ?? []) {
          min = Math.min(min, lvl.price);
          max = Math.max(max, lvl.price);
        }
      }
      if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1 };
      const pad = (max - min) * 0.08 || Math.max(0.0001, Math.abs(max) * 0.01);
      return { min: min - pad, max: max + pad };
    }
    if (paneId === "__volume") {
      let max = 0;
      for (let i = from; i <= to; i++) max = Math.max(max, this.bars[i]?.v ?? 0);
      return { min: 0, max: (max || 1) * 1.08 };
    }
    const ind = this.indicators.find((i) => i.id === paneId);
    if (!ind) return { min: 0, max: 1 };
    let min = Infinity;
    let max = -Infinity;
    for (const plot of ind.plots) {
      for (let i = from; i <= to; i++) {
        const v = plot.values[i];
        if (v === null || v === undefined || !Number.isFinite(v)) continue;
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    for (const lvl of ind.levels ?? []) {
      min = Math.min(min, lvl.value);
      max = Math.max(max, lvl.value);
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1 };
    if (min === max) {
      min -= 1;
      max += 1;
    }
    const pad = (max - min) * 0.1;
    return { min: min - pad, max: max + pad };
  }

  private paneKindFor(id: string): string {
    if (id === "main" || id === "__volume") return id;
    return this.indicators.find((i) => i.id === id)?.indicatorId ?? id;
  }

  /** Pane heights from the stored relative weights, with minimum heights for every pane. */
  private paneHeights(ids: string[], totalH: number): number[] {
    const n = ids.length - 1;
    if (n <= 0) return [totalH];
    const weights = this.options.paneWeights ?? {};
    const defaultSub = n === 1 ? 0.2 : n === 2 ? 0.17 : 0.14;
    const subs = ids.slice(1).map((id) => {
      const w = weights[this.paneKindFor(id)];
      return Number.isFinite(w) && w > 0 ? w : defaultSub;
    });
    const subSum = subs.reduce((a, b) => a + b, 0);
    const mainW = Number.isFinite(weights.main) && weights.main > 0 ? weights.main : Math.max(0.35, 1 - subSum);
    const sum = mainW + subSum;
    const heights = [mainW, ...subs].map((w) => (w / sum) * totalH);
    // Enforce minimums: sub panes first, then guarantee the price pane keeps room for candles.
    for (let i = 1; i < heights.length; i++) heights[i] = Math.max(MIN_SUB_H, heights[i]);
    const minMain = Math.min(MIN_MAIN_H, totalH * 0.5);
    let used = heights.slice(1).reduce((a, b) => a + b, 0);
    if (totalH - used < minMain) {
      const room = Math.max(n * 24, totalH - minMain);
      const scale = room / used;
      for (let i = 1; i < heights.length; i++) heights[i] *= scale;
      used = room;
    }
    heights[0] = totalH - used;
    return heights.map((h) => Math.round(h));
  }

  private layoutPanes(): void {
    const paneIndicators = this.indicators.filter((i) => i.visible && i.placement === "pane");
    const includeVolume = this.options.showVolume && !paneIndicators.some((i) => i.indicatorId === "volume");
    const ids = ["main", ...(includeVolume ? ["__volume"] : []), ...paneIndicators.map((i) => i.id)];
    const totalH = this.height - TIME_H;
    const heights = this.paneHeights(ids, totalH);
    this.panes = [];
    this.paneKinds = [];
    let top = 0;
    ids.forEach((id, i) => {
      const h = heights[i];
      // The main pane reserves the legend strip at the top.
      const paneTop = i === 0 ? LEGEND_H : top;
      const paneH = i === 0 ? h - LEGEND_H : h;
      this.panes.push({ id, top: paneTop, height: Math.max(10, paneH), min: 0, max: 1 });
      this.paneKinds.push(this.paneKindFor(id));
      top += h;
    });
    for (const pane of this.panes) {
      const manual = this.priceScales.get(pane.id);
      const range = manual ? { min: manual.min, max: manual.max } : this.autoRange(pane.id);
      pane.min = range.min;
      pane.max = range.max;
    }
  }

  /** Outer bounds (incl. legend strip) of pane i, used for separators. */
  private paneOuter(i: number): { top: number; bottom: number } {
    const p = this.panes[i];
    const top = i === 0 ? 0 : p.top;
    return { top, bottom: p.top + p.height };
  }

  private usesLog(pane: PaneRect): boolean {
    return pane.id === "main" && this.scaleMode === "log";
  }

  private valueToY(value: number, pane: PaneRect): number {
    const padded = pane.height;
    if (pane.id !== "main" || this.scaleMode === "linear") {
      const ratio = (value - pane.min) / (pane.max - pane.min || 1);
      return pane.top + padded - ratio * padded;
    }
    if (this.scaleMode === "log") {
      const min = Math.max(1e-9, pane.min);
      const max = Math.max(1e-9, pane.max);
      const v = Math.max(1e-9, value);
      const ratio = (Math.log(v) - Math.log(min)) / (Math.log(max) - Math.log(min) || 1);
      return pane.top + padded - ratio * padded;
    }
    // percent scale, relative to the first visible bar
    const { from } = this.getVisibleRange();
    const base = this.bars[from]?.c ?? 1;
    const pct = ((value - base) / base) * 100;
    const minPct = ((pane.min - base) / base) * 100;
    const maxPct = ((pane.max - base) / base) * 100;
    const ratio = (pct - minPct) / (maxPct - minPct || 1);
    return pane.top + padded - ratio * padded;
  }

  private yToValue(y: number, pane: PaneRect): number {
    const ratio = 1 - (y - pane.top) / pane.height;
    if (pane.id === "main" && this.scaleMode === "log") {
      const min = Math.max(1e-9, pane.min);
      const max = Math.max(1e-9, pane.max);
      return Math.exp(Math.log(min) + ratio * (Math.log(max) - Math.log(min)));
    }
    if (pane.id === "main" && this.scaleMode === "percent") {
      const { from } = this.getVisibleRange();
      const base = this.bars[from]?.c ?? 1;
      const minPct = ((pane.min - base) / base) * 100;
      const maxPct = ((pane.max - base) / base) * 100;
      const pct = minPct + ratio * (maxPct - minPct);
      return base * (1 + pct / 100);
    }
    return pane.min + ratio * (pane.max - pane.min);
  }

  private mainPane(): PaneRect {
    if (!this.panes.length) this.layoutPanes();
    return this.panes[0];
  }

  private yForPrice(price: number): number {
    return this.valueToY(price, this.mainPane());
  }

  private priceForY(y: number): number {
    return this.yToValue(y, this.mainPane());
  }

  private localPoint(e: { clientX: number; clientY: number }): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private paneIndexAt(y: number): number {
    for (let i = 0; i < this.panes.length; i++) {
      const o = this.paneOuter(i);
      if (y >= o.top && y < o.bottom) return i;
    }
    return y < 0 ? 0 : this.panes.length - 1;
  }

  private regionAt(x: number, y: number): Region {
    const plotW = this.width - AXIS_W;
    if (x < 0 || y < 0 || x > this.width || y > this.height) return { kind: "none" };
    const timeTop = this.height - TIME_H;
    if (y >= timeTop) return x < plotW ? { kind: "timeAxis" } : { kind: "corner" };
    for (let i = 1; i < this.panes.length; i++) {
      if (Math.abs(y - this.panes[i].top) <= SEPARATOR_GRAB) return { kind: "separator", index: i };
    }
    const paneIndex = this.paneIndexAt(y);
    return x >= plotW ? { kind: "priceAxis", paneIndex } : { kind: "plot", paneIndex };
  }

  private pointFromEvent(e: { clientX: number; clientY: number }): { x: number; y: number; price: number; time: number } {
    const { x, y } = this.localPoint(e);
    const pane = this.panes[this.paneIndexAt(y)] ?? this.mainPane();
    const index = this.indexForX(x);
    return { x, y, price: this.yToValue(y, pane), time: this.timeForIndex(index) };
  }

  private snapPoint(point: { time: number; price: number }): ChartPoint {
    const index = Math.round(this.indexForTime(point.time));
    const time = this.timeForIndex(index);
    if (this.options.magnet) {
      const bar = this.bars[index];
      if (bar) {
        const py = this.yForPrice(point.price);
        let best = point.price;
        let bestDist = Infinity;
        for (const v of [bar.o, bar.h, bar.l, bar.c]) {
          const d = Math.abs(this.yForPrice(v) - py);
          if (d < bestDist) {
            bestDist = d;
            best = v;
          }
        }
        if (bestDist <= 28) return { time, price: best };
      }
    }
    return { time, price: point.price };
  }

  private isDragTool(t: string | null): boolean {
    return t === "brush" || t === "highlighter";
  }

  private textColor(c: string): string {
    return THEME_TEXT_DEFAULTS.has(c.toLowerCase()) ? this.theme.text : c;
  }

  /** Price-axis zoom of one pane around a value anchor; factor < 1 zooms in. */
  private scalePane(pane: PaneRect, factor: number, anchorValue: number, base?: { min: number; max: number }): void {
    const src = base ?? { min: pane.min, max: pane.max };
    const log = this.usesLog(pane) && src.min > 0 && anchorValue > 0;
    let min: number;
    let max: number;
    if (log) {
      const a = Math.log(anchorValue);
      const lmin = Math.log(src.min);
      const lmax = Math.log(src.max);
      min = Math.exp(a - (a - lmin) * factor);
      max = Math.exp(a + (lmax - a) * factor);
    } else {
      min = anchorValue - (anchorValue - src.min) * factor;
      max = anchorValue + (src.max - anchorValue) * factor;
    }
    if (!Number.isFinite(min) || !Number.isFinite(max) || max - min <= Math.abs(max) * 1e-9) return;
    // Hard limits so a runaway gesture cannot collapse or explode the scale.
    const auto = this.autoRange(pane.id);
    const autoSpan = Math.max(1e-12, auto.max - auto.min);
    if (max - min < autoSpan / 400 || max - min > autoSpan * 200) return;
    this.priceScales.set(pane.id, { auto: false, min, max });
  }

  /** Horizontal zoom keeping the bar under `anchorX` fixed; factor > 1 makes bars wider. */
  private zoomAt(anchorX: number, factor: number): void {
    const plotW = this.width - AXIS_W;
    const anchorIndex = this.indexForX(anchorX);
    const next = clamp(this.view.barWidth * factor, MIN_BAR_W, MAX_BAR_W);
    this.view.barWidth = next;
    this.view.offset = anchorIndex + (plotW - anchorX - next / 2) / next;
    this.clampOffset();
    this.autoFollow = this.lastBarVisible();
    this.requestRender();
  }

  private updateCursor(region?: Region, overDrawing?: "body" | "handle" | null): void {
    let cursor = "crosshair";
    if (this.dragging) {
      cursor =
        this.dragging.mode === "pan"
          ? "grabbing"
          : this.dragging.mode === "priceAxis"
            ? "ns-resize"
            : this.dragging.mode === "timeAxis"
              ? "ew-resize"
              : this.dragging.mode === "separator"
                ? "row-resize"
                : "move";
    } else if (region) {
      if (region.kind === "priceAxis") cursor = "ns-resize";
      else if (region.kind === "timeAxis") cursor = "ew-resize";
      else if (region.kind === "separator") cursor = "row-resize";
      else if (region.kind === "corner") cursor = "pointer";
      else if (this.tool === "cursor" && overDrawing === "handle") cursor = "pointer";
      else if (this.tool === "cursor" && overDrawing === "body") cursor = "move";
    }
    if (this.canvas.style.cursor !== cursor) this.canvas.style.cursor = cursor;
  }

  private buildDrawing(type: Drawing["type"], points: ChartPoint[], text?: string): Drawing {
    const color: Partial<Record<string, string>> = {
      longPosition: this.theme.up,
      shortPosition: this.theme.down,
      highlighter: "#facc15",
      gannFan: this.theme.drawingPalette[4] ?? this.theme.drawing,
      gannBox: this.theme.drawingPalette[4] ?? this.theme.drawing,
      gannSquare: this.theme.drawingPalette[4] ?? this.theme.drawing,
      elliottImpulse: this.theme.drawingPalette[1] ?? this.theme.drawing,
      elliottCorrection: this.theme.drawingPalette[1] ?? this.theme.drawing,
      abcd: this.theme.up,
      headShoulders: this.theme.down,
      regression: this.theme.drawing,
      barsPattern: this.theme.textMuted,
    };
    const style: Drawing["style"] = {
      color: color[type] ?? this.theme.drawing,
      lineWidth: type === "highlighter" ? 14 : 1.5,
      lineStyle: "solid",
      fillOpacity: type === "highlighter" ? 0.35 : 0.12,
      textColor: this.theme.text,
      fontSize: 12,
    };
    const fibDefaults: Partial<Record<string, number[]>> = {
      fibRetracement: [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1],
      fibExtensionLevels: FIB_EXTENSION_RATIOS,
      fibExtension: [0, 0.618, 1, 1.272, 1.618, 2, 2.618],
      fibFan: [0.236, 0.382, 0.5, 0.618, 0.786, 1],
      fibArcs: [0.382, 0.5, 0.618, 1],
      fibChannel: [0, 0.382, 0.618, 1, 1.618],
    };
    const texts: Partial<Record<string, string>> = { text: "Text", note: "Note", callout: "Callout" };
    return {
      id: newDrawingId(),
      type,
      points: points.map((p) => ({ ...p })),
      style,
      createdAt: Date.now(),
      text: text ?? texts[type],
      fibRatios: fibDefaults[type],
    };
  }

  // ── Rendering ─────────────────────────────────────────────────────────────
  private render(): void {
    if (this.destroyed) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.fillStyle = this.theme.background;
    ctx.fillRect(0, 0, this.width, this.height);
    this.layoutPanes();

    const plotW = this.width - AXIS_W;
    this.drawGrid(plotW);
    if (this.options.showSessions) this.drawSessions(plotW);
    this.drawWatermark(plotW);

    this.drawPriceAxis();
    this.drawTimeAxis();

    // Main series
    this.drawSeries(plotW);
    if (this.bars.length === 0) {
      this.drawEmpty(plotW);
    }

    // Volume + indicator panes
    for (const pane of this.panes) {
      if (pane.id === "main") continue;
      const ind = this.indicators.find((i) => i.id === pane.id);
      if (pane.id === "__volume") this.drawVolumePane(pane, plotW);
      else if (ind) this.drawIndicatorPane(ind, pane, plotW);
    }

    // Overlays & price levels (main pane)
    this.drawOverlays(plotW);
    if (this.options.showVolumeProfile) this.drawVolumeProfile(plotW);

    // Drawings
    if (this.options.drawingsVisible) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, this.mainPane().top, plotW, this.mainPane().height + 10);
      ctx.clip();
      for (const d of this.drawings) {
        if (d.hidden) continue;
        this.renderDrawing(d, d.id === this.selectedId, d.id === this.hoverDrawingId && d.id !== this.selectedId);
      }
      if (this.draft.length) this.renderDraft();
      ctx.restore();
    }

    this.drawSeparators(plotW);
    this.drawCorner(plotW);
    this.drawLegend(plotW);
    if (this.syncedTime !== null && !this.hover && this.bars.length) {
      const sx = this.xForIndex(this.indexForTime(this.syncedTime));
      if (sx >= 0 && sx <= plotW) {
        ctx.save();
        ctx.strokeStyle = this.theme.crosshair;
        ctx.globalAlpha = 0.5;
        ctx.setLineDash([3, 4]);
        ctx.beginPath();
        ctx.moveTo(Math.round(sx) + 0.5, this.panes[0].top);
        ctx.lineTo(Math.round(sx) + 0.5, this.height - TIME_H);
        ctx.stroke();
        ctx.restore();
      }
    }
    if (this.hover && this.options.showCrosshair) this.drawCrosshair(plotW);
    ctx.restore();
  }

  private drawGrid(plotW: number): void {
    const ctx = this.ctx;
    if (!this.options.showGrid) return;
    ctx.strokeStyle = this.theme.grid;
    ctx.lineWidth = 1;
    for (const pane of this.panes) {
      const range = pane.max - pane.min;
      const step = niceStep(range, Math.max(2, Math.floor(pane.height / 55)));
      const start = Math.ceil(pane.min / step) * step;
      ctx.beginPath();
      for (let v = start; v <= pane.max; v += step) {
        const y = Math.round(this.valueToY(v, pane)) + 0.5;
        ctx.moveTo(0, y);
        ctx.lineTo(plotW, y);
      }
      ctx.stroke();
    }
    // Vertical grid aligned to visible bars
    const { from, to } = this.getVisibleRange();
    const stepBars = Math.max(1, Math.round(90 / this.view.barWidth));
    ctx.beginPath();
    for (let i = Math.ceil(from / stepBars) * stepBars; i <= to; i += stepBars) {
      const x = Math.round(this.xForIndex(i)) + 0.5;
      ctx.moveTo(x, this.panes[0].top);
      ctx.lineTo(x, this.height - TIME_H);
    }
    ctx.stroke();
  }

  private drawSessions(plotW: number): void {
    if (!this.bars.length || this.meta.instrumentId?.startsWith("crypto")) return;
    const ctx = this.ctx;
    const from = this.bars[0].t;
    const to = this.bars[this.bars.length - 1].t;
    const segments = sessionSegments(from, to);
    const pane = this.mainPane();
    for (const s of segments) {
      const x1 = this.xForIndex(this.indexForTime(s.start));
      const x2 = this.xForIndex(this.indexForTime(s.end));
      if (x2 < 0 || x1 > plotW) continue;
      ctx.fillStyle = s.session.color + "10";
      ctx.fillRect(Math.max(0, x1), pane.top, Math.min(plotW, x2) - Math.max(0, x1), pane.height);
      if (x2 - x1 > 40) {
        ctx.fillStyle = s.session.color + "88";
        ctx.font = "10px ui-sans-serif, system-ui";
        ctx.fillText(s.session.name, Math.max(4, x1 + 4), pane.top + 12);
      }
    }
  }

  private drawWatermark(plotW: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = this.theme.watermark;
    ctx.font = "bold 44px ui-sans-serif, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(this.meta.symbol?.toUpperCase() ?? "", plotW / 2, this.mainPane().top + this.mainPane().height / 2);
    ctx.restore();
  }

  private drawPriceAxis(): void {
    const ctx = this.ctx;
    const plotW = this.width - AXIS_W;
    ctx.fillStyle = this.theme.textMuted;
    ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (let pi = 0; pi < this.panes.length; pi++) {
      const pane = this.panes[pi];
      const step = niceStep(pane.max - pane.min, Math.max(2, Math.floor(pane.height / 55)));
      const start = Math.ceil(pane.min / step) * step;
      const scaling = this.dragging?.mode === "priceAxis" && this.dragging.paneId === pane.id;
      if (this.axisHover === pi || scaling) {
        ctx.save();
        ctx.fillStyle = this.theme.selection;
        ctx.globalAlpha = scaling ? 0.12 : 0.06;
        ctx.fillRect(plotW, pane.top, AXIS_W, pane.height);
        ctx.restore();
      }
      if (this.priceScales.has(pane.id)) {
        // Manual scale marker (double-click the axis to auto-fit again).
        ctx.save();
        ctx.fillStyle = this.theme.selection;
        ctx.globalAlpha = 0.7;
        ctx.fillRect(this.width - 3, pane.top + 2, 2, Math.max(0, pane.height - 4));
        ctx.restore();
      }
      ctx.strokeStyle = this.theme.border;
      ctx.beginPath();
      ctx.moveTo(plotW, pane.top);
      ctx.lineTo(plotW, pane.top + pane.height);
      ctx.stroke();
      for (let v = start; v <= pane.max; v += step) {
        const y = this.valueToY(v, pane);
        if (y < pane.top + 6 || y > pane.top + pane.height - 4) continue;
        ctx.fillStyle = this.theme.textMuted;
        ctx.fillText(
          pane.id === "main" ? this.formatAxisPrice(v) : formatCompactAxis(v),
          plotW + 6,
          y,
        );
      }
    }
    // Overlay value tags (e.g. global EMAs with "labels on price scale").
    const main = this.panes[0];
    if (main) {
      const lastIdx = this.bars.length - 1;
      for (const ind of this.indicators) {
        if (!ind.visible || ind.placement !== "overlay") continue;
        for (const plot of ind.plots) {
          if (!plot.axisLabel) continue;
          const v = plot.values[lastIdx];
          if (v === null || v === undefined || !Number.isFinite(v)) continue;
          const y = this.yForPrice(v);
          if (y < main.top + 9 || y > main.top + main.height - 9) continue;
          ctx.fillStyle = plot.color;
          ctx.fillRect(plotW + 1, y - 8, AXIS_W - 1, 16);
          ctx.fillStyle = readableOn(plot.color);
          ctx.fillText(this.formatAxisPrice(v), plotW + 6, y);
        }
      }
    }
    // Latest price: dashed line + coloured tag on the axis.
    const last = this.bars[this.bars.length - 1];
    if (last && main) {
      const y = this.yForPrice(last.c);
      if (y >= main.top && y <= main.top + main.height) {
        const color = last.c >= last.o ? this.theme.up : this.theme.down;
        ctx.save();
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.55;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(0, Math.round(y) + 0.5);
        ctx.lineTo(plotW, Math.round(y) + 0.5);
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = color;
        ctx.fillRect(plotW + 1, y - 9, AXIS_W - 1, 18);
        ctx.fillStyle = readableOn(color);
        ctx.fillText(this.formatAxisPrice(last.c), plotW + 6, y);
      }
    }
  }

  private drawTimeAxis(): void {
    const ctx = this.ctx;
    const y = this.height - TIME_H;
    ctx.strokeStyle = this.theme.border;
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(this.width, y + 0.5);
    ctx.stroke();
    ctx.fillStyle = this.theme.textMuted;
    ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const { from, to } = this.getVisibleRange();
    const step = Math.max(1, Math.round(110 / this.view.barWidth));
    const intraday = (this.bars[from]?.t ?? 0) % 86_400_000 !== 0 || this.meta.timeframe.includes("m") || this.meta.timeframe.includes("h") || this.meta.timeframe.includes("s");
    if (this.axisHover === -1 || this.dragging?.mode === "timeAxis") {
      ctx.save();
      ctx.fillStyle = this.theme.selection;
      ctx.globalAlpha = this.dragging?.mode === "timeAxis" ? 0.12 : 0.06;
      ctx.fillRect(0, y + 1, this.width - AXIS_W, TIME_H - 1);
      ctx.restore();
    }
    let prevDay = -1;
    const first = Math.ceil(from / step) * step;
    if (first - step >= 0 && this.bars[first - step]) prevDay = Math.floor(localDayKey(this.bars[first - step].t));
    for (let i = first; i <= to; i += step) {
      const bar = this.bars[i];
      if (!bar) continue;
      const x = this.xForIndex(i);
      const day = localDayKey(bar.t);
      // Intraday charts show the date where a new day starts, otherwise the time.
      const newDay = intraday && prevDay !== -1 && day !== prevDay;
      prevDay = day;
      ctx.font = newDay ? "600 10px ui-monospace, SFMono-Regular, Menlo, monospace" : "10px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillStyle = newDay ? this.theme.text : this.theme.textMuted;
      ctx.fillText(intraday && !newDay ? this.timeFormatter.format(bar.t) : this.dateFormatter.format(bar.t), x, y + 13);
    }
  }

  private drawSeries(plotW: number): void {
    const ctx = this.ctx;
    const pane = this.mainPane();
    if (!this.bars.length) return;
    const { from, to } = this.getVisibleRange();
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, pane.top - 4, plotW, pane.height + 4);
    ctx.clip();
    const type = this.options.chartType;
    const bw = this.view.barWidth;
    const bodyW = Math.max(1, bw * 0.72);

    if (type === "line" || type === "area" || type === "baseline") {
      ctx.beginPath();
      let started = false;
      for (let i = from; i <= to; i++) {
        const c = this.bars[i];
        if (!c) continue;
        const x = this.xForIndex(i);
        const y = this.yForPrice(c.c);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = this.theme.up;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      if (type === "area" || type === "baseline") {
        const basePrice = type === "baseline" ? this.bars[from]?.c ?? pane.min : pane.min;
        const baseY = this.yForPrice(basePrice);
        ctx.lineTo(this.xForIndex(to), baseY);
        ctx.lineTo(this.xForIndex(from), baseY);
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, pane.top, 0, pane.top + pane.height);
        grad.addColorStop(0, hexWithAlpha(this.theme.up, 0.28));
        grad.addColorStop(1, hexWithAlpha(this.theme.up, 0.02));
        ctx.fillStyle = grad;
        ctx.fill();
        if (type === "baseline") {
          ctx.strokeStyle = this.theme.textMuted;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(0, baseY);
          ctx.lineTo(plotW, baseY);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      ctx.restore();
      return;
    }

    for (let i = from; i <= to; i++) {
      const c = this.bars[i];
      if (!c) continue;
      const x = this.xForIndex(i);
      const up = c.c >= c.o;
      const color = up ? this.theme.up : this.theme.down;
      const xOpen = this.yForPrice(c.o);
      const xClose = this.yForPrice(c.c);
      const highY = this.yForPrice(c.h);
      const lowY = this.yForPrice(c.l);

      if (type === "bars") {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, highY);
        ctx.lineTo(Math.round(x) + 0.5, lowY);
        ctx.moveTo(Math.round(x) - bodyW / 2, xOpen);
        ctx.lineTo(Math.round(x) + 0.5, xOpen);
        ctx.moveTo(Math.round(x) + 0.5, xClose);
        ctx.lineTo(Math.round(x) + bodyW / 2, xClose);
        ctx.stroke();
        continue;
      }

      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, highY);
      ctx.lineTo(Math.round(x) + 0.5, lowY);
      ctx.stroke();

      const top = Math.min(xOpen, xClose);
      const h = Math.max(1, Math.abs(xClose - xOpen));
      if (type === "hollow") {
        if (up) {
          ctx.strokeStyle = color;
          ctx.strokeRect(Math.round(x - bodyW / 2) + 0.5, Math.round(top) + 0.5, Math.max(1, bodyW - 1), Math.round(h));
        } else {
          ctx.fillStyle = color;
          ctx.fillRect(Math.round(x - bodyW / 2), Math.round(top), Math.max(1, bodyW), Math.max(1, h));
        }
      } else {
        ctx.fillStyle = color;
        ctx.fillRect(Math.round(x - bodyW / 2), Math.round(top), Math.max(1, bodyW), Math.max(1, h));
      }
    }
    ctx.restore();
  }

  private drawVolumePane(pane: PaneRect, plotW: number): void {
    const ctx = this.ctx;
    const { from, to } = this.getVisibleRange();
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, pane.top, plotW, pane.height);
    ctx.clip();
    for (let i = from; i <= to; i++) {
      const c = this.bars[i];
      if (!c) continue;
      const x = this.xForIndex(i);
      const h = (c.v / (pane.max || 1)) * pane.height;
      ctx.fillStyle = c.c >= c.o ? this.theme.volumeUp : this.theme.volumeDown;
      ctx.fillRect(Math.round(x - this.view.barWidth * 0.36), pane.top + pane.height - h, Math.max(1, this.view.barWidth * 0.72), h);
    }
    ctx.restore();
    const bar = this.bars[this.legendIndex()];
    this.paneLegend(pane, [
      { text: "Volume", color: this.theme.textMuted },
      ...(bar ? [{ text: formatCompactAxis(bar.v), color: bar.c >= bar.o ? this.theme.up : this.theme.down }] : []),
    ]);
  }

  /** Bar index the legends describe: the hovered bar, else the latest one. */
  private legendIndex(): number {
    const raw = this.hover ? Math.round(this.indexForX(this.hover.x)) : this.bars.length - 1;
    return Math.max(0, Math.min(this.bars.length - 1, raw));
  }

  private paneLegend(pane: PaneRect, items: Array<{ text: string; color: string }>): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = "10px ui-sans-serif, system-ui";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    let x = 6;
    const y = pane.top + 10;
    const plotW = this.width - AXIS_W;
    for (const item of items) {
      const w = ctx.measureText(item.text).width;
      if (x + w > plotW - 6) break;
      ctx.fillStyle = this.theme.background;
      ctx.globalAlpha = 0.6;
      ctx.fillRect(x - 2, y - 7, w + 4, 14);
      ctx.globalAlpha = 1;
      ctx.fillStyle = item.color;
      ctx.fillText(item.text, x, y);
      x += w + 8;
    }
    ctx.restore();
  }

  private drawIndicatorPane(ind: IndicatorInstance, pane: PaneRect, plotW: number): void {
    const ctx = this.ctx;
    const { from, to } = this.getVisibleRange();
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, pane.top, plotW, pane.height);
    ctx.clip();
    for (const lvl of ind.levels ?? []) {
      ctx.strokeStyle = lvl.color;
      ctx.setLineDash([3, 3]);
      const y = this.valueToY(lvl.value, pane);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(plotW, y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const zeroY = ind.plots.some((p) => p.type === "histogram") ? this.valueToY(0, pane) : null;
    for (const plot of ind.plots) {
      if (plot.type === "histogram") {
        for (let i = from; i <= to; i++) {
          const v = plot.values[i];
          if (v === null || v === undefined) continue;
          const x = this.xForIndex(i);
          const y = this.valueToY(v, pane);
          const base = zeroY ?? pane.top + pane.height;
          ctx.fillStyle = hexWithAlpha(v >= 0 ? this.theme.up : this.theme.down, 0.8);
          ctx.fillRect(Math.round(x - this.view.barWidth * 0.34), Math.min(y, base), Math.max(1, this.view.barWidth * 0.68), Math.max(1, Math.abs(base - y)));
        }
      } else {
        ctx.beginPath();
        ctx.strokeStyle = plot.color;
        ctx.lineWidth = plot.lineWidth ?? 1.4;
        if (plot.lineStyle) ctx.setLineDash(styleForLine(plot.lineStyle, ctx.lineWidth));
        else if (plot.dashed) ctx.setLineDash([4, 3]);
        let started = false;
        for (let i = from; i <= to; i++) {
          const v = plot.values[i];
          if (v === null || v === undefined || !Number.isFinite(v)) {
            started = false;
            continue;
          }
          const x = this.xForIndex(i);
          const y = this.valueToY(v, pane);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    ctx.restore();
    const idx = this.legendIndex();
    const items: Array<{ text: string; color: string }> = [{ text: ind.label, color: this.theme.textMuted }];
    for (const plot of ind.plots) {
      const v = plot.values[idx];
      if (v === null || v === undefined || !Number.isFinite(v)) continue;
      items.push({ text: formatIndicatorValue(v), color: plot.type === "histogram" ? (v >= 0 ? this.theme.up : this.theme.down) : plot.color });
    }
    this.paneLegend(pane, items);
  }

  private drawOverlays(plotW: number): void {
    const ctx = this.ctx;
    const pane = this.mainPane();
    const { from, to } = this.getVisibleRange();
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, pane.top, plotW, pane.height);
    ctx.clip();
    for (const ind of this.indicators) {
      if (!ind.visible || ind.placement !== "overlay") continue;
      for (const plot of ind.plots) {
        ctx.beginPath();
        ctx.strokeStyle = plot.color;
        ctx.lineWidth = plot.lineWidth ?? 1.5;
        if (plot.lineStyle) ctx.setLineDash(styleForLine(plot.lineStyle, ctx.lineWidth));
        else if (plot.dashed) ctx.setLineDash([4, 3]);
        let started = false;
        for (let i = from; i <= to; i++) {
          const v = plot.values[i];
          if (v === null || v === undefined || !Number.isFinite(v)) {
            started = false;
            continue;
          }
          const x = this.xForIndex(i);
          const y = this.yForPrice(v);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (ind.priceLevels) {
        for (const lvl of ind.priceLevels) {
          const y = this.yForPrice(lvl.price);
          ctx.strokeStyle = lvl.color;
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(plotW, y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = lvl.color;
          ctx.font = "10px ui-sans-serif, system-ui";
          ctx.textAlign = "right";
          ctx.fillText(lvl.label, plotW - 4, y - 3);
        }
      }
    }
    ctx.restore();
  }

  /** Visible-range volume profile with point of control and value area. */
  private drawVolumeProfile(plotW: number): void {
    const { from, to } = this.getVisibleRange();
    const slice = this.bars.slice(from, to + 1);
    if (slice.length < 5) return;
    const buckets = 36;
    let min = Infinity;
    let max = -Infinity;
    for (const c of slice) {
      min = Math.min(min, c.l);
      max = Math.max(max, c.h);
    }
    if (!Number.isFinite(min) || max <= min) return;
    const step = (max - min) / buckets;
    const levels = Array.from({ length: buckets }, (_, i) => ({ price: min + step * (i + 0.5), up: 0, down: 0 }));
    for (const c of slice) {
      const a = Math.max(0, Math.floor((c.l - min) / step));
      const b = Math.min(buckets - 1, Math.floor((c.h - min) / step));
      const span = Math.max(1, b - a + 1);
      const share = c.v / span;
      for (let i = a; i <= b; i++) {
        if (c.c >= c.o) levels[i].up += share;
        else levels[i].down += share;
      }
    }
    const total = levels.reduce((s, l) => s + l.up + l.down, 0);
    // No traded volume in this series (e.g. ECB/EIA reference data): a profile would be meaningless.
    if (total <= 0) return;
    const maxVol = Math.max(...levels.map((l) => l.up + l.down), 1);
    const rightEdge = plotW - 6;
    const maxWidth = Math.min(plotW * 0.22, 180);
    const ctx = this.ctx;
    const pane = this.mainPane();
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, pane.top, plotW, pane.height);
    ctx.clip();
    for (const level of levels) {
      const vol = level.up + level.down;
      if (vol <= 0) continue;
      const y = this.yForPrice(level.price);
      const h = Math.max(1, (pane.height / buckets) * 0.86);
      const w = (vol / maxVol) * maxWidth;
      ctx.fillStyle = hexWithAlpha(level.up >= level.down ? this.theme.up : this.theme.down, 0.28);
      ctx.fillRect(rightEdge - w, y - h / 2, w, h);
    }
    // POC + standard 70% value area (expanded from the POC) + high/low volume nodes.
    const va = valueArea(levels.map((l) => ({ price: l.price, volume: l.up + l.down })));
    if (!va) {
      ctx.restore();
      return;
    }
    const poc = { price: va.poc };
    const vah = va.vah;
    const val = va.val;
    const drawLevel = (price: number, color: string, label: string, dashed: boolean) => {
      const y = this.yForPrice(price);
      ctx.strokeStyle = color;
      ctx.setLineDash(dashed ? [4, 4] : []);
      ctx.beginPath();
      ctx.moveTo(rightEdge - maxWidth, y);
      ctx.lineTo(rightEdge, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = color;
      ctx.font = "9px ui-monospace, monospace";
      ctx.textAlign = "right";
      ctx.fillText(label, rightEdge - maxWidth - 4, y);
    };
    drawLevel(poc.price, this.theme.accent2, `POC ${this.formatAxisPrice(poc.price)}`, false);
    drawLevel(vah, this.theme.selection, `VAH ${this.formatAxisPrice(vah)}`, true);
    drawLevel(val, this.theme.selection, `VAL ${this.formatAxisPrice(val)}`, true);
    ctx.font = "8px ui-monospace, monospace";
    ctx.textAlign = "left";
    for (const p of va.hvn) {
      const y = this.yForPrice(p);
      ctx.fillStyle = this.theme.drawingPalette[4] ?? this.theme.selection;
      ctx.fillRect(rightEdge + 1, y - 1, 4, 2);
      ctx.fillText("HVN", rightEdge - maxWidth - 26, y);
    }
    for (const p of va.lvn) {
      const y = this.yForPrice(p);
      ctx.fillStyle = this.theme.textMuted;
      ctx.fillRect(rightEdge + 1, y - 1, 4, 2);
      ctx.fillText("LVN", rightEdge - maxWidth - 26, y);
    }
    ctx.restore();
  }

  private drawLegend(plotW: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = "600 11px ui-sans-serif, system-ui";
    ctx.fillStyle = this.theme.text;
    const title = `${this.meta.symbol ?? ""}  ·  ${this.meta.timeframe ?? ""}`;
    ctx.fillText(title, 8, LEGEND_H / 2);
    let x = 8 + ctx.measureText(title).width + 8;
    ctx.font = "10px ui-sans-serif, system-ui";
    ctx.fillStyle = this.theme.textMuted;
    const sourceLabel = this.meta.provider ? this.meta.provider.toUpperCase() : "";
    if (plotW > 700 && sourceLabel) {
      ctx.fillText(sourceLabel, x, LEGEND_H / 2);
      x += ctx.measureText(sourceLabel).width + 10;
    }
    const idx = this.legendIndex();
    const bar = this.bars[idx];
    if (bar && plotW > 360) {
      const prev = this.bars[idx - 1];
      const up = bar.c >= bar.o;
      const change = prev ? bar.c - prev.c : bar.c - bar.o;
      const changePct = prev && prev.c ? (change / prev.c) * 100 : 0;
      const parts: Array<[string, string]> = [
        ["", this.fullFormatter.format(bar.t)],
        ["O", this.formatPrice(bar.o)],
        ["H", this.formatPrice(bar.h)],
        ["L", this.formatPrice(bar.l)],
        ["C", this.formatPrice(bar.c)],
        ["", `${change >= 0 ? "+" : ""}${this.formatPrice(change)} (${change >= 0 ? "+" : ""}${changePct.toFixed(2)}%)`],
        ["V", formatCompactAxis(bar.v)],
      ];
      ctx.font = "10px ui-monospace, monospace";
      // Right-aligned block; falls back to fewer fields on narrow charts.
      const segments = parts.map(([k, v]) => (k ? `${k} ${v}` : v));
      let text = segments.join("  ");
      if (ctx.measureText(text).width > plotW - x - 12) text = segments.slice(1, 5).join("  ");
      if (ctx.measureText(text).width > plotW - x - 12) text = `C ${this.formatPrice(bar.c)}`;
      ctx.textAlign = "right";
      ctx.fillStyle = up ? this.theme.up : this.theme.down;
      ctx.fillText(text, plotW - 8, LEGEND_H / 2);
    }
    const avg = this.indicatorBundle();
    if (avg.length) {
      ctx.textAlign = "left";
      ctx.font = "10px ui-sans-serif, system-ui";
      let lx = 8;
      for (const item of avg) {
        const w = ctx.measureText(item.label).width;
        if (lx + w > plotW - 8) break;
        ctx.fillStyle = this.theme.background;
        ctx.globalAlpha = 0.55;
        ctx.fillRect(lx - 2, LEGEND_H / 2 + 6, w + 4, 13);
        ctx.globalAlpha = 1;
        ctx.fillStyle = item.color;
        ctx.fillText(item.label, lx, LEGEND_H / 2 + 12);
        lx += w + 12;
      }
    }
    ctx.restore();
  }

  /** Legend values for overlay indicators at the hovered/last bar. */
  private indicatorBundle(): Array<{ label: string; color: string }> {
    const idx = this.legendIndex();
    const out: Array<{ label: string; color: string }> = [];
    for (const ind of this.indicators) {
      if (!ind.visible || ind.placement !== "overlay") continue;
      for (const plot of ind.plots) {
        if (plot.legend === false) continue;
        const v = plot.values[idx];
        if (v === null || v === undefined || !Number.isFinite(v)) continue;
        out.push({ label: `${plot.label} ${v.toFixed(this.meta.precision ?? 2)}`, color: plot.color });
      }
    }
    return out;
  }

  /** Pane separators: a hairline, highlighted while hovered or dragged. */
  private drawSeparators(plotW: number): void {
    if (this.panes.length < 2) return;
    const ctx = this.ctx;
    ctx.save();
    for (let i = 1; i < this.panes.length; i++) {
      const y = Math.round(this.panes[i].top) + 0.5;
      const active =
        (this.dragging?.mode === "separator" && this.dragging.separatorIndex === i) ||
        (!this.dragging && this.hover !== null && Math.abs(this.hover.y - this.panes[i].top) <= SEPARATOR_GRAB);
      ctx.strokeStyle = active ? this.theme.hover : this.theme.paneSeparator;
      ctx.lineWidth = active ? 3 : 1;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(plotW + AXIS_W, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Bottom-right corner: "A" auto-scale toggle for the price pane. */
  private drawCorner(plotW: number): void {
    const ctx = this.ctx;
    const auto = !this.priceScales.has("main");
    const x = plotW;
    const y = this.height - TIME_H;
    ctx.save();
    ctx.fillStyle = this.theme.background;
    ctx.fillRect(x + 1, y + 1, AXIS_W - 1, TIME_H - 1);
    ctx.font = "600 10px ui-sans-serif, system-ui";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const label = auto ? "AUTO" : "MANUAL";
    const w = ctx.measureText(label).width + 12;
    ctx.fillStyle = auto ? this.theme.selection : this.theme.textMuted;
    ctx.globalAlpha = auto ? 0.18 : 0.12;
    ctx.fillRect(x + AXIS_W / 2 - w / 2, y + 5, w, TIME_H - 10);
    ctx.globalAlpha = 1;
    ctx.fillStyle = auto ? this.theme.selection : this.theme.textMuted;
    ctx.fillText(label, x + AXIS_W / 2, y + TIME_H / 2);
    ctx.restore();
  }

  private drawCrosshair(plotW: number): void {
    const ctx = this.ctx;
    if (!this.hover) return;
    const { x, y } = this.hover;
    const pane = this.panes[this.paneIndexAt(y)] ?? this.mainPane();
    const idx = Math.max(0, Math.min(this.bars.length - 1, Math.round(this.indexForX(x))));
    // Vertical line snaps to the centre of the bar the legend describes.
    const vx = this.bars.length ? Math.round(this.xForIndex(idx)) + 0.5 : Math.round(x) + 0.5;
    ctx.save();
    ctx.strokeStyle = this.theme.crosshair;
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, Math.round(y) + 0.5);
    ctx.lineTo(plotW, Math.round(y) + 0.5);
    ctx.moveTo(vx, this.panes[0].top);
    ctx.lineTo(vx, this.height - TIME_H);
    ctx.stroke();
    ctx.setLineDash([]);

    // Price tag
    const value = this.yToValue(y, pane);
    const label = pane.id === "main" ? this.formatPrice(value) : formatCompactAxis(value);
    ctx.fillStyle = this.theme.labelBg;
    ctx.fillRect(plotW, y - 9, AXIS_W, 18);
    ctx.fillStyle = this.theme.labelText;
    ctx.font = "10px ui-monospace, monospace";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(label, plotW + 5, y);

    // Time tag
    const bar = this.bars[idx];
    if (bar) {
      const text = this.fullFormatter.format(bar.t);
      ctx.font = "10px ui-monospace, monospace";
      const w = ctx.measureText(text).width + 14;
      const tx = clamp(vx - w / 2, 0, plotW - w);
      ctx.fillStyle = this.theme.labelBg;
      ctx.fillRect(tx, this.height - TIME_H + 2, w, 18);
      ctx.fillStyle = this.theme.labelText;
      ctx.textAlign = "center";
      ctx.fillText(text, tx + w / 2, this.height - TIME_H + 11);
    }
    ctx.restore();
  }

  /**
   * Empty chart: the panel shows the reason as HTML ("Loading candles…" or "No candles available" + provider message),
   * so the canvas stays blank instead of drawing a second, overlapping message.
   */
  private drawEmpty(_plotW: number): void {
    void _plotW;
  }

  // ── Drawings ──────────────────────────────────────────────────────────────
  private drawingCoords(points: ChartPoint[]): Array<{ x: number; y: number }> {
    return points.map((p) => ({ x: this.xForIndex(this.indexForTime(p.time)), y: this.yForPrice(p.price) }));
  }

  private applyStroke(style: Drawing["style"]): void {
    const ctx = this.ctx;
    ctx.strokeStyle = style.color;
    ctx.lineWidth = style.lineWidth;
    ctx.setLineDash(styleForLine(style.lineStyle, style.lineWidth));
  }

  private renderDrawing(d: Drawing, selected: boolean, hovered = false): void {
    const ctx = this.ctx;
    if (!d.points.length) return;
    const pts = this.drawingCoords(d.points);
    const style = { ...d.style, textColor: this.textColor(d.style.textColor) };
    ctx.save();
    this.applyStroke(style);
    ctx.font = `${style.fontSize}px ui-sans-serif, system-ui`;
    ctx.textBaseline = "middle";

    const plotW = this.width - AXIS_W;
    const p0 = pts[0];

    switch (d.type) {
      case "horizontal": {
        ctx.beginPath();
        ctx.moveTo(0, p0.y);
        ctx.lineTo(plotW, p0.y);
        ctx.stroke();
        ctx.setLineDash([]);
        this.tagRight(this.formatPrice(d.points[0].price), p0.y, style.color);
        if (d.text) ctx.fillText(d.text, 6, p0.y - 10);
        break;
      }
      case "priceLabel": {
        this.tagRight(d.text || this.formatPrice(d.points[0].price), p0.y, style.color);
        break;
      }
      case "vertical": {
        ctx.beginPath();
        ctx.moveTo(p0.x, this.panes[0].top);
        ctx.lineTo(p0.x, this.height - TIME_H);
        ctx.stroke();
        break;
      }
      case "trendline":
      case "ray":
      case "extended":
      case "arrow": {
        if (pts.length < 2) break;
        let [a, b] = pts;
        // Same geometry as hit-testing: the visible extension is exactly what selects the object.
        if (d.type === "ray") b = this.extendRay(a, b, plotW);
        else if (d.type === "extended") {
          const fwd = this.extendRay(a, b, plotW);
          const back = this.extendRay(b, a, plotW);
          a = back;
          b = fwd;
        }
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        if (d.type === "ray" || d.type === "extended") [a, b] = pts;
        if (d.type === "arrow") {
          const angle = Math.atan2(b.y - a.y, b.x - a.x);
          const size = 8 + style.lineWidth * 2;
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(b.x, b.y);
          ctx.lineTo(b.x - size * Math.cos(angle - Math.PI / 7), b.y - size * Math.sin(angle - Math.PI / 7));
          ctx.lineTo(b.x - size * Math.cos(angle + Math.PI / 7), b.y - size * Math.sin(angle + Math.PI / 7));
          ctx.closePath();
          ctx.fillStyle = style.color;
          ctx.fill();
        }
        if (d.text) ctx.fillText(d.text, a.x + 6, a.y - 8);
        break;
      }
      case "hray": {
        if (pts.length < 2) break;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        ctx.lineTo(plotW, pts[0].y);
        ctx.stroke();
        this.tagRight(this.formatPrice(d.points[0].price), pts[0].y, style.color);
        break;
      }
      case "rectangle":
      case "measure": {
        if (pts.length < 2) break;
        const x = Math.min(pts[0].x, pts[1].x);
        const y = Math.min(pts[0].y, pts[1].y);
        const w = Math.abs(pts[1].x - pts[0].x);
        const h = Math.abs(pts[1].y - pts[0].y);
        ctx.fillStyle = hexWithAlpha(style.color, style.fillOpacity);
        ctx.fillRect(x, y, w, h);
        ctx.strokeRect(x, y, w, h);
        const priceDiff = d.points[1].price - d.points[0].price;
        const pct = d.points[0].price !== 0 ? (priceDiff / d.points[0].price) * 100 : 0;
        const up = priceDiff >= 0;
        if (d.type === "measure") {
          ctx.setLineDash([]);
          ctx.fillStyle = up ? this.theme.up : this.theme.down;
          ctx.font = "11px ui-monospace, monospace";
          ctx.fillText(
            `${up ? "+" : ""}${this.formatPrice(priceDiff)} (${up ? "+" : ""}${pct.toFixed(2)}%)`,
            x + w + 6,
            y + 8,
          );
          const bars = Math.round(Math.abs(this.indexForTime(d.points[1].time) - this.indexForTime(d.points[0].time)));
          ctx.fillStyle = this.theme.textMuted;
          ctx.fillText(`${bars} bars`, x + w + 6, y + 22);
        } else if (d.text) {
          ctx.fillStyle = style.textColor;
          ctx.fillText(d.text, x + 4, y + 10);
        }
        break;
      }
      case "ellipse": {
        if (pts.length < 2) break;
        const cx = (pts[0].x + pts[1].x) / 2;
        const cy = (pts[0].y + pts[1].y) / 2;
        const rx = Math.abs(pts[1].x - pts[0].x) / 2;
        const ry = Math.abs(pts[1].y - pts[0].y) / 2;
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
        ctx.fillStyle = hexWithAlpha(style.color, style.fillOpacity);
        ctx.fill();
        ctx.stroke();
        break;
      }
      case "triangle": {
        if (pts.length < 3) break;
        ctx.beginPath();
        pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.closePath();
        ctx.fillStyle = hexWithAlpha(style.color, style.fillOpacity);
        ctx.fill();
        ctx.stroke();
        break;
      }
      case "brush": {
        if (pts.length < 2) break;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length - 1; i++) {
          const mid = { x: (pts[i].x + pts[i + 1].x) / 2, y: (pts[i].y + pts[i + 1].y) / 2 };
          ctx.quadraticCurveTo(pts[i].x, pts[i].y, mid.x, mid.y);
        }
        const lastPt = pts[pts.length - 1];
        ctx.lineTo(lastPt.x, lastPt.y);
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        ctx.stroke();
        break;
      }
      case "text": {
        if (!d.text) break;
        const metrics = ctx.measureText(d.text);
        ctx.fillStyle = hexWithAlpha(style.color, 0.55);
        ctx.fillRect(p0.x - 3, p0.y - 9, metrics.width + 8, 18);
        ctx.fillStyle = style.textColor;
        ctx.fillText(d.text, p0.x + 1, p0.y);
        break;
      }
      case "channel": {
        if (pts.length < 3) break;
        const [a, b, c] = pts;
        const width = c.y - a.y;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.moveTo(a.x, a.y + width);
        ctx.lineTo(b.x, b.y + width);
        ctx.stroke();
        ctx.fillStyle = hexWithAlpha(style.color, style.fillOpacity);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.lineTo(b.x, b.y + width);
        ctx.lineTo(a.x, a.y + width);
        ctx.closePath();
        ctx.fill();
        void dx;
        void dy;
        break;
      }
      case "fibRetracement":
      case "fibExtensionLevels": {
        if (pts.length < 2) break;
        const ratios = d.fibRatios ?? (d.type === "fibExtensionLevels" ? FIB_EXTENSION_RATIOS : [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]);
        const [a, b] = pts;
        const x1 = Math.min(a.x, b.x);
        for (const ratio of ratios) {
          const price = d.points[0].price + (d.points[1].price - d.points[0].price) * ratio;
          this.fibLevel(x1, plotW, this.yForPrice(price), ratio, price, style.color);
        }
        this.backbone([a, b]);
        break;
      }
      case "fibExtension": {
        // Trend-based: levels = C + (B − A) × ratio, drawn from C to the right.
        if (pts.length < 3) break;
        const ratios = d.fibRatios ?? [0, 0.618, 1, 1.272, 1.618, 2, 2.618];
        const [pa, pb, pc] = d.points;
        for (const ratio of ratios) {
          const price = pc.price + (pb.price - pa.price) * ratio;
          this.fibLevel(pts[2].x, plotW, this.yForPrice(price), ratio, price, style.color);
        }
        this.backbone(pts);
        break;
      }
      case "fibFan": {
        if (pts.length < 2) break;
        const [a, b] = pts;
        const ratios = d.fibRatios ?? [0.236, 0.382, 0.5, 0.618, 0.786, 1];
        ctx.font = "10px ui-monospace, monospace";
        for (const r of ratios) {
          const ty = b.y + (a.y - b.y) * (1 - r);
          const end = this.extendRay(a, { x: b.x, y: ty }, plotW);
          ctx.globalAlpha = r === 1 ? 1 : 0.8;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(end.x, end.y);
          ctx.stroke();
          ctx.globalAlpha = 1;
          ctx.fillStyle = style.color;
          ctx.fillText(r.toString(), b.x + 4, ty);
        }
        this.backbone([a, b]);
        break;
      }
      case "fibArcs": {
        if (pts.length < 2) break;
        const [a, b] = pts;
        const radius = Math.hypot(b.x - a.x, b.y - a.y);
        const upward = b.y > a.y;
        ctx.font = "10px ui-monospace, monospace";
        for (const r of d.fibRatios ?? [0.382, 0.5, 0.618, 1]) {
          ctx.beginPath();
          ctx.arc(b.x, b.y, Math.max(1, radius * r), upward ? Math.PI : 0, upward ? Math.PI * 2 : Math.PI);
          ctx.stroke();
          ctx.fillStyle = style.color;
          ctx.fillText(r.toString(), b.x + 3, b.y + (upward ? -1 : 1) * radius * r - (upward ? 6 : -10));
        }
        this.backbone([a, b]);
        break;
      }
      case "fibTimeZones": {
        if (pts.length < 2) break;
        const i0 = this.indexForTime(d.points[0].time);
        const unit = this.indexForTime(d.points[1].time) - i0;
        if (Math.abs(unit) < 0.5) break;
        ctx.font = "10px ui-monospace, monospace";
        for (const n of FIB_TIME_SEQUENCE) {
          const x = this.xForIndex(i0 + n * unit);
          if (x < -2 || x > plotW + 2) continue;
          ctx.beginPath();
          ctx.moveTo(x, this.mainPane().top);
          ctx.lineTo(x, this.mainPane().top + this.mainPane().height);
          ctx.stroke();
          ctx.fillStyle = style.color;
          ctx.fillText(String(n), x + 3, this.mainPane().top + 12);
        }
        break;
      }
      case "fibChannel": {
        if (pts.length < 3) break;
        const [a, b, c] = pts;
        const w = c.y - (a.y + ((b.y - a.y) * (c.x - a.x)) / ((b.x - a.x) || 1));
        ctx.font = "10px ui-monospace, monospace";
        for (const r of d.fibRatios ?? [0, 0.382, 0.618, 1, 1.618]) {
          const s0 = { x: a.x, y: a.y + w * r };
          const s1 = { x: b.x, y: b.y + w * r };
          const end = this.extendRay(s0, s1, plotW);
          ctx.beginPath();
          ctx.moveTo(s0.x, s0.y);
          ctx.lineTo(end.x, end.y);
          ctx.stroke();
          ctx.fillStyle = style.color;
          ctx.fillText(r.toString(), s0.x - 30, s0.y);
        }
        break;
      }
      case "hsegment": {
        if (pts.length < 2) break;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        ctx.lineTo(pts[1].x, pts[0].y);
        ctx.stroke();
        this.tagRight(this.formatPrice(d.points[0].price), pts[0].y, style.color);
        break;
      }
      case "vsegment": {
        if (pts.length < 2) break;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        ctx.lineTo(pts[0].x, pts[1].y);
        ctx.stroke();
        break;
      }
      case "circle": {
        if (pts.length < 2) break;
        const r = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        ctx.beginPath();
        ctx.arc(pts[0].x, pts[0].y, Math.max(1, r), 0, Math.PI * 2);
        ctx.fillStyle = hexWithAlpha(style.color, style.fillOpacity);
        ctx.fill();
        ctx.stroke();
        break;
      }
      case "polygon":
      case "polyline":
      case "path": {
        if (pts.length < 2) break;
        ctx.beginPath();
        pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        if (d.type === "polygon") {
          ctx.closePath();
          ctx.fillStyle = hexWithAlpha(style.color, style.fillOpacity);
          ctx.fill();
        }
        ctx.stroke();
        if (d.type === "path") this.arrowHead(pts[pts.length - 2], pts[pts.length - 1], style);
        break;
      }
      case "arc": {
        if (pts.length < 3) break;
        const [a, m, b] = pts;
        const cp = { x: 2 * m.x - (a.x + b.x) / 2, y: 2 * m.y - (a.y + b.y) / 2 };
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.quadraticCurveTo(cp.x, cp.y, b.x, b.y);
        ctx.stroke();
        break;
      }
      case "priceChannel": {
        if (pts.length < 2) break;
        const range = this.barRange(d.points[0].time, d.points[1].time);
        if (!range) break;
        let hi = -Infinity;
        let lo = Infinity;
        for (let i = range.from; i <= range.to; i++) {
          hi = Math.max(hi, this.bars[i].h);
          lo = Math.min(lo, this.bars[i].l);
        }
        const x0 = this.xForIndex(range.from);
        const x1 = this.xForIndex(range.to);
        const yh = this.yForPrice(hi);
        const yl = this.yForPrice(lo);
        ctx.fillStyle = hexWithAlpha(style.color, style.fillOpacity * 0.6);
        ctx.fillRect(x0, yh, x1 - x0, yl - yh);
        ctx.beginPath();
        ctx.moveTo(x0, yh);
        ctx.lineTo(x1, yh);
        ctx.moveTo(x0, yl);
        ctx.lineTo(x1, yl);
        ctx.stroke();
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(x0, (yh + yl) / 2);
        ctx.lineTo(x1, (yh + yl) / 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = style.color;
        ctx.font = "10px ui-monospace, monospace";
        ctx.fillText(`H ${this.formatPrice(hi)}`, x1 + 4, yh);
        ctx.fillText(`L ${this.formatPrice(lo)}`, x1 + 4, yl);
        break;
      }
      case "regression": {
        if (pts.length < 2) break;
        const range = this.barRange(d.points[0].time, d.points[1].time);
        if (!range || range.to - range.from < 2) break;
        const closes = this.bars.slice(range.from, range.to + 1).map((b) => b.c);
        const fit = linearRegression(closes);
        if (!fit) break;
        const n = closes.length - 1;
        const x0 = this.xForIndex(range.from);
        const x1 = this.xForIndex(range.to);
        for (const k of [-2, 0, 2]) {
          const y0 = this.yForPrice(fit.intercept + k * fit.sigma);
          const y1 = this.yForPrice(fit.intercept + fit.slope * n + k * fit.sigma);
          ctx.setLineDash(k === 0 ? [] : [4, 3]);
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.fillStyle = style.color;
        ctx.font = "10px ui-monospace, monospace";
        ctx.fillText(`σ ${this.formatPrice(fit.sigma)}`, x1 + 4, this.yForPrice(fit.intercept + fit.slope * n));
        break;
      }
      case "pitchfork": {
        if (pts.length < 3) break;
        const [a, b, c] = pts;
        const m = { x: (b.x + c.x) / 2, y: (b.y + c.y) / 2 };
        const dir = { x: m.x - a.x, y: m.y - a.y };
        const along = (p: { x: number; y: number }) => this.extendRay(p, { x: p.x + dir.x, y: p.y + dir.y }, plotW);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        const em = along(m);
        ctx.lineTo(em.x, em.y);
        const eb = along(b);
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(eb.x, eb.y);
        const ec = along(c);
        ctx.moveTo(c.x, c.y);
        ctx.lineTo(ec.x, ec.y);
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(c.x, c.y);
        ctx.stroke();
        ctx.fillStyle = hexWithAlpha(style.color, style.fillOpacity * 0.6);
        ctx.beginPath();
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(eb.x, eb.y);
        ctx.lineTo(ec.x, ec.y);
        ctx.lineTo(c.x, c.y);
        ctx.closePath();
        ctx.fill();
        break;
      }
      case "gannFan": {
        if (pts.length < 2) break;
        const [a, b] = pts;
        const dx = b.x - a.x || 1;
        const dy = b.y - a.y;
        ctx.font = "10px ui-monospace, monospace";
        for (const [ratio, label] of GANN_FAN_RATIOS) {
          const end = this.extendRay(a, { x: a.x + dx, y: a.y + dy * ratio }, plotW);
          ctx.globalAlpha = ratio === 1 ? 1 : 0.75;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(end.x, end.y);
          ctx.stroke();
          ctx.globalAlpha = 1;
          ctx.fillStyle = style.color;
          ctx.fillText(label, a.x + dx + 3, a.y + dy * ratio);
        }
        break;
      }
      case "gannBox":
      case "gannSquare": {
        if (pts.length < 2) break;
        const x = Math.min(pts[0].x, pts[1].x);
        const y = Math.min(pts[0].y, pts[1].y);
        const w = Math.abs(pts[1].x - pts[0].x);
        const h = Math.abs(pts[1].y - pts[0].y);
        ctx.fillStyle = hexWithAlpha(style.color, style.fillOpacity * 0.5);
        ctx.fillRect(x, y, w, h);
        ctx.strokeRect(x, y, w, h);
        const fracs = d.type === "gannBox" ? [0.25, 0.382, 0.5, 0.618, 0.75] : [1, 2, 3, 4, 5, 6, 7].map((k) => k / 8);
        ctx.globalAlpha = 0.55;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        for (const fr of fracs) {
          ctx.moveTo(x + w * fr, y);
          ctx.lineTo(x + w * fr, y + h);
          ctx.moveTo(x, y + h * fr);
          ctx.lineTo(x + w, y + h * fr);
        }
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        if (d.type === "gannSquare") {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + w, y + h);
          ctx.moveTo(x, y + h);
          ctx.lineTo(x + w, y);
          ctx.stroke();
        } else {
          ctx.fillStyle = style.color;
          ctx.font = "9px ui-monospace, monospace";
          for (const fr of fracs) ctx.fillText(String(fr), x + w * fr + 2, y - 6);
        }
        break;
      }
      case "elliottImpulse":
      case "elliottCorrection":
      case "abcd":
      case "headShoulders": {
        if (pts.length < 2) break;
        ctx.beginPath();
        pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.stroke();
        const labels =
          d.type === "elliottImpulse"
            ? ELLIOTT_IMPULSE_LABELS
            : d.type === "elliottCorrection"
              ? ELLIOTT_CORRECTION_LABELS
              : d.type === "abcd"
                ? ABCD_LABELS
                : HS_LABELS;
        pts.forEach((p, i) => {
          const label = labels[i];
          if (!label) return;
          const above = i > 0 ? p.y <= pts[i - 1].y : pts[1] ? p.y <= pts[1].y : true;
          this.badge(label, p.x, p.y + (above ? -14 : 14), style.color);
        });
        if (d.type === "abcd" && d.points.length >= 4) {
          const [A, B, C, D] = d.points;
          const ab = Math.abs(B.price - A.price);
          const bc = Math.abs(C.price - B.price);
          const cd = Math.abs(D.price - C.price);
          ctx.fillStyle = this.theme.textMuted;
          ctx.font = "10px ui-monospace, monospace";
          if (ab > 0) ctx.fillText((bc / ab).toFixed(3), (pts[1].x + pts[2].x) / 2 + 4, (pts[1].y + pts[2].y) / 2);
          if (bc > 0) ctx.fillText((cd / bc).toFixed(3), (pts[2].x + pts[3].x) / 2 + 4, (pts[2].y + pts[3].y) / 2);
        }
        if (d.type === "headShoulders" && pts.length >= 5) {
          const n1 = pts[2];
          const n2 = pts[4];
          const end = this.extendRay(n1, n2, plotW);
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(n1.x, n1.y);
          ctx.lineTo(end.x, end.y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = style.color;
          ctx.font = "10px ui-sans-serif, system-ui";
          ctx.fillText("neckline", n2.x + 6, n2.y + 12);
        }
        break;
      }
      case "highlighter": {
        if (pts.length < 2) break;
        ctx.globalAlpha = Math.min(0.6, Math.max(0.15, style.fillOpacity));
        ctx.lineWidth = Math.max(6, style.lineWidth);
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        ctx.setLineDash([]);
        ctx.beginPath();
        pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.stroke();
        ctx.globalAlpha = 1;
        break;
      }
      case "note": {
        ctx.setLineDash([]);
        ctx.fillStyle = style.color;
        ctx.beginPath();
        ctx.arc(p0.x, p0.y, 4, 0, Math.PI * 2);
        ctx.fill();
        this.textBox(d.text || "Note", p0.x + 8, p0.y - 22, style);
        break;
      }
      case "callout": {
        if (pts.length < 2) break;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(pts[1].x, pts[1].y);
        ctx.stroke();
        ctx.fillStyle = style.color;
        ctx.beginPath();
        ctx.arc(p0.x, p0.y, 3, 0, Math.PI * 2);
        ctx.fill();
        this.textBox(d.text || "Callout", pts[1].x, pts[1].y - 10, style);
        break;
      }
      case "priceRange":
      case "dateRange": {
        if (pts.length < 2) break;
        const [a, b] = pts;
        const x = Math.min(a.x, b.x);
        const y = Math.min(a.y, b.y);
        const w = Math.abs(b.x - a.x);
        const h = Math.abs(b.y - a.y);
        ctx.fillStyle = hexWithAlpha(style.color, style.fillOpacity);
        ctx.fillRect(x, y, w, h);
        ctx.setLineDash([]);
        ctx.font = "11px ui-monospace, monospace";
        if (d.type === "priceRange") {
          const diff = d.points[1].price - d.points[0].price;
          const pct = d.points[0].price ? (diff / d.points[0].price) * 100 : 0;
          const pip = this.options.risk.pipSize;
          this.arrowLine({ x: x + w / 2, y: a.y }, { x: x + w / 2, y: b.y }, style);
          ctx.fillStyle = diff >= 0 ? this.theme.up : this.theme.down;
          const label = `${diff >= 0 ? "+" : ""}${this.formatPrice(diff)} (${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%)${pip ? ` ${(diff / pip).toFixed(1)} pips` : ""}`;
          ctx.fillText(label, x + w / 2 - ctx.measureText(label).width / 2, Math.max(a.y, b.y) + 14);
        } else {
          const bars = Math.round(this.indexForTime(d.points[1].time) - this.indexForTime(d.points[0].time));
          const ms = d.points[1].time - d.points[0].time;
          this.arrowLine({ x: a.x, y: y + h / 2 }, { x: b.x, y: y + h / 2 }, style);
          ctx.fillStyle = style.color;
          const label = `${bars} bars · ${formatDuration(ms)}`;
          ctx.fillText(label, x + w / 2 - ctx.measureText(label).width / 2, y + h + 14);
        }
        break;
      }
      case "barsPattern": {
        if (pts.length < 3) break;
        const range = this.barRange(d.points[0].time, d.points[1].time);
        if (!range) break;
        const shift = Math.round(this.indexForTime(d.points[2].time)) - range.from;
        const priceShift = d.points[2].price - this.bars[range.from].o;
        const bw = Math.max(1, this.view.barWidth * 0.6);
        ctx.globalAlpha = 0.6;
        ctx.setLineDash([]);
        ctx.lineWidth = 1;
        for (let i = range.from; i <= range.to; i++) {
          const bar = this.bars[i];
          const xc = this.xForIndex(i + shift);
          if (xc < -bw || xc > plotW + bw) continue;
          const yo = this.yForPrice(bar.o + priceShift);
          const yc = this.yForPrice(bar.c + priceShift);
          ctx.beginPath();
          ctx.moveTo(xc, this.yForPrice(bar.h + priceShift));
          ctx.lineTo(xc, this.yForPrice(bar.l + priceShift));
          ctx.stroke();
          ctx.strokeRect(xc - bw / 2, Math.min(yo, yc), bw, Math.max(1, Math.abs(yc - yo)));
        }
        ctx.globalAlpha = 1;
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(
          Math.min(pts[0].x, pts[1].x),
          this.mainPane().top + 2,
          Math.abs(pts[1].x - pts[0].x),
          this.mainPane().height - 4,
        );
        ctx.setLineDash([]);
        break;
      }
      case "longPosition":
      case "shortPosition": {
        if (d.points.length < 3) break;
        const [entry, stop, target] = pts;
        const right = Math.max(entry.x, target.x) + 120;
        const entryPrice = d.points[0].price;
        const stopPrice = d.points[1].price;
        const targetPrice = d.points[2].price;
        const isLong = d.type === "longPosition";
        const riskColor = this.theme.down;
        const rewardColor = this.theme.up;
        // risk zone
        ctx.fillStyle = hexWithAlpha(riskColor, 0.18);
        ctx.fillRect(entry.x, Math.min(entry.y, stop.y), right - entry.x, Math.abs(stop.y - entry.y));
        ctx.strokeStyle = riskColor;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(entry.x, stop.y);
        ctx.lineTo(right, stop.y);
        ctx.stroke();
        // reward zone
        ctx.fillStyle = hexWithAlpha(rewardColor, 0.18);
        ctx.fillRect(entry.x, Math.min(entry.y, target.y), right - entry.x, Math.abs(target.y - entry.y));
        ctx.strokeStyle = rewardColor;
        ctx.beginPath();
        ctx.moveTo(entry.x, target.y);
        ctx.lineTo(right, target.y);
        ctx.stroke();
        // entry
        ctx.strokeStyle = style.color;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        ctx.moveTo(entry.x, entry.y);
        ctx.lineTo(right, entry.y);
        ctx.stroke();
        ctx.setLineDash([]);

        const r = this.options.risk;
        const st = positionStats({
          entry: entryPrice,
          stop: stopPrice,
          target: targetPrice,
          accountBalance: r.accountBalance,
          riskPercent: r.riskPercent,
          contractSize: r.contractSize,
          pipSize: r.pipSize,
        });
        const ccy = r.quoteCurrency ?? r.accountCurrency;
        const wrongSide = isLong ? stopPrice >= entryPrice || targetPrice <= entryPrice : stopPrice <= entryPrice || targetPrice >= entryPrice;
        ctx.font = "10px ui-monospace, monospace";
        ctx.fillStyle = this.theme.down;
        ctx.fillText(
          `SL ${this.formatPrice(stopPrice)}${st.stopPips !== null ? ` (${st.stopPips.toFixed(1)} pips)` : ""}  −${st.loss.toFixed(2)} ${ccy}`,
          right + 6,
          stop.y,
        );
        ctx.fillStyle = this.theme.up;
        ctx.fillText(
          `TP ${this.formatPrice(targetPrice)}${st.targetPips !== null ? ` (${st.targetPips.toFixed(1)} pips)` : ""}  +${st.profit.toFixed(2)} ${ccy}`,
          right + 6,
          target.y,
        );
        ctx.fillStyle = style.textColor;
        ctx.fillText(`${isLong ? "LONG" : "SHORT"} ${this.formatPrice(entryPrice)}  R:R ${st.rr.toFixed(2)}`, right + 6, entry.y - 7);
        const size = st.lots !== null ? `${st.lots.toFixed(2)} lots (${Math.round(st.units).toLocaleString()} units)` : `${st.units.toFixed(4)} units`;
        ctx.fillText(`risk ${r.riskPercent}% = ${st.riskAmount.toFixed(2)}  size ${size}`, right + 6, entry.y + 7);
        if (wrongSide) {
          ctx.fillStyle = this.theme.down;
          ctx.fillText("check: stop/target on the wrong side of entry", right + 6, entry.y + 21);
        }
        if (ccy !== r.accountCurrency) {
          ctx.fillStyle = this.theme.textMuted;
          ctx.fillText(`P/L in ${ccy} (quote currency)`, right + 6, entry.y + (wrongSide ? 35 : 21));
        }
        break;
      }
      default:
        break;
    }

    if (selected || hovered) {
      ctx.setLineDash([]);
      ctx.strokeStyle = this.theme.selection;
      ctx.lineWidth = 1;
      ctx.globalAlpha = selected ? 1 : 0.6;
      for (const i of this.handleIndices(d)) {
        const p = pts[i];
        if (!p) continue;
        ctx.fillStyle = this.theme.background;
        ctx.beginPath();
        ctx.arc(p.x, p.y, selected ? 4.5 : 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  /** Points that can be dragged individually (freehand strokes only move as a whole). */
  private handleIndices(d: Drawing): number[] {
    if (d.type === "brush" || d.type === "highlighter") return [];
    return d.points.map((_, i) => i);
  }

  private tagRight(text: string, y: number, color: string): void {
    const ctx = this.ctx;
    const plotW = this.width - AXIS_W;
    ctx.save();
    ctx.setLineDash([]);
    ctx.font = "10px ui-monospace, monospace";
    const w = ctx.measureText(text).width + 10;
    ctx.fillStyle = color;
    ctx.fillRect(plotW - w, y - 8, w, 16);
    ctx.fillStyle = readableOn(color);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(text, plotW - w + 5, y);
    ctx.restore();
  }

  private renderDraft(): void {
    const ctx = this.ctx;
    const type = (this.draftType ?? this.tool) as Drawing["type"];
    // Live preview: the real object with the pointer as its next point, so the user sees the final shape.
    const points = this.draft.slice();
    if (this.hover && !this.isBrushing && pointsNeeded(type) !== 0) {
      points.push(this.snapPoint({ time: this.timeForIndex(this.indexForX(this.hover.x)), price: this.priceForY(this.hover.y) }));
    }
    if (points.length >= 2 || this.isBrushing) {
      const preview = this.buildDrawing(type, points);
      ctx.save();
      ctx.globalAlpha = 0.85;
      this.renderDrawing(preview, false);
      ctx.restore();
    }
    ctx.save();
    this.applyStroke({ color: this.theme.selection, lineWidth: 1.2, lineStyle: "dashed", fillOpacity: 0.1, textColor: this.theme.text, fontSize: 12 });
    const pts = this.drawingCoords(points);
    if (pointsNeeded(type) !== 2 && pts.length >= 2 && !this.isBrushing) {
      ctx.beginPath();
      pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
    }
    ctx.setLineDash([]);
    for (const p of this.drawingCoords(this.draft)) {
      ctx.fillStyle = this.theme.selection;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * Hit geometry of a drawing, built with the same maths as renderDrawing (extended rays, fib levels, fans …),
   * so every visible part of an object is selectable and nothing invisible is.
   */
  private hitGeometry(d: Drawing, pts: Array<{ x: number; y: number }>): HitGeometry {
    const g: HitGeometry = { segs: [], rects: [], polys: [], circles: [], ellipses: [], rings: [] };
    const plotW = this.width - AXIS_W;
    const main = this.mainPane();
    const seg = (a: { x: number; y: number }, b: { x: number; y: number }) => g.segs.push([a.x, a.y, b.x, b.y]);
    const polyline = (list: Array<{ x: number; y: number }>) => {
      for (let i = 1; i < list.length; i++) seg(list[i - 1], list[i]);
    };
    const rect2 = (a: { x: number; y: number }, b: { x: number; y: number }) => g.rects.push([Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)]);
    const [a, b, c] = pts;
    const ctx = this.ctx;
    switch (d.type) {
      case "horizontal":
        seg({ x: 0, y: a.y }, { x: plotW, y: a.y });
        break;
      case "priceLabel": {
        ctx.save();
        ctx.font = "10px ui-monospace, monospace";
        const w = ctx.measureText(d.text || this.formatPrice(d.points[0].price)).width + 10;
        ctx.restore();
        g.rects.push([plotW - w, a.y - 8, plotW, a.y + 8]);
        break;
      }
      case "vertical":
        seg({ x: a.x, y: main.top }, { x: a.x, y: main.top + main.height });
        break;
      case "trendline":
      case "arrow":
        if (b) seg(a, b);
        break;
      case "ray":
        if (b) seg(a, this.extendRay(a, b, plotW));
        break;
      case "extended":
        if (b) seg(this.extendRay(b, a, plotW), this.extendRay(a, b, plotW));
        break;
      case "hray":
        seg(a, { x: Math.max(a.x, plotW), y: a.y });
        break;
      case "hsegment":
        if (b) seg(a, { x: b.x, y: a.y });
        break;
      case "vsegment":
        if (b) seg(a, { x: a.x, y: b.y });
        break;
      case "rectangle":
      case "measure":
      case "priceRange":
      case "dateRange":
      case "gannBox":
      case "gannSquare":
        if (b) rect2(a, b);
        break;
      case "ellipse":
        if (b) g.ellipses.push([(a.x + b.x) / 2, (a.y + b.y) / 2, Math.max(1, Math.abs(b.x - a.x) / 2), Math.max(1, Math.abs(b.y - a.y) / 2)]);
        break;
      case "circle":
        if (b) g.circles.push([a.x, a.y, Math.hypot(b.x - a.x, b.y - a.y)]);
        break;
      case "triangle":
      case "polygon":
        if (pts.length >= 3) g.polys.push(pts);
        polyline([...pts, pts[0]]);
        break;
      case "polyline":
      case "path":
      case "brush":
      case "highlighter":
      case "elliottImpulse":
      case "elliottCorrection":
      case "abcd":
        polyline(pts);
        break;
      case "headShoulders":
        polyline(pts);
        if (pts.length >= 5) seg(pts[2], this.extendRay(pts[2], pts[4], plotW));
        break;
      case "arc":
        if (pts.length >= 3) {
          const cp = { x: 2 * b.x - (a.x + c.x) / 2, y: 2 * b.y - (a.y + c.y) / 2 };
          const samples: Array<{ x: number; y: number }> = [];
          for (let i = 0; i <= 24; i++) {
            const t = i / 24;
            samples.push({ x: (1 - t) ** 2 * a.x + 2 * (1 - t) * t * cp.x + t * t * c.x, y: (1 - t) ** 2 * a.y + 2 * (1 - t) * t * cp.y + t * t * c.y });
          }
          polyline(samples);
        }
        break;
      case "text": {
        ctx.save();
        ctx.font = `${d.style.fontSize}px ui-sans-serif, system-ui`;
        const w = ctx.measureText(d.text || "").width + 8;
        ctx.restore();
        g.rects.push([a.x - 3, a.y - 9, a.x - 3 + Math.max(16, w), a.y + 9]);
        break;
      }
      case "note": {
        ctx.save();
        ctx.font = `${d.style.fontSize}px ui-sans-serif, system-ui`;
        const w = ctx.measureText(d.text || "Note").width + 12;
        ctx.restore();
        g.rects.push([a.x - 6, a.y - 22 - (d.style.fontSize + 10) / 2, a.x + 8 + w, a.y + 6]);
        break;
      }
      case "callout": {
        if (!b) break;
        seg(a, b);
        ctx.save();
        ctx.font = `${d.style.fontSize}px ui-sans-serif, system-ui`;
        const w = ctx.measureText(d.text || "Callout").width + 12;
        ctx.restore();
        const h = d.style.fontSize + 10;
        g.rects.push([b.x, b.y - 10 - h / 2, b.x + w, b.y - 10 + h / 2]);
        break;
      }
      case "channel": {
        if (pts.length < 3) break;
        const width = c.y - a.y;
        const a2 = { x: a.x, y: a.y + width };
        const b2 = { x: b.x, y: b.y + width };
        seg(a, b);
        seg(a2, b2);
        g.polys.push([a, b, b2, a2]);
        break;
      }
      case "pitchfork": {
        if (pts.length < 3) break;
        const m = { x: (b.x + c.x) / 2, y: (b.y + c.y) / 2 };
        const dir = { x: m.x - a.x, y: m.y - a.y };
        const along = (p: { x: number; y: number }) => this.extendRay(p, { x: p.x + dir.x, y: p.y + dir.y }, plotW);
        seg(a, along(m));
        seg(b, along(b));
        seg(c, along(c));
        seg(b, c);
        break;
      }
      case "fibRetracement":
      case "fibExtensionLevels": {
        if (!b) break;
        const ratios = d.fibRatios ?? (d.type === "fibExtensionLevels" ? FIB_EXTENSION_RATIOS : [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]);
        const x1 = Math.min(a.x, b.x);
        for (const r of ratios) {
          const y = this.yForPrice(d.points[0].price + (d.points[1].price - d.points[0].price) * r);
          seg({ x: x1, y }, { x: plotW, y });
        }
        seg(a, b);
        break;
      }
      case "fibExtension": {
        if (pts.length < 3) break;
        const [pa, pb, pc] = d.points;
        for (const r of d.fibRatios ?? [0, 0.618, 1, 1.272, 1.618, 2, 2.618]) {
          const y = this.yForPrice(pc.price + (pb.price - pa.price) * r);
          seg({ x: c.x, y }, { x: plotW, y });
        }
        polyline(pts);
        break;
      }
      case "fibFan": {
        if (!b) break;
        for (const r of d.fibRatios ?? [0.236, 0.382, 0.5, 0.618, 0.786, 1]) {
          const ty = b.y + (a.y - b.y) * (1 - r);
          seg(a, this.extendRay(a, { x: b.x, y: ty }, plotW));
        }
        seg(a, b);
        break;
      }
      case "fibArcs": {
        if (!b) break;
        const radius = Math.hypot(b.x - a.x, b.y - a.y);
        const upward = b.y > a.y;
        for (const r of d.fibRatios ?? [0.382, 0.5, 0.618, 1]) g.rings.push([b.x, b.y, radius * r, upward ? -1 : 1]);
        seg(a, b);
        break;
      }
      case "fibTimeZones": {
        if (!b) break;
        const i0 = this.indexForTime(d.points[0].time);
        const unit = this.indexForTime(d.points[1].time) - i0;
        if (Math.abs(unit) < 0.5) break;
        for (const n of FIB_TIME_SEQUENCE) {
          const x = this.xForIndex(i0 + n * unit);
          if (x < -2 || x > plotW + 2) continue;
          seg({ x, y: main.top }, { x, y: main.top + main.height });
        }
        break;
      }
      case "fibChannel": {
        if (pts.length < 3) break;
        const w = c.y - (a.y + ((b.y - a.y) * (c.x - a.x)) / ((b.x - a.x) || 1));
        for (const r of d.fibRatios ?? [0, 0.382, 0.618, 1, 1.618]) {
          const s0 = { x: a.x, y: a.y + w * r };
          const s1 = { x: b.x, y: b.y + w * r };
          seg(s0, this.extendRay(s0, s1, plotW));
        }
        break;
      }
      case "gannFan": {
        if (!b) break;
        const dx = b.x - a.x || 1;
        const dy = b.y - a.y;
        for (const [ratio] of GANN_FAN_RATIOS) seg(a, this.extendRay(a, { x: a.x + dx, y: a.y + dy * ratio }, plotW));
        break;
      }
      case "priceChannel":
      case "regression": {
        if (!b) break;
        const range = this.barRange(d.points[0].time, d.points[1].time);
        if (!range) break;
        if (d.type === "priceChannel") {
          let hi = -Infinity;
          let lo = Infinity;
          for (let i = range.from; i <= range.to; i++) {
            hi = Math.max(hi, this.bars[i].h);
            lo = Math.min(lo, this.bars[i].l);
          }
          g.rects.push([this.xForIndex(range.from), this.yForPrice(hi), this.xForIndex(range.to), this.yForPrice(lo)]);
        } else {
          const closes = this.bars.slice(range.from, range.to + 1).map((bar) => bar.c);
          const fit = linearRegression(closes);
          if (!fit) break;
          const n = closes.length - 1;
          const x0 = this.xForIndex(range.from);
          const x1 = this.xForIndex(range.to);
          for (const k of [-2, 0, 2]) seg({ x: x0, y: this.yForPrice(fit.intercept + k * fit.sigma) }, { x: x1, y: this.yForPrice(fit.intercept + fit.slope * n + k * fit.sigma) });
          g.polys.push([
            { x: x0, y: this.yForPrice(fit.intercept + 2 * fit.sigma) },
            { x: x1, y: this.yForPrice(fit.intercept + fit.slope * n + 2 * fit.sigma) },
            { x: x1, y: this.yForPrice(fit.intercept + fit.slope * n - 2 * fit.sigma) },
            { x: x0, y: this.yForPrice(fit.intercept - 2 * fit.sigma) },
          ]);
        }
        break;
      }
      case "barsPattern": {
        if (pts.length < 3) break;
        g.rects.push([Math.min(a.x, b.x), main.top + 2, Math.max(a.x, b.x), main.top + main.height - 2]);
        const range = this.barRange(d.points[0].time, d.points[1].time);
        if (range) {
          const shift = Math.round(this.indexForTime(d.points[2].time)) - range.from;
          const priceShift = d.points[2].price - this.bars[range.from].o;
          let hi = -Infinity;
          let lo = Infinity;
          for (let i = range.from; i <= range.to; i++) {
            hi = Math.max(hi, this.bars[i].h);
            lo = Math.min(lo, this.bars[i].l);
          }
          g.rects.push([this.xForIndex(range.from + shift), this.yForPrice(hi + priceShift), this.xForIndex(range.to + shift), this.yForPrice(lo + priceShift)]);
        }
        break;
      }
      case "longPosition":
      case "shortPosition": {
        if (pts.length < 3) break;
        const right = Math.max(a.x, c.x) + 120;
        g.rects.push([a.x, Math.min(a.y, b.y, c.y), right, Math.max(a.y, b.y, c.y)]);
        break;
      }
      default:
        if (pts.length >= 2) polyline(pts);
        break;
    }
    return g;
  }

  private hitTest(x: number, y: number): { drawing: Drawing; pointIndex: number | null } | null {
    if (!this.options.drawingsVisible) return null;
    for (let i = this.drawings.length - 1; i >= 0; i--) {
      const d = this.drawings[i];
      if (d.hidden) continue;
      const pts = this.drawingCoords(d.points);
      if (!pts.length) continue;
      // Anchor handles first (resizing), then the body (moving).
      for (const p of this.handleIndices(d)) {
        if (pts[p] && Math.hypot(pts[p].x - x, pts[p].y - y) <= 7) return { drawing: d, pointIndex: p };
      }
      const tol = 5 + Math.min(10, (d.style.lineWidth ?? 1) / 2);
      const g = this.hitGeometry(d, pts);
      let hit = false;
      for (const [x1, y1, x2, y2] of g.segs) {
        if (distToSegment(x, y, x1, y1, x2, y2) <= tol) {
          hit = true;
          break;
        }
      }
      if (!hit) hit = g.rects.some(([x1, y1, x2, y2]) => pointInRect(x, y, x1, y1, x2, y2, 4));
      if (!hit) hit = g.polys.some((poly) => pointInPolygon(x, y, poly));
      if (!hit) hit = g.circles.some(([cx, cy, r]) => Math.hypot(x - cx, y - cy) <= r + tol);
      if (!hit) hit = g.ellipses.some(([cx, cy, rx, ry]) => ((x - cx) / (rx + tol)) ** 2 + ((y - cy) / (ry + tol)) ** 2 <= 1);
      if (!hit) {
        hit = g.rings.some(([cx, cy, r, side]) => Math.abs(Math.hypot(x - cx, y - cy) - r) <= tol && (side < 0 ? y <= cy + tol : y >= cy - tol));
      }
      if (hit) return { drawing: d, pointIndex: null };
    }
    return null;
  }

  // ── Drawing helpers ───────────────────────────────────────────────────────
  /** Far point of the ray a→b (well beyond the canvas in that direction); the canvas clip trims it. */
  private extendRay(a: { x: number; y: number }, b: { x: number; y: number }, plotW: number): { x: number; y: number } {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return { ...b };
    const reach = (plotW + AXIS_W + this.height) * 3;
    const t = Math.max(1, reach / len);
    return { x: a.x + dx * t, y: a.y + dy * t };
  }

  private barRange(t0: number, t1: number): { from: number; to: number } | null {
    if (!this.bars.length) return null;
    const a = Math.round(this.indexForTime(Math.min(t0, t1)));
    const b = Math.round(this.indexForTime(Math.max(t0, t1)));
    const from = Math.max(0, a);
    const to = Math.min(this.bars.length - 1, b);
    return to >= from ? { from, to } : null;
  }

  private fibLevel(x1: number, x2: number, y: number, ratio: number, price: number, color: string): void {
    const ctx = this.ctx;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(x1, y);
    ctx.lineTo(x2, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = color;
    ctx.font = "10px ui-monospace, monospace";
    ctx.fillText(`${(ratio * 100).toFixed(1)}%  ${this.formatPrice(price)}`, x1 + 4, y - 7);
  }

  private backbone(points: Array<{ x: number; y: number }>): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.setLineDash([]);
    ctx.beginPath();
    points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
    ctx.restore();
  }

  private arrowHead(a: { x: number; y: number }, b: { x: number; y: number }, style: Drawing["style"]): void {
    const ctx = this.ctx;
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const size = 8 + style.lineWidth * 2;
    ctx.save();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(b.x - size * Math.cos(angle - Math.PI / 7), b.y - size * Math.sin(angle - Math.PI / 7));
    ctx.lineTo(b.x - size * Math.cos(angle + Math.PI / 7), b.y - size * Math.sin(angle + Math.PI / 7));
    ctx.closePath();
    ctx.fillStyle = style.color;
    ctx.fill();
    ctx.restore();
  }

  private arrowLine(a: { x: number; y: number }, b: { x: number; y: number }, style: Drawing["style"]): void {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    this.arrowHead(a, b, style);
  }

  private badge(label: string, x: number, y: number, color: string): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.setLineDash([]);
    ctx.font = "bold 10px ui-sans-serif, system-ui";
    const w = Math.max(16, ctx.measureText(label).width + 8);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect?.(x - w / 2, y - 8, w, 16, 8);
    if (!ctx.roundRect) ctx.rect(x - w / 2, y - 8, w, 16);
    ctx.fill();
    ctx.fillStyle = readableOn(color);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, x, y + 0.5);
    ctx.restore();
  }

  private textBox(text: string, x: number, y: number, style: Drawing["style"]): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.setLineDash([]);
    ctx.font = `${style.fontSize}px ui-sans-serif, system-ui`;
    const w = ctx.measureText(text).width + 12;
    const h = style.fontSize + 10;
    ctx.fillStyle = this.theme.background;
    ctx.globalAlpha = 0.92;
    ctx.fillRect(x, y - h / 2, w, h);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = style.color;
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y - h / 2, w, h);
    ctx.fillStyle = style.textColor;
    ctx.textBaseline = "middle";
    ctx.fillText(text, x + 6, y);
    ctx.restore();
  }

  // ── Interaction ───────────────────────────────────────────────────────────
  private isDrawingTool(): boolean {
    return this.tool !== "cursor" && this.tool !== "crosshair";
  }

  private draftProgress(): DraftProgress | null {
    if (!this.isDrawingTool()) return null;
    return { tool: this.tool, placed: this.draft.length, needed: pointsNeeded(this.tool) };
  }

  /** Back to the cursor after a finished or cancelled drawing (unless the user chose "keep drawing mode"). */
  private finishTool(cancelled: boolean): void {
    // Auto-follow was paused while points were being placed; resume it if the latest bar is still on screen.
    if (!this.autoFollow && this.lastBarVisible()) {
      this.autoFollow = true;
      this.emitRealtime();
    }
    if (!cancelled && this.options.drawingMode === "stay") {
      this.callbacks.onDraftChange?.(this.draftProgress());
      return;
    }
    if (this.tool === "cursor") {
      this.callbacks.onDraftChange?.(null);
      return;
    }
    this.tool = "cursor";
    this.callbacks.onDraftChange?.(null);
    this.callbacks.onToolChange?.("cursor");
    this.updateCursor();
  }

  private cancelLongPress(): void {
    if (this.longPress) clearTimeout(this.longPress.timer);
    this.longPress = null;
  }

  private startLongPress(clientX: number, clientY: number): void {
    this.cancelLongPress();
    const timer = setTimeout(() => {
      this.longPress = null;
      if (this.pointers.size !== 1) return;
      // A long press replaces the pan/drag that started with this touch.
      if (this.dragging && (this.dragging.mode === "object" || this.dragging.mode === "point") && this.dragging.original) {
        const original = this.dragging.original;
        this.drawings = this.drawings.map((d) => (d.id === original.id ? original : d));
      }
      this.dragging = null;
      this.lastLongPressMenuAt = Date.now();
      this.longPressOpen = true;
      this.emitContextMenu(clientX, clientY);
    }, LONG_PRESS_MS);
    this.longPress = { timer, x: clientX, y: clientY };
  }

  private emitContextMenu(clientX: number, clientY: number): void {
    if (!this.callbacks.onContextMenu) return;
    this.layoutPanes();
    const { x, y } = this.localPoint({ clientX, clientY });
    const region = this.regionAt(x, y);
    const plotW = this.width - AXIS_W;
    let drawingId: string | null = null;
    if (region.kind === "plot" && region.paneIndex === 0) {
      const hit = this.hitTest(x, y);
      if (hit) {
        drawingId = hit.drawing.id;
        this.selectedId = drawingId;
        this.callbacks.onSelectionChange?.(drawingId);
        this.requestRender();
      }
    }
    const paneIndex = region.kind === "plot" || region.kind === "priceAxis" ? region.paneIndex : null;
    this.callbacks.onContextMenu({
      clientX,
      clientY,
      price: paneIndex === 0 ? this.yToValue(y, this.panes[0]) : null,
      time: x < plotW && this.bars.length ? this.timeForIndex(this.indexForX(x)) : null,
      paneId: paneIndex !== null ? this.panes[paneIndex]?.id ?? null : null,
      drawingId,
      region: region.kind === "priceAxis" ? "priceAxis" : region.kind === "timeAxis" ? "timeAxis" : region.kind === "corner" ? "corner" : "plot",
    });
  }

  private handleContextMenu(e: MouseEvent): void {
    e.preventDefault();
    // Right-click while drawing cancels the unfinished object (never leaves a partial drawing behind).
    if (this.isDrawingTool() || this.draft.length) {
      this.draft = [];
      this.draftType = null;
      this.draftPress = null;
      this.isBrushing = false;
      this.finishTool(true);
      this.requestRender();
      return;
    }
    // Touch devices fire contextmenu on long-press as well; the long-press timer already opened the menu.
    if (Date.now() - this.lastLongPressMenuAt < 1500) return;
    this.emitContextMenu(e.clientX, e.clientY);
  }

  private handlePointerDown(e: PointerEvent): void {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    this.longPressOpen = false;
    this.canvas.focus({ preventScroll: true });
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already released */
    }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      this.cancelLongPress();
      const [a, b] = [...this.pointers.values()];
      const rect = this.canvas.getBoundingClientRect();
      const midX = (a.x + b.x) / 2 - rect.left;
      this.pinchStart = {
        distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
        barWidth: this.view.barWidth,
        midX,
        anchorIndex: this.indexForX(midX),
      };
      // A second finger turns any single-finger gesture into a pinch: undo a drag that already started.
      if (this.dragging?.original && (this.dragging.mode === "object" || this.dragging.mode === "point")) {
        const original = this.dragging.original;
        this.drawings = this.drawings.map((d) => (d.id === original.id ? original : d));
      }
      if (this.isBrushing) {
        this.isBrushing = false;
        this.draft = [];
        this.draftType = null;
      }
      this.dragging = null;
      return;
    }
    if (this.pointers.size > 2) return;
    this.layoutPanes();
    const { x, y, price, time } = this.pointFromEvent(e);
    const region = this.regionAt(x, y);
    const base = { startX: x, startY: y, startOffset: this.view.offset, startBarWidth: this.view.barWidth, moved: false };

    if (region.kind === "separator") {
      this.dragging = { ...base, mode: "separator", separatorIndex: region.index, startHeights: this.panes.map((_, i) => this.paneOuter(i).bottom - this.paneOuter(i).top) };
      this.updateCursor();
      return;
    }
    if (region.kind === "priceAxis") {
      const pane = this.panes[region.paneIndex];
      this.dragging = { ...base, mode: "priceAxis", paneId: pane.id, startScale: { min: pane.min, max: pane.max } };
      this.updateCursor();
      return;
    }
    if (region.kind === "timeAxis") {
      this.dragging = { ...base, mode: "timeAxis" };
      this.updateCursor();
      return;
    }
    if (region.kind === "corner") {
      // The "A" box toggles auto-scale of the price pane (TradingView-style).
      if (this.priceScales.has("main")) this.priceScales.delete("main");
      else {
        const main = this.mainPane();
        this.priceScales.set("main", { auto: false, min: main.min, max: main.max });
      }
      this.requestRender();
      this.viewChanged();
      return;
    }
    if (region.kind !== "plot") return;

    if (this.isDrawingTool()) {
      if (region.paneIndex !== 0) return; // objects live on the price pane
      this.autoFollow = false;
      this.emitRealtime();
      if (this.isDragTool(this.tool)) {
        this.isBrushing = true;
        this.draftType = this.tool;
        this.draft = [{ time: this.timeAtIndex(this.indexForX(x)), price }];
        this.callbacks.onDraftChange?.(this.draftProgress());
        return;
      }
      const point = this.snapPoint({ time, price });
      const needed = pointsNeeded(this.tool);
      // Polygon closes when clicking back on its first vertex.
      if (needed === VARIABLE_POINTS && this.tool === "polygon" && this.draft.length >= 3) {
        const first = this.drawingCoords([this.draft[0]])[0];
        if (Math.hypot(first.x - x, first.y - y) <= 8) {
          this.commitDraft();
          return;
        }
      }
      this.draft.push(point);
      this.draftType = this.tool;
      if (this.draft.length === 1 && needed === 2) this.draftPress = { x, y };
      if (needed !== VARIABLE_POINTS && this.draft.length >= needed) {
        this.commitDraft();
        return;
      }
      this.callbacks.onDraftChange?.(this.draftProgress());
      this.requestRender();
      return;
    }

    const hit = region.paneIndex === 0 ? this.hitTest(x, y) : null;
    if (hit) {
      this.selectedId = hit.drawing.id;
      this.callbacks.onSelectionChange?.(hit.drawing.id);
      const movable = !hit.drawing.locked && !this.options.drawingsLocked;
      this.dragging = movable
        ? {
            ...base,
            mode: hit.pointIndex !== null ? "point" : "object",
            pointIndex: hit.pointIndex ?? undefined,
            original: { ...hit.drawing, points: hit.drawing.points.map((p) => ({ ...p })) },
          }
        : { ...base, mode: "pan", paneId: this.panes[region.paneIndex]?.id, startScale: this.scaleSnapshot(region.paneIndex) };
    } else {
      if (this.selectedId) {
        this.selectedId = null;
        this.callbacks.onSelectionChange?.(null);
      }
      this.dragging = { ...base, mode: "pan", paneId: this.panes[region.paneIndex]?.id, startScale: this.scaleSnapshot(region.paneIndex) };
    }
    if (e.pointerType === "touch") this.startLongPress(e.clientX, e.clientY);
    this.updateCursor();
    this.requestRender();
  }

  private scaleSnapshot(paneIndex: number): { min: number; max: number } | undefined {
    const pane = this.panes[paneIndex];
    return pane && this.priceScales.has(pane.id) ? { min: pane.min, max: pane.max } : undefined;
  }

  private handlePointerMove(e: PointerEvent): void {
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2 && this.pinchStart) {
      const [a, b] = [...this.pointers.values()];
      const rect = this.canvas.getBoundingClientRect();
      const distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      const midX = (a.x + b.x) / 2 - rect.left;
      const plotW = this.width - AXIS_W;
      // Fingers apart → wider bars (zoom in). The bar under the midpoint follows the fingers (pinch + pan).
      const next = clamp(this.pinchStart.barWidth * (distance / this.pinchStart.distance), MIN_BAR_W, MAX_BAR_W);
      this.view.barWidth = next;
      this.view.offset = this.pinchStart.anchorIndex + (plotW - midX - next / 2) / next;
      this.clampOffset();
      this.autoFollow = this.lastBarVisible();
      this.hover = null;
      this.requestRender();
      this.viewChanged();
      return;
    }

    if (!this.panes.length) this.layoutPanes();
    const { x, y, price } = this.pointFromEvent(e);
    if (this.longPress && Math.hypot(e.clientX - this.longPress.x, e.clientY - this.longPress.y) > 8) this.cancelLongPress();
    const plotW = this.width - AXIS_W;
    const inside = x >= 0 && x <= plotW && y >= 0 && y <= this.height - TIME_H;

    if (this.dragging) {
      const drag = this.dragging;
      const dx = x - drag.startX;
      const dy = y - drag.startY;
      if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true;
      switch (drag.mode) {
        case "pan": {
          this.view.offset = drag.startOffset - dx / this.view.barWidth;
          this.clampOffset();
          // Vertical pan only when the user already took manual control of that pane's scale.
          const pane = this.panes.find((p) => p.id === drag.paneId);
          if (pane && drag.startScale && this.priceScales.has(pane.id)) {
            this.shiftScale(pane, drag.startScale, dy);
          }
          this.autoFollow = this.lastBarVisible();
          this.viewChanged();
          break;
        }
        case "priceAxis": {
          const pane = this.panes.find((p) => p.id === drag.paneId);
          if (pane && drag.startScale) {
            // Drag down expands the range (zoom out), drag up compresses it (zoom in), around the centre.
            const factor = Math.exp(dy * 0.006);
            const center = this.usesLog(pane) && drag.startScale.min > 0
              ? Math.sqrt(drag.startScale.min * drag.startScale.max)
              : (drag.startScale.min + drag.startScale.max) / 2;
            this.scalePane(pane, factor, center, drag.startScale);
            this.viewChanged();
          }
          break;
        }
        case "timeAxis": {
          // Drag left stretches the bars (zoom in), drag right compresses them; the right edge stays fixed.
          const next = clamp(drag.startBarWidth * Math.exp(-dx / 160), MIN_BAR_W, MAX_BAR_W);
          this.view.barWidth = next;
          this.view.offset = drag.startOffset;
          this.clampOffset();
          this.autoFollow = this.lastBarVisible();
          this.viewChanged();
          break;
        }
        case "separator": {
          this.dragSeparator(drag, dy);
          break;
        }
        case "point":
        case "object": {
          if (!drag.original || !drag.moved) break;
          const original = drag.original;
          const dxBars = Math.round(dx / this.view.barWidth);
          const newPoints = original.points.map((p) => ({ ...p }));
          if (drag.mode === "point" && drag.pointIndex !== undefined) {
            const idx = drag.pointIndex;
            newPoints[idx] = this.snapPoint({
              time: this.timeForIndex(this.indexForTime(original.points[idx].time) + dxBars),
              price: this.priceForY(this.yForPrice(original.points[idx].price) + dy),
            });
          } else {
            for (let i = 0; i < newPoints.length; i++) {
              const p = original.points[i];
              newPoints[i] = {
                time: this.timeAtIndex(this.indexForTime(p.time) + dxBars),
                price: this.priceForY(this.yForPrice(p.price) + dy),
              };
            }
          }
          const updated = this.drawings.map((d) => (d.id === original.id ? { ...d, points: newPoints } : d));
          this.drawings = updated;
          this.callbacks.onDrawingsChange?.(updated, false);
          break;
        }
      }
      if (inside) this.hover = { x, y, index: Math.round(this.indexForX(x)) };
      this.updateCursor();
      this.requestRender();
      return;
    }

    if (this.isBrushing && this.isDragTool(this.draftType)) {
      const last = this.draft[this.draft.length - 1];
      const lp = last ? this.drawingCoords([last])[0] : null;
      if (!lp || Math.hypot(lp.x - x, lp.y - y) >= 2) this.draft.push({ time: this.timeAtIndex(this.indexForX(x)), price: this.priceForY(y) });
      this.hover = { x, y, index: Math.round(this.indexForX(x)) };
      this.requestRender();
      return;
    }

    const region = this.regionAt(x, y);
    let over: "body" | "handle" | null = null;
    let hoverId: string | null = null;
    if (!this.isDrawingTool() && region.kind === "plot" && region.paneIndex === 0) {
      const hit = this.hitTest(x, y);
      if (hit) {
        over = hit.pointIndex !== null ? "handle" : "body";
        hoverId = hit.drawing.id;
      }
    }
    if (hoverId !== this.hoverDrawingId) this.hoverDrawingId = hoverId;
    const axisHover = region.kind === "priceAxis" ? region.paneIndex : region.kind === "timeAxis" ? -1 : null;
    if (axisHover !== this.axisHover) {
      this.axisHover = axisHover;
      this.requestRender();
    }
    this.updateCursor(region, over);

    if (inside) {
      const index = Math.max(0, Math.min(this.bars.length - 1, Math.round(this.indexForX(x))));
      this.hover = { x, y, index };
      const candle = this.bars[index];
      if (candle) {
        this.callbacks.onHover?.({ index, candle, price, x, y, paneId: (this.panes[this.paneIndexAt(y)] ?? this.mainPane()).id });
      }
      this.requestRender();
    } else if (this.hover) {
      this.hover = null;
      this.callbacks.onHover?.(null);
      this.requestRender();
    } else if (region.kind === "priceAxis" || region.kind === "timeAxis") {
      this.requestRender();
    }
  }

  private handlePointerLeave(e: PointerEvent): void {
    if (this.dragging || this.pointers.has(e.pointerId)) return;
    this.hoverDrawingId = null;
    this.axisHover = null;
    if (this.hover) {
      this.hover = null;
      this.callbacks.onHover?.(null);
    }
    this.requestRender();
  }

  /** Moves a manual price range by a pixel delta (vertical panning). */
  private shiftScale(pane: PaneRect, start: { min: number; max: number }, dy: number): void {
    const log = this.usesLog(pane) && start.min > 0;
    if (log) {
      const lmin = Math.log(start.min);
      const lmax = Math.log(start.max);
      const d = ((lmax - lmin) * dy) / pane.height;
      this.priceScales.set(pane.id, { auto: false, min: Math.exp(lmin + d), max: Math.exp(lmax + d) });
    } else {
      const d = ((start.max - start.min) * dy) / pane.height;
      this.priceScales.set(pane.id, { auto: false, min: start.min + d, max: start.max + d });
    }
  }

  private dragSeparator(drag: DragState, dy: number): void {
    const i = drag.separatorIndex ?? 1;
    const heights = (drag.startHeights ?? []).slice();
    if (heights.length < 2 || i < 1 || i >= heights.length) return;
    const minAbove = i - 1 === 0 ? Math.min(MIN_MAIN_H, (this.height - TIME_H) * 0.5) : MIN_SUB_H;
    const pair = heights[i - 1] + heights[i];
    const above = clamp(heights[i - 1] + dy, minAbove, pair - MIN_SUB_H);
    heights[i - 1] = above;
    heights[i] = pair - above;
    const total = heights.reduce((a, b) => a + b, 0) || 1;
    const weights = { ...(this.options.paneWeights ?? {}) };
    this.panes.forEach((p, k) => {
      weights[this.paneKinds[k] ?? p.id] = heights[k] / total;
    });
    this.options = { ...this.options, paneWeights: weights };
  }

  private handlePointerUp(e: PointerEvent): void {
    this.pointers.delete(e.pointerId);
    this.cancelLongPress();
    if (this.pointers.size < 2 && this.pinchStart) {
      this.pinchStart = null;
      // Remaining finger continues as a fresh gesture only after it is lifted.
      this.dragging = null;
      return;
    }
    if (this.isBrushing && this.isDragTool(this.draftType)) {
      this.isBrushing = false;
      if (this.draft.length >= 2) this.commitDraft();
      else this.cancelDraft();
      return;
    }
    if (this.draftPress && this.draft.length === 1 && this.isDrawingTool() && pointsNeeded(this.tool) === 2) {
      // Press-drag-release creates a two-point object in one gesture.
      const { x, y, price, time } = this.pointFromEvent(e);
      if (Math.hypot(x - this.draftPress.x, y - this.draftPress.y) >= 8) {
        this.draftPress = null;
        this.draft.push(this.snapPoint({ time, price }));
        this.commitDraft();
        return;
      }
    }
    this.draftPress = null;
    const drag = this.dragging;
    this.dragging = null;
    if (drag) {
      if ((drag.mode === "object" || drag.mode === "point") && drag.moved) {
        this.callbacks.onDrawingsChange?.(this.drawings, true);
      } else if (drag.mode === "separator" && drag.moved) {
        this.callbacks.onPaneWeightsChange?.({ ...this.options.paneWeights });
      } else if (drag.mode === "pan" && !drag.moved && e.pointerType !== "mouse") {
        // tap: nothing else to do
      }
    }
    this.updateCursor();
    this.requestRender();
  }

  private handleDoubleClick(e: MouseEvent): void {
    this.layoutPanes();
    const { x, y } = this.localPoint(e);
    const region = this.regionAt(x, y);
    if (this.draftType && pointsNeeded(this.draftType) === VARIABLE_POINTS) {
      this.finishVariableDraft();
      return;
    }
    if (region.kind === "priceAxis") {
      this.autoScale(this.panes[region.paneIndex]?.id);
      return;
    }
    if (region.kind === "timeAxis") {
      const keepScales = new Map(this.priceScales);
      this.resetView(false);
      this.priceScales = keepScales;
      this.viewChanged();
      return;
    }
    if (region.kind === "separator") {
      this.options = { ...this.options, paneWeights: {} };
      this.callbacks.onPaneWeightsChange?.({});
      this.requestRender();
      return;
    }
    if (region.kind === "plot" && region.paneIndex === 0 && !this.isDrawingTool()) {
      const hit = this.hitTest(x, y);
      if (hit && ["text", "note", "callout", "priceLabel"].includes(hit.drawing.type)) this.callbacks.onRequestText?.(hit.drawing);
    }
  }

  /** Commits an open-ended draft (polygon / polyline / path) after removing double-click duplicates. */
  private finishVariableDraft(): void {
    const pts = this.draft.filter((p, i, arr) => {
      if (i === 0) return true;
      const a = this.drawingCoords([arr[i - 1]])[0];
      const b = this.drawingCoords([p])[0];
      return Math.hypot(a.x - b.x, a.y - b.y) > 3;
    });
    const min = this.draftType === "polygon" ? 3 : 2;
    if (pts.length < min) return;
    this.draft = pts;
    this.commitDraft();
  }

  private handleWheel(e: WheelEvent): void {
    // Only the chart consumes the wheel: page scroll/zoom stay normal everywhere else.
    e.preventDefault();
    if (!this.bars.length) return;
    this.layoutPanes();
    const { x, y } = this.localPoint(e);
    const region = this.regionAt(x, y);
    const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? this.height : 1;
    const dy = e.deltaY * unit;
    const dx = e.deltaX * unit;

    if (region.kind === "priceAxis") {
      // Wheel over the price scale: vertical zoom of that pane around the price under the pointer.
      const pane = this.panes[region.paneIndex];
      if (!pane || dy === 0) return;
      const factor = clamp(Math.exp(dy * 0.0018), 0.5, 2);
      this.scalePane(pane, factor, this.yToValue(y, pane));
      this.requestRender();
      this.viewChanged();
      return;
    }
    if (region.kind === "corner" || region.kind === "none") return;

    const plotW = this.width - AXIS_W;
    if (!e.ctrlKey && (e.shiftKey || Math.abs(dx) > Math.abs(dy))) {
      // Horizontal trackpad swipe or Shift+wheel: scroll through time.
      const delta = Math.abs(dx) > Math.abs(dy) ? dx : dy;
      this.view.offset += delta / this.view.barWidth;
      this.clampOffset();
      this.autoFollow = this.lastBarVisible();
    } else {
      if (dy === 0) return;
      // Wheel over the plot / time axis: horizontal (time) zoom anchored on the bar under the pointer.
      // Ctrl+wheel is a trackpad pinch: same zoom, finer steps.
      const factor = clamp(Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0018)), 0.5, 2);
      this.zoomAt(clamp(x, 0, plotW), factor);
    }
    this.hover = region.kind === "plot" ? { x, y, index: Math.round(this.indexForX(x)) } : this.hover;
    this.requestRender();
    this.viewChanged();
  }

  private handleKey(e: KeyboardEvent): void {
    if (e.key === "Enter" && this.draftType && pointsNeeded(this.draftType) === VARIABLE_POINTS) {
      e.preventDefault();
      this.finishVariableDraft();
      return;
    }
    if (e.key === "Escape") {
      if (this.isDrawingTool() || this.draft.length) {
        this.draft = [];
        this.draftType = null;
        this.draftPress = null;
        this.isBrushing = false;
        this.finishTool(true);
        this.requestRender();
      } else if (this.selectedId) {
        this.select(null);
      }
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && this.selectedId) {
      e.preventDefault();
      const d = this.drawings.find((x) => x.id === this.selectedId);
      if (d?.locked) return;
      this.deleteSelected();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      const step = (e.shiftKey ? 10 : 1) * (e.key === "ArrowLeft" ? -1 : 1);
      this.view.offset += step;
      this.clampOffset();
      this.autoFollow = this.lastBarVisible();
      this.requestRender();
      this.viewChanged();
    } else if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      this.zoomBy(1.25);
    } else if (e.key === "-" || e.key === "_") {
      e.preventDefault();
      this.zoomBy(0.8);
    } else if (e.key === "End") {
      e.preventDefault();
      this.scrollToRealtime();
    }
  }

  private commitDraft(): void {
    if (!this.draftType) return;
    const type = this.draftType as Drawing["type"];
    const drawing = this.buildDrawing(type, this.draft);
    const next = [...this.drawings, drawing];
    this.drawings = next;
    this.selectedId = drawing.id;
    this.draft = [];
    this.draftType = null;
    this.draftPress = null;
    this.callbacks.onDrawingsChange?.(next, true);
    this.callbacks.onSelectionChange?.(drawing.id);
    if (type === "text" || type === "note" || type === "callout") this.callbacks.onRequestText?.(drawing);
    this.finishTool(false);
    this.requestRender();
  }
}

let idCounter = 0;
function newDrawingId(): string {
  idCounter = (idCounter + 1) % 1_000_000;
  return `d_${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function formatDuration(ms: number): string {
  const abs = Math.abs(ms);
  const sign = ms < 0 ? "−" : "";
  const m = Math.round(abs / 60000);
  if (m < 60) return `${sign}${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${sign}${h}h ${m % 60}m`;
  const d = Math.floor(h / 24);
  return `${sign}${d}d ${h % 24}h`;
}

function pointInPolygon(x: number, y: number, poly: Array<{ x: number; y: number }>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-9) + xi) inside = !inside;
  }
  return inside;
}

function localDayKey(t: number): number {
  const d = new Date(t);
  return d.getFullYear() * 400 + d.getMonth() * 32 + d.getDate();
}

function formatIndicatorValue(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1e6) return formatCompactAxis(v);
  if (abs >= 1000) return v.toFixed(1);
  if (abs >= 1) return v.toFixed(2);
  return v.toPrecision(3);
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function niceStep(range: number, target: number): number {
  if (!Number.isFinite(range) || range <= 0) return 1;
  const raw = range / Math.max(1, target);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = norm >= 5 ? 5 : norm >= 2 ? 2 : 1;
  return step * mag;
}

function formatCompactAxis(n: number): string {
  if (!Number.isFinite(n)) return "";
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(n / 1e3).toFixed(2)}K`;
  if (abs > 0 && abs < 0.01) return n.toPrecision(3);
  return n.toFixed(2);
}

/** Black or white text, whichever reads better on the given background colour. */
function readableOn(hex: string): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return "#0b1220";
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.55 ? "#0b1220" : "#ffffff";
}

function hexWithAlpha(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return `rgba(56,189,248,${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

export { FOREX_SESSIONS, pipSizeFor };