"use client";

import { useMemo, useState } from "react";
import { ALL_INSTRUMENTS, searchInstruments } from "@/lib/market/instruments";
import type { AssetClass, Instrument } from "@/lib/market/types";
import { Modal } from "./ui";
import { Icon } from "./icons";

const CLASS_LABEL: Record<AssetClass, string> = {
  forex: "Forex",
  crypto: "Crypto",
  commodity: "Commodities",
};

export function SymbolSearch({
  open,
  onClose,
  onSelect,
}: {
  open: boolean;
  onClose: () => void;
  onSelect: (instrument: Instrument) => void;
}) {
  const [query, setQuery] = useState("");
  const [assetClass, setAssetClass] = useState<AssetClass | "all">("all");

  const results = useMemo(() => {
    const base = query ? searchInstruments(query) : ALL_INSTRUMENTS;
    return base.filter((i) => assetClass === "all" || i.assetClass === assetClass).slice(0, 80);
  }, [query, assetClass]);

  const grouped = useMemo(() => {
    const map = new Map<AssetClass, Instrument[]>();
    for (const i of results) {
      const list = map.get(i.assetClass) ?? [];
      list.push(i);
      map.set(i.assetClass, list);
    }
    return [...map.entries()];
  }, [results]);

  return (
    <Modal open={open} onClose={onClose} title="Find instrument">
      <div className="flex flex-col gap-3">
        <div className="relative">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]">
            <Icon name="search" size={14} />
          </span>
          <input
            autoFocus
            className="input py-2 pl-8"
            placeholder="Search BTC, EUR/USD, gold, binance, futures..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && results[0]) {
                onSelect(results[0]);
                onClose();
              }
            }}
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {(["all", "forex", "crypto", "commodity"] as const).map((c) => (
            <button
              key={c}
              className={`btn ${assetClass === c ? "btn-active" : ""}`}
              onClick={() => setAssetClass(c)}
            >
              {c === "all" ? "All markets" : CLASS_LABEL[c]}
            </button>
          ))}
        </div>
        <div className="scroll-area max-h-[52vh] rounded-md border border-[var(--border)]">
          {grouped.map(([cls, instruments]) => (
            <div key={cls}>
              <div className="sticky top-0 z-10 bg-[var(--panel-2)] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                {CLASS_LABEL[cls]}
              </div>
              {instruments.map((i) => (
                <button
                  key={i.id}
                  className="flex w-full items-center justify-between gap-3 border-b border-[var(--border)]/60 px-3 py-2 text-left hover:bg-[var(--panel-2)]"
                  onClick={() => {
                    onSelect(i);
                    onClose();
                  }}
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-[12px] font-medium">{i.symbol}</span>
                    <span className="truncate text-[10px] text-[var(--text-muted)]">
                      {i.name} · {i.sources.map((s) => s.provider).join(" / ")}
                    </span>
                  </span>
                  <span className="chip shrink-0">{i.exchange ?? CLASS_LABEL[i.assetClass]}</span>
                </button>
              ))}
            </div>
          ))}
          {!results.length ? <p className="px-3 py-6 text-center text-[11px] text-[var(--text-muted)]">No instruments match.</p> : null}
        </div>
        <p className="text-[10px] text-[var(--text-muted)]">
          Instruments from different exchanges/providers are kept separate: Binance BTC/USDT, Coinbase BTC/USD and
          Kraken BTC/USD are distinct datasets and never mixed.
        </p>
      </div>
    </Modal>
  );
}