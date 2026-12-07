"use client";

import { useEffect } from "react";
import { installAuthFetch } from "@/lib/client/authFetch";
import { setOwner } from "@/lib/client/owner";

installAuthFetch();

const RECHECK_MS = 30 * 60_000;

/**
 * Keeps the browser session healthy while the app is open: asks the server once on load and again when the tab
 * returns after ≥ 30 min (that call also renews a remembered device's 30-day window once a day). A 401 there sends
 * the page to the sign-in screen (authFetch). Renders nothing.
 */
export function AuthClient({ username }: { username: string }) {
  useEffect(() => {
    setOwner(username);
    let last = 0;
    const check = () => {
      if (Date.now() - last < RECHECK_MS && last) return;
      last = Date.now();
      void fetch("/api/auth/session", { cache: "no-store" }).catch(() => undefined);
    };
    check();
    const onVisible = () => document.visibilityState === "visible" && check();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [username]);
  return null;
}
