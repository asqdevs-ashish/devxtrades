import type { ChartTheme } from "@/lib/chart/types";
import { THEME_PRESETS, themePalette, type ThemeMode, type ThemePalette } from "./presets";

/**
 * Theme adapter for the canvas chart engine. CSS variables cannot reach pixels already drawn on a <canvas>, so the
 * engine receives this object (setOptions({ theme })) and repaints background, grid, axes, crosshair, candles,
 * volume, indicator panes, volume profile and the defaults for new drawings. Drawings and EMA lines keep the colours
 * stored with them (the user's choice); only "theme default" text colours follow the theme.
 */
export function chartThemeFromPalette(p: ThemePalette, mode: ThemeMode): ChartTheme {
  return {
    background: p.chartBg,
    grid: p.grid,
    text: p.text,
    textMuted: p.textMuted,
    border: p.border,
    up: p.up,
    down: p.down,
    volumeUp: p.volumeUp,
    volumeDown: p.volumeDown,
    crosshair: p.crosshair,
    selection: p.accent,
    accent2: p.accent2,
    watermark: mode === "dark" ? "rgba(148,163,184,0.07)" : "rgba(15,23,42,0.05)",
    labelBg: p.labelBg,
    labelText: p.labelText,
    tooltipBg: p.tooltipBg,
    tooltipText: p.tooltipText,
    hover: `${p.accent}8c`,
    paneSeparator: p.paneSeparator,
    drawing: p.drawing,
    drawingPalette: p.drawingPalette,
    indicatorPalette: p.indicatorPalette,
  };
}

const cache = new Map<string, ChartTheme>();

export function chartThemeFor(preset: unknown, mode: ThemeMode): ChartTheme {
  const key = `${String(preset)}:${mode}`;
  let t = cache.get(key);
  if (!t) {
    t = chartThemeFromPalette(themePalette(preset, mode), mode);
    cache.set(key, t);
  }
  return t;
}

/** Every theme's default text colour: a drawing text stored with one of these follows the current theme. */
export const THEME_DEFAULT_TEXT_COLOURS: ReadonlySet<string> = new Set(
  [...THEME_PRESETS.flatMap((p) => [p.dark.text, p.light.text]), "#cbd5e1", "#0f172a", "#e2e8f0"].map((c) => c.toLowerCase()),
);
