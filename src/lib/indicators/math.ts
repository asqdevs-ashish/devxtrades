import type { Candle } from "@/lib/market/types";

/** Numeric series where a leading `null` means "not enough data yet". */
export type Series = Array<number | null>;

export type SourceKind = "open" | "high" | "low" | "close" | "hl2" | "hlc3" | "ohlc4";

export function sourceValues(candles: Candle[], source: SourceKind): number[] {
  switch (source) {
    case "open":
      return candles.map((c) => c.o);
    case "high":
      return candles.map((c) => c.h);
    case "low":
      return candles.map((c) => c.l);
    case "hl2":
      return candles.map((c) => (c.h + c.l) / 2);
    case "hlc3":
      return candles.map((c) => (c.h + c.l + c.c) / 3);
    case "ohlc4":
      return candles.map((c) => (c.o + c.h + c.l + c.c) / 4);
    case "close":
    default:
      return candles.map((c) => c.c);
  }
}

const blank = (n: number): Series => new Array(n).fill(null);

/** Simple moving average. First value at index len-1. */
export function sma(values: number[], len: number): Series {
  const out = blank(values.length);
  if (len <= 0) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= len) sum -= values[i - len];
    if (i >= len - 1) out[i] = sum / len;
  }
  return out;
}

/**
 * Exponential moving average, standard TradingView/TA convention:
 * seed = SMA(len) at index len-1, then EMA_i = a*x_i + (1-a)*EMA_{i-1}, a = 2/(len+1).
 */
export function ema(values: number[], len: number): Series {
  const out = blank(values.length);
  if (len <= 0 || values.length < len) return out;
  const a = 2 / (len + 1);
  let seed = 0;
  for (let i = 0; i < len; i++) seed += values[i];
  let prev = seed / len;
  out[len - 1] = prev;
  for (let i = len; i < values.length; i++) {
    prev = a * values[i] + (1 - a) * prev;
    out[i] = prev;
  }
  return out;
}

/** EMA over a series that may itself have leading nulls (e.g. MACD signal line). */
export function emaOfSeries(values: Series, len: number): Series {
  const out = blank(values.length);
  const firstIdx = values.findIndex((v) => v !== null);
  if (firstIdx < 0) return out;
  const dense = values.slice(firstIdx) as number[];
  const inner = ema(dense, len);
  for (let i = 0; i < inner.length; i++) out[firstIdx + i] = inner[i];
  return out;
}

/** Wilder's smoothing (RMA). Used by RSI/ATR/ADX. */
export function rma(values: number[], len: number): Series {
  const out = blank(values.length);
  if (len <= 0 || values.length < len) return out;
  let sum = 0;
  for (let i = 0; i < len; i++) sum += values[i];
  let prev = sum / len;
  out[len - 1] = prev;
  for (let i = len; i < values.length; i++) {
    prev = (prev * (len - 1) + values[i]) / len;
    out[i] = prev;
  }
  return out;
}

export function rmaOfSeries(values: Series, len: number): Series {
  const out = blank(values.length);
  const firstIdx = values.findIndex((v) => v !== null);
  if (firstIdx < 0) return out;
  const dense = values.slice(firstIdx) as number[];
  const inner = rma(dense, len);
  for (let i = 0; i < inner.length; i++) out[firstIdx + i] = inner[i];
  return out;
}

/** Weighted moving average (linear weights, newest heaviest). */
export function wma(values: number[], len: number): Series {
  const out = blank(values.length);
  if (len <= 0) return out;
  const denom = (len * (len + 1)) / 2;
  for (let i = len - 1; i < values.length; i++) {
    let acc = 0;
    for (let j = 0; j < len; j++) acc += values[i - j] * (len - j);
    out[i] = acc / denom;
  }
  return out;
}

