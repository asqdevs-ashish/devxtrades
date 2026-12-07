"use client";

import { useSyncExternalStore } from "react";

/** Signed-in owner's username (from the server-verified session), for the account menu. Not persisted. */
let owner: string | null = null;
const listeners = new Set<() => void>();

export function setOwner(name: string | null): void {
  if (owner === name) return;
  owner = name;
  for (const l of listeners) l();
}

export function useOwner(): string | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => owner,
    () => null,
  );
}
