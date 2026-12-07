"use client";

import { useState } from "react";
import { DEFAULT_EMA_PRESETS, EMA_LINE_WIDTHS, EMA_MAX_LENGTH, EMA_MIN_LENGTH, EMA_SOURCES, findDuplicate } from "@/lib/chart/emaProfile";
import { useAppStore, type GlobalEma } from "@/store/useAppStore";
import { Btn } from "../ui";
import { Icon } from "../icons";
import { toast } from "../toast";

const SOURCE_LABEL: Record<string, string> = { close: "Close", open: "Open", high: "High", low: "Low", hl2: "HL2", hlc3: "HLC3", ohlc4: "OHLC4" };

/**
 * Editor of the global EMA profile. Every change is written to the one shared profile, so all charts (any instrument,
 * timeframe, 1/2/4-chart layout) update at once; the store autosaves it to SQLite. `chartKey` is the chart whose undo
 * history records the change (Ctrl+Z on that chart restores the previous EMA set everywhere).
 */
export function GlobalEmaEditor({ chartKey }: { chartKey?: string }) {
  const profile = useAppStore((s) => s.emaProfile);
  const addEma = useAppStore((s) => s.addEma);
  const updateEma = useAppStore((s) => s.updateEma);
  const removeEma = useAppStore((s) => s.removeEma);
  const updateEmaDisplay = useAppStore((s) => s.updateEmaDisplay);
  const saveEmaTemplate = useAppStore((s) => s.saveEmaTemplate);
  const applyIndicatorTemplate = useAppStore((s) => s.applyIndicatorTemplate);
  const deleteIndicatorTemplate = useAppStore((s) => s.deleteIndicatorTemplate);
  const templates = useAppStore((s) => s.indicatorTemplates);
  const slots = useAppStore((s) => s.slots);
  const activeSlot = useAppStore((s) => s.activeSlot);
  const [customLength, setCustomLength] = useState("34");
  const [templateName, setTemplateName] = useState("");

  const key = chartKey ?? `${slots[activeSlot]?.instrumentId}|${slots[activeSlot]?.timeframe}`;
  const emaTemplates = templates.filter((t) => t.kind === "ema");

  const add = (length: number, color?: string) => {
    const res = addEma({ length, color }, key);
    if (!res.ok) toast("EMA not added", res.reason, "info");
  };
  const update = (e: GlobalEma, patch: Partial<Omit<GlobalEma, "id">>): boolean => {
    const res = updateEma(e.id, patch, key);
    if (!res.ok) toast("EMA not changed", res.reason, "info");
    return res.ok;
  };

  return (
    <section className="rounded-md border border-[var(--border)] bg-[var(--panel-2)] p-3" data-testid="ema-global" aria-label="Global EMA settings">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          EMA · global <span className="normal-case tracking-normal">({profile.emas.length})</span>
        </h4>
        <span className="text-[10px] text-[var(--text-muted)]">
          Same EMA settings on every chart; each chart computes the values from its own candles. Saved automatically.
        </span>
      </div>

      <div className="flex flex-col divide-y divide-[var(--border)] rounded border border-[var(--border)] bg-[var(--panel)]">
        {profile.emas.length === 0 ? <p className="p-2 text-[11px] text-[var(--text-muted)]">No EMAs. Add one below; it appears on every chart.</p> : null}
        {profile.emas.map((e) => (
          <div
            key={e.id}
            className="flex flex-wrap items-center gap-1.5 px-2 py-1.5"
            data-testid="ema-row"
            data-length={e.length}
            data-source={e.source}
            data-visible={e.visible ? "1" : "0"}
          >
            <input
              type="color"
              className="h-6 w-8 shrink-0 cursor-pointer rounded border border-[var(--border)] bg-transparent p-0"
              value={e.color}
              onChange={(ev) => update(e, { color: ev.target.value })}
              aria-label={`EMA ${e.length} colour`}
              title="Colour (all charts)"
            />
            <span className="text-[11px] font-semibold" style={{ color: e.color, opacity: e.visible ? 1 : 0.45 }}>
              EMA
            </span>
            <input
              key={`${e.id}:${e.length}`}
              type="number"
              inputMode="numeric"
              min={EMA_MIN_LENGTH}
              max={EMA_MAX_LENGTH}
              step={1}
              defaultValue={e.length}
              className="input num px-1.5 py-0.5"
              style={{ width: 64 }}
              aria-label={`EMA ${e.length} length`}
              title="Length (press Enter or leave the field to apply to every chart)"
              onBlur={(ev) => {
                const n = Number(ev.currentTarget.value);
                if (n === e.length) return;
                if (!update(e, { length: n })) ev.currentTarget.value = String(e.length);
              }}
              onKeyDown={(ev) => {
                if (ev.key === "Enter") ev.currentTarget.blur();
                if (ev.key === "Escape") {
                  ev.currentTarget.value = String(e.length);
                  ev.stopPropagation();
                }
              }}
            />
            <select className="input px-1 py-0.5 text-[11px]" style={{ width: 76 }} value={e.source} onChange={(ev) => update(e, { source: ev.target.value })} aria-label={`EMA ${e.length} source`} title="Price source">
              {EMA_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {SOURCE_LABEL[s]}
                </option>
              ))}
            </select>
            <select
              className="input px-1 py-0.5 text-[11px]"
              style={{ width: 64 }}
              value={String(e.lineWidth)}
              onChange={(ev) => update(e, { lineWidth: Number(ev.target.value) })}
              aria-label={`EMA ${e.length} line width`}
              title="Line width"
            >
              {EMA_LINE_WIDTHS.map((w) => (
                <option key={w} value={String(w)}>
                  {w}px
                </option>
              ))}
            </select>
            <select
              className="input px-1 py-0.5 text-[11px]"
              style={{ width: 80 }}
              value={e.lineStyle}
              onChange={(ev) => update(e, { lineStyle: ev.target.value as GlobalEma["lineStyle"] })}
              aria-label={`EMA ${e.length} line style`}
              title="Line style"
            >
              <option value="solid">Solid</option>
              <option value="dashed">Dashed</option>
              <option value="dotted">Dotted</option>
            </select>
            <span className="ml-auto flex items-center gap-0.5">
              <button
                type="button"
                className="tool-grid-btn"
                aria-pressed={!e.visible}
                aria-label={e.visible ? `Hide EMA ${e.length}` : `Show EMA ${e.length}`}
                title={e.visible ? "Hide on every chart" : "Show on every chart"}
                onClick={() => update(e, { visible: !e.visible })}
              >
                <Icon name="eye" size={14} style={{ opacity: e.visible ? 1 : 0.35 }} />
              </button>
              <button
                type="button"
                className="tool-grid-btn"
                aria-label={`Remove EMA ${e.length}`}
                title="Remove from every chart"
                onClick={() => removeEma(e.id, key)}
              >
                <Icon name="trash" size={14} />
              </button>
            </span>
          </div>
        ))}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {DEFAULT_EMA_PRESETS.map((p) => {
          const existing = findDuplicate(profile.emas, { length: p.length, source: "close" });
          const shown = Boolean(existing?.visible);
          return (
            <button
              key={p.length}
              type="button"
              className={`btn ${shown ? "btn-active" : ""}`}
              style={shown ? { color: p.color, borderColor: p.color } : { color: p.color }}
              onClick={() => add(p.length, p.color)}
              disabled={shown}
              title={shown ? `EMA ${p.length} is already on every chart` : existing ? `Show EMA ${p.length} again` : `Add EMA ${p.length} to every chart`}
            >
              EMA {p.length}
            </button>
          );
        })}
        <span className="mx-1 h-4 w-px bg-[var(--border)]" />
        <input
          type="number"
          inputMode="numeric"
          className="input num px-1.5 py-1"
          style={{ width: 72 }}
          min={EMA_MIN_LENGTH}
          max={EMA_MAX_LENGTH}
          value={customLength}
          onChange={(ev) => setCustomLength(ev.target.value)}
          onKeyDown={(ev) => ev.key === "Enter" && add(Number(customLength))}
          aria-label="Custom EMA length"
        />
        <Btn variant="primary" onClick={() => add(Number(customLength))} aria-label="Add custom EMA">
          <Icon name="plus" size={13} /> Add EMA
        </Btn>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[var(--text-dim)]">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={profile.display.showLegend} onChange={(ev) => updateEmaDisplay({ showLegend: ev.target.checked })} />
          EMA values in chart legend
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={profile.display.showAxisLabels} onChange={(ev) => updateEmaDisplay({ showAxisLabels: ev.target.checked })} />
          EMA value tags on price scale
        </label>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-[var(--border)] pt-2" data-testid="ema-templates">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">EMA templates</span>
        <input
          className="input px-1.5 py-1 text-[11px]"
          style={{ width: 144 }}
          placeholder="EMA set name"
          aria-label="EMA template name"
          value={templateName}
          onChange={(ev) => setTemplateName(ev.target.value)}
        />
        <Btn
          onClick={() => {
            saveEmaTemplate(templateName || "EMA set");
            toast("EMA template saved", `${templateName || "EMA set"} · ${profile.emas.length} EMAs`, "up");
            setTemplateName("");
          }}
        >
          Save EMA set
        </Btn>
        {emaTemplates.map((t) => (
          <span key={t.id} className="inline-flex items-center overflow-hidden rounded border border-[var(--border)] text-[11px]">
            <button className="px-2 py-1 hover:bg-[var(--chip)]" onClick={() => applyIndicatorTemplate(t.id, key)} title="Use this EMA set on every chart">
              {t.name} <span className="text-[var(--text-muted)]">({t.configs.length})</span>
            </button>
            <button className="px-1.5 py-1 text-[var(--text-muted)] hover:text-[var(--down)]" onClick={() => deleteIndicatorTemplate(t.id)} aria-label={`Delete EMA template ${t.name}`}>
              ×
            </button>
          </span>
        ))}
      </div>
      {profile.migration ? (
        <p className="mt-2 text-[10px] text-[var(--text-muted)]" title={profile.migration.rule}>
          Created on {new Date(profile.migration.at).toLocaleDateString()} from the EMA settings of {profile.migration.sources.length || "no"} open chart
          {profile.migration.sources.length === 1 ? "" : "s"} (merged, no duplicates).
        </p>
      ) : null}
    </section>
  );
}
