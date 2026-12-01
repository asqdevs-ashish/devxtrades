import type { Candle } from "@/lib/market/types";
import type { ChartType } from "./types";

/** Heikin Ashi: standard recursive average candles. */
export function toHeikinAshi(candles: Candle[]): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const close = (c.o + c.h + c.l + c.c) / 4;
    const open = i === 0 ? (c.o + c.c) / 2 : (out[i - 1].o + out[i - 1].c) / 2;
    out.push({
      t: c.t,
      o: open,
      h: Math.max(c.h, open, close),
      l: Math.min(c.l, open, close),
      c: close,
      v: c.v,
    });
  }
  return out;
}

/**
 * Renko bricks derived from closes only. Brick size = ATR(referenceLength) at the first bar,
 * unless an explicit absolute size is supplied. Bricks are stamped with the source bar time.
 */
export function toRenko(candles: Candle[], brickSize?: number): Candle[] {
  if (candles.length < 2) return candles;
  let size = brickSize;
  if (!size || size <= 0) {
    // ATR-like range over the first 14 bars.
    const n = Math.min(14, candles.length);
    let sum = 0;
    for (let i = 1; i < n; i++) sum += Math.abs(candles[i].c - candles[i - 1].c);
    size = Math.max(sum / Math.max(1, n - 1), candles[0].c * 0.001);
  }
  const out: Candle[] = [];
  let prevClose = candles[0].c;
  let direction = 1;
  for (let i = 1; i < candles.length; i++) {
    const price = candles[i].c;
    while (Math.abs(price - prevClose) >= size) {
      const up = price > prevClose;
      const next = prevClose + (up ? size : -size);
      const open = prevClose;
      const brick: Candle = {
        t: candles[i].t,
        o: open,
        c: next,
        h: Math.max(open, next),
        l: Math.min(open, next),
        v: candles[i].v,
      };
      out.push(brick);
      prevClose = next;
      direction = up ? 1 : -1;
      if (direction === 1 && price <= prevClose) break;
      if (direction === -1 && price >= prevClose) break;
    }
  }
  // Merge duplicate times so the time scale stays monotonic.
  return dedupeTimes(out);
}

/** Range bars: each bar closes once price has travelled `range` from its open. */
export function toRangeBars(candles: Candle[], range?: number): Candle[] {
  if (candles.length < 2) return candles;
  const size = range && range > 0 ? range : Math.max(0.00001, (candles[0].c * 0.002));
  const out: Candle[] = [];
  let open = candles[0].o;
  let high = open;
  let low = open;
  let volume = 0;
  let lastTime = candles[0].t;
  for (const c of candles) {
    // Walk the bar's path from its open to close via high/low extremes.
    const path = c.c >= c.o ? [c.h, c.l, c.c] : [c.l, c.h, c.c];
    for (const px of path) {
      high = Math.max(high, px);
      low = Math.min(low, px);
      while (high - low >= size) {
        const closesUp = px === high;
        const close = closesUp ? Math.min(high, low + size) : Math.max(low, high - size);
        out.push({ t: c.t, o: open, c: close, h: Math.max(open, close), l: Math.min(open, close), v: volume + c.v / 3 });
        volume = 0;
        open = close;
        high = close;
        low = close;
      }
    }
    volume += c.v;
    lastTime = c.t;
  }
  if (out.length && out[out.length - 1].t !== lastTime) out[out.length - 1].t = lastTime;
  return dedupeTimes(out);
}

/** N-line break chart (default 3). */
export function toLineBreak(candles: Candle[], lines = 3): Candle[] {
  const out: Candle[] = [];
  let dir: 1 | -1 = 1;
  let lastHigh = candles[0].h;
  let lastLow = candles[0].l;
  out.push({ ...candles[0] });
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    if (c.c > lastHigh) {
      out.push({ t: c.t, o: lastHigh, c: c.c, h: c.c, l: lastHigh, v: c.v });
      lastHigh = c.c;
      dir = 1;
      // Track the lowest low of the last `lines` up-lines.
      const recent = out.slice(-lines);
      lastLow = Math.min(...recent.map((r) => r.l));
    } else if (c.c < lastLow) {
      out.push({ t: c.t, o: lastLow, c: c.c, h: lastLow, l: c.c, v: c.v });
      lastLow = c.c;
      dir = -1;
      const recent = out.slice(-lines);
      lastHigh = Math.max(...recent.map((r) => r.h));
    } else if (dir === 1 && c.c < lastLow) {
      out.push({ t: c.t, o: lastLow, c: c.c, h: lastLow, l: c.c, v: c.v });
    }
  }
  return dedupeTimes(out);
}

function dedupeTimes(candles: Candle[]): Candle[] {
  const out: Candle[] = [];
  for (const c of candles) {
    const last = out[out.length - 1];
    if (last && last.t === c.t) {
      last.h = Math.max(last.h, c.h);
      last.l = Math.min(last.l, c.l);
      last.c = c.c;
      last.v += c.v;
    } else {
      out.push({ ...c });
    }
  }
  return out;
}

export function applyChartType(candles: Candle[], type: ChartType): { candles: Candle[]; synthetic: boolean } {
  switch (type) {
    case "heikin-ashi":
      return { candles: toHeikinAshi(candles), synthetic: true };
    case "renko":
      return { candles: toRenko(candles), synthetic: true };
    case "range":
      return { candles: toRangeBars(candles), synthetic: true };
    case "linebreak":
      return { candles: toLineBreak(candles, 3), synthetic: true };
    default:
      return { candles, synthetic: false };
  }
}