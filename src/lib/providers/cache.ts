/**
 * Tiny in-process TTL cache used to collapse duplicate provider requests (per server instance).
 * Concurrent callers with the same key share ONE in-flight loader call (so a burst of identical requests — React
 * StrictMode double effects, two panels on the same symbol — costs one upstream request); results are kept for
 * `ttlMs`. Failures are not cached: the next caller tries again.
 * This is deliberately NOT a correctness layer: callers must still handle upstream failures.
 */
type Entry = { value: unknown; expires: number };

const g = globalThis as unknown as { __devxRouteCache?: { store: Map<string, Entry>; inflight: Map<string, Promise<unknown>> } };
g.__devxRouteCache ??= { store: new Map(), inflight: new Map() };
const { store, inflight } = g.__devxRouteCache;
const MAX_ENTRIES = 400;

export async function cached<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = store.get(key);
  if (hit && hit.expires > now) return hit.value as T;
  const running = inflight.get(key);
  if (running) return running as Promise<T>;
  const promise = (async () => {
    try {
      const value = await loader();
      const done = Date.now();
      if (store.size > MAX_ENTRIES) {
        for (const [k, v] of store) if (v.expires <= done) store.delete(k);
        if (store.size > MAX_ENTRIES) store.clear();
      }
      store.set(key, { value, expires: done + ttlMs });
      return value;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, promise);
  return promise;
}

export function clearProviderCache(): void {
  store.clear();
  inflight.clear();
}
