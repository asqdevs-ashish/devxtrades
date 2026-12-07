"use client";

import { flushStateSyncNow, STORE_KEY, suspendStateSync } from "./serverStorage";

/** Local copies removed on sign-out. The appearance cache (devxtrades-theme) stays so the sign-in page keeps its colours. */
const PRIVATE_LOCAL_KEYS = [
  STORE_KEY,
  "devxtrades-v1:pending",
  "marketpulse-v1",
  "devxtrades:push",
  "devxtrades:bottom-h",
  "devxtrades:bottom-open",
  "devxtrades:last-alert-event",
];

export type SignOutScope = "this" | "all";

/**
 * Signs out (this browser or every device):
 *  1. saves unsynced workspace edits to the server first (returns { unsaved: true } without signing out if that fails
 *     and `force` is not set, so nothing is lost by accident);
 *  2. asks the server to revoke the session(s) and clear the HttpOnly cookie;
 *  3. removes the local workspace copy and every service-worker cache, so nothing private stays in this browser;
 *  4. goes to /login.
 */
export async function signOut(scope: SignOutScope, force = false): Promise<{ unsaved: true } | { error: string } | never> {
  const saved = await flushStateSyncNow().catch(() => false);
  if (!saved && !force) return { unsaved: true };
  let res: Response;
  try {
    res = await fetch("/api/auth/logout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope }),
      cache: "no-store",
    });
  } catch {
    return { error: "The server did not answer. You are still signed in; try again when the connection is back." };
  }
  // 401 = the session had already ended elsewhere: the result (signed out) is the same.
  if (!res.ok && res.status !== 401) {
    const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    return { error: body.error?.message ?? `Sign-out failed (HTTP ${res.status}).` };
  }
  await clearPrivateBrowserData();
  window.location.replace("/login");
  return new Promise<never>(() => undefined);
}

export async function clearPrivateBrowserData(): Promise<void> {
  suspendStateSync();
  try {
    for (const k of PRIVATE_LOCAL_KEYS) window.localStorage.removeItem(k);
  } catch {
    /* storage disabled */
  }
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {
    /* Cache API unavailable (http on a LAN address) */
  }
}