/** Hull moving average: WMA(2*WMA(n/2) - WMA(n), sqrt(n)). */
export function hma(values: number[], len: number): Series {
  const half = Math.max(1, Math.floor(len / 2));
  const root = Math.max(1, Math.round(Math.sqrt(len)));
  const w1 = wma(values, half);
  const w2 = wma(values, len);
  const diff: Series = values.map((_, i) => (w1[i] !== null && w2[i] !== null ? 2 * (w1[i] as number) - (w2[i] as number) : null));
  const firstIdx = diff.findIndex((v) => v !== null);
  const out = blank(values.length);
  if (firstIdx < 0) return out;
  const inner = wma(diff.slice(firstIdx) as number[], root);
  for (let i = 0; i < inner.length; i++) out[firstIdx + i] = inner[i];
  return out;
}

/** Volume weighted moving average. */
export function vwma(candles: Candle[], len: number): Series {
  const out = blank(candles.length);
  for (let i = len - 1; i < candles.length; i++) {
    let pv = 0;
    let v = 0;
    for (let j = i - len + 1; j <= i; j++) {
      pv += candles[j].c * candles[j].v;
      v += candles[j].v;
    }
    out[i] = v > 0 ? pv / v : candles[i].c;
  }
  return out;
}

/** Double EMA. */
export function dema(values: number[], len: number): Series {
  const e1 = ema(values, len);
  return emaOfSeries(
    e1.map((v) => v),
    len,
  ).map((e2, i) => (e1[i] !== null && e2 !== null ? 2 * (e1[i] as number) - e2 : null));
}

/** Triple EMA. */
export function tema(values: number[], len: number): Series {
  const e1 = ema(values, len);
  const e2 = emaOfSeries(e1, len);
  const e3 = emaOfSeries(e2, len);
  return e1.map((v, i) => (v !== null && e2[i] !== null && e3[i] !== null ? 3 * v - 3 * (e2[i] as number) + (e3[i] as number) : null));
}

export function highest(values: number[], len: number): Series {
  const out = blank(values.length);
  for (let i = len - 1; i < values.length; i++) {
    let m = -Infinity;
    for (let j = i - len + 1; j <= i; j++) m = Math.max(m, values[j]);
    out[i] = m;
  }
  return out;
}

export function lowest(values: number[], len: number): Series {
  const out = blank(values.length);
  for (let i = len - 1; i < values.length; i++) {
    let m = Infinity;
    for (let j = i - len + 1; j <= i; j++) m = Math.min(m, values[j]);
    out[i] = m;
  }
  return out;
}

/** Rolling population standard deviation. */
export function stdev(values: number[], len: number): Series {
  const out = blank(values.length);
  for (let i = len - 1; i < values.length; i++) {
    let mean = 0;
    for (let j = i - len + 1; j <= i; j++) mean += values[j];
    mean /= len;
    let acc = 0;
    for (let j = i - len + 1; j <= i; j++) acc += (values[j] - mean) ** 2;
    out[i] = Math.sqrt(acc / len);
  }
  return out;
}

export function trueRange(candles: Candle[]): number[] {
  return candles.map((c, i) => {
    if (i === 0) return c.h - c.l;
    const prevClose = candles[i - 1].c;
    return Math.max(c.h - c.l, Math.abs(c.h - prevClose), Math.abs(c.l - prevClose));
  });
}

export function atr(candles: Candle[], len = 14): Series {
  return rma(trueRange(candles), len);
}

