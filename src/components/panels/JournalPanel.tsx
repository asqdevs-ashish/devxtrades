"use client";

import { useMemo, useState } from "react";
import { getInstrument } from "@/lib/market/instruments";
import { useAppStore, type JournalEntry } from "@/store/useAppStore";
import { toast } from "@/components/toast";
import { Btn, EmptyState, NumberInput, Select } from "@/components/ui";
import { Icon } from "@/components/icons";

export function JournalPanel({ instrumentId }: { instrumentId: string }) {
  const journal = useAppStore((s) => s.journal);
  const paper = useAppStore((s) => s.paper);
  const addJournalEntry = useAppStore((s) => s.addJournalEntry);
  const updateJournalEntry = useAppStore((s) => s.updateJournalEntry);
  const deleteJournalEntry = useAppStore((s) => s.deleteJournalEntry);
  const instrument = getInstrument(instrumentId);

  const [direction, setDirection] = useState<"long" | "short">("long");
  const [entry, setEntry] = useState(0);
  const [exit, setExit] = useState(0);
  const [size, setSize] = useState(1);
  const [notes, setNotes] = useState("");
  const [tags, setTags] = useState("");

  const pnlOf = (e: JournalEntry): number | null => {
    if (e.exit === null) return null;
    return (e.direction === "long" ? e.exit - e.entry : e.entry - e.exit) * e.size - e.fees;
  };

  const stats = useMemo(() => {
    const closed = journal.filter((e) => e.exit !== null);
    const pnls = closed.map((e) => pnlOf(e) ?? 0);
    const wins = pnls.filter((p) => p > 0);
    return {
      total: journal.length,
      closed: closed.length,
      pnl: pnls.reduce((s, p) => s + p, 0),
      winRate: pnls.length ? (wins.length / pnls.length) * 100 : 0,
      avg: pnls.length ? pnls.reduce((s, p) => s + p, 0) / pnls.length : 0,
    };
  }, [journal]);

  const add = () => {
    if (!instrument) return;
    addJournalEntry({
      id: `j_${Date.now()}`,
      instrumentId,
      symbol: instrument.symbol,
      direction,
      entry,
      exit: exit > 0 ? exit : null,
      size,
      openedAt: Date.now(),
      closedAt: exit > 0 ? Date.now() : null,
      fees: 0,
      notes,
      tags: tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
      pnl: null,
    });
    setNotes("");
    setTags("");
    toast("Journal entry added", instrument.symbol, "up");
  };

  return (
    <div className="grid min-h-0 gap-3 lg:grid-cols-[1.4fr_1fr]">
      <div className="flex min-h-0 flex-col rounded-md border border-[var(--border)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-3 py-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Trade journal ({journal.length})
          </h3>
          <div className="flex items-center gap-3 text-[10px] text-[var(--text-muted)]">
            <span>Closed {stats.closed}</span>
            <span>Win {stats.winRate.toFixed(0)}%</span>
            <span className="num" style={{ color: stats.pnl >= 0 ? "var(--up)" : "var(--down)" }}>
              P&L {stats.pnl.toFixed(2)}
            </span>
            <Btn
              onClick={() => {
                let added = 0;
                for (const t of paper.trades) {
                  if (journal.some((j) => j.id === `paper_${t.id}`)) continue;
                  addJournalEntry({
                    id: `paper_${t.id}`,
                    instrumentId: t.instrumentId,
                    symbol: t.symbol,
                    direction: t.direction,
                    entry: t.entryPrice,
                    exit: t.exitPrice,
                    size: t.qty,
                    openedAt: t.openedAt,
                    closedAt: t.closedAt,
                    fees: t.fees,
                    notes: `Imported from paper trading (${t.reason}).`,
                    tags: ["paper"],
                    pnl: t.pnl,
                  });
                  added++;
                }
                toast("Paper trades imported", `${added} trade(s) added to journal`, "info");
              }}
            >
              Import paper trades
            </Btn>
          </div>
        </div>
        <div className="scroll-area min-h-0 flex-1">
          {journal.length === 0 ? (
            <EmptyState title="Journal is empty" hint="Log your reasoning for each trade. Paper trades can be imported in one click." />
          ) : (
            <table className="grid-table">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th>Side</th>
                  <th className="text-right">Entry</th>
                  <th className="text-right">Exit</th>
                  <th className="text-right">P&L</th>
                  <th>Notes</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {journal.map((e) => {
                  const pnl = pnlOf(e);
                  return (
                    <tr key={e.id}>
                      <td className="font-medium">{e.symbol}</td>
                      <td style={{ color: e.direction === "long" ? "var(--up)" : "var(--down)" }}>{e.direction}</td>
                      <td className="num text-right">{e.entry.toFixed(4)}</td>
                      <td className="num text-right">{e.exit?.toFixed(4) ?? "—"}</td>
                      <td className="num text-right" style={{ color: (pnl ?? 0) >= 0 ? "var(--up)" : "var(--down)" }}>
                        {pnl === null ? "open" : pnl.toFixed(2)}
                      </td>
                      <td className="max-w-[220px]">
                        <input
                          className="input border-transparent bg-transparent px-0 py-0 text-[11px]"
                          defaultValue={e.notes}
                          onBlur={(ev) => updateJournalEntry(e.id, { notes: ev.target.value })}
                          placeholder="Add note…"
                        />
                        {e.tags.length ? (
                          <div className="flex flex-wrap gap-1">
                            {e.tags.map((t) => (
                              <span key={t} className="chip">
                                {t}
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </td>
                      <td>
                        <button className="tool-grid-btn" onClick={() => deleteJournalEntry(e.id)} title="Delete">
                          <Icon name="trash" size={12} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="scroll-area max-h-[62vh] rounded-md border border-[var(--border)] p-3">
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">New entry</h3>
        <div className="grid grid-cols-2 gap-2">
          <div className="col-span-2 flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
            <span>Instrument</span>
            <span className="input">{instrument?.symbol ?? instrumentId}</span>
          </div>
          <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
            Direction
            <Select
              value={direction}
              onChange={setDirection}
              options={[
                { value: "long", label: "Long" },
                { value: "short", label: "Short" },
              ]}
            />
          </label>
          <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
            Size
            <NumberInput value={size} onChange={setSize} step={0.01} />
          </label>
          <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
            Entry
            <NumberInput value={entry} onChange={setEntry} step={0.01} />
          </label>
          <label className="flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
            Exit (optional)
            <NumberInput value={exit} onChange={setExit} step={0.01} />
          </label>
          <label className="col-span-2 flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
            Notes / reasoning
            <textarea className="input min-h-[70px]" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>
          <label className="col-span-2 flex flex-col gap-1 text-[10px] text-[var(--text-muted)]">
            Tags (comma separated)
            <input className="input" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="breakout, ema, swing" />
          </label>
        </div>
        <Btn variant="primary" className="mt-2 w-full" onClick={add}>
          <Icon name="plus" size={12} /> Add entry
        </Btn>
        <div className="mt-3 space-y-1 text-[11px] text-[var(--text-muted)]">
          <div className="flex justify-between">
            <span>Average closed trade</span>
            <span className="num">{stats.avg.toFixed(2)}</span>
          </div>
          <div className="flex justify-between">
            <span>Win rate</span>
            <span className="num">{stats.winRate.toFixed(1)}%</span>
          </div>
        </div>
      </div>
    </div>
  );
}