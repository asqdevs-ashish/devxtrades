"use client";

import { useMemo, useState } from "react";
import { getInstrument } from "@/lib/market/instruments";
import { useAppStore } from "@/store/useAppStore";
import { useQuotes } from "@/hooks/useQuotes";
import { formatCompact } from "@/lib/market/sessions";
import type { Instrument } from "@/lib/market/types";
import { SymbolSearch } from "./SymbolSearch";
import { Btn, EmptyState } from "./ui";
import { Icon } from "./icons";

export function WatchlistPanel({
  activeInstrumentId,
  onSelect,
  compact = false,
}: {
  activeInstrumentId: string;
  onSelect: (instrument: Instrument) => void;
  compact?: boolean;
}) {
  const watchlists = useAppStore((s) => s.watchlists);
  const settings = useAppStore((s) => s.settings);
  const createWatchlist = useAppStore((s) => s.createWatchlist);
  const renameWatchlist = useAppStore((s) => s.renameWatchlist);
  const deleteWatchlist = useAppStore((s) => s.deleteWatchlist);
  const addToWatchlist = useAppStore((s) => s.addToWatchlist);
  const removeFromWatchlist = useAppStore((s) => s.removeFromWatchlist);
  const moveWatchlistItem = useAppStore((s) => s.moveWatchlistItem);
  const toggleFavourite = useAppStore((s) => s.toggleFavourite);
  const favourites = useAppStore((s) => s.favouriteInstruments);

  const [activeId, setActiveId] = useState(watchlists[0]?.id ?? "");
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");

  const active = watchlists.find((w) => w.id === activeId) ?? watchlists[0];
  const ids = useMemo(() => {
    const list = active?.instruments ?? [];
    return Array.from(new Set([...list, activeInstrumentId])).filter(Boolean);
  }, [active, activeInstrumentId]);
  const { quotes, error } = useQuotes(ids, settings.dataMode, 8_000);

  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex items-center gap-1 border-b border-[var(--border)] px-2 py-1.5">
        <select
          className="input min-w-0 flex-1 px-1 py-1 text-[11px]"
          value={active?.id ?? ""}
          onChange={(e) => setActiveId(e.target.value)}
          aria-label="Watchlist"
        >
          {watchlists.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name} ({w.instruments.length})
            </option>
          ))}
        </select>
        <button
          className="tool-grid-btn"
          title="New watchlist"
          onClick={() => {
            const n = window.prompt("Watchlist name", `Watchlist ${watchlists.length + 1}`);
            if (n) createWatchlist(n);
          }}
        >
          <Icon name="plus" size={14} />
        </button>
        <button
          className="tool-grid-btn"
          title="Rename watchlist"
          onClick={() => {
            if (!active) return;
            const n = window.prompt("Rename watchlist", active.name);
            if (n) renameWatchlist(active.id, n);
          }}
        >
          <Icon name="pencil" size={13} />
        </button>
        <button
          className="tool-grid-btn"
          title="Delete watchlist"
          onClick={() => {
            if (!active) return;
            if (window.confirm(`Delete "${active.name}"?`)) {
              deleteWatchlist(active.id);
              setActiveId(watchlists.find((w) => w.id !== active.id)?.id ?? "");
            }
          }}
        >
          <Icon name="trash" size={13} />
        </button>
      </div>

      <div className="scroll-area min-h-0 flex-1">
        {active?.instruments.length ? (
          <table className="grid-table">
            <thead>
              <tr>
                <th>Symbol</th>
                <th className="text-right">Last</th>
                <th className="text-right">Chg%</th>
                {!compact ? <th className="text-right">Vol</th> : null}
                <th />
              </tr>
            </thead>
            <tbody>
              {active.instruments.map((id) => {
                const inst = getInstrument(id);
                const q = quotes[id];
                if (!inst) return null;
                const pct = q?.changePct24h;
                return (
                  <tr
                    key={id}
                    className={`cursor-pointer ${id === activeInstrumentId ? "bg-[var(--panel-2)]" : ""}`}
                    onClick={() => onSelect(inst)}
                  >
                    <td>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleFavourite(id);
                          }}
                          style={{ color: favourites.includes(id) ? "var(--warn)" : "var(--text-muted)" }}
                          aria-label="Favourite"
                        >
                          <Icon name="star" size={10} />
                        </button>
                        <span className="truncate font-medium">{inst.symbol}</span>
                        <span className="hidden text-[9px] text-[var(--text-muted)] lg:inline">
                          {inst.exchange ?? ""}
                        </span>
                      </div>
                    </td>
                    <td
                      className="num text-right"
                      data-status={q?.status}
                      title={q?.note ?? (q ? q.status.toUpperCase().replace("_", " ") : undefined)}
                      style={q && q.status !== "live" && q.status !== "demo" ? { color: "var(--text-muted)" } : undefined}
                    >
                      {q && Number.isFinite(q.price) && q.price > 0
                        ? q.price.toFixed(inst.pricePrecision)
                        : q?.status === "not_configured" || q?.status === "unavailable" || q?.status === "error"
                          ? "—"
                          : "…"}
                    </td>
                    <td className="text-right">
                      <span className="num" style={{ color: (pct ?? 0) >= 0 ? "var(--up)" : "var(--down)" }}>
                        {pct === null || pct === undefined ? "—" : `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%`}
                      </span>
                    </td>
                    {!compact ? (
                      <td className="num text-right text-[var(--text-muted)]">{formatCompact(q?.volume24h ?? null)}</td>
                    ) : null}
                    <td>
                      <div className="flex items-center justify-end gap-0.5">
                        <button
                          className="tool-grid-btn h-5 w-5"
                          title="Move up"
                          onClick={(e) => {
                            e.stopPropagation();
                            moveWatchlistItem(active.id, id, -1);
                          }}
                        >
                          <Icon name="arrowUp" size={10} />
                        </button>
                        <button
                          className="tool-grid-btn h-5 w-5"
                          title="Remove"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeFromWatchlist(active.id, id);
                          }}
                        >
                          <Icon name="x" size={10} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <EmptyState
            title="This watchlist is empty"
            hint="Add instruments from the full Forex, Crypto and Commodities catalogue."
            action={
              <Btn onClick={() => setShowAdd(true)}>
                <Icon name="plus" size={12} /> Add instrument
              </Btn>
            }
          />
        )}
        {error && !active?.instruments.length ? (
          <p className="px-3 pb-2 text-[10px] text-[var(--down)]">{error}</p>
        ) : null}
      </div>

      <div className="flex items-center gap-1 border-t border-[var(--border)] p-1.5">
        <Btn className="flex-1" onClick={() => setShowAdd(true)}>
          <Icon name="plus" size={12} /> Add symbol
        </Btn>
        {editing ? (
          <input
            className="input w-24 px-1 py-0.5 text-[11px]"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && active && name) {
                renameWatchlist(active.id, name);
                setEditing(false);
              }
            }}
            autoFocus
          />
        ) : null}
      </div>

      <SymbolSearch
        open={showAdd}
        onClose={() => setShowAdd(false)}
        onSelect={(inst) => {
          if (!active) {
            createWatchlist("My watchlist", [inst.id]);
            return;
          }
          addToWatchlist(active.id, inst.id);
        }}
      />
    </div>
  );
}