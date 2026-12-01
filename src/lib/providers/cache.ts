/**
 * Tiny in-process TTL cache used to collapse duplicate provider requests (per server instance).
 * This is deliberately NOT a correctness layer: callers must still handle upstream failures.
 */
type Entry = { value: unknown; expires: number };

const store = new Map<string, Entry>();
const MAX_ENTRIES = 400;

export async function cached<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = store.get(key);
  if (hit && hit.expires > now) return hit.value as T;
  const value = await loader();
  if (store.size > MAX_ENTRIES) {
    for (const [k, v] of store) if (v.expires <= now) store.delete(k);
    if (store.size > MAX_ENTRIES) store.clear();
  }
  store.set(key, { value, expires: now + ttlMs });
  return value;
}

export function clearProviderCache(): void {
  store.clear();
}