/** Relative strength index (Wilder). */
export function rsi(values: number[], len = 14): Series {
  const out = blank(values.length);
  if (values.length <= len) return out;
  // Price changes exist from bar 1 onward. Wilder seeds with the simple average of the first `len` changes, so
  // the first RSI is at index `len` (bars 1..len). A dummy 0 for bar 0 would bias the seed.
  const gains: number[] = [];
  const losses: number[] = [];
  for (let i = 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    gains.push(Math.max(0, diff));
    losses.push(Math.max(0, -diff));
  }
  const avgGain = rma(gains, len);
  const avgLoss = rma(losses, len);
  for (let k = 0; k < gains.length; k++) {
    const g = avgGain[k];
    const l = avgLoss[k];
    if (g === null || l === null) continue;
    out[k + 1] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}

export function macd(values: number[], fast = 12, slow = 26, signal = 9) {
  const fastEma = ema(values, fast);
  const slowEma = ema(values, slow);
  const line: Series = values.map((_, i) => (fastEma[i] !== null && slowEma[i] !== null ? (fastEma[i] as number) - (slowEma[i] as number) : null));
  const sig = emaOfSeries(line, signal);
  const hist: Series = values.map((_, i) => (line[i] !== null && sig[i] !== null ? (line[i] as number) - (sig[i] as number) : null));
  return { line, signal: sig, hist };
}

export function stochastic(candles: Candle[], kLen = 14, dLen = 3, smooth = 3) {
  const hh = highest(candles.map((c) => c.h), kLen);
  const ll = lowest(candles.map((c) => c.l), kLen);
  const raw: number[] = candles.map((c, i) => {
    const h = hh[i];
    const l = ll[i];
    if (h === null || l === null || h === l) return 50;
    return ((c.c - l) / (h - l)) * 100;
  });
  const k = sma(raw, smooth);
  const kDense = k.map((v) => v ?? raw[raw.length - 1] ?? 50);
  const d = sma(kDense, dLen);
  return { k, d };
}

export function stochRsi(values: number[], rsiLen = 14, stochLen = 14, k = 3, d = 3) {
  const r = rsi(values, rsiLen).map((v) => v ?? 50);
  const hh = highest(r, stochLen);
  const ll = lowest(r, stochLen);
  const raw = r.map((v, i) => {
    const h = hh[i];
    const l = ll[i];
    if (h === null || l === null || h === l) return 50;
    return ((v - l) / (h - l)) * 100;
  });
  return { k: sma(raw, k), d: sma(raw.map((v) => v), d) };
}

export function cci(candles: Candle[], len = 20): Series {
  const tp = candles.map((c) => (c.h + c.l + c.c) / 3);
  const avg = sma(tp, len);
  const out = blank(candles.length);
  for (let i = len - 1; i < candles.length; i++) {
    const mean = avg[i];
    if (mean === null) continue;
    let dev = 0;
    for (let j = i - len + 1; j <= i; j++) dev += Math.abs(tp[j] - mean);
    dev /= len;
    out[i] = dev === 0 ? 0 : (tp[i] - mean) / (0.015 * dev);
  }
  return out;
}

export function roc(values: number[], len = 9): Series {
  const out = blank(values.length);
  for (let i = len; i < values.length; i++) {
    const prev = values[i - len];
    if (prev !== 0) out[i] = ((values[i] - prev) / prev) * 100;
  }
  return out;
}

export function momentum(values: number[], len = 10): Series {
  const out = blank(values.length);
  for (let i = len; i < values.length; i++) out[i] = values[i] - values[i - len];
  return out;
}

export function williamsR(candles: Candle[], len = 14): Series {
  const hh = highest(candles.map((c) => c.h), len);
  const ll = lowest(candles.map((c) => c.l), len);
  return candles.map((c, i) => {
    const h = hh[i];
    const l = ll[i];
    if (h === null || l === null || h === l) return null;
    return ((h - c.c) / (h - l)) * -100;
  });
}

export function bollinger(values: number[], len = 20, mult = 2) {
  const mid = sma(values, len);
  const sd = stdev(values, len);
  return {
    mid,
    upper: mid.map((m, i) => (m !== null && sd[i] !== null ? m + mult * (sd[i] as number) : null)),
    lower: mid.map((m, i) => (m !== null && sd[i] !== null ? m - mult * (sd[i] as number) : null)),
  };
}

export function keltner(candles: Candle[], len = 20, mult = 2, atrLen = 10) {
  const mid = ema(candles.map((c) => c.c), len);
  const a = atr(candles, atrLen);
  return {
    mid,
    upper: mid.map((m, i) => (m !== null && a[i] !== null ? m + mult * (a[i] as number) : null)),
    lower: mid.map((m, i) => (m !== null && a[i] !== null ? m - mult * (a[i] as number) : null)),
  };
}

export function donchian(candles: Candle[], len = 20) {
  return {
    upper: highest(candles.map((c) => c.h), len),
    lower: lowest(candles.map((c) => c.l), len),
    mid: highest(candles.map((c) => c.h), len).map((h, i) => {
      const l = lowest(candles.map((c) => c.l), len)[i];
      return h !== null && l !== null ? (h + l) / 2 : null;
    }),
  };
}

/** Wilder ADX with +DI / -DI. */
export function adx(candles: Candle[], len = 14) {
  // Wilder DMI: +DM, −DM and TR all need the previous bar, so they start at bar 1 (no dummy bar-0 values,
  // which would bias the RMA seed). Shifted back into candle-aligned series below.
  const shift = (s: Series): Series => [null, ...s];
  const plusDM: number[] = [];
  const minusDM: number[] = [];
  const trRaw: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const up = candles[i].h - candles[i - 1].h;
    const down = candles[i - 1].l - candles[i].l;
    plusDM.push(up > down && up > 0 ? up : 0);
    minusDM.push(down > up && down > 0 ? down : 0);
    const c = candles[i];
    const pc = candles[i - 1].c;
    trRaw.push(Math.max(c.h - c.l, Math.abs(c.h - pc), Math.abs(c.l - pc)));
  }
  const atrS = shift(rma(trRaw, len));
  const plusS = shift(rma(plusDM, len));
  const minusS = shift(rma(minusDM, len));
  const plusDI: Series = candles.map((_, i) => {
    const a = atrS[i];
    const p = plusS[i];
    return a && p !== null && a !== 0 ? (100 * p) / a : null;
  });
  const minusDI: Series = candles.map((_, i) => {
    const a = atrS[i];
    const m = minusS[i];
    return a && m !== null && a !== 0 ? (100 * m) / a : null;
  });
  const dx: Series = candles.map((_, i) => {
    const p = plusDI[i];
    const m = minusDI[i];
    if (p === null || m === null || p + m === 0) return null;
    return (Math.abs(p - m) / (p + m)) * 100;
  });
  // ADX = Wilder average of DX, seeded from the first `len` real DX values (not zeros).
  const adxSeries = rmaOfSeries(dx, len);
  return { adx: adxSeries, plusDI, minusDI };
}

