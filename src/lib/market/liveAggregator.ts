import { bucketStart } from "./timeframes";
import type { Candle } from "./types";

/**
 * Builds a live bar for an aggregated timeframe (e.g. 45m from 15m klines, 5s from 1s klines) out of a stream of
 * base-interval kline updates.
 *
 * - Open/high/low are exact: open comes from the bar loaded over REST (or the first sub-bar of a new bucket),
 *   high/low are running extremes.
 * - Volume: the REST bar already contains the sub-bar that was in progress when it was fetched. The first stream
 *   update for that sub-bar is subtracted once so it is not counted twice. Later sub-bars are summed.
 */
export class LiveBucketAggregator {
  private bucketT = Number.NaN;
  private subs = new Map<number, Candle>();
  private base: Candle | null = null;
  private baseVolumeExcluding = 0;

  constructor(private readonly bucketSeconds: number) {}

  apply(lastKnown: Candle | undefined, sub: Candle): Candle {
    const t = bucketStart(sub.t, this.bucketSeconds);
    if (t !== this.bucketT) {
      this.bucketT = t;
      this.subs.clear();
      this.base = lastKnown && lastKnown.t === t ? { ...lastKnown } : null;
      this.baseVolumeExcluding = this.base ? Math.max(0, this.base.v - sub.v) : 0;
    }
    this.subs.set(sub.t, sub);
    const subs = [...this.subs.values()].sort((a, b) => a.t - b.t);
    let h = this.base?.h ?? -Infinity;
    let l = this.base?.l ?? Infinity;
    let v = this.baseVolumeExcluding;
    for (const s of subs) {
      h = Math.max(h, s.h);
      l = Math.min(l, s.l);
      v += s.v;
    }
    return {
      t,
      o: this.base?.o ?? subs[0].o,
      h,
      l,
      c: subs[subs.length - 1].c,
      v,
    };
  }
}
