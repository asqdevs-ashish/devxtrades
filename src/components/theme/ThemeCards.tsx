"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAppStore, type ThemeSetting } from "@/store/useAppStore";
import { previewTheme, useActiveTheme } from "@/hooks/useTheme";
import { THEME_PRESETS, themePalette, type ThemeMode, type ThemePalette, type ThemePresetId } from "@/lib/theme/presets";
import { Icon } from "../icons";
import { Btn } from "../ui";
import { toast } from "../toast";

const MODES: Array<{ value: ThemeSetting; label: string; icon: string }> = [
  { value: "dark", label: "Dark", icon: "moon" },
  { value: "light", label: "Light", icon: "sun" },
  { value: "system", label: "System", icon: "monitor" },
];

/** Fixed sample candles (o, h, l, c) for the previews: the same shape in every theme so colours are comparable. */
const SAMPLE = [
  [52, 58, 46, 48], [48, 50, 40, 42], [42, 47, 38, 45], [45, 52, 44, 50], [50, 55, 47, 49],
  [49, 51, 41, 43], [43, 46, 36, 38], [38, 44, 35, 42], [42, 49, 41, 47], [47, 54, 45, 52], [52, 60, 50, 57],
];

/** A miniature chart drawn with the palette's own colours: candles, two EMAs, a trend line, axis tag, toolbar. */
export function ThemePreview({ palette, className = "" }: { palette: ThemePalette; className?: string }) {
  const y = (v: number) => 92 - v;
  const step = 12;
  const emaA = SAMPLE.map(([, , , c], i) => `${14 + i * step},${y(c + 4 - (i % 3))}`).join(" ");
  const emaB = SAMPLE.map((_, i) => `${14 + i * step},${y(50 - i * 0.6)}`).join(" ");
  const last = SAMPLE[SAMPLE.length - 1][3];
  return (
    <svg viewBox="0 0 160 90" className={`block h-auto w-full ${className}`} role="img" aria-hidden="true" preserveAspectRatio="none">
      <rect width="160" height="90" fill={palette.chartBg} />
      <rect width="160" height="11" fill={palette.toolbar} />
      <rect y="11" width="160" height="0.6" fill={palette.border} />
      <circle cx="6" cy="5.5" r="1.8" fill={palette.accent} />
      <rect x="11" y="3.5" width="18" height="4" rx="1" fill={palette.textMuted} opacity="0.7" />
      <rect x="32" y="3.5" width="10" height="4" rx="1" fill={palette.selected} />
      <rect x="132" y="2.5" width="22" height="6" rx="1.5" fill={palette.accentStrong} />
      {[30, 50, 70].map((gy) => (
        <line key={gy} x1="0" x2="140" y1={gy} y2={gy} stroke={palette.grid} strokeWidth="0.8" />
      ))}
      {[40, 80, 120].map((gx) => (
        <line key={gx} x1={gx} x2={gx} y1="11" y2="90" stroke={palette.grid} strokeWidth="0.8" />
      ))}
      <rect x="140" y="11" width="20" height="79" fill={palette.chartBg} />
      <line x1="140" x2="140" y1="11" y2="90" stroke={palette.border} strokeWidth="0.6" />
      {SAMPLE.map(([o, h, l, c], i) => {
        const x = 14 + i * step;
        const up = c >= o;
        const col = up ? palette.up : palette.down;
        return (
          <g key={i}>
            <line x1={x} x2={x} y1={y(h)} y2={y(l)} stroke={col} strokeWidth="0.9" />
            <rect x={x - 3} y={y(Math.max(o, c))} width="6" height={Math.max(1, Math.abs(c - o))} fill={col} />
            <rect x={x - 3} y={84} width="6" height={3 + (i % 4)} fill={up ? palette.volumeUp : palette.volumeDown} transform={`translate(0 ${-(i % 4)})`} />
          </g>
        );
      })}
      <polyline points={emaA} fill="none" stroke={palette.indicatorPalette[0]} strokeWidth="1.2" />
      <polyline points={emaB} fill="none" stroke={palette.indicatorPalette[1]} strokeWidth="1.2" />
      <line x1="10" y1={y(40)} x2="134" y2={y(56)} stroke={palette.drawing} strokeWidth="1" strokeDasharray="3 2" />
      <rect x="141" y={y(last) - 4} width="19" height="8" fill={palette.up} />
      <rect x="143" y={y(last) - 1.2} width="14" height="2.4" rx="0.6" fill={palette.chartBg} opacity="0.85" />
    </svg>
  );
}

