/**
 * DEVXTRADES colour themes: 12 presets × Dark / Light = 24 complete palettes.
 *
 * Every palette defines the application chrome (backgrounds, panels, toolbar, borders, three text levels, accents,
 * status colours, selection / hover) AND the chart (background, grid, crosshair, candles, volume, axis labels,
 * tooltips, default drawing colour, drawing + indicator palettes). The chart is canvas-rendered, so CSS variables
 * alone cannot repaint it: src/lib/theme/chartTheme.ts turns the same palette into the engine's ChartTheme.
 *
 * Readability rules (enforced by src/lib/theme/presets.test.ts with WCAG contrast ratios):
 *   text / panel ≥ 7, textDim / panel ≥ 4.5, textMuted / panel ≥ 3.5, accent / panel ≥ 3,
 *   button text (onAccent) / accentStrong ≥ 4.5, axis label text / label background ≥ 4.5,
 *   bullish + bearish candles / chart background ≥ 3, default drawing colour / chart background ≥ 3.
 * Colours are 6-digit hex so the engine can append alpha (volume bars, fills).
 */
export const THEME_PRESET_IDS = [
  "midnight",
  "graphite",
  "nord",
  "dracula",
  "monokai",
  "solarized",
  "ocean",
  "forest",
  "emerald",
  "amber",
  "rose",
  "violet",
] as const;
export type ThemePresetId = (typeof THEME_PRESET_IDS)[number];
export type ThemeMode = "dark" | "light";
export const DEFAULT_THEME_PRESET: ThemePresetId = "midnight";

export interface ThemePalette {
  /** Application background (behind everything). */
  bg: string;
  /** Workspace background: top bar, bottom navigation, inputs (formerly --bg-elev). */
  workspace: string;
  panel: string;
  panel2: string;
  toolbar: string;
  border: string;
  borderStrong: string;
  text: string;
  textDim: string;
  textMuted: string;
  accent: string;
  accentStrong: string;
  accent2: string;
  /** Text on accentStrong buttons. */
  onAccent: string;
  success: string;
  warning: string;
  error: string;
  /** Selected control background (tool / toggle on). */
  selected: string;
  /** Hover background for buttons and rows. */
  hover: string;
  // ── chart ──
  chartBg: string;
  grid: string;
  crosshair: string;
  up: string;
  down: string;
  volumeUp: string;
  volumeDown: string;
  /** Price / time axis tag + crosshair label. */
  labelBg: string;
  labelText: string;
  tooltipBg: string;
  tooltipText: string;
  /** Default colour of a new drawing. */
  drawing: string;
  /** Swatches offered for drawings (first = default). */
  drawingPalette: string[];
  /** Default colours for indicator lines (EMA presets, oscillators). */
  indicatorPalette: string[];
  /** Separator between the price pane and indicator panes. */
  paneSeparator: string;
}

export interface ThemePreset {
  id: ThemePresetId;
  name: string;
  description: string;
  dark: ThemePalette;
  light: ThemePalette;
}

type Core = Omit<
  ThemePalette,
  "volumeUp" | "volumeDown" | "tooltipBg" | "tooltipText" | "selected" | "hover" | "toolbar" | "paneSeparator" | "success" | "error"
> &
  Partial<Pick<ThemePalette, "toolbar" | "selected" | "hover" | "tooltipBg" | "tooltipText" | "paneSeparator">>;

/** Fills the derived fields so each palette below only states what makes it distinct. */
function palette(mode: ThemeMode, c: Core): ThemePalette {
  return {
    ...c,
    toolbar: c.toolbar ?? c.workspace,
    success: c.up,
    error: c.down,
    selected: c.selected ?? mix(c.accent, c.panel, mode === "dark" ? 0.22 : 0.14),
    hover: c.hover ?? mix(c.text, c.panel2, mode === "dark" ? 0.07 : 0.05),
    volumeUp: `${c.up}${mode === "dark" ? "66" : "59"}`,
    volumeDown: `${c.down}${mode === "dark" ? "66" : "59"}`,
    tooltipBg: c.tooltipBg ?? c.labelBg,
    tooltipText: c.tooltipText ?? c.labelText,
    paneSeparator: c.paneSeparator ?? c.borderStrong,
  };
}

