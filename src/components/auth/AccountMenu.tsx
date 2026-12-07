"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../icons";
import { toast } from "../toast";
import { useOwner } from "@/lib/client/owner";
import { signOut, type SignOutScope } from "@/lib/client/signOut";

/** Asks before discarding unsynced edits; reports failures. Shared by the account menu and the mobile menu sheet. */
export async function confirmAndSignOut(scope: SignOutScope): Promise<void> {
  if (scope === "all" && !window.confirm("Sign out every browser and device, including this one?")) return;
  let res = await signOut(scope);
  if ("unsaved" in res) {
    if (!window.confirm("Some workspace changes could not be saved to the server yet. Sign out anyway and lose them?")) return;
    res = await signOut(scope, true);
  }
  if ("error" in res) toast("Sign-out failed", res.error, "down");
}

/** Top-bar account button: who is signed in, Security & devices, sign out (this device / all devices). */
export function AccountMenu() {
  const owner = useOwner();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const run = async (scope: SignOutScope) => {
    setBusy(true);
    await confirmAndSignOut(scope);
    setBusy(false);
  };

  return (
    <div className="relative" ref={wrap}>
      <button
        type="button"
        className="tool-grid-btn"
        aria-label="Account"
        aria-haspopup="menu"
        aria-expanded={open}
        title={owner ? `Signed in as ${owner}` : "Account"}
        data-testid="account-button"
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="user" size={15} />
      </button>
      {open ? (
        <div className="ctx-menu right-0 top-[calc(100%+6px)] w-[240px]" style={{ position: "absolute" }} role="menu" data-testid="account-menu">
          <div className="px-2 pb-1.5 pt-1 text-[11px] text-[var(--text-muted)]">
            Signed in as
            <div className="truncate text-[12px] font-semibold text-[var(--text)]" data-testid="account-owner">
              {owner ?? "owner"}
            </div>
          </div>
          <div className="ctx-sep" />
          <Link href="/settings?tab=security" className="ctx-item" role="menuitem" onClick={() => setOpen(false)}>
            <span className="ctx-icon">
              <Icon name="shield" size={13} />
            </span>
            Security &amp; devices
          </Link>
          <div className="ctx-sep" />
          <button type="button" className="ctx-item" role="menuitem" disabled={busy} onClick={() => void run("this")} data-testid="account-logout">
            <span className="ctx-icon">
              <Icon name="logout" size={13} />
            </span>
            Sign out
          </button>
          <button type="button" className="ctx-item ctx-danger" role="menuitem" disabled={busy} onClick={() => void run("all")} data-testid="account-logout-all">
            <span className="ctx-icon">
              <Icon name="logout" size={13} />
            </span>
            Sign out all devices
          </button>
        </div>
      ) : null}
    </div>
  );
}