function ModeSwitch({ value, onChange, size = "md" }: { value: ThemeSetting; onChange: (v: ThemeSetting) => void; size?: "sm" | "md" }) {
  return (
    <div role="radiogroup" aria-label="Theme mode" className="inline-flex overflow-hidden rounded-md border border-[var(--border)]" data-testid="theme-mode">
      {MODES.map((m) => (
        <button
          key={m.value}
          type="button"
          role="radio"
          aria-checked={value === m.value}
          data-mode={m.value}
          onClick={() => onChange(m.value)}
          className={`flex items-center gap-1.5 ${size === "sm" ? "px-2 py-1 text-[11px]" : "px-3 py-1.5 text-[12px]"} ${
            value === m.value ? "bg-[var(--selected)] text-[var(--text)]" : "text-[var(--text-dim)] hover:bg-[var(--hover)]"
          }`}
        >
          <Icon name={m.icon} size={12} /> {m.label}
        </button>
      ))}
    </div>
  );
}

/** Replaces the EMA colours with the theme's indicator palette (one undo step). Only on request: saved colours are kept otherwise. */
function useApplyThemeEmaColours() {
  const profile = useAppStore((s) => s.emaProfile);
  const setEmaList = useAppStore((s) => s.setEmaList);
  return (preset: ThemePresetId, mode: ThemeMode) => {
    const colours = themePalette(preset, mode).indicatorPalette;
    if (!profile.emas.length) return toast("No EMAs to recolour", "Add an EMA first.", "info");
    setEmaList(profile.emas.map((e, i) => ({ ...e, color: colours[i % colours.length] })));
    toast("EMA colours updated", "Ctrl+Z on the chart restores the previous colours.", "up");
  };
}

/**
 * Settings → Appearance → Colour themes. Hovering or focusing a card previews it across the whole app (chart included);
 * clicking selects it for preview with Apply / Cancel; nothing is saved until Apply.
 */