export function aroon(candles: Candle[], len = 14) {
  const up: Series = blank(candles.length);
  const down: Series = blank(candles.length);
  for (let i = len - 1; i < candles.length; i++) {
    let hi = -Infinity;
    let hiIdx = i;
    let lo = Infinity;
    let loIdx = i;
    for (let j = i - len + 1; j <= i; j++) {
      if (candles[j].h >= hi) {
        hi = candles[j].h;
        hiIdx = j;
      }
      if (candles[j].l <= lo) {
        lo = candles[j].l;
        loIdx = j;
      }
    }
    up[i] = ((len - (i - hiIdx)) / len) * 100;
    down[i] = ((len - (i - loIdx)) / len) * 100;
  }
  return { up, down };
}

/**
 * Parabolic SAR (Wilder). Standard acceleration factor 0.02 / max 0.2.
 * Values are positioned on the bar they are computed for; no look-ahead.
 */
export function psar(candles: Candle[], step = 0.02, max = 0.2): Series {
  const n = candles.length;
  const out = blank(n);
  if (n < 2) return out;
  let up = candles[1].c >= candles[0].c;
  let sar = up ? candles[0].l : candles[0].h;
  let ep = up ? candles[0].h : candles[0].l;
  let af = step;
  for (let i = 1; i < n; i++) {
    sar = sar + af * (ep - sar);
    if (up) {
      if (candles[i].l < sar) {
        up = false;
        sar = ep;
        ep = candles[i].l;
        af = step;
      } else if (candles[i].h > ep) {
        ep = candles[i].h;
        af = Math.min(max, af + step);
      }
      sar = Math.min(sar, candles[i - 1].l ?? candles[i].l);
    } else {
      if (candles[i].h > sar) {
        up = true;
        sar = ep;
        ep = candles[i].h;
        af = step;
      } else if (candles[i].l < ep) {
        ep = candles[i].l;
        af = Math.min(max, af + step);
      }
      sar = Math.max(sar, candles[i - 1].h ?? candles[i].h);
    }
    out[i] = sar;
  }
  return out;
}

