"use client";

import { useAppStore, type ThemeSetting } from "@/store/useAppStore";
import { CHART_TYPE_LABELS, type ChartType, type DrawingMode, type ScaleMode } from "@/lib/chart/types";
import { Toggle } from "../ui";
import { ThemeSwatchRow } from "../theme/ThemeCards";

function Section({ title, children, hint }: { title: string; children: React.ReactNode; hint?: string }) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">{title}</h3>
        {hint ? <span className="text-[11px] text-[var(--text-muted)]">{hint}</span> : null}
      </div>
      {children}
    </section>
  );
}

function Choice<T extends string>({
  name,
  value,
  options,
  onChange,
}: {
  name: string;
  value: T;
  options: Array<{ value: T; label: string; hint?: string }>;
  onChange: (v: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={name} className="grid gap-1.5 sm:grid-cols-2">
      {options.map((o) => (
        <label
          key={o.value}
          className={`flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2 text-[12px] ${
            value === o.value
              ? "border-[color-mix(in_srgb,var(--accent)_55%,transparent)] bg-[color-mix(in_srgb,var(--accent)_10%,transparent)] text-[var(--text)]"
              : "border-[var(--border)] text-[var(--text-dim)] hover:border-[var(--border-strong)]"
          }`}
        >
          <input type="radio" name={name} className="mt-0.5" checked={value === o.value} onChange={() => onChange(o.value)} />
          <span className="flex flex-col">
            <span className="font-medium">{o.label}</span>
            {o.hint ? <span className="text-[11px] text-[var(--text-muted)]">{o.hint}</span> : null}
          </span>
        </label>
      ))}
    </div>
  );
}

/** Theme, chart and drawing preferences. Used by Settings → Chart and by the chart's settings dialog. */
export function ChartPreferences({ compact = false }: { compact?: boolean }) {
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  return (
    <div className={`flex flex-col ${compact ? "gap-4" : "gap-5"}`}>
      <Section title="Colour theme" hint="12 themes, each with dark and light. More in Settings → Appearance.">
        <ThemeSwatchRow showMode={false} />
      </Section>

      <Section title="Theme">
        <Choice<ThemeSetting>
          name="Theme"
          value={settings.theme}
          onChange={(theme) => updateSettings({ theme })}
          options={[
            { value: "dark", label: "Dark" },
            { value: "light", label: "Light" },
            { value: "system", label: "System", hint: "Follows the operating system setting" },
          ]}
        />
      </Section>

      <Section title="Drawing behaviour" hint="What happens after you finish a drawing">
        <Choice<DrawingMode>
          name="Drawing behaviour"
          value={settings.drawingMode ?? "return"}
          onChange={(drawingMode) => updateSettings({ drawingMode })}
          options={[
            { value: "return", label: "Return to Cursor After Drawing", hint: "Default. Pan the chart or move the new object right away." },
            { value: "stay", label: "Keep Drawing Mode Active", hint: "Draw several objects in a row; Esc returns to the cursor." },
          ]}
        />
        <div className="flex flex-wrap gap-4">
          <Toggle checked={Boolean(settings.magnet)} onChange={(v) => updateSettings({ magnet: v })} label="Magnet (snap to OHLC)" />
        </div>
      </Section>

      <Section title="Chart">
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-[11px] text-[var(--text-muted)]">
            Chart type
            <select className="input" value={settings.chartType} onChange={(e) => updateSettings({ chartType: e.target.value as ChartType })}>
              {Object.entries(CHART_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-[var(--text-muted)]">
            Price scale
            <select className="input" value={settings.scaleMode} onChange={(e) => updateSettings({ scaleMode: e.target.value as ScaleMode })}>
              <option value="linear">Linear</option>
              <option value="log">Logarithmic</option>
              <option value="percent">Percent</option>
            </select>
          </label>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <Toggle checked={settings.showGrid} onChange={(v) => updateSettings({ showGrid: v })} label="Grid" />
          <Toggle checked={settings.showVolume} onChange={(v) => updateSettings({ showVolume: v })} label="Volume pane" />
          <Toggle checked={settings.showSessions} onChange={(v) => updateSettings({ showSessions: v })} label="Session overlay" />
          <Toggle checked={settings.showVolumeProfile} onChange={(v) => updateSettings({ showVolumeProfile: v })} label="Volume profile" />
          <Toggle checked={settings.syncCrosshair} onChange={(v) => updateSettings({ syncCrosshair: v })} label="Sync crosshair (multi-chart)" />
          <Toggle checked={settings.syncInterval} onChange={(v) => updateSettings({ syncInterval: v })} label="Sync interval (multi-chart)" />
        </div>
      </Section>

      <Section title="Panes">
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
          Drag the line between the price pane and Volume / RSI / MACD to resize them.
          <button className="btn" onClick={() => updateSettings({ paneWeights: {} })}>
            Reset pane heights
          </button>
        </div>
      </Section>
    </div>
  );
}
