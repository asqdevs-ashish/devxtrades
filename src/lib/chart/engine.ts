import type { Candle } from "@/lib/market/types";
import { sessionSegments, FOREX_SESSIONS, pipSizeFor } from "@/lib/market/sessions";
import { applyChartType } from "./converters";
import { valueArea } from "@/lib/indicators/math";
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
  ChartMeta,
  ChartOptions,
  ChartPoint,
  ChartTheme,
  ChartType,
  Drawing,
  HoverInfo,
  IndicatorInstance,
  PaneRect,
  ScaleMode,
} from "./types";

const AXIS_W = 76;
const TIME_H = 26;
const LEGEND_H = 22;
const MIN_PANE_H = 62;

const DARK: ChartTheme = {
  background: "#0b1220",
  grid: "#16202f",
  text: "#cbd5e1",
  textMuted: "#64748b",
  border: "#1e293b",
  up: "#22c55e",
  down: "#ef4444",
  crosshair: "#64748b",
  selection: "#38bdf8",
  watermark: "rgba(148,163,184,0.07)",
};

const LIGHT: ChartTheme = {
  background: "#ffffff",
  grid: "#eef2f7",
  text: "#0f172a",
  textMuted: "#64748b",
  border: "#e2e8f0",
  up: "#16a34a",
  down: "#dc2626",
  crosshair: "#94a3b8",
  selection: "#0284c7",
  watermark: "rgba(15,23,42,0.05)",
};

export function themeFor(mode: "dark" | "light"): ChartTheme {
  return mode === "dark" ? DARK : LIGHT;
}

export interface EngineCallbacks {
  onHover?: (info: HoverInfo | null) => void;
  onDrawingsChange?: (drawings: Drawing[]) => void;
  onSelectionChange?: (id: string | null) => void;
  onDraftChange?: (active: boolean) => void;
  onViewChange?: (visibleBars: number) => void;
  onRequestText?: (drawing: Drawing) => void;
}

