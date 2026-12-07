import { describe, expect, it } from "vitest";
import { contrastRatio } from "./contrast";
import { cssVariables, THEME_PRESET_IDS, THEME_PRESETS, type ThemePalette } from "./presets";
import { chartThemeFor } from "./chartTheme";

const MODES = ["dark", "light"] as const;
const HEX = /^#[0-9a-f]{6}$/i;

function each(fn: (name: string, p: ThemePalette) => void) {
  for (const preset of THEME_PRESETS) for (const mode of MODES) fn(`${preset.name} ${mode}`, preset[mode]);
}

describe("theme presets", () => {
  it("has exactly the 12 required presets, each with a dark and a light palette", () => {
    expect(THEME_PRESETS.map((p) => p.name)).toEqual([
      "Midnight",
      "Graphite",
      "Nord",
      "Dracula",
      "Monokai",
      "Solarized",
      "Ocean",
      "Forest",
      "Emerald",
      "Amber",
      "Rose",
      "Violet",
    ]);
    expect(THEME_PRESET_IDS).toHaveLength(12);
    for (const p of THEME_PRESETS) {
      expect(p.dark).toBeTruthy();
      expect(p.light).toBeTruthy();
    }
  });

  it("uses 6-digit hex colours everywhere (the chart engine appends alpha)", () => {
    each((name, p) => {
      for (const [key, value] of Object.entries(p)) {
        if (Array.isArray(value)) value.forEach((v) => expect(v, `${name}.${key}`).toMatch(HEX));
        else if (key === "volumeUp" || key === "volumeDown") expect(value, `${name}.${key}`).toMatch(/^#[0-9a-f]{8}$/i);
        else expect(value, `${name}.${key}`).toMatch(HEX);
      }
    });
  });

  it("meets the readability (WCAG contrast) rules in every palette", () => {
    const failures: string[] = [];
    const check = (name: string, what: string, fg: string, bg: string, min: number) => {
      const r = contrastRatio(fg, bg);
      if (r < min) failures.push(`${name}: ${what} ${r.toFixed(2)} < ${min}`);
    };
    each((name, p) => {
      check(name, "text/panel", p.text, p.panel, 7);
      check(name, "text/bg", p.text, p.bg, 7);
      check(name, "textDim/panel", p.textDim, p.panel, 4.5);
      check(name, "textMuted/panel", p.textMuted, p.panel, 3.5);
      check(name, "accent/panel", p.accent, p.panel, 3);
      check(name, "onAccent/accentStrong", p.onAccent, p.accentStrong, 4.5);
      check(name, "labelText/labelBg", p.labelText, p.labelBg, 4.5);
      check(name, "up/chartBg", p.up, p.chartBg, 3);
      check(name, "down/chartBg", p.down, p.chartBg, 3);
      check(name, "drawing/chartBg", p.drawing, p.chartBg, 3);
      check(name, "text/chartBg", p.text, p.chartBg, 7);
      check(name, "tooltipText/tooltipBg", p.tooltipText, p.tooltipBg, 4.5);
      // Every indicator default must stay visible on the chart.
      p.indicatorPalette.forEach((c, i) => check(name, `indicator[${i}]/chartBg`, c, p.chartBg, 3));
      p.drawingPalette.slice(0, 6).forEach((c, i) => check(name, `drawing[${i}]/chartBg`, c, p.chartBg, 2.5));
      // Grid must be visible but quiet; up and down must be distinguishable from each other.
      const grid = contrastRatio(p.grid, p.chartBg);
      if (grid < 1.05 || grid > 1.6) failures.push(`${name}: grid/chartBg ${grid.toFixed(2)} outside 1.05–1.6`);
      if (p.up.toLowerCase() === p.down.toLowerCase()) failures.push(`${name}: up and down candles are the same colour`);
    });
    expect(failures).toEqual([]);
  });

  it("gives each preset a recognisably different palette", () => {
    for (const mode of MODES) {
      const keys = THEME_PRESETS.map((p) => [p[mode].bg, p[mode].accent, p[mode].panel].join("|"));
      expect(new Set(keys).size).toBe(12);
      const accents = THEME_PRESETS.map((p) => p[mode].accent.toLowerCase());
      expect(new Set(accents).size).toBeGreaterThanOrEqual(11);
    }
  });

  it("maps every palette to CSS variables and a chart theme", () => {
    each((name, p) => {
      const vars = cssVariables(p);
      expect(vars["--bg"], name).toBe(p.bg);
      expect(vars["--chart-bg"], name).toBe(p.chartBg);
      expect(Object.keys(vars).length).toBeGreaterThan(20);
    });
    for (const preset of THEME_PRESETS) {
      for (const mode of MODES) {
        const t = chartThemeFor(preset.id, mode);
        expect(t.background).toBe(preset[mode].chartBg);
        expect(t.up).toBe(preset[mode].up);
        expect(t.volumeUp).toBe(preset[mode].volumeUp);
        expect(t.drawing).toBe(preset[mode].drawing);
      }
    }
  });
});
