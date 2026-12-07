"use client";

import { useMemo, useState } from "react";
import { INDICATORS, defaultParams } from "@/lib/indicators";
import { useAppStore, type IndicatorConfig } from "@/store/useAppStore";
import { Btn, Modal, NumberInput, Select } from "../ui";
import { Icon } from "../icons";
import { GlobalEmaEditor } from "./GlobalEmaEditor";

const CATEGORIES = ["Moving Averages", "Trend", "Momentum", "Volatility", "Volume", "Price & Levels"] as const;
const EMA_COLORS = ["#38bdf8", "#f59e0b", "#a78bfa", "#22c55e", "#ef4444", "#ec4899", "#14b8a6", "#eab308"];

export function IndicatorManager({
  open,
  onClose,
  configs,
  onAdd,
  onUpdate,
  onRemove,
  onToggle,
  chartKey,
}: {
  chartKey: string;
  open: boolean;
  onClose: () => void;
  configs: IndicatorConfig[];
  onAdd: (indicatorId: string) => void;
  onUpdate: (id: string, patch: Partial<IndicatorConfig>) => void;
  onRemove: (id: string) => void;
  onToggle: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<(typeof CATEGORIES)[number] | "All">("All");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [templateName, setTemplateName] = useState("");
  const indicatorTemplates = useAppStore((s) => s.indicatorTemplates).filter((t) => t.kind !== "ema");
  const chartTemplates = useAppStore((s) => s.chartTemplates);
  const saveIndicatorTemplate = useAppStore((s) => s.saveIndicatorTemplate);
  const applyIndicatorTemplate = useAppStore((s) => s.applyIndicatorTemplate);
  const deleteIndicatorTemplate = useAppStore((s) => s.deleteIndicatorTemplate);
  const saveChartTemplate = useAppStore((s) => s.saveChartTemplate);
  const applyChartTemplate = useAppStore((s) => s.applyChartTemplate);
  const deleteChartTemplate = useAppStore((s) => s.deleteChartTemplate);

  /** EMAs are edited in the global EMA section; this list is the chart's own indicators. */
  const chartOnly = configs.filter((c) => !c.global);
  const filtered = useMemo(
    () =>
      INDICATORS.filter(
        (i) =>
          (category === "All" || i.category === category) &&
          (!query ||
            i.name.toLowerCase().includes(query.toLowerCase()) ||
            i.short.toLowerCase().includes(query.toLowerCase())),
      ),
    [query, category],
  );

  return (
    <Modal open={open} onClose={onClose} title="Indicators & studies" width="860px">
      <div className="flex flex-col gap-4">
        <div className="rounded-md border border-[var(--border)] bg-[var(--panel-2)] p-3" data-testid="templates">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h4 className="mr-auto text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Templates</h4>
            <input
              className="input w-44"
              placeholder="Template name"
              aria-label="Template name"
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
            />
            <Btn
              onClick={() => {
                saveIndicatorTemplate(templateName || "EMA set", chartKey);
                setTemplateName("");
              }}
              title="Save the current indicators (e.g. your EMA set) as a reusable template"
            >
              Save indicators
            </Btn>
            <Btn
              onClick={() => {
                saveChartTemplate(templateName || "Chart template", chartKey);
                setTemplateName("");
              }}
              title="Save chart type, scale, panes and indicators as a chart template"
            >
              Save chart template
            </Btn>
          </div>
          {indicatorTemplates.length || chartTemplates.length ? (
            <div className="flex flex-wrap gap-1.5">
              {indicatorTemplates.map((t) => (
                <span key={t.id} className="inline-flex items-center overflow-hidden rounded border border-[var(--border)] text-[11px]">
                  <button className="px-2 py-1 hover:bg-[var(--chip)]" onClick={() => applyIndicatorTemplate(t.id, chartKey)} title="Apply indicators">
                    {t.name} <span className="text-[var(--text-muted)]">({t.configs.length})</span>
                  </button>
                  <button className="px-1.5 py-1 text-[var(--text-muted)] hover:text-[var(--down)]" onClick={() => deleteIndicatorTemplate(t.id)} aria-label={`Delete template ${t.name}`}>
                    ×
                  </button>
                </span>
              ))}
              {chartTemplates.map((t) => (
                <span key={t.id} className="inline-flex items-center overflow-hidden rounded border border-[var(--accent)]/40 text-[11px]">
                  <button className="px-2 py-1 hover:bg-[var(--chip)]" onClick={() => applyChartTemplate(t.id, chartKey)} title="Apply chart template">
                    <Icon name="chart" size={11} className="mr-1 inline" />
                    {t.name}
                  </button>
                  <button className="px-1.5 py-1 text-[var(--text-muted)] hover:text-[var(--down)]" onClick={() => deleteChartTemplate(t.id)} aria-label={`Delete chart template ${t.name}`}>
                    ×
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-[var(--text-muted)]">No templates yet. Save this chart&apos;s indicators (plus the global EMAs) to reuse them on any chart.</p>
          )}
        </div>
        <GlobalEmaEditor chartKey={chartKey} />

        <div className="flex flex-wrap items-center gap-2">
          <input
            className="input max-w-[220px]"
            placeholder="Search indicators"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="flex flex-wrap gap-1">
            {(["All", ...CATEGORIES] as const).map((c) => (
              <button key={c} className={`btn ${category === c ? "btn-active" : ""}`} onClick={() => setCategory(c)}>
                {c}
              </button>
            ))}
          </div>
        </div>

        <div className="grid max-h-[240px] grid-cols-1 gap-1 overflow-auto rounded-md border border-[var(--border)] p-2 sm:grid-cols-2">
          {filtered.map((ind) => (
            <button
              key={ind.id}
              onClick={() => onAdd(ind.id)}
              className="flex items-center justify-between gap-2 rounded px-2 py-1.5 text-left hover:bg-[var(--panel-2)]"
              title={ind.description}
            >
              <span className="min-w-0">
                <span className="block truncate text-[12px]">{ind.name}</span>
                <span className="block truncate text-[10px] text-[var(--text-muted)]">{ind.category} · {ind.placement}</span>
              </span>
              <Icon name="plus" size={13} />
            </button>
          ))}
          {!filtered.length ? <p className="p-3 text-[11px] text-[var(--text-muted)]">No match.</p> : null}
        </div>

        <div>
          <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            This chart only ({chartOnly.length})
          </h4>
          <div className="scroll-area max-h-[36vh] rounded-md border border-[var(--border)]">
            {chartOnly.length === 0 ? (
              <p className="p-3 text-[11px] text-[var(--text-muted)]">No chart-specific indicators. (Global EMAs are listed above.)</p>
            ) : null}
            {chartOnly.map((cfg) => {
              const def = INDICATORS.find((i) => i.id === cfg.indicatorId);
              if (!def) return null;
              const isOpen = expanded === cfg.id;
              return (
                <div key={cfg.id} className="border-b border-[var(--border)] last:border-b-0">
                  <div className="flex items-center gap-2 px-2 py-1.5">
                    <button
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      onClick={() => setExpanded(isOpen ? null : cfg.id)}
                    >
                      <Icon name="chevronDown" size={12} className={isOpen ? "" : "-rotate-90"} />
                      <span className="truncate text-[12px]">
                        {def.name}
                        {cfg.params.length ? ` (${cfg.params.length})` : ""}
                      </span>
                      <span className="chip">{def.placement}</span>
                    </button>
                    <button
                      className="tool-grid-btn"
                      title={cfg.visible ? "Hide" : "Show"}
                      onClick={() => onToggle(cfg.id)}
                    >
                      <Icon name="eye" size={14} style={{ opacity: cfg.visible ? 1 : 0.35 }} />
                    </button>
                    <button className="tool-grid-btn" title="Remove" onClick={() => onRemove(cfg.id)}>
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                  {isOpen ? (
                    <div className="grid grid-cols-2 gap-2 px-3 pb-2 pt-1 sm:grid-cols-3">
                      {def.params.map((p) => (
                        <label key={p.key} className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
                          <span>{p.label}</span>
                          {p.type === "number" ? (
                            <NumberInput
                              value={Number(cfg.params[p.key] ?? p.default)}
                              min={p.min}
                              max={p.max}
                              step={p.step}
                              onChange={(v) =>
                                onUpdate(cfg.id, { params: { ...cfg.params, [p.key]: v } })
                              }
                            />
                          ) : (
                            <Select
                              value={String(cfg.params[p.key] ?? p.default)}
                              options={(p.options ?? []).map((o) => ({ value: o.value, label: o.label }))}
                              onChange={(v) => onUpdate(cfg.id, { params: { ...cfg.params, [p.key]: v } })}
                            />
                          )}
                        </label>
                      ))}
                      {def.plots.map((plot, idx) => (
                        <label key={plot.key} className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
                          <span>{plot.label} colour</span>
                          <input
                            type="color"
                            className="input h-[28px] p-0"
                            value={cfg.colors?.[plot.key] ?? plot.color}
                            onChange={(e) =>
                              onUpdate(cfg.id, {
                                colors: { ...(cfg.colors ?? {}), [plot.key]: e.target.value },
                              })
                            }
                            aria-label={`${plot.label} colour`}
                          />
                          <span className="sr-only">{idx}</span>
                        </label>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
        <p className="text-[10px] text-[var(--text-muted)]">
          Indicator maths are computed from the loaded candle series only (no repainting). EMA uses the standard
          SMA-seeded 2/(n+1) recursion, identical for historical and live bars.
        </p>
      </div>
    </Modal>
  );
}

export { EMA_COLORS, defaultParams };