export function AppearanceSettings() {
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const active = useActiveTheme();
  const [pending, setPending] = useState<ThemePresetId | null>(null);
  const [hovered, setHovered] = useState<ThemePresetId | null>(null);
  const applyEmaColours = useApplyThemeEmaColours();
  const saved = settings.themePreset;

  useEffect(() => {
    const target = hovered ?? pending;
    previewTheme(target && target !== saved ? { preset: target, setting: null } : null);
  }, [hovered, pending, saved]);
  useEffect(() => () => previewTheme(null), []);

  const apply = () => {
    if (!pending) return;
    updateSettings({ themePreset: pending, themeVersion: 1 });
    toast("Theme applied", `${THEME_PRESETS.find((t) => t.id === pending)?.name} · saved to this account`, "up");
    setPending(null);
    setHovered(null);
  };

  const shown = THEME_PRESETS.find((t) => t.id === (pending ?? saved)) ?? THEME_PRESETS[0];

  return (
    <div className="flex flex-col gap-3" data-testid="appearance-settings">
      <section className="panel rounded-md p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[12px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">Mode</h2>
          <ModeSwitch value={settings.theme} onChange={(theme) => updateSettings({ theme })} />
        </div>
        <p className="text-[11px] text-[var(--text-muted)]">
          Every colour theme has a dark and a light version. System follows your operating system and switches automatically.
        </p>
      </section>

      <section className="panel rounded-md p-3" aria-labelledby="colour-themes-title">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="colour-themes-title" className="text-[12px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">
            Colour themes
          </h2>
          <span className="text-[11px] text-[var(--text-muted)]">
            Hover or tap to preview · Apply to keep. Your drawings, EMA colours, zoom and layout stay as they are.
          </span>
        </div>

        {pending && pending !== saved ? (
          <div
            className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-xl flex-wrap items-center gap-2 rounded-lg border border-[var(--accent)] bg-[var(--panel-2)] px-3 py-2 text-[12px] shadow-[0_12px_32px_rgba(0,0,0,0.35)]"
            data-testid="theme-preview-bar"
            role="status"
          >
            <span>
              Previewing <b>{shown.name}</b> ({active.mode}). Nothing is saved yet.
            </span>
            <span className="ml-auto flex gap-1.5">
              <Btn onClick={() => setPending(null)}>Cancel</Btn>
              <Btn variant="primary" onClick={apply} data-testid="theme-apply">
                Apply theme
              </Btn>
            </span>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" role="listbox" aria-label="Colour themes">
          {THEME_PRESETS.map((t) => {
            const isSaved = t.id === saved;
            const isPending = t.id === pending;
            const palette = t[active.mode];
            return (
              <button
                key={t.id}
                type="button"
                role="option"
                aria-selected={isPending || (!pending && isSaved)}
                data-testid={`theme-card-${t.id}`}
                data-theme-id={t.id}
                className={`group flex flex-col overflow-hidden rounded-md border text-left transition-colors ${
                  isPending
                    ? "border-[var(--accent)] ring-2 ring-[color-mix(in_srgb,var(--accent)_45%,transparent)]"
                    : isSaved
                      ? "border-[var(--accent)]"
                      : "border-[var(--border)] hover:border-[var(--border-strong)]"
                }`}
                onMouseEnter={() => setHovered(t.id)}
                onMouseLeave={() => setHovered(null)}
                onFocus={() => setHovered(t.id)}
                onBlur={() => setHovered(null)}
                onClick={() => setPending(isSaved ? null : t.id)}
              >
                <ThemePreview palette={palette} />
                <span className="flex items-start gap-2 border-t border-[var(--border)] bg-[var(--panel-2)] px-2.5 py-2">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text)]">
                      {t.name}
                      {isSaved ? (
                        <span className="chip text-[9px]" style={{ color: "var(--accent)" }}>
                          IN USE
                        </span>
                      ) : null}
                    </span>
                    <span className="text-[11px] leading-snug text-[var(--text-muted)]">{t.description}</span>
                  </span>
                  <span className="flex shrink-0 gap-1 pt-0.5" aria-hidden="true">
                    {[t.dark, t.light].map((p, i) => (
                      <span
                        key={i}
                        className="h-3.5 w-3.5 rounded-full border border-[var(--border-strong)]"
                        style={{ background: `linear-gradient(135deg, ${p.chartBg} 50%, ${p.accent} 50%)` }}
                      />
                    ))}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="panel rounded-md p-3">
        <h2 className="mb-1 text-[12px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">EMA colours</h2>
        <p className="mb-2 text-[11px] text-[var(--text-muted)]">
          Changing the theme never recolours your saved EMAs or drawings. To use this theme&apos;s indicator colours for your EMAs, apply
          them here (undo with Ctrl+Z on the chart).
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex gap-1" aria-hidden="true">
            {themePalette(saved, active.mode).indicatorPalette.map((c) => (
              <span key={c} className="h-4 w-4 rounded" style={{ background: c }} />
            ))}
          </span>
          <Btn onClick={() => applyEmaColours(saved, active.mode)} data-testid="apply-theme-ema-colours">
            Use {THEME_PRESETS.find((t) => t.id === saved)?.name} colours for EMAs
          </Btn>
        </div>
      </section>
    </div>
  );
}

/** Top-bar quick selector: hover previews, click applies, mode switch included. */
export function QuickThemeMenu() {
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const active = useActiveTheme();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
      previewTheme(null);
    };
  }, [open]);

  return (
    <div className="relative" ref={wrap}>
      <button
        type="button"
        className="tool-grid-btn"
        aria-label="Colour theme"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Colour theme"
        data-testid="quick-theme-button"
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="palette" size={15} />
      </button>
      {open ? (
        <div className="ctx-menu right-0 top-[calc(100%+6px)] w-[260px]" style={{ position: "absolute" }} role="menu" data-testid="quick-theme-menu">
          <div className="flex flex-col gap-1.5 px-1 pb-1.5 pt-0.5">
            <span className="ctx-heading px-1">Colour theme</span>
            <ModeSwitch size="sm" value={settings.theme} onChange={(theme) => updateSettings({ theme })} />
          </div>
          <div className="ctx-sep" />
          <div onMouseLeave={() => previewTheme(null)}>
            {THEME_PRESETS.map((t) => {
              const p = t[active.mode];
              const current = t.id === settings.themePreset;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={current}
                  className="ctx-item"
                  data-testid={`quick-theme-${t.id}`}
                  onMouseEnter={() => previewTheme({ preset: t.id, setting: null })}
                  onFocus={() => previewTheme({ preset: t.id, setting: null })}
                  onClick={() => {
                    previewTheme(null);
                    updateSettings({ themePreset: t.id, themeVersion: 1 });
                    setOpen(false);
                  }}
                >
                  <span className="flex h-4 w-9 shrink-0 overflow-hidden rounded border border-[var(--border-strong)]" aria-hidden="true">
                    <span className="flex-1" style={{ background: p.chartBg }} />
                    <span className="flex-1" style={{ background: p.up }} />
                    <span className="flex-1" style={{ background: p.down }} />
                    <span className="flex-1" style={{ background: p.accent }} />
                  </span>
                  <span className="flex-1">{t.name}</span>
                  {current ? <Icon name="check" size={13} className="text-[var(--accent)]" /> : null}
                </button>
              );
            })}
          </div>
          <div className="ctx-sep" />
          <Link href="/settings?tab=appearance" className="ctx-item" onClick={() => setOpen(false)}>
            <span className="ctx-icon">
              <Icon name="sliders" size={13} />
            </span>
            All appearance settings
          </Link>
        </div>
      ) : null}
    </div>
  );
}