interface DragState {
  mode: "pan" | "point" | "object" | "draft";
  startX: number;
  startY: number;
  startOffset: number;
  pointIndex?: number;
  original?: Drawing;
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
  private tool: string = "cursor";
  private draft: ChartPoint[] = [];
  private draftType: ChartType | string | null = null;
  private isBrushing = false;
  private dragging: DragState | null = null;
  private hover: { x: number; y: number; index: number } | null = null;
  private view = { offset: 0, barWidth: 7 };
  private scaleMode: ScaleMode = "linear";
  private panes: PaneRect[] = [];
  private width = 0;
  private height = 0;
  private dpr = 1;
  private raf = 0;
  private pointers = new Map<number, { x: number; y: number }>();
  private pinchStart: { distance: number; barWidth: number; offset: number; midX: number } | null = null;
  private timeFormatter: Intl.DateTimeFormat;
  private dateFormatter: Intl.DateTimeFormat;
  private fullFormatter: Intl.DateTimeFormat;
  private autoFollow = true;
  private destroyed = false;
  private syncedTime: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private readonly onPointerDown: (e: PointerEvent) => void;
  private readonly onPointerMove: (e: PointerEvent) => void;
  private readonly onPointerUp: (e: PointerEvent) => void;
  private readonly onWheel: (e: WheelEvent) => void;
  private readonly onDblClick: () => void;
  private readonly onKey: (e: KeyboardEvent) => void;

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
    this.theme = themeFor(options.themeMode ?? "dark");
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
      ...options,
    };
    this.timeFormatter = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
    this.dateFormatter = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
    this.fullFormatter = new Intl.DateTimeFormat(undefined, {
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
    this.onWheel = (e) => this.handleWheel(e);
    this.onDblClick = () => this.handleDoubleClick();
    this.onKey = (e) => this.handleKey(e);

    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointercancel", this.onPointerUp);
    canvas.addEventListener("wheel", this.onWheel, { passive: false });
    canvas.addEventListener("dblclick", this.onDblClick);
    canvas.addEventListener("keydown", this.onKey);
    canvas.tabIndex = 0;

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(canvas.parentElement ?? canvas);
    }
    this.resize();
  }

  // ── Public API ────────────────────────────────────────────────────────────
  setOptions(next: Partial<ChartOptions> & { themeMode?: "dark" | "light" }): void {
    if (next.themeMode) this.theme = themeFor(next.themeMode);
    const changedType = next.chartType !== undefined && next.chartType !== this.options.chartType;
    this.options = { ...this.options, ...next, theme: this.theme };
    this.scaleMode = this.options.scaleMode;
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
    this.requestRender();
  }

  setData(candles: Candle[], meta?: Partial<ChartMeta>): void {
    const previousId = this.meta.instrumentId;
    const previousTimeframe = this.meta.timeframe;
    this.rawBars = candles;
    if (meta) this.meta = { ...this.meta, ...meta };
    this.applyType(this.options.chartType);
    const reset =
      meta?.instrumentId !== undefined && meta.instrumentId !== previousId
        ? true
        : meta?.timeframe !== undefined && meta.timeframe !== previousTimeframe
          ? true
          : this.bars.length === 0;
    if (reset) {
      this.resetView();
    } else if (this.autoFollow) {
      this.view.offset = this.bars.length - 1 + this.rightPadding();
    }
    this.requestRender();
  }

  setIndicators(indicators: IndicatorInstance[]): void {
    this.indicators = indicators;
    this.requestRender();
  }

  /** Crosshair time shared by sibling charts in a multi-chart layout. */
  setSyncedTime(time: number | null): void {
    if (this.syncedTime === time) return;
    this.syncedTime = time;
    this.requestRender();
  }

  setDrawings(drawings: Drawing[]): void {
    this.drawings = drawings;
    if (this.selectedId && !drawings.some((d) => d.id === this.selectedId)) this.selectedId = null;
    this.requestRender();
  }

  setTool(tool: string): void {
    this.tool = tool;
    this.draft = [];
    this.draftType = null;
    this.isBrushing = false;
    this.callbacks.onDraftChange?.(false);
    this.requestRender();
  }

  select(id: string | null): void {
    this.selectedId = id;
    this.callbacks.onSelectionChange?.(id);
    this.requestRender();
  }

  updateSelected(patch: Partial<Drawing>): void {
    if (!this.selectedId) return;
    const next = this.drawings.map((d) => (d.id === this.selectedId ? { ...d, ...patch } : d));
    this.drawings = next;
    this.callbacks.onDrawingsChange?.(next);
    this.requestRender();
  }

  deleteSelected(): void {
    if (!this.selectedId) return;
    const next = this.drawings.filter((d) => d.id !== this.selectedId);
    this.selectedId = null;
    this.drawings = next;
    this.callbacks.onSelectionChange?.(null);
    this.callbacks.onDrawingsChange?.(next);
    this.requestRender();
  }

  duplicateSelected(): void {
    if (!this.selectedId) return;
    const original = this.drawings.find((d) => d.id === this.selectedId);
    if (!original) return;
    const copy: Drawing = {
      ...original,
      id: `d_${Math.random().toString(36).slice(2, 9)}`,
      points: original.points.map((p) => ({ ...p })),
      createdAt: Date.now(),
    };
    const next = [...this.drawings, copy];
    this.drawings = next;
    this.selectedId = copy.id;
    this.callbacks.onDrawingsChange?.(next);
    this.callbacks.onSelectionChange?.(copy.id);
    this.requestRender();
  }

  cancelDraft(): void {
    this.draft = [];
    this.draftType = null;
    this.isBrushing = false;
    this.callbacks.onDraftChange?.(false);
    this.requestRender();
  }

  resetView(): void {
    const visible = 120;
    this.view.barWidth = Math.max(2, (this.width - AXIS_W) / visible);
    this.view.offset = Math.max(0, this.bars.length - 1) + this.rightPadding();
    this.autoFollow = true;
    this.requestRender();
  }

  scrollToRealtime(): void {
    this.view.offset = this.bars.length - 1 + this.rightPadding();
    this.autoFollow = true;
    this.requestRender();
  }

  getVisibleRange(): { from: number; to: number } {
    const plotW = this.width - AXIS_W;
    const first = Math.max(0, Math.floor(this.indexForX(0)));
    const last = Math.min(this.bars.length - 1, Math.ceil(this.indexForX(plotW)));
    return { from: first, to: Math.max(first, last) };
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
    this.dpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1) : 1;
    this.width = w;
    this.height = h;
    this.canvas.width = Math.floor(w * this.dpr);
    this.canvas.height = Math.floor(h * this.dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    if (this.bars.length) {
      this.view.offset = Math.min(this.view.offset, this.bars.length - 1 + this.rightPadding());
    }
    this.requestRender();
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver?.disconnect();
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerUp);
    this.canvas.removeEventListener("wheel", this.onWheel);
    this.canvas.removeEventListener("dblclick", this.onDblClick);
    this.canvas.removeEventListener("keydown", this.onKey);
  }

  // ── Internals ─────────────────────────────────────────────────────────────
  private rightPadding(): number {
    return Math.max(3, Math.round(60 / Math.max(2, this.view.barWidth)));
  }

  private applyType(type: ChartType): void {
    const { candles, synthetic } = applyChartType(this.rawBars, type);
    this.bars = candles;
    this.synthetic = synthetic;
    if (this.view.offset === 0 && candles.length) this.resetView();
  }

  private requestRender(): void {
    if (this.destroyed) return;
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.render());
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

  private timeForIndex(index: number): number {
    if (!this.bars.length) return Date.now();
    const i = Math.max(0, Math.min(this.bars.length - 1, Math.round(index)));
    return this.bars[i].t;
  }

  private priceRange(paneId: string): { min: number; max: number } {
    const { from, to } = this.getVisibleRange();
    const slice = this.bars.slice(from, to + 1);
    if (!slice.length) return { min: 0, max: 1 };
    if (paneId === "main") {
      let min = Infinity;
      let max = -Infinity;
      for (const c of slice) {
        min = Math.min(min, c.l);
        max = Math.max(max, c.h);
      }
      for (const ind of this.indicators) {
        if (!ind.visible) continue;
        if (ind.placement !== "overlay") continue;
        for (const plot of ind.plots) {
          for (let i = from; i <= to; i++) {
            const v = plot.values[i];
            if (v === null || v === undefined || !Number.isFinite(v)) continue;
            min = Math.min(min, v);
            max = Math.max(max, v);
          }
        }
      }
      for (const ind of this.indicators) {
        if (!ind.visible || ind.placement !== "overlay") continue;
        for (const lvl of ind.priceLevels ?? []) {
          min = Math.min(min, lvl.price);
          max = Math.max(max, lvl.price);
        }
      }
      const pad = (max - min) * 0.08 || Math.max(0.0001, max * 0.01);
      return { min: min - pad, max: max + pad };
    }
    const ind = this.indicators.find((i) => i.id === paneId);
    if (!ind) return { min: 0, max: 1 };
    let min = Infinity;
    let max = -Infinity;
    for (const plot of ind.plots) {
      for (let i = from; i <= to; i++) {
        const v = plot.values[i];
        if (v === null || v === undefined || !Number.isFinite(v)) continue;
        min = Math.min(min, v);
        max = Math.max(max, v);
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

  private layoutPanes(): void {
    const paneIndicators = this.indicators.filter((i) => i.visible && i.placement === "pane");
    const includeVolume = this.options.showVolume && !paneIndicators.some((i) => i.indicatorId === "volume");
    const extra = paneIndicators.length + (includeVolume ? 1 : 0);
    const totalH = this.height - TIME_H;
    const mainH = extra === 0 ? totalH : Math.max(MIN_PANE_H * 2, totalH * (extra >= 3 ? 0.52 : 0.64));
    const others = extra === 0 ? [] : new Array(extra).fill((totalH - mainH) / extra);
    this.panes = [{ id: "main", top: LEGEND_H, height: mainH - LEGEND_H, min: 0, max: 1 }];
    let top = mainH;
    if (includeVolume) {
      const h = others.shift() ?? 60;
      this.panes.push({ id: "__volume", top, height: Math.max(38, h), min: 0, max: 1 });
      top += Math.max(38, h);
    }
    for (const ind of paneIndicators) {
      const h = others.shift() ?? 70;
      this.panes.push({ id: ind.id, top, height: Math.max(38, h), min: 0, max: 1 });
      top += Math.max(38, h);
    }
    for (const pane of this.panes) {
      const range = pane.id === "__volume" ? this.volumeRange() : this.priceRange(pane.id);
      pane.min = range.min;
      pane.max = range.max;
    }
  }

  private volumeRange(): { min: number; max: number } {
    const { from, to } = this.getVisibleRange();
    let max = 0;
    for (let i = from; i <= to; i++) max = Math.max(max, this.bars[i]?.v ?? 0);
    return { min: 0, max: max || 1 };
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
    return this.panes[0];
  }

  private yForPrice(price: number): number {
    return this.valueToY(price, this.mainPane());
  }

  private priceForY(y: number): number {
    return this.yToValue(y, this.mainPane());
  }

  private pointFromEvent(e: PointerEvent): { x: number; y: number; price: number; time: number } {
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const pane = this.panes.find((p) => y >= p.top && y <= p.top + p.height) ?? this.mainPane();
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
        this.renderDrawing(d, d.id === this.selectedId);
      }
      if (this.draft.length) this.renderDraft();
      ctx.restore();
    }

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
    for (const pane of this.panes) {
      const step = niceStep(pane.max - pane.min, Math.max(2, Math.floor(pane.height / 55)));
      const start = Math.ceil(pane.min / step) * step;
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
    for (let i = Math.ceil(from / step) * step; i <= to; i += step) {
      const bar = this.bars[i];
      if (!bar) continue;
      const x = this.xForIndex(i);
      ctx.fillText(intraday ? this.timeFormatter.format(bar.t) : this.dateFormatter.format(bar.t), x, y + 13);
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
        grad.addColorStop(0, "rgba(34,197,94,0.28)");
        grad.addColorStop(1, "rgba(34,197,94,0.02)");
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
      ctx.fillStyle = (c.c >= c.o ? this.theme.up : this.theme.down) + "99";
      ctx.fillRect(Math.round(x - this.view.barWidth * 0.36), pane.top + pane.height - h, Math.max(1, this.view.barWidth * 0.72), h);
    }
    ctx.restore();
    ctx.fillStyle = this.theme.textMuted;
    ctx.font = "10px ui-sans-serif, system-ui";
    ctx.textAlign = "left";
    ctx.fillText("Volume", 6, pane.top + 12);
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
          ctx.fillStyle = v >= 0 ? this.theme.up + "cc" : this.theme.down + "cc";
          ctx.fillRect(Math.round(x - this.view.barWidth * 0.34), Math.min(y, base), Math.max(1, this.view.barWidth * 0.68), Math.max(1, Math.abs(base - y)));
        }
      } else {
        ctx.beginPath();
        ctx.strokeStyle = plot.color;
        ctx.lineWidth = 1.4;
        if (plot.dashed) ctx.setLineDash([4, 3]);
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
    ctx.fillStyle = this.theme.textMuted;
    ctx.font = "10px ui-sans-serif, system-ui";
    ctx.textAlign = "left";
    ctx.fillText(ind.label, 6, pane.top + 12);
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
        ctx.lineWidth = 1.5;
        if (plot.dashed) ctx.setLineDash([4, 3]);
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
      ctx.fillStyle = level.up >= level.down ? "rgba(34,197,94,0.28)" : "rgba(239,68,68,0.28)";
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
    drawLevel(poc.price, "#f59e0b", `POC ${this.formatAxisPrice(poc.price)}`, false);
    drawLevel(vah, "#38bdf8", `VAH ${this.formatAxisPrice(vah)}`, true);
    drawLevel(val, "#38bdf8", `VAL ${this.formatAxisPrice(val)}`, true);
    ctx.font = "8px ui-monospace, monospace";
    ctx.textAlign = "left";
    for (const p of va.hvn) {
      const y = this.yForPrice(p);
      ctx.fillStyle = "#a78bfa";
      ctx.fillRect(rightEdge + 1, y - 1, 4, 2);
      ctx.fillText("HVN", rightEdge - maxWidth - 26, y);
    }
    for (const p of va.lvn) {
      const y = this.yForPrice(p);
      ctx.fillStyle = "#64748b";
      ctx.fillRect(rightEdge + 1, y - 1, 4, 2);
      ctx.fillText("LVN", rightEdge - maxWidth - 26, y);
    }
    ctx.restore();
  }

  private drawLegend(plotW: number): void {
    const ctx = this.ctx;
    const { from } = this.getVisibleRange();
    const avg = this.indicatorBundle();
    const last = this.bars[Math.min(this.bars.length - 1, Math.round(this.hover ? this.indexForX(this.hover.x) : this.bars.length - 1))];
    const referenced = this.hover ? this.indexForX(this.hover.x) : this.bars.length - 1;
    ctx.save();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = "600 11px ui-sans-serif, system-ui";
    ctx.fillStyle = this.theme.text;
    const sourceLabel = this.meta.provider ? this.meta.provider.toUpperCase() : "";
    ctx.fillText(`${this.meta.symbol ?? ""}  ·  ${this.meta.timeframe ?? ""}`, 8, LEGEND_H / 2);
    const w1 = ctx.measureText(`${this.meta.symbol ?? ""}  ·  ${this.meta.timeframe ?? ""}`).width;
    ctx.font = "10px ui-sans-serif, system-ui";
    ctx.fillStyle = this.theme.textMuted;
    if (plotW > 620) ctx.fillText(sourceLabel, 8 + w1 + 8, LEGEND_H / 2);
    if (last && Number.isFinite(referenced) && plotW > 560) {
      ctx.textAlign = "right";
      const idx = Math.max(0, Math.min(this.bars.length - 1, Math.round(referenced)));
      const bar = this.bars[idx];
      if (bar) {
        const up = bar.c >= bar.o;
        ctx.fillStyle = up ? this.theme.up : this.theme.down;
        ctx.font = "10px ui-monospace, monospace";
        ctx.fillText(
          `O ${this.formatPrice(bar.o)}  H ${this.formatPrice(bar.h)}  L ${this.formatPrice(bar.l)}  C ${this.formatPrice(bar.c)}  V ${formatCompactAxis(bar.v)}`,
          plotW - 8,
          LEGEND_H / 2,
        );
      }
    }
    if (avg.length) {
      ctx.textAlign = "left";
      ctx.font = "10px ui-sans-serif, system-ui";
      let x = 8;
      for (const item of avg) {
        const w = ctx.measureText(item.label).width;
        if (x + w > plotW - 8) break;
        ctx.fillStyle = item.color;
        ctx.fillText(item.label, x, LEGEND_H / 2 + 12);
        x += w + 12;
      }
    }
    ctx.restore();
    void from;
  }

  /** Legend values for overlay indicators at the hovered/last bar. */
  private indicatorBundle(): Array<{ label: string; color: string }> {
    const idx = Math.max(0, Math.min(this.bars.length - 1, Math.round(this.hover ? this.indexForX(this.hover.x) : this.bars.length - 1)));
    const out: Array<{ label: string; color: string }> = [];
    for (const ind of this.indicators) {
      if (!ind.visible || ind.placement !== "overlay") continue;
      for (const plot of ind.plots) {
        const v = plot.values[idx];
        if (v === null || v === undefined) continue;
        out.push({ label: `${plot.label} ${v.toFixed(this.meta.precision ?? 2)}`, color: plot.color });
      }
    }
    return out;
  }

  private drawCrosshair(plotW: number): void {
    const ctx = this.ctx;
    if (!this.hover) return;
    const { x, y } = this.hover;
    const pane = this.panes.find((p) => y >= p.top && y <= p.top + p.height) ?? this.mainPane();
    ctx.save();
    ctx.strokeStyle = this.theme.crosshair;
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, Math.round(y) + 0.5);
    ctx.lineTo(plotW, Math.round(y) + 0.5);
    ctx.moveTo(Math.round(x) + 0.5, this.panes[0].top);
    ctx.lineTo(Math.round(x) + 0.5, this.height - TIME_H);
    ctx.stroke();
    ctx.setLineDash([]);

    // Price tag
    const value = this.yToValue(y, pane);
    const label = pane.id === "main" ? this.formatPrice(value) : formatCompactAxis(value);
    ctx.fillStyle = this.theme.crosshair;
    ctx.fillRect(plotW, y - 9, AXIS_W, 18);
    ctx.fillStyle = this.theme.background;
    ctx.font = "10px ui-monospace, monospace";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(label, plotW + 5, y);

    // Time tag
    const idx = Math.max(0, Math.min(this.bars.length - 1, Math.round(this.indexForX(x))));
    const bar = this.bars[idx];
    if (bar) {
      const text = this.fullFormatter.format(bar.t);
      ctx.font = "10px ui-monospace, monospace";
      const w = ctx.measureText(text).width + 14;
      ctx.fillStyle = this.theme.crosshair;
      ctx.fillRect(x - w / 2, this.height - TIME_H, w, 18);
      ctx.fillStyle = this.theme.background;
      ctx.textAlign = "center";
      ctx.fillText(text, x, this.height - TIME_H + 9);
    }
    ctx.restore();
  }

  private drawEmpty(plotW: number): void {
    const ctx = this.ctx;
    const pane = this.mainPane();
    ctx.save();
    ctx.fillStyle = this.theme.textMuted;
    ctx.font = "12px ui-sans-serif, system-ui";
    ctx.textAlign = "center";
    ctx.fillText("No candles for this instrument / timeframe", plotW / 2, pane.top + pane.height / 2 + 24);
    ctx.restore();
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

  private renderDrawing(d: Drawing, selected: boolean): void {
    const ctx = this.ctx;
    if (!d.points.length) return;
    const pts = this.drawingCoords(d.points);
    const style = d.style;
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
        if (d.type === "ray" || d.type === "extended") {
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const len = Math.hypot(dx, dy) || 1;
          if (d.type === "ray") {
            const scale = (plotW - a.x) / (dx || 1);
            b = { x: a.x + dx * Math.max(0, scale), y: a.y + dy * Math.max(0, scale) };
          } else {
            const scale = (plotW + Math.abs(a.x)) / Math.abs(dx || 1);
            const fwd = { x: a.x + dx * scale, y: a.y + dy * scale };
            const back = { x: a.x - dx * scale, y: a.y - dy * scale };
            ctx.beginPath();
            ctx.moveTo(back.x, back.y);
            ctx.lineTo(fwd.x, fwd.y);
            ctx.stroke();
            a = back;
            b = fwd;
          }
          void len;
        }
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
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

    if (selected) {
      ctx.setLineDash([]);
      ctx.strokeStyle = this.theme.selection;
      ctx.lineWidth = 1;
      for (const p of pts) {
        ctx.fillStyle = this.theme.background;
        ctx.fillRect(p.x - 4, p.y - 4, 8, 8);
        ctx.strokeRect(p.x - 4, p.y - 4, 8, 8);
      }
    }
    ctx.restore();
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
    ctx.fillStyle = "#0b1220";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(text, plotW - w + 5, y);
    ctx.restore();
  }

  private renderDraft(): void {
    const ctx = this.ctx;
    this.applyStroke({ ...{ color: this.theme.selection, lineWidth: 1.2, lineStyle: "dashed", fillOpacity: 0.1, textColor: this.theme.text, fontSize: 12 } });
    const pts = this.drawingCoords(this.draft);
    ctx.beginPath();
    if (pts.length === 1) {
      ctx.arc(pts[0].x, pts[0].y, 3, 0, Math.PI * 2);
      ctx.stroke();
      if (this.hover) {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        ctx.lineTo(this.hover.x, this.hover.y);
        ctx.stroke();
      }
    } else {
      pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
      for (const p of pts) {
        ctx.fillStyle = this.theme.selection;
        ctx.fillRect(p.x - 3, p.y - 3, 6, 6);
      }
    }
    ctx.setLineDash([]);
  }

  private hitTest(x: number, y: number): { drawing: Drawing; pointIndex: number | null } | null {
    for (let i = this.drawings.length - 1; i >= 0; i--) {
      const d = this.drawings[i];
      if (d.hidden || d.locked || !this.options.drawingsVisible) continue;
      const pts = this.drawingCoords(d.points);
      if (!pts.length) continue;
      // vertex handles first
      for (let p = 0; p < pts.length; p++) {
        if (Math.hypot(pts[p].x - x, pts[p].y - y) <= 6) return { drawing: d, pointIndex: p };
      }
      const p0 = pts[0];
      switch (d.type) {
        case "horizontal":
        case "hray":
        case "priceLabel":
          if (Math.abs(y - p0.y) <= 5) return { drawing: d, pointIndex: null };
          break;
        case "vertical":
          if (Math.abs(x - p0.x) <= 5) return { drawing: d, pointIndex: null };
          break;
        case "rectangle":
        case "ellipse":
        case "measure":
        case "longPosition":
        case "shortPosition": {
          if (d.type === "longPosition" || d.type === "shortPosition") {
            if (pts.length >= 3) {
              const entry = pts[0];
              const top = Math.min(entry.y, pts[1].y, pts[2].y);
              const bottom = Math.max(entry.y, pts[1].y, pts[2].y);
              if (x >= entry.x && y >= top && y <= bottom) return { drawing: d, pointIndex: null };
            }
            break;
          }
          if (pts.length >= 2 && pointInRect(x, y, pts[0].x, pts[0].y, pts[1].x, pts[1].y)) {
            return { drawing: d, pointIndex: null };
          }
          break;
        }
        case "trendline":
        case "ray":
        case "extended":
        case "arrow":
        case "channel":
        case "triangle":
        case "fibRetracement":
        case "fibExtension":
        case "fibExtensionLevels":
        case "fibFan":
        case "brush": {
          for (let p = 1; p < pts.length; p++) {
            if (distToSegment(x, y, pts[p - 1].x, pts[p - 1].y, pts[p].x, pts[p].y) <= 6) {
              return { drawing: d, pointIndex: null };
            }
          }
          if (d.type.startsWith("fib")) {
            const a = pts[0];
            const b = pts[1];
            if (a && b) {
              const ratios = d.fibRatios ?? [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
              for (const r of ratios) {
                const ly = a.y + (b.y - a.y) * r;
                if (Math.abs(y - ly) <= 4 && x >= Math.min(a.x, b.x)) return { drawing: d, pointIndex: null };
              }
            }
          }
          break;
        }
        case "text":
          if (Math.abs(x - p0.x) < 60 && Math.abs(y - p0.y) < 12) return { drawing: d, pointIndex: null };
          break;
        default:
          if (this.hitGeneric(d, pts, x, y)) return { drawing: d, pointIndex: null };
          break;
      }
    }
    return null;
  }

  private hitGeneric(d: Drawing, pts: Array<{ x: number; y: number }>, x: number, y: number): boolean {
    const near = (poly: Array<{ x: number; y: number }>, closed = false) => {
      for (let i = 1; i < poly.length; i++) if (distToSegment(x, y, poly[i - 1].x, poly[i - 1].y, poly[i].x, poly[i].y) <= 6) return true;
      if (closed && poly.length > 2) {
        const a = poly[poly.length - 1];
        if (distToSegment(x, y, a.x, a.y, poly[0].x, poly[0].y) <= 6) return true;
      }
      return false;
    };
    const bbox = (pad = 4) => {
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      return pointInRect(x, y, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), pad);
    };
    switch (d.type) {
      case "hsegment":
        return pts.length >= 2 && distToSegment(x, y, pts[0].x, pts[0].y, pts[1].x, pts[0].y) <= 6;
      case "vsegment":
        return pts.length >= 2 && distToSegment(x, y, pts[0].x, pts[0].y, pts[0].x, pts[1].y) <= 6;
      case "circle": {
        if (pts.length < 2) return false;
        const r = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        return Math.hypot(x - pts[0].x, y - pts[0].y) <= r + 5;
      }
      case "polygon":
        return near(pts, true) || bbox(0);
      case "polyline":
      case "path":
      case "arc":
      case "elliottImpulse":
      case "elliottCorrection":
      case "abcd":
      case "headShoulders":
      case "highlighter":
      case "pitchfork":
      case "fibChannel":
      case "gannFan":
      case "fibArcs":
        return near(pts);
      case "note":
        return pointInRect(x, y, pts[0].x - 6, pts[0].y - 30, pts[0].x + 140, pts[0].y + 6, 2);
      case "callout":
        return near(pts) || (pts[1] ? pointInRect(x, y, pts[1].x, pts[1].y - 20, pts[1].x + 140, pts[1].y, 2) : false);
      case "fibTimeZones":
        return pts.length >= 2 && Math.abs(x - pts[0].x) <= 6;
      default:
        return pts.length >= 2 && bbox();
    }
  }

  // ── Drawing helpers ───────────────────────────────────────────────────────
  /** Extend the ray a→b until it reaches the right edge of the plot. */
  private extendRay(a: { x: number; y: number }, b: { x: number; y: number }, plotW: number): { x: number; y: number } {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (dx <= 0.0001) return { x: b.x + dx * 3, y: b.y + dy * 3 };
    const t = (plotW - a.x) / dx;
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
    ctx.fillStyle = "#0b1220";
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
  private handlePointerDown(e: PointerEvent): void {
    this.canvas.focus();
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinchStart = {
        distance: Math.hypot(a.x - b.x, a.y - b.y),
        barWidth: this.view.barWidth,
        offset: this.view.offset,
        midX: (a.x + b.x) / 2,
      };
      this.dragging = null;
      return;
    }
    const { x, y, price, time } = this.pointFromEvent(e);
    const plotW = this.width - AXIS_W;
    if (x > plotW || y > this.height - TIME_H) return;

    if (this.tool !== "cursor" && this.tool !== "crosshair") {
      this.autoFollow = false;
      if (this.isDragTool(this.tool)) {
        this.isBrushing = true;
        this.draftType = this.tool;
        this.draft = [{ time, price }];
        this.callbacks.onDraftChange?.(true);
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
      this.callbacks.onDraftChange?.(true);
      if (needed !== VARIABLE_POINTS && this.draft.length >= needed) this.commitDraft();
      return;
    }

    const hit = this.hitTest(x, y);
    if (hit) {
      this.selectedId = hit.drawing.id;
      this.callbacks.onSelectionChange?.(hit.drawing.id);
      this.dragging = {
        mode: hit.pointIndex !== null ? "point" : "object",
        startX: x,
        startY: y,
        startOffset: this.view.offset,
        pointIndex: hit.pointIndex ?? undefined,
        original: { ...hit.drawing, points: hit.drawing.points.map((p) => ({ ...p })) },
      };
      this.requestRender();
      return;
    }
    this.selectedId = null;
    this.callbacks.onSelectionChange?.(null);
    this.dragging = { mode: "pan", startX: x, startY: y, startOffset: this.view.offset };
  }

  private handlePointerMove(e: PointerEvent): void {
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2 && this.pinchStart) {
      const [a, b] = [...this.pointers.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const ratio = this.pinchStart.distance / Math.max(1, distance);
      const nextWidth = clamp(this.pinchStart.barWidth * ratio, 1.5, 60);
      this.view.barWidth = nextWidth;
      this.hover = null;
      this.requestRender();
      return;
    }

    const { x, y, price } = this.pointFromEvent(e);
    const plotW = this.width - AXIS_W;
    const inside = x >= 0 && x <= plotW && y >= 0 && y <= this.height - TIME_H;

    if (this.dragging) {
      if (this.dragging.mode === "pan") {
        const dx = x - this.dragging.startX;
        this.view.offset = this.dragging.startOffset + dx / this.view.barWidth;
        this.autoFollow = false;
        this.callbacks.onViewChange?.(this.visibleBars());
      } else if (this.dragging.original) {
        const original = this.dragging.original;
        const dxBars = -(x - this.dragging.startX) / this.view.barWidth;
        const newPoints = original.points.map((p) => ({ ...p }));
        if (this.dragging.mode === "point" && this.dragging.pointIndex !== undefined) {
          const idx = this.dragging.pointIndex;
          newPoints[idx] = this.snapPoint({
            time: this.timeForIndex(Math.round(this.indexForTime(original.points[idx].time) + dxBars)),
            price: this.priceForY(y),
          });
        } else {
          const dPrice = this.priceForY(y) - this.priceForY(this.dragging.startY);
          const dTime = dxBars * this.stepMs();
          for (let i = 0; i < newPoints.length; i++) {
            newPoints[i] = {
              time: original.points[i].time + dTime,
              price: original.points[i].price + dPrice,
            };
          }
        }
        const updated = this.drawings.map((d) =>
          d.id === original.id ? { ...d, points: newPoints } : d,
        );
        this.drawings = updated;
        this.callbacks.onDrawingsChange?.(updated);
      }
      this.requestRender();
      if (inside) this.hover = { x, y, index: Math.round(this.indexForX(x)) };
      return;
    }

    if (this.isBrushing && this.isDragTool(this.draftType)) {
      const last = this.draft[this.draft.length - 1];
      const lp = last ? this.drawingCoords([last])[0] : null;
      if (!lp || Math.hypot(lp.x - x, lp.y - y) >= 2) this.draft.push({ time: this.timeForIndex(this.indexForX(x)), price });
      this.requestRender();
      return;
    }

    if (this.draft.length && this.hover) {
      // live preview handled in render via hover
    }

    if (inside) {
      const index = Math.max(0, Math.min(this.bars.length - 1, Math.round(this.indexForX(x))));
      this.hover = { x, y, index };
      const candle = this.bars[index];
      if (candle) {
        this.callbacks.onHover?.({
          index,
          candle,
          price,
          x,
          y,
          paneId: (this.panes.find((p) => y >= p.top && y <= p.top + p.height) ?? this.mainPane()).id,
        });
      }
      this.requestRender();
    } else if (this.hover) {
      this.hover = null;
      this.callbacks.onHover?.(null);
      this.requestRender();
    }
    void plotW;
  }

  private handlePointerUp(e: PointerEvent): void {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinchStart = null;
    if (this.isBrushing && this.isDragTool(this.draftType)) {
      this.isBrushing = false;
      if (this.draft.length >= 2) this.commitDraft();
      else this.cancelDraft();
      return;
    }
    this.dragging = null;
  }

  private handleDoubleClick(): void {
    if (this.draftType && pointsNeeded(this.draftType) === VARIABLE_POINTS) this.finishVariableDraft();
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
    e.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const plotW = this.width - AXIS_W;
    if (x > plotW) return;
    const anchorIndex = this.indexForX(x);
    const factor = e.deltaY > 0 ? 0.88 : 1.12;
    const next = clamp(this.view.barWidth * factor, 1.5, 60);
    this.view.barWidth = next;
    // Keep the bar under the cursor pinned while zooming.
    this.view.offset = anchorIndex + (plotW - x - next / 2) / next;
    this.autoFollow = false;
    this.callbacks.onViewChange?.(this.visibleBars());
    this.requestRender();
  }

  private handleKey(e: KeyboardEvent): void {
    if (e.key === "Enter" && this.draftType && pointsNeeded(this.draftType) === VARIABLE_POINTS) {
      e.preventDefault();
      this.finishVariableDraft();
      return;
    }
    if (e.key === "Escape") {
      this.cancelDraft();
      this.setTool("cursor");
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && this.selectedId) {
      e.preventDefault();
      this.deleteSelected();
    }
  }

  private commitDraft(): void {
    if (!this.draftType) return;
    const type = this.draftType as Drawing["type"];
    const color: Partial<Record<string, string>> = {
      longPosition: this.theme.up,
      shortPosition: this.theme.down,
      highlighter: "#facc15",
      gannFan: "#a78bfa",
      gannBox: "#a78bfa",
      gannSquare: "#a78bfa",
      elliottImpulse: "#f59e0b",
      elliottCorrection: "#f59e0b",
      abcd: "#22c55e",
      headShoulders: "#ef4444",
      regression: "#38bdf8",
      barsPattern: "#94a3b8",
    };
    const style: Drawing["style"] = {
      color: color[type] ?? "#38bdf8",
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
    const drawing: Drawing = {
      id: `d_${Math.random().toString(36).slice(2, 9)}`,
      type,
      points: this.draft.slice(),
      style,
      createdAt: Date.now(),
      text: texts[type],
      fibRatios: fibDefaults[type],
    };
    const next = [...this.drawings, drawing];
    this.drawings = next;
    this.selectedId = drawing.id;
    this.callbacks.onDrawingsChange?.(next);
    this.callbacks.onSelectionChange?.(drawing.id);
    if (type === "text" || type === "note" || type === "callout") this.callbacks.onRequestText?.(drawing);
    this.draft = [];
    this.draftType = null;
    this.callbacks.onDraftChange?.(false);
    this.requestRender();
  }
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

function hexWithAlpha(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return `rgba(56,189,248,${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

export { FOREX_SESSIONS, pipSizeFor };