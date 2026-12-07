"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useAppStore, type ThemeSetting } from "@/store/useAppStore";

const QUERY = "(prefers-color-scheme: light)";

function subscribeSystem(cb: () => void): () => void {
  if (typeof window === "undefined" || !window.matchMedia) return () => undefined;
  const mq = window.matchMedia(QUERY);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

function systemIsLight(): boolean {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.(QUERY).matches);
}

export function resolveTheme(setting: ThemeSetting, systemLight: boolean): "dark" | "light" {
  if (setting === "system") return systemLight ? "light" : "dark";
  return setting === "light" ? "light" : "dark";
}

/** The theme actually shown: the user's choice, or the OS preference when set to "system". */
export function useResolvedTheme(): "dark" | "light" {
  const setting = useAppStore((s) => s.settings.theme);
  const systemLight = useSyncExternalStore(subscribeSystem, systemIsLight, () => false);
  return resolveTheme(setting, systemLight);
}

/**
 * Keeps <html class="light"> and color-scheme in step with the setting on every page.
 * Before the workspace is restored the inline script in layout.tsx has already applied the saved theme,
 * so nothing is touched until hydration (no flash of the wrong theme).
 */
export function ThemeManager() {
  const hydrated = useAppStore((s) => s.hydrated);
  const theme = useResolvedTheme();
  useEffect(() => {
    if (!hydrated) return;
    const root = document.documentElement;
    root.classList.toggle("light", theme === "light");
    root.style.colorScheme = theme;
    const meta = document.querySelector('meta[name="theme-color"]:not([media])') as HTMLMetaElement | null;
    if (meta) meta.content = theme === "light" ? "#f5f7fb" : "#070b13";
  }, [hydrated, theme]);
  return null;
}
