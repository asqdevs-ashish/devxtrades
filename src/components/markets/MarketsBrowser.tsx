"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { instrumentsFor } from "@/lib/market/instruments";
import type { AssetClass, Instrument } from "@/lib/market/types";
import { useAppStore } from "@/store/useAppStore";
import { useQuotes } from "@/hooks/useQuotes";
import { formatCompact } from "@/lib/market/sessions";
import { StatusBadge } from "@/components/ui";
import { Icon } from "@/components/icons";

const CLASSES: Array<{ id: AssetClass; label: string; description: string }> = [
  { id: "forex", label: "Forex", description: "Majors, minors and exotics with pip precision per pair." },
  { id: "crypto", label: "Crypto", description: "Binance spot & perpetuals, Coinbase and Kraken — separate instruments." },
  { id: "commodity", label: "Commodities", description: "Metals, energy and agriculture reference prices (CFD/futures are separate)." },
];

export function MarketsBrowser({ initialClass = "crypto" }: { initialClass?: AssetClass }) {
  const [assetClass, setAssetClass] = useState<AssetClass>(initialClass);
  const [query, setQuery] = useState("");
  const [exchangeFilter, setExchangeFilter] = useState<string>("all");
  const settings = useAppStore((s) => s.settings);
  const slots = useAppStore((s) => s.slots);
  const activeSlot = useAppStore((s) => s.activeSlot);
  const setSlot = useAppStore((s) => s.setSlot);
  const toggleFavourite = useAppStore((s) => s.toggleFavourite);
  const favourites = useAppStore((s) => s.favouriteInstruments);
  const router = useRouter();

  const all = useMemo(() => instrumentsFor(assetClass), [assetClass]);
  const exchanges = useMemo(
    () => ["all", ...new Set(all.map((i) => (i.exchange ?? "OANDA / Twelve Data").toString()))],
    [all],
  );
  const filtered = useMemo(
    () =>
      all.filter(
        (i) =>
          (exchangeFilter === "all" || (i.exchange ?? "OANDA / Twelve Data") === exchangeFilter) &&
          (!query ||
            i.symbol.toLowerCase().includes(query.toLowerCase()) ||
            i.name.toLowerCase().includes(query.toLowerCase())),
      ),
    [all, query, exchangeFilter],
  );
  const { quotes } = useQuotes(filtered.map((i) => i.id), settings.dataMode, 10_000);

  const open = (inst: Instrument) => {
    setSlot(activeSlot, { instrumentId: inst.id });
    router.push("/");
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1">
          {CLASSES.map((c) => (
            <button
              key={c.id}
              className={`btn ${assetClass === c.id ? "btn-active" : ""}`}
              onClick={() => {
                setAssetClass(c.id);
                setExchangeFilter("all");
              }}
            >
              {c.label}
            </button>
          ))}
        </div>
        <input
          className="input max-w-[240px]"
          placeholder="Filter symbol or name"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          className="input"
          style={{ width: 170 }}
          value={exchangeFilter}
          onChange={(e) => setExchangeFilter(e.target.value)}
          aria-label="Source filter"
        >
          {exchanges.map((e) => (
            <option key={e} value={e}>
              {e === "all" ? "All sources" : e}
            </option>
          ))}
        </select>
        <span className="text-[10px] text-[var(--text-muted)]">
          {filtered.length} instruments · mode {settings.dataMode}
        </span>
        <span className="ml-auto">
          <StatusBadge status={settings.dataMode === "demo" ? "demo" : "live"} />
        </span>
      </div>

      <p className="text-[11px] text-[var(--text-muted)]">
        {CLASSES.find((c) => c.id === assetClass)?.description}
      </p>

      <div className="overflow-auto rounded-md border border-[var(--border)]">
        <table className="grid-table">
          <thead>
            <tr>
              <th>Symbol</th>
              <th>Name</th>
              <th>Source</th>
              <th>Type</th>
              <th className="text-right">Bid</th>
              <th className="text-right">Ask</th>
              <th className="text-right">Last</th>
              <th className="text-right">24h %</th>
              <th className="text-right">24h Vol</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {filtered.map((i) => {
              const q = quotes[i.id];
              const pct = q?.changePct24h;
              return (
                <tr key={i.id}>
                  <td>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => toggleFavourite(i.id)}
                        style={{ color: favourites.includes(i.id) ? "var(--warn)" : "var(--text-muted)" }}
                        aria-label="Favourite"
                      >
                        <Icon name="star" size={10} />
                      </button>
                      <button className="font-medium hover:underline" onClick={() => open(i)}>
                        {i.symbol}
                      </button>
                    </div>
                  </td>
                  <td className="max-w-[240px] truncate text-[var(--text-muted)]">{i.name}</td>
                  <td className="text-[11px]">{i.exchange ?? i.sources[0]?.provider}</td>
                  <td className="text-[10px] uppercase text-[var(--text-muted)]">{i.sources[0]?.kind}</td>
                  <td className="num text-right">{q && Number.isFinite(q.bid) && (q.bid ?? 0) > 0 ? q.bid?.toFixed(i.pricePrecision) : "—"}</td>
                  <td className="num text-right">{q && Number.isFinite(q.ask) && (q.ask ?? 0) > 0 ? q.ask?.toFixed(i.pricePrecision) : "—"}</td>
                  <td className="num text-right">
                    {q && Number.isFinite(q.price) && q.price > 0
                      ? q.price.toFixed(i.pricePrecision)
                      : q?.status === "not_configured" || q?.status === "unavailable" || q?.status === "error"
                        ? "—"
                        : "…"}
                  </td>
                  <td className="num text-right" style={{ color: (pct ?? 0) >= 0 ? "var(--up)" : "var(--down)" }}>
                    {pct === null || pct === undefined ? "—" : `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%`}
                  </td>
                  <td className="num text-right text-[var(--text-muted)]">{formatCompact(q?.volume24h ?? null)}</td>
                  <td>
                    <StatusBadge status={q?.status ?? (settings.dataMode === "demo" ? "demo" : "connecting")} />
                  </td>
                  <td>
                    <button className="btn px-1.5 py-0.5 text-[10px]" onClick={() => open(i)}>
                      Chart
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {slots[activeSlot] ? (
        <p className="text-[10px] text-[var(--text-muted)]">
          Opening a chart replaces the active chart slot ({slots[activeSlot].instrumentId} · {slots[activeSlot].timeframe}).
        </p>
      ) : null}
    </div>
  );
}