/** Compact preset strip for the mobile menu sheet and the chart settings dialog. */
export function ThemeSwatchRow({ onPicked, showMode = true }: { onPicked?: () => void; showMode?: boolean }) {
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const active = useActiveTheme();
  return (
    <div className="flex flex-col gap-2">
      {showMode ? <ModeSwitch size="sm" value={settings.theme} onChange={(theme) => updateSettings({ theme })} /> : null}
      <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4" role="radiogroup" aria-label="Colour theme">
        {THEME_PRESETS.map((t) => {
          const p = t[active.mode];
          const current = t.id === settings.themePreset;
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={current}
              data-testid={`swatch-theme-${t.id}`}
              className={`flex flex-col overflow-hidden rounded border text-left text-[11px] ${current ? "border-[var(--accent)]" : "border-[var(--border)]"}`}
              onClick={() => {
                updateSettings({ themePreset: t.id, themeVersion: 1 });
                onPicked?.();
              }}
            >
              <span className="flex h-5" aria-hidden="true">
                <span className="flex-[2]" style={{ background: p.chartBg }} />
                <span className="flex-1" style={{ background: p.up }} />
                <span className="flex-1" style={{ background: p.down }} />
                <span className="flex-1" style={{ background: p.accent }} />
              </span>
              <span className={`px-1.5 py-1 ${current ? "text-[var(--accent)]" : "text-[var(--text-dim)]"}`}>{t.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
