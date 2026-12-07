import { cssVariables, themePalette, type ThemeMode, type ThemePresetId } from "./presets";

/**
 * Store-free theme helpers. The sign-in page uses these directly: it must NOT load the workspace store (a store that
 * hydrates on /login would write default data to the local cache).
 */

/** Non-sensitive appearance cache read by the inline script in app/layout.tsx (first paint, sign-in page). */
export const THEME_CACHE_KEY = "devxtrades-theme";

/** Applies a palette to the document (CSS variables, .light class, color-scheme, theme-color) and caches it. */
export function applyThemeToDocument(preset: ThemePresetId, mode: ThemeMode, cache = true): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const palette = themePalette(preset, mode);
  const vars = cssVariables(palette);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.classList.toggle("light", mode === "light");
  root.dataset.theme = preset;
  root.dataset.mode = mode;
  root.style.colorScheme = mode;
  const meta = document.querySelector('meta[name="theme-color"]:not([media])') as HTMLMetaElement | null;
  if (meta) meta.content = palette.workspace;
  else {
    for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) m.content = palette.workspace;
  }
  if (cache) {
    try {
      window.localStorage.setItem(THEME_CACHE_KEY, JSON.stringify({ v: 1, preset, mode, vars }));
    } catch {
      /* storage full / disabled: the next load simply starts with the default palette */
    }
  }
}
