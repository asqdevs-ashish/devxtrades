"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useAppStore, type ThemeSetting } from "@/store/useAppStore";
import { chartThemeFor } from "@/lib/theme/chartTheme";
import { DEFAULT_THEME_PRESET, isThemePresetId, type ThemeMode, type ThemePresetId } from "@/lib/theme/presets";
import { applyThemeToDocument, THEME_CACHE_KEY } from "@/lib/theme/applyTheme";
import type { ChartTheme } from "@/lib/chart/types";

const QUERY = "(prefers-color-scheme: light)";
export { THEME_CACHE_KEY, applyThemeToDocument };

function subscribeSystem(cb: () => void): () => void {
  if (typeof window === "undefined" || !window.matchMedia) return () => undefined;
  const mq = window.matchMedia(QUERY);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

function systemIsLight(): boolean {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.(QUERY).matches);
}

export function resolveTheme(setting: ThemeSetting, systemLight: boolean): ThemeMode {
  if (setting === "system") return systemLight ? "light" : "dark";
  return setting === "light" ? "light" : "dark";
}

// ─── Preview (hover a theme card: the whole app, chart included, shows it until the pointer leaves) ────────────

interface Preview {
  preset: ThemePresetId;
  setting: ThemeSetting | null;
}
let preview: Preview | null = null;
const previewListeners = new Set<() => void>();

export function previewTheme(next: Preview | null): void {
  if (preview?.preset === next?.preset && preview?.setting === next?.setting) return;
  preview = next;
  for (const l of previewListeners) l();
}

function usePreview(): Preview | null {
  return useSyncExternalStore(
    (cb) => {
      previewListeners.add(cb);
      return () => previewListeners.delete(cb);
    },
    () => preview,
    () => null,
  );
}

/** The theme actually shown (preview first, then the saved choice): preset + resolved Dark/Light. */
export function useActiveTheme(): { preset: ThemePresetId; mode: ThemeMode; setting: ThemeSetting; previewing: boolean } {
  const setting = useAppStore((s) => s.settings.theme);
  const saved = useAppStore((s) => s.settings.themePreset);
  const systemLight = useSyncExternalStore(subscribeSystem, systemIsLight, () => false);
  const p = usePreview();
  const effectiveSetting = p?.setting ?? setting;
  const preset = isThemePresetId(p?.preset ?? saved) ? (p?.preset ?? saved) : DEFAULT_THEME_PRESET;
  return { preset, mode: resolveTheme(effectiveSetting, systemLight), setting: effectiveSetting, previewing: Boolean(p) };
}

/** Back-compat: the Dark/Light mode actually shown. */
export function useResolvedTheme(): ThemeMode {
  return useActiveTheme().mode;
}

/** Canvas chart colours for the active theme (memoised; identity changes only when the theme does). */
export function useChartTheme(): ChartTheme {
  const { preset, mode } = useActiveTheme();
  return useMemo(() => chartThemeFor(preset, mode), [preset, mode]);
}

/**
 * Keeps the document in step with the active theme on every private page. Until the workspace is restored the inline
 * script in layout.tsx has already applied the cached theme, so nothing is touched before hydration (no flash).
 */
export function ThemeManager() {
  const hydrated = useAppStore((s) => s.hydrated);
  const { preset, mode, previewing } = useActiveTheme();
  useEffect(() => {
    if (!hydrated) return;
    applyThemeToDocument(preset, mode, !previewing);
  }, [hydrated, preset, mode, previewing]);
  return null;
}
