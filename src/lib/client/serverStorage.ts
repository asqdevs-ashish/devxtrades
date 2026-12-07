"use client";

// CSRF header on the state PUT (also when it runs before the app layout mounted).
import "./authFetch";
import type { StateStorage } from "zustand/middleware";

/**
 * Persistence for the workspace store.
 *
 * - SQLite (via /api/v1/state) is the primary store: survives browser-data clearing and is what the
 *   background alert worker reads.
 * - localStorage is an offline cache so the app shell works without the server and edits made offline are
 *   pushed once the server is reachable again (a `pending` flag marks unsynced local changes).
 * - First run after the MarketPulse → DEVXTRADES rename: data under the legacy key is migrated automatically.
 */
export const STORE_KEY = "devxtrades-v1";
const LEGACY_KEY = "marketpulse-v1";
const PENDING_KEY = "devxtrades-v1:pending";

export type SyncState = "idle" | "saving" | "saved" | "offline" | "error";
type Listener = (s: SyncState, at: number | null) => void;

let syncState: SyncState = "idle";
let lastSyncedAt: number | null = null;
const listeners = new Set<Listener>();
let timer: ReturnType<typeof setTimeout> | null = null;
/** Writes are ignored until the store finished rehydrating, so defaults never overwrite saved data. */
let hydrated = false;
export function markStoreHydrated(): void {
  hydrated = true;
}
let queued: string | null = null;
/** Set by sign-out: no more local copies or server pushes from this page (it is about to leave for /login). */
let suspended = false;
export function suspendStateSync(): void {
  suspended = true;
  if (timer) clearTimeout(timer);
  timer = null;
  queued = null;
}
/** Incremented on every local write; a successful push only clears the "pending" flag if nothing changed since. */
let localVersion = 0;

function emit(next: SyncState) {
  syncState = next;
  for (const l of listeners) l(syncState, lastSyncedAt);
}

export function onSyncState(listener: Listener): () => void {
  listeners.add(listener);
  listener(syncState, lastSyncedAt);
  return () => listeners.delete(listener);
}

function safeLocal(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

async function pushToServer(value: string): Promise<boolean> {
  if (suspended) return false;
  let parsed: { state?: Record<string, unknown>; version?: number };
  try {
    parsed = JSON.parse(value);
  } catch {
    return false;
  }
  emit("saving");
  const versionAtStart = localVersion;
  try {
    const res = await fetch("/api/v1/state", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: parsed.state ?? {}, version: parsed.version ?? 1 }),
      keepalive: value.length < 60_000,
    });
    if (!res.ok) throw new Error(String(res.status));
    lastSyncedAt = Date.now();
    if (localVersion === versionAtStart) safeLocal()?.removeItem(PENDING_KEY);
    emit("saved");
    return true;
  } catch {
    safeLocal()?.setItem(PENDING_KEY, "1");
    emit(typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "error");
    return false;
  }
}

function schedule(value: string) {
  queued = value;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    const v = queued;
    queued = null;
    if (v) void pushToServer(v);
  }, 800);
}

/**
 * Pushes the newest local copy to SQLite now and resolves when the server confirmed it
 * (used by "Reload application" so nothing is lost across the reload).
 */
export async function flushStateSyncNow(): Promise<boolean> {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  queued = null;
  const v = safeLocal()?.getItem(STORE_KEY);
  if (!v) return true;
  return pushToServer(v);
}

/** Flush a pending debounce immediately (used on page hide). */
export function flushStateSync(): void {
  if (timer && queued) {
    clearTimeout(timer);
    timer = null;
    const v = queued;
    queued = null;
    void pushToServer(v);
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    const local = safeLocal();
    if (local?.getItem(PENDING_KEY)) {
      const v = local.getItem(STORE_KEY);
      if (v) void pushToServer(v);
    }
  });
  window.addEventListener("pagehide", flushStateSync);
}

export const serverStorage: StateStorage = {
  async getItem(name) {
    const local = safeLocal();
    const cached = local?.getItem(name) ?? null;
    const pending = Boolean(local?.getItem(PENDING_KEY));
    const legacy = local?.getItem(LEGACY_KEY) ?? null;
    // Offline: never wait for the server — the cached workspace is the only option.
    if (typeof navigator !== "undefined" && navigator.onLine === false && (cached ?? legacy)) {
      emit("offline");
      return cached ?? legacy;
    }
    // Bounded wait: a stalled request must not keep the app on the loading screen.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch("/api/v1/state", { cache: "no-store", signal: controller.signal });
      const code = res.status === 401 || res.status === 503 ? await res.clone().json().then((b: { error?: { code?: string } }) => b?.error?.code).catch(() => undefined) : undefined;
      if (code === "UNAUTHENTICATED" || code === "AUTH_NOT_CONFIGURED") {
        // Signed out: this page is leaving for /login. Never write defaults or push anything from here — a "pending"
        // default copy would overwrite the saved workspace after the next sign-in. (The offline 503 from the service
        // worker has code OFFLINE and keeps the normal offline behaviour.)
        suspendStateSync();
        return cached ?? legacy;
      }
      if (res.ok) {
        const data = (await res.json()) as { state: Record<string, unknown>; version: number; updatedAt: number | null };
        if (pending && cached) {
          // Offline edits win; push them now.
          void pushToServer(cached);
          return cached;
        }
        if (data.updatedAt && Object.keys(data.state).length) {
          const value = JSON.stringify({ state: data.state, version: data.version });
          local?.setItem(name, value);
          lastSyncedAt = data.updatedAt;
          emit("saved");
          return value;
        }
        // Empty database: seed it from the browser copy (incl. legacy MarketPulse data).
        const seed = cached ?? legacy;
        if (seed) void pushToServer(seed);
        return seed;
      }
    } catch {
      emit("offline");
    } finally {
      clearTimeout(timer);
    }
    return cached ?? legacy;
  },
  setItem(name, value) {
    if (!hydrated || suspended) return;
    localVersion += 1;
    try {
      const local = safeLocal();
      local?.setItem(name, value);
      // Marked unsynced until the server confirms: if the tab closes before the debounced push lands,
      // the next start uses this newer local copy (and pushes it) instead of the older database copy.
      local?.setItem(PENDING_KEY, "1");
    } catch {
      /* quota exceeded: server copy is still authoritative */
    }
    schedule(value);
  },
  removeItem(name) {
    safeLocal()?.removeItem(name);
  },
};