/** Supertrend (ATR bands with trend flipping). */
export function supertrend(candles: Candle[], len = 10, mult = 3) {
  const a = atr(candles, len);
  const trendUp: Series = blank(candles.length);
  const st: Series = blank(candles.length);
  const dir: Series = blank(candles.length);
  let prevUpper = Infinity;
  let prevLower = -Infinity;
  let prevTrendUp = true;
  for (let i = 0; i < candles.length; i++) {
    const av = a[i];
    if (av === null) continue;
    const hl2 = (candles[i].h + candles[i].l) / 2;
    let upper = hl2 + mult * av;
    let lower = hl2 - mult * av;
    if (i > 0 && candles[i - 1].c <= prevUpper) upper = Math.min(upper, prevUpper);
    if (i > 0 && candles[i - 1].c >= prevLower) lower = Math.max(lower, prevLower);
    let up: boolean;
    if (prevTrendUp) up = candles[i].c >= lower;
    else up = candles[i].c > upper;
    trendUp[i] = up ? 1 : 0;
    dir[i] = up ? 1 : -1;
    st[i] = up ? lower : upper;
    prevUpper = upper;
    prevLower = lower;
    prevTrendUp = up;
  }
  return { supertrend: st, direction: dir };
}

export function vwap(candles: Candle[], sessionReset = true): Series {
  const out = blank(candles.length);
  let cumPV = 0;
  let cumV = 0;
  let day = -1;
  for (let i = 0; i < candles.length; i++) {
    const d = Math.floor(candles[i].t / 86_400_000);
    if (sessionReset && d !== day) {
      cumPV = 0;
      cumV = 0;
      day = d;
    }
    const tp = (candles[i].h + candles[i].l + candles[i].c) / 3;
    cumPV += tp * candles[i].v;
    cumV += candles[i].v;
    out[i] = cumV > 0 ? cumPV / cumV : null;
  }
  return out;
}

export function anchoredVwap(candles: Candle[], anchorIndex: number): Series {
  const out = blank(candles.length);
  let cumPV = 0;
  let cumV = 0;
  for (let i = Math.max(0, anchorIndex); i < candles.length; i++) {
    const tp = (candles[i].h + candles[i].l + candles[i].c) / 3;
    cumPV += tp * candles[i].v;
    cumV += candles[i].v;
    out[i] = cumV > 0 ? cumPV / cumV : null;
  }
  return out;
}

export function obv(candles: Candle[]): Series {
  const out = blank(candles.length);
  let acc = 0;
  for (let i = 0; i < candles.length; i++) {
    if (i > 0) {
      if (candles[i].c > candles[i - 1].c) acc += candles[i].v;
      else if (candles[i].c < candles[i - 1].c) acc -= candles[i].v;
    }
    out[i] = acc;
  }
  return out;
}

export function mfi(candles: Candle[], len = 14): Series {
  const out = blank(candles.length);
  const tp = candles.map((c) => (c.h + c.l + c.c) / 3);
  for (let i = len; i < candles.length; i++) {
    let pos = 0;
    let neg = 0;
    for (let j = i - len + 1; j <= i; j++) {
      const flow = tp[j] * candles[j].v;
      if (tp[j] > tp[j - 1]) pos += flow;
      else if (tp[j] < tp[j - 1]) neg += flow;
    }
    out[i] = neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
  }
  return out;
}

