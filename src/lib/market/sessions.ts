/** Forex session model (UTC, DST not modelled) and price/pip helpers. */

export interface MarketSession {
  id: "sydney" | "tokyo" | "london" | "newyork";
  name: string;
  openUtc: number; // minutes from UTC midnight
  closeUtc: number;
  color: string;
}

/** Approximate standard sessions. Weekends are closed globally. */
export const FOREX_SESSIONS: MarketSession[] = [
  { id: "sydney", name: "Sydney", openUtc: 21 * 60, closeUtc: 6 * 60, color: "#22d3ee" },
  { id: "tokyo", name: "Tokyo", openUtc: 0, closeUtc: 9 * 60, color: "#a78bfa" },
  { id: "london", name: "London", openUtc: 7 * 60, closeUtc: 16 * 60, color: "#34d399" },
  { id: "newyork", name: "New York", openUtc: 12 * 60, closeUtc: 21 * 60, color: "#f59e0b" },
];

export function minutesUtc(ts: number): number {
  const d = new Date(ts);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

export function isForexOpen(ts: number): boolean {
  const day = new Date(ts).getUTCDay();
  // Closed from Friday 22:00 UTC until Sunday 22:00 UTC.
  if (day === 6) return false;
  if (day === 5 && minutesUtc(ts) >= 22 * 60) return false;
  if (day === 0 && minutesUtc(ts) < 22 * 60) return false;
  return true;
}

export function activeSessions(ts: number): MarketSession[] {
  const m = minutesUtc(ts);
  return FOREX_SESSIONS.filter((s) =>
    s.openUtc < s.closeUtc ? m >= s.openUtc && m < s.closeUtc : m >= s.openUtc || m < s.closeUtc,
  );
}

export function sessionSegments(fromMs: number, toMs: number): Array<{ session: MarketSession; start: number; end: number }> {
  const out: Array<{ session: MarketSession; start: number; end: number }> = [];
  const dayMs = 86_400_000;
  let dayStart = Math.floor(fromMs / dayMs) * dayMs;
  while (dayStart <= toMs) {
    for (const s of FOREX_SESSIONS) {
      const start = dayStart + s.openUtc * 60_000;
      let end = dayStart + s.closeUtc * 60_000;
      if (s.closeUtc <= s.openUtc) end += dayMs;
      if (end > fromMs && start < toMs) {
        out.push({ session: s, start: Math.max(start, fromMs), end: Math.min(end, toMs) });
      }
    }
    dayStart += dayMs;
  }
  return out;
}

/** Pip size with JPY-quote handling. */
export function pipSizeFor(symbol: string, instrumentPip: number | null): number {
  if (instrumentPip) return instrumentPip;
  return symbol.includes("JPY") ? 0.01 : 0.0001;
}

/** Value of one pip for `lots` lots, expressed in the quote currency. */
export function pipValueQuote(lots: number, contractSize: number, pipSize: number): number {
  return lots * contractSize * pipSize;
}

export function formatPrice(price: number, precision: number): string {
  return price.toFixed(precision);
}

export function formatNumber(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return "—";
  return n.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function formatCompact(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "—";
  return Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 2 }).format(n);
}

/** Value area / POC from a price→volume histogram. */
export function valueArea(
  levels: Array<{ price: number; volume: number }>,
  valueAreaPct = 0.7,
): { poc: number; vah: number; val: number } | null {
  if (!levels.length) return null;
  const total = levels.reduce((s, l) => s + l.volume, 0);
  if (total <= 0) return null;
  const sorted = [...levels].sort((a, b) => b.volume - a.volume);
  const poc = sorted[0].price;
  const target = total * valueAreaPct;
  let acc = sorted[0].volume;
  const picked = [sorted[0]];
  for (let i = 1; i < sorted.length && acc < target; i++) {
    acc += sorted[i].volume;
    picked.push(sorted[i]);
  }
  const prices = picked.map((p) => p.price);
  return { poc, vah: Math.max(...prices), val: Math.min(...prices) };
}