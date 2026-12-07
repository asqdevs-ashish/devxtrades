# Theme guide

DEVXTRADES has **12 colour themes**, each with a **dark** and a **light** palette, and three modes:
**Dark**, **Light** and **System** (follows the operating system and switches live when it changes).

## The 12 themes

| Theme | Character |
|---|---|
| Midnight (default) | Deep navy with sky-blue accents — the original DEVXTRADES look |
| Graphite | Neutral charcoal greys, safety-orange accent, classic teal / red candles |
| Nord | Arctic slate blues and frost cyan, soft aurora candle colours |
| Dracula | Grey-violet night with neon purple, pink and green (cream in light mode) |
| Monokai | Warm olive-black with Monokai yellow, lime and magenta |
| Solarized | The Solarized palette: deep teal or warm cream, blue and yellow accents |
| Ocean | Deep-sea teal blues with aqua highlights and coral contrast |
| Forest | Moss and bark: earthy olive darks, lime accent, warm wood tones |
| Emerald | Jewel-green depths with gold highlights |
| Amber | Warm terminal browns with amber accent and sky-blue contrast |
| Rose | Plum-black and blush with pink accents, teal / red candles |
| Violet | Indigo-violet night with lavender accent and cyan highlights |

Screenshots of all 24 combinations: `test-results/production-readiness/themes/<theme>-<mode>.png`; the theme picker:
`test-results/production-readiness/06a-theme-previews-dark.png` / `06b-…-light.png`.

## Where to change it

| Place | How it works |
|---|---|
| **Settings → Appearance → Colour themes** | A card per theme with a live mini-chart preview. Hover (or keyboard focus) previews the theme on the whole app; **click** selects it and shows a bar with **Apply** / **Cancel**. Cancel (or leaving without Apply) restores the previous theme. The Dark / Light / System switch is at the top |
| Top bar → **palette button** (desktop, tablet) | Quick menu: the 12 themes (hover previews, click applies) and the mode switch; link to the full settings |
| Phone → **Menu (☰)** | Theme swatches + mode |
| Chart → **Settings (gear)** | "Colour theme" swatches next to the chart options |

Nothing reloads: the page and the chart repaint in place. Chart zoom, scroll position, layout, panel sizes, EMAs,
indicators and drawings are untouched.

## What a theme changes — and what it does not

A palette (`src/lib/theme/presets.ts`) defines: app background, workspace / panel / toolbar surfaces, borders, three
text levels, accents, success / warning / error, selection and hover, and for the chart: background, grid, crosshair,
up / down candles, volume, axis labels, tooltips, pane separators, the default colour for **new** drawings, the
drawing colour swatches and default indicator colours.

Kept as you set them:

- **Drawings** keep the colours stored with each object. Only text that uses the "theme default" colour follows
  the theme (so a label never disappears on a light background).
- **EMA lines** keep their colours (they are part of the global EMA profile). If you want the new theme's indicator
  colours, Settings → Appearance → **Use <theme> colours for EMAs** applies them once to every EMA (you can still edit
  each EMA afterwards).
- Zoom, visible range, price scale, layouts, panel sizes.

## How it works (for developers)

| Piece | File |
|---|---|
| 12 presets × 2 palettes, `cssVariables()` | `src/lib/theme/presets.ts` |
| Readability tests (WCAG contrast: text ≥ 7:1 on panels, labels ≥ 4.5:1, candles / indicators ≥ 3:1, grid visible but quiet, up ≠ down) | `src/lib/theme/presets.test.ts`, `src/lib/theme/contrast.ts` |
| Applying CSS variables, `.light` class, `color-scheme`, `theme-color` (store-free; the sign-in page uses it) | `src/lib/theme/applyTheme.ts` |
| **Chart engine adapter**: the canvas cannot read CSS variables, so `chartThemeFor(preset, mode)` builds a `ChartTheme` object passed to `engine.setOptions({ theme })` | `src/lib/theme/chartTheme.ts` |
| React hooks (`useTheme`, `useChartTheme`), System mode listener | `src/hooks/useTheme.ts` |
| UI: cards, previews, quick menu, swatches | `src/components/theme/ThemeCards.tsx` |
| First paint without a flash: inline script reads the cached palette (`localStorage["devxtrades-theme"]`, appearance only, no data) | `src/app/layout.tsx` |

**Storage:** `settings.themePreset` + `settings.theme` (dark / light / system) + `settings.themeVersion` in the
workspace settings, saved to the database (SQLite locally, Turso on Vercel) like every other preference, so the same
theme appears on every signed-in device. The workspace store is versioned (v4 added the preset); an unknown or
missing preset falls back to Midnight. The small `devxtrades-theme` cache only makes the first paint (and the sign-in
page) use the right colours; it is not a source of truth and is kept on sign-out because it contains no data.

## Adding a theme

1. Add the id to `THEME_PRESET_IDS` and a `{ id, name, description, dark: palette("dark", {...}), light: palette("light", {...}) }`
   entry to `THEME_PRESETS` in `src/lib/theme/presets.ts` (6-digit hex colours only — the chart engine appends alpha).
2. `npx vitest run src/lib/theme` — the contrast test lists every colour that is too faint.
3. Update the "exactly 12" assertions in `src/lib/theme/presets.test.ts` and `e2e/themes.spec.ts` if the number changes.
4. `npx playwright test e2e/themes.spec.ts` renders every theme × mode on the workspace and checks CSS variables,
   the chart canvas pixels, candle contrast, menus / dialogs, and that zoom, EMA and drawings survive the switch.