export function cmf(candles: Candle[], len = 20): Series {
  const out = blank(candles.length);
  for (let i = len - 1; i < candles.length; i++) {
    let mfv = 0;
    let vol = 0;
    for (let j = i - len + 1; j <= i; j++) {
      const range = candles[j].h - candles[j].l;
      const mult = range === 0 ? 0 : ((candles[j].c - candles[j].l) - (candles[j].h - candles[j].c)) / range;
      mfv += mult * candles[j].v;
      vol += candles[j].v;
    }
    out[i] = vol > 0 ? mfv / vol : null;
  }
  return out;
}

export function adLine(candles: Candle[]): Series {
  const out = blank(candles.length);
  let acc = 0;
  for (let i = 0; i < candles.length; i++) {
    const range = candles[i].h - candles[i].l;
    const mult = range === 0 ? 0 : ((candles[i].c - candles[i].l) - (candles[i].h - candles[i].c)) / range;
    acc += mult * candles[i].v;
    out[i] = acc;
  }
  return out;
}

export function ichimoku(candles: Candle[], conv = 9, base = 26, spanB = 52) {
  const highs = candles.map((c) => c.h);
  const lows = candles.map((c) => c.l);
  const mid = (len: number): Series => {
    const h = highest(highs, len);
    const l = lowest(lows, len);
    return h.map((hv, i) => (hv !== null && l[i] !== null ? (hv + (l[i] as number)) / 2 : null));
  };
  const tenkan = mid(conv);
  const kijun = mid(base);
  const senkouA: Series = tenkan.map((t, i) => (t !== null && kijun[i] !== null ? (t + (kijun[i] as number)) / 2 : null));
  const senkouB = mid(spanB);
  const shift = (s: Series, offset: number): Series => {
    const out = blank(s.length);
    for (let i = 0; i < s.length; i++) {
      const j = i + offset;
      if (j >= 0 && j < s.length) out[j] = s[i];
    }
    return out;
  };
  return { tenkan, kijun, senkouA: shift(senkouA, base), senkouB: shift(senkouB, base), chikou: shift(candles.map((c) => c.c), -base) };
}

/** Volume profile over a candle range. Deterministic price buckets. */
export function volumeProfile(
  candles: Candle[],
  buckets = 40,
): Array<{ price: number; volume: number; up: number; down: number }> {
  if (!candles.length) return [];
  let min = Infinity;
  let max = -Infinity;
  for (const c of candles) {
    min = Math.min(min, c.l);
    max = Math.max(max, c.h);
  }
  if (!Number.isFinite(min) || !Number.isFinite(max) || max === min) return [];
  const step = (max - min) / buckets;
  const levels = Array.from({ length: buckets }, (_, i) => ({
    price: min + step * (i + 0.5),
    volume: 0,
    up: 0,
    down: 0,
  }));
  for (const c of candles) {
    // Distribute volume evenly across the candles it touches.
    const from = Math.max(0, Math.floor((c.l - min) / step));
    const to = Math.min(buckets - 1, Math.floor((c.h - min) / step));
    const span = Math.max(1, to - from + 1);
    const share = c.v / span;
    for (let i = from; i <= to; i++) {
      levels[i].volume += share;
      if (c.c >= c.o) levels[i].up += share;
      else levels[i].down += share;
    }
  }
  return levels;
}

export interface PivotLevels {
  pp: number;
  r1: number;
  r2: number;
  r3: number;
  s1: number;
  s2: number;
  s3: number;
}

/** Classic floor pivot points from a completed period's HLC. */
export function classicPivots(high: number, low: number, close: number): PivotLevels {
  const pp = (high + low + close) / 3;
  const range = high - low;
  return {
    pp,
    r1: 2 * pp - low,
    s1: 2 * pp - high,
    r2: pp + range,
    s2: pp - range,
    r3: high + 2 * (pp - low),
    s3: low - 2 * (high - pp),
  };
}