/** Linear mix of two #rrggbb colours (weight = share of `a`). */
export function mix(a: string, b: string, weight: number): string {
  const pa = hexRgb(a);
  const pb = hexRgb(b);
  const ch = (i: number) => Math.round(pa[i] * weight + pb[i] * (1 - weight));
  return `#${[ch(0), ch(1), ch(2)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

export function hexRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "").slice(0, 6);
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: "midnight",
    name: "Midnight",
    description: "Deep navy with sky-blue accents — the original DEVXTRADES look.",
    dark: palette("dark", {
      bg: "#070b13", workspace: "#0b1220", panel: "#0f1726", panel2: "#131c2c", border: "#1e293b", borderStrong: "#29364a",
      text: "#e2e8f0", textDim: "#94a3b8", textMuted: "#7186a0", accent: "#38bdf8", accentStrong: "#0ea5e9", accent2: "#f59e0b",
      onAccent: "#04121d", warning: "#f59e0b", chartBg: "#0b1220", grid: "#16202f", crosshair: "#64748b", up: "#22c55e", down: "#ef4444",
      labelBg: "#334155", labelText: "#f8fafc", drawing: "#38bdf8",
      drawingPalette: ["#38bdf8", "#f59e0b", "#22c55e", "#ef4444", "#a78bfa", "#f472b6", "#e2e8f0", "#facc15"],
      indicatorPalette: ["#38bdf8", "#f59e0b", "#a78bfa", "#f472b6", "#22d3ee", "#facc15"],
    }),
    light: palette("light", {
      bg: "#f5f7fb", workspace: "#ffffff", panel: "#ffffff", panel2: "#f8fafc", border: "#e2e8f0", borderStrong: "#cbd5e1",
      text: "#0f172a", textDim: "#475569", textMuted: "#64748b", accent: "#0284c7", accentStrong: "#0369a1", accent2: "#d97706",
      onAccent: "#ffffff", warning: "#d97706", chartBg: "#ffffff", grid: "#eef2f7", crosshair: "#8a97a8", up: "#16a34a", down: "#dc2626",
      labelBg: "#1e293b", labelText: "#ffffff", drawing: "#2563eb",
      drawingPalette: ["#2563eb", "#d97706", "#16a34a", "#dc2626", "#7c3aed", "#db2777", "#0f172a", "#ca8a04"],
      indicatorPalette: ["#0284c7", "#d97706", "#7c3aed", "#db2777", "#0891b2", "#a16207"],
    }),
  },
  {
    id: "graphite",
    name: "Graphite",
    description: "Neutral charcoal greys with a safety-orange accent and classic teal / red candles.",
    dark: palette("dark", {
      bg: "#0c0c0d", workspace: "#141416", panel: "#19191c", panel2: "#202024", border: "#2a2a2f", borderStrong: "#3a3a41",
      text: "#ececef", textDim: "#a1a1aa", textMuted: "#82828c", accent: "#fb923c", accentStrong: "#f97316", accent2: "#a1a1aa",
      onAccent: "#1a0d02", warning: "#facc15", chartBg: "#121214", grid: "#1f1f23", crosshair: "#71717a", up: "#26a69a", down: "#ef5350",
      labelBg: "#3f3f46", labelText: "#fafafa", drawing: "#fb923c",
      drawingPalette: ["#fb923c", "#e4e4e7", "#26a69a", "#ef5350", "#60a5fa", "#facc15", "#c084fc", "#a1a1aa"],
      indicatorPalette: ["#fb923c", "#60a5fa", "#e4e4e7", "#facc15", "#c084fc", "#26a69a"],
    }),
    light: palette("light", {
      bg: "#f4f4f5", workspace: "#ffffff", panel: "#ffffff", panel2: "#f4f4f5", border: "#e4e4e7", borderStrong: "#d4d4d8",
      text: "#18181b", textDim: "#52525b", textMuted: "#6b6b74", accent: "#ea580c", accentStrong: "#c2410c", accent2: "#52525b",
      onAccent: "#ffffff", warning: "#ca8a04", chartBg: "#ffffff", grid: "#f0f0f2", crosshair: "#8b8b94", up: "#0d9488", down: "#dc2626",
      labelBg: "#27272a", labelText: "#ffffff", drawing: "#ea580c",
      drawingPalette: ["#ea580c", "#18181b", "#0d9488", "#dc2626", "#2563eb", "#ca8a04", "#9333ea", "#52525b"],
      indicatorPalette: ["#ea580c", "#2563eb", "#18181b", "#a16207", "#9333ea", "#0d9488"],
    }),
  },
  {
    id: "nord",
    name: "Nord",
    description: "Arctic slate blues and frost cyan, soft aurora candle colours.",
    dark: palette("dark", {
      bg: "#242933", workspace: "#2b313c", panel: "#2e3440", panel2: "#353c4a", border: "#3b4252", borderStrong: "#4c566a",
      text: "#eceff4", textDim: "#d0d6e0", textMuted: "#a3adbf", accent: "#88c0d0", accentStrong: "#81a1c1", accent2: "#b48ead",
      onAccent: "#1d222b", warning: "#ebcb8b", chartBg: "#2b313c", grid: "#353c49", crosshair: "#7b88a1", up: "#a3be8c", down: "#e07b84",
      labelBg: "#4c566a", labelText: "#eceff4", drawing: "#88c0d0",
      drawingPalette: ["#88c0d0", "#ebcb8b", "#a3be8c", "#e07b84", "#b48ead", "#d08770", "#eceff4", "#5e81ac"],
      indicatorPalette: ["#88c0d0", "#ebcb8b", "#b48ead", "#d08770", "#8fbcbb", "#81a1c1"],
    }),
    light: palette("light", {
      bg: "#e5e9f0", workspace: "#f2f4f8", panel: "#fbfcfd", panel2: "#eef1f6", border: "#d8dee9", borderStrong: "#c2cad8",
      text: "#2e3440", textDim: "#4c566a", textMuted: "#5e6a80", accent: "#5e81ac", accentStrong: "#4c6f99", accent2: "#a15f96",
      onAccent: "#ffffff", warning: "#b7791f", chartBg: "#f8f9fb", grid: "#e7ebf1", crosshair: "#8893a8", up: "#5b8a3c", down: "#bf4e59",
      labelBg: "#3b4252", labelText: "#eceff4", drawing: "#5e81ac",
      drawingPalette: ["#5e81ac", "#b7791f", "#5b8a3c", "#bf4e59", "#a15f96", "#c0643f", "#2e3440", "#4c8a8a"],
      indicatorPalette: ["#5e81ac", "#b7791f", "#a15f96", "#c0643f", "#4c8a8a", "#2e3440"],
    }),
  },
  {
    id: "dracula",
    name: "Dracula",
    description: "Grey-violet night with neon purple, pink and green — Alucard cream in light mode.",
    dark: palette("dark", {
      bg: "#1e1f29", workspace: "#252733", panel: "#282a36", panel2: "#2f3241", border: "#383a4a", borderStrong: "#44475a",
      text: "#f8f8f2", textDim: "#c9cbd8", textMuted: "#9aa0bf", accent: "#bd93f9", accentStrong: "#a77bf3", accent2: "#ff79c6",
      onAccent: "#1a1029", warning: "#f1fa8c", chartBg: "#262834", grid: "#313343", crosshair: "#7b80a3", up: "#50fa7b", down: "#ff5555",
      labelBg: "#44475a", labelText: "#f8f8f2", drawing: "#bd93f9",
      drawingPalette: ["#bd93f9", "#ff79c6", "#50fa7b", "#ff5555", "#8be9fd", "#f1fa8c", "#ffb86c", "#f8f8f2"],
      indicatorPalette: ["#bd93f9", "#ffb86c", "#8be9fd", "#ff79c6", "#f1fa8c", "#50fa7b"],
    }),
    light: palette("light", {
      bg: "#f7f3e3", workspace: "#fffbeb", panel: "#fffdf4", panel2: "#f6f1de", border: "#e8e1c8", borderStrong: "#d6cdae",
      text: "#1f1f2e", textDim: "#4b4a63", textMuted: "#6b6886", accent: "#644ac9", accentStrong: "#5236b5", accent2: "#a3144d",
      onAccent: "#ffffff", warning: "#846e15", chartBg: "#fffdf4", grid: "#f1ebd6", crosshair: "#8f8aa3", up: "#14710f", down: "#cb3a2a",
      labelBg: "#2c2b3c", labelText: "#fffbeb", drawing: "#644ac9",
      drawingPalette: ["#644ac9", "#a3144d", "#14710f", "#cb3a2a", "#036a96", "#846e15", "#a34d14", "#1f1f2e"],
      indicatorPalette: ["#644ac9", "#a34d14", "#036a96", "#a3144d", "#846e15", "#14710f"],
    }),
  },
  {
    id: "monokai",
    name: "Monokai",
    description: "Warm olive-black with Monokai yellow, lime and magenta.",
    dark: palette("dark", {
      bg: "#1e1f1c", workspace: "#24251f", panel: "#272822", panel2: "#2f302a", border: "#3a3b33", borderStrong: "#49483e",
      text: "#f8f8f2", textDim: "#cfcfc2", textMuted: "#a3a28e", accent: "#e6db74", accentStrong: "#d9cc4f", accent2: "#ae81ff",
      onAccent: "#1e1f1c", warning: "#fd971f", chartBg: "#25261f", grid: "#33342c", crosshair: "#75715e", up: "#a6e22e", down: "#f92672",
      labelBg: "#49483e", labelText: "#f8f8f2", drawing: "#66d9ef",
      drawingPalette: ["#66d9ef", "#e6db74", "#a6e22e", "#f92672", "#ae81ff", "#fd971f", "#f8f8f2", "#75715e"],
      indicatorPalette: ["#66d9ef", "#fd971f", "#ae81ff", "#e6db74", "#f92672", "#a6e22e"],
    }),
    light: palette("light", {
      bg: "#f3f3ea", workspace: "#fdfdf8", panel: "#ffffff", panel2: "#f5f5ec", border: "#e2e2d5", borderStrong: "#cfcfbe",
      text: "#272822", textDim: "#57574a", textMuted: "#6e6a58", accent: "#8a7300", accentStrong: "#6f5c00", accent2: "#7a4fd1",
      onAccent: "#ffffff", warning: "#b85c00", chartBg: "#fdfdf8", grid: "#efefe6", crosshair: "#8c897a", up: "#4e7a00", down: "#c8175a",
      labelBg: "#272822", labelText: "#f8f8f2", drawing: "#0e7a96",
      drawingPalette: ["#0e7a96", "#8a7300", "#4e7a00", "#c8175a", "#7a4fd1", "#b85c00", "#272822", "#6e6a58"],
      indicatorPalette: ["#0e7a96", "#b85c00", "#7a4fd1", "#8a7300", "#c8175a", "#4e7a00"],
    }),
  },
  {
    id: "solarized",
    name: "Solarized",
    description: "Ethan Schoonover's precision palette: deep teal or warm cream, blue and yellow accents.",
    dark: palette("dark", {
      bg: "#00212b", workspace: "#002833", panel: "#002b36", panel2: "#073642", border: "#0d3f4c", borderStrong: "#1b5262",
      text: "#eee8d5", textDim: "#a5b3b3", textMuted: "#84999b", accent: "#3a9ae0", accentStrong: "#268bd2", accent2: "#b58900",
      onAccent: "#00141a", warning: "#cb4b16", chartBg: "#002b36", grid: "#063440", crosshair: "#657b83", up: "#9aae16", down: "#e8524f",
      labelBg: "#0e4a5a", labelText: "#fdf6e3", drawing: "#2aa198",
      drawingPalette: ["#2aa198", "#b58900", "#9aae16", "#e8524f", "#6c71c4", "#d33682", "#eee8d5", "#3a9ae0"],
      indicatorPalette: ["#3a9ae0", "#b58900", "#6c71c4", "#d33682", "#2aa198", "#cb4b16"],
    }),
    light: palette("light", {
      bg: "#eee8d5", workspace: "#fdf6e3", panel: "#fdf6e3", panel2: "#f5eedb", border: "#e4dcc4", borderStrong: "#d3c9ab",
      text: "#073642", textDim: "#4c626a", textMuted: "#5d7178", accent: "#1d75b5", accentStrong: "#1a6aa5", accent2: "#8a6800",
      onAccent: "#ffffff", warning: "#b5420f", chartBg: "#fdf6e3", grid: "#f0e9d4", crosshair: "#93a1a1", up: "#5e6d00", down: "#c72c28",
      labelBg: "#073642", labelText: "#fdf6e3", drawing: "#16807a",
      drawingPalette: ["#16807a", "#8a6800", "#5e6d00", "#c72c28", "#5257b0", "#b92c71", "#073642", "#1d75b5"],
      indicatorPalette: ["#1d75b5", "#8a6800", "#5257b0", "#b92c71", "#16807a", "#b5420f"],
    }),
  },
  {
    id: "ocean",
    name: "Ocean",
    description: "Deep-sea teal blues with aqua highlights and coral contrast.",
    dark: palette("dark", {
      bg: "#04141f", workspace: "#071d2b", panel: "#0a2333", panel2: "#0e2b3e", border: "#143648", borderStrong: "#1d4a61",
      text: "#e0f2fe", textDim: "#9ec3d6", textMuted: "#7aa1b4", accent: "#22d3ee", accentStrong: "#06b6d4", accent2: "#fb7185",
      onAccent: "#03161d", warning: "#fbbf24", chartBg: "#061a27", grid: "#0d2738", crosshair: "#5b8aa1", up: "#2dd4bf", down: "#fb7185",
      labelBg: "#1d4a61", labelText: "#f0f9ff", drawing: "#22d3ee",
      drawingPalette: ["#22d3ee", "#fbbf24", "#2dd4bf", "#fb7185", "#a5b4fc", "#f9a8d4", "#e0f2fe", "#38bdf8"],
      indicatorPalette: ["#22d3ee", "#fbbf24", "#a5b4fc", "#fb7185", "#38bdf8", "#f9a8d4"],
    }),
    light: palette("light", {
      bg: "#eef7fb", workspace: "#ffffff", panel: "#ffffff", panel2: "#f1f8fb", border: "#d4e7ef", borderStrong: "#b8d6e3",
      text: "#0b2b3c", textDim: "#3c6275", textMuted: "#507587", accent: "#0882a0", accentStrong: "#0e7490", accent2: "#e11d48",
      onAccent: "#ffffff", warning: "#b45309", chartBg: "#fbfeff", grid: "#e6f1f6", crosshair: "#7fa3b5", up: "#0d8a7e", down: "#e11d48",
      labelBg: "#0b2b3c", labelText: "#f0f9ff", drawing: "#0882a0",
      drawingPalette: ["#0882a0", "#b45309", "#0d8a7e", "#e11d48", "#4f46e5", "#be185d", "#0b2b3c", "#0369a1"],
      indicatorPalette: ["#0882a0", "#b45309", "#4f46e5", "#e11d48", "#0369a1", "#be185d"],
    }),
  },
  {
    id: "forest",
    name: "Forest",
    description: "Moss and bark: earthy olive darks, lime accent, warm wood tones.",
    dark: palette("dark", {
      bg: "#0d130e", workspace: "#121a13", panel: "#162018", panel2: "#1b271d", border: "#243326", borderStrong: "#324634",
      text: "#e6efe3", textDim: "#aebfaa", textMuted: "#899d85", accent: "#a3d65c", accentStrong: "#84cc16", accent2: "#d4a373",
      onAccent: "#0f1a05", warning: "#e9c46a", chartBg: "#111912", grid: "#1c271d", crosshair: "#6b7f67", up: "#4ade80", down: "#f2785c",
      labelBg: "#324634", labelText: "#f3f8f1", drawing: "#d4a373",
      drawingPalette: ["#d4a373", "#a3d65c", "#4ade80", "#f2785c", "#7dd3fc", "#e9c46a", "#e6efe3", "#c084fc"],
      indicatorPalette: ["#a3d65c", "#d4a373", "#7dd3fc", "#e9c46a", "#c084fc", "#f2785c"],
    }),
    light: palette("light", {
      bg: "#f1f4ec", workspace: "#fbfcf9", panel: "#ffffff", panel2: "#f2f6ee", border: "#dde6d6", borderStrong: "#c5d3bb",
      text: "#1a2a1b", textDim: "#475a45", textMuted: "#5c6f59", accent: "#4d7c0f", accentStrong: "#3f6212", accent2: "#92400e",
      onAccent: "#ffffff", warning: "#a16207", chartBg: "#fdfefb", grid: "#edf2e8", crosshair: "#8a9a85", up: "#15803d", down: "#c2410c",
      labelBg: "#1a2a1b", labelText: "#f3f8f1", drawing: "#92400e",
      drawingPalette: ["#92400e", "#4d7c0f", "#15803d", "#c2410c", "#0369a1", "#a16207", "#1a2a1b", "#7e22ce"],
      indicatorPalette: ["#4d7c0f", "#92400e", "#0369a1", "#a16207", "#7e22ce", "#c2410c"],
    }),
  },
  {
    id: "emerald",
    name: "Emerald",
    description: "Jewel-green depths with gold highlights — luxurious, high-contrast.",
    dark: palette("dark", {
      bg: "#03120d", workspace: "#061a13", panel: "#082119", panel2: "#0b2a20", border: "#11392b", borderStrong: "#1a4d3b",
      text: "#ecfdf5", textDim: "#a7d7c2", textMuted: "#7aac96", accent: "#34d399", accentStrong: "#10b981", accent2: "#fbbf24",
      onAccent: "#022014", warning: "#fbbf24", chartBg: "#05170f", grid: "#0c2a1e", crosshair: "#4f8a73", up: "#34d399", down: "#fb7185",
      labelBg: "#1a4d3b", labelText: "#f0fdf8", drawing: "#fbbf24",
      drawingPalette: ["#fbbf24", "#34d399", "#6ee7b7", "#fb7185", "#93c5fd", "#f0abfc", "#ecfdf5", "#fde68a"],
      indicatorPalette: ["#fbbf24", "#93c5fd", "#f0abfc", "#6ee7b7", "#fde68a", "#fb7185"],
    }),
    light: palette("light", {
      bg: "#ecf9f3", workspace: "#ffffff", panel: "#ffffff", panel2: "#f0faf5", border: "#cdeee0", borderStrong: "#a7dec7",
      text: "#052e22", textDim: "#2f5e4d", textMuted: "#477463", accent: "#059669", accentStrong: "#047857", accent2: "#a16207",
      onAccent: "#ffffff", warning: "#a16207", chartBg: "#fcfffd", grid: "#e3f5ed", crosshair: "#76a593", up: "#047857", down: "#e11d48",
      labelBg: "#052e22", labelText: "#f0fdf8", drawing: "#a16207",
      drawingPalette: ["#a16207", "#059669", "#047857", "#e11d48", "#1d4ed8", "#a21caf", "#052e22", "#b45309"],
      indicatorPalette: ["#a16207", "#1d4ed8", "#a21caf", "#059669", "#b45309", "#e11d48"],
    }),
  },
  {
    id: "amber",
    name: "Amber",
    description: "Warm terminal browns with amber accent and sky-blue contrast.",
    dark: palette("dark", {
      bg: "#120d06", workspace: "#1a1309", panel: "#1f170c", panel2: "#261d10", border: "#33271a", borderStrong: "#463624",
      text: "#fdf3e1", textDim: "#d3bf9c", textMuted: "#a8936f", accent: "#fbbf24", accentStrong: "#f59e0b", accent2: "#38bdf8",
      onAccent: "#1a1002", warning: "#fb923c", chartBg: "#17110a", grid: "#231a10", crosshair: "#8a7556", up: "#4ade80", down: "#f43f5e",
      labelBg: "#463624", labelText: "#fff8eb", drawing: "#fbbf24",
      drawingPalette: ["#fbbf24", "#38bdf8", "#4ade80", "#f43f5e", "#c4b5fd", "#fb923c", "#fdf3e1", "#f9a8d4"],
      indicatorPalette: ["#fbbf24", "#38bdf8", "#c4b5fd", "#fb923c", "#f9a8d4", "#4ade80"],
    }),
    light: palette("light", {
      bg: "#faf4e8", workspace: "#fffdf8", panel: "#ffffff", panel2: "#fcf5e8", border: "#efe2c8", borderStrong: "#e0cba3",
      text: "#2a1d0b", textDim: "#6b5432", textMuted: "#7e6644", accent: "#b45309", accentStrong: "#92400e", accent2: "#0369a1",
      onAccent: "#ffffff", warning: "#c2410c", chartBg: "#fffdf8", grid: "#f5ecda", crosshair: "#a8936f", up: "#15803d", down: "#be123c",
      labelBg: "#2a1d0b", labelText: "#fff8eb", drawing: "#b45309",
      drawingPalette: ["#b45309", "#0369a1", "#15803d", "#be123c", "#6d28d9", "#c2410c", "#2a1d0b", "#be185d"],
      indicatorPalette: ["#b45309", "#0369a1", "#6d28d9", "#c2410c", "#be185d", "#15803d"],
    }),
  },
  {
    id: "rose",
    name: "Rose",
    description: "Plum-black and blush with pink accents and teal / red candles.",
    dark: palette("dark", {
      bg: "#16090e", workspace: "#1e0d14", panel: "#241119", panel2: "#2c151f", border: "#3a1d2a", borderStrong: "#4f2939",
      text: "#fdecf2", textDim: "#e0aec0", textMuted: "#b8869a", accent: "#f472b6", accentStrong: "#ec4899", accent2: "#fbbf24",
      onAccent: "#1f0612", warning: "#fbbf24", chartBg: "#1c0c13", grid: "#2b1520", crosshair: "#8f5e72", up: "#2dd4bf", down: "#f87171",
      labelBg: "#4f2939", labelText: "#fff1f6", drawing: "#f472b6",
      drawingPalette: ["#f472b6", "#fbbf24", "#2dd4bf", "#f87171", "#a5b4fc", "#fda4af", "#fdecf2", "#c4b5fd"],
      indicatorPalette: ["#f472b6", "#fbbf24", "#a5b4fc", "#2dd4bf", "#fda4af", "#c4b5fd"],
    }),
    light: palette("light", {
      bg: "#fdf2f6", workspace: "#fffafc", panel: "#ffffff", panel2: "#fdf1f5", border: "#f6d5e1", borderStrong: "#ecb6ca",
      text: "#3b0a1e", textDim: "#7a3a54", textMuted: "#8f5068", accent: "#db2777", accentStrong: "#be185d", accent2: "#b45309",
      onAccent: "#ffffff", warning: "#b45309", chartBg: "#fffbfd", grid: "#fbeaf0", crosshair: "#c48aa0", up: "#0f766e", down: "#dc2626",
      labelBg: "#3b0a1e", labelText: "#fff1f6", drawing: "#db2777",
      drawingPalette: ["#db2777", "#b45309", "#0f766e", "#dc2626", "#4f46e5", "#9333ea", "#3b0a1e", "#0369a1"],
      indicatorPalette: ["#db2777", "#b45309", "#4f46e5", "#0f766e", "#9333ea", "#0369a1"],
    }),
  },
  {
    id: "violet",
    name: "Violet",
    description: "Indigo-violet night with lavender accent and cyan highlights.",
    dark: palette("dark", {
      bg: "#0e0a1a", workspace: "#140f24", panel: "#18122b", panel2: "#1e1735", border: "#2a2147", borderStrong: "#3a2f61",
      text: "#f1edff", textDim: "#bcb1e6", textMuted: "#9488c2", accent: "#a78bfa", accentStrong: "#7c3aed", accent2: "#22d3ee",
      onAccent: "#ffffff", warning: "#fbbf24", chartBg: "#120d22", grid: "#1f1838", crosshair: "#6e62a0", up: "#4ade80", down: "#f87171",
      labelBg: "#3a2f61", labelText: "#f5f3ff", drawing: "#22d3ee",
      drawingPalette: ["#22d3ee", "#a78bfa", "#4ade80", "#f87171", "#fbbf24", "#f0abfc", "#f1edff", "#818cf8"],
      indicatorPalette: ["#22d3ee", "#fbbf24", "#f0abfc", "#a78bfa", "#818cf8", "#4ade80"],
    }),
    light: palette("light", {
      bg: "#f5f3ff", workspace: "#fdfcff", panel: "#ffffff", panel2: "#f5f2ff", border: "#e2dcfb", borderStrong: "#cbc0f5",
      text: "#1e1338", textDim: "#4f4373", textMuted: "#645888", accent: "#7c3aed", accentStrong: "#6d28d9", accent2: "#0e7490",
      onAccent: "#ffffff", warning: "#b45309", chartBg: "#fefdff", grid: "#efebfd", crosshair: "#9a8fc4", up: "#15803d", down: "#dc2626",
      labelBg: "#1e1338", labelText: "#f5f3ff", drawing: "#0e7490",
      drawingPalette: ["#0e7490", "#7c3aed", "#15803d", "#dc2626", "#b45309", "#c026d3", "#1e1338", "#4338ca"],
      indicatorPalette: ["#0e7490", "#b45309", "#c026d3", "#7c3aed", "#4338ca", "#15803d"],
    }),
  },
];

const BY_ID = new Map(THEME_PRESETS.map((p) => [p.id, p]));

export function isThemePresetId(value: unknown): value is ThemePresetId {
  return typeof value === "string" && BY_ID.has(value as ThemePresetId);
}

export function themePreset(id: unknown): ThemePreset {
  return BY_ID.get(id as ThemePresetId) ?? BY_ID.get(DEFAULT_THEME_PRESET)!;
}

export function themePalette(id: unknown, mode: ThemeMode): ThemePalette {
  return themePreset(id)[mode];
}

/** CSS custom properties for a palette (the names the stylesheet and components use). */
export function cssVariables(p: ThemePalette): Record<string, string> {
  return {
    "--bg": p.bg,
    "--bg-elev": p.workspace,
    "--workspace": p.workspace,
    "--panel": p.panel,
    "--panel-2": p.panel2,
    "--toolbar": p.toolbar,
    "--border": p.border,
    "--border-strong": p.borderStrong,
    "--text": p.text,
    "--text-dim": p.textDim,
    "--text-muted": p.textMuted,
    "--accent": p.accent,
    "--accent-strong": p.accentStrong,
    "--accent-2": p.accent2,
    "--on-accent": p.onAccent,
    "--up": p.up,
    "--down": p.down,
    "--success": p.success,
    "--warn": p.warning,
    "--error": p.error,
    "--selected": p.selected,
    "--hover": p.hover,
    "--chip": p.hover,
    "--chart-bg": p.chartBg,
    "--grid": p.grid,
    "--tooltip-bg": p.tooltipBg,
    "--tooltip-text": p.tooltipText,
  };
}