export interface FibLevel {
  ratio: number;
  price: number;
  label: string;
}

export function fibRetracement(high: number, low: number, fromHigh = true): FibLevel[] {
  const diff = high - low;
  const ratios = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
  return ratios.map((r) => ({
    ratio: r,
    price: fromHigh ? high - diff * r : low + diff * r,
    label: `${(r * 100).toFixed(1)}%`,
  }));
}

export function fibonacciExtension(low: number, high: number, retraceLow: number): FibLevel[] {
  const diff = high - low;
  return [1.272, 1.414, 1.618, 2, 2.618].map((r) => ({
    ratio: r,
    price: retraceLow + diff * r,
    label: `${(r * 100).toFixed(1)}%`,
  }));
}

/** Annualised historical volatility from log returns (percent). */
export function historicalVolatility(values: number[], len = 20, periodsPerYear = 365): Series {
  const out = blank(values.length);
  // Log returns exist from bar 1; the first value uses `len` real returns (no dummy 0 return for bar 0).
  const returns: number[] = [];
  for (let i = 1; i < values.length; i++) returns.push(Math.log(values[i] / values[i - 1]));
  const sd = stdev(returns, len);
  for (let k = 0; k < returns.length; k++) {
    const v = sd[k];
    out[k + 1] = v === null ? null : v * Math.sqrt(periodsPerYear) * 100;
  }
  return out;
}

/** Average candle range (high-low) over a window. */
export function averageRange(candles: Candle[], len = 14): Series {
  const ranges = candles.map((c) => c.h - c.l);
  return sma(ranges, len);
}

export function rollingSum(values: number[], len: number): Series {
  const out = blank(values.length);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= len) sum -= values[i - len];
    if (i >= len - 1) out[i] = sum;
  }
  return out;
}

export function lastValue(series: Series): number | null {
  for (let i = series.length - 1; i >= 0; i--) if (series[i] !== null) return series[i] as number;
  return null;
}
/**
 * Value area (standard method): start at the POC bucket and repeatedly add the adjacent bucket (above or below)
 * with the larger volume until `share` (default 70%) of total volume is enclosed. Also flags high/low volume nodes:
 * HVN = local peak ≥ 1.25× mean bucket volume; LVN = local trough ≤ 0.5× mean, between two heavier buckets.
 */
export function valueArea(
  levels: Array<{ price: number; volume: number }>,
  share = 0.7,
): { poc: number; vah: number; val: number; hvn: number[]; lvn: number[] } | null {
  const total = levels.reduce((s, l) => s + l.volume, 0);
  if (!levels.length || total <= 0) return null;
  let pocIdx = 0;
  for (let i = 1; i < levels.length; i++) if (levels[i].volume > levels[pocIdx].volume) pocIdx = i;
  let lo = pocIdx;
  let hi = pocIdx;
  let acc = levels[pocIdx].volume;
  while (acc < total * share && (lo > 0 || hi < levels.length - 1)) {
    const below = lo > 0 ? levels[lo - 1].volume : -1;
    const above = hi < levels.length - 1 ? levels[hi + 1].volume : -1;
    if (above >= below) acc += levels[++hi].volume;
    else acc += levels[--lo].volume;
  }
  const mean = total / levels.length;
  const hvn: number[] = [];
  const lvn: number[] = [];
  for (let i = 1; i < levels.length - 1; i++) {
    const v = levels[i].volume;
    if (v >= levels[i - 1].volume && v >= levels[i + 1].volume && v >= mean * 1.25 && i !== pocIdx) hvn.push(levels[i].price);
    if (v <= levels[i - 1].volume && v <= levels[i + 1].volume && v <= mean * 0.5) lvn.push(levels[i].price);
  }
  return { poc: levels[pocIdx].price, vah: levels[hi].price, val: levels[lo].price, hvn, lvn };
}
