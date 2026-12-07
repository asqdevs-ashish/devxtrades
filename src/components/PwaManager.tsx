"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { checkServer, type ServerCheck } from "@/lib/client/api";
import { useOnlineStatus } from "@/hooks/useQuotes";
import { Icon } from "./icons";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function subscribeDisplayMode(callback: () => void): () => void {
  const media = window.matchMedia("(display-mode: standalone)");
  media.addEventListener("change", callback);
  window.addEventListener("appinstalled", callback);
  return () => {
    media.removeEventListener("change", callback);
    window.removeEventListener("appinstalled", callback);
  };
}

export function PwaManager() {
  const online = useOnlineStatus();
  const [updateReady, setUpdateReady] = useState<ServiceWorkerRegistration | null>(null);
  const [server, setServer] = useState<ServerCheck>({ reachable: true, error: null });

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/" })
        .then((reg) => {
          if (reg.waiting) setUpdateReady(reg);
          reg.addEventListener("updatefound", () => {
            const installing = reg.installing;
            installing?.addEventListener("statechange", () => {
              if (installing.state === "installed" && navigator.serviceWorker.controller) {
                setUpdateReady(reg);
              }
            });
          });
        })
        .catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const ping = async () => {
      const result = await checkServer();
      if (!cancelled) setServer(result);
    };
    void ping();
    const interval = setInterval(() => void ping(), 60_000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  const serverDown = !server.reachable;
  const serverError = server.reachable ? server.error : null;
  if (online && !updateReady && !serverDown && !serverError) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-14 z-[70] flex flex-col items-center gap-1 px-2 md:bottom-3">
      {!online ? (
        <div className="pointer-events-auto rounded-md border border-[var(--warn)] bg-[var(--panel)] px-3 py-1.5 text-[11px] text-[var(--warn)] shadow-lg">
          Offline — cached layout only. Prices are <strong>not</strong> live and are not shown as current.
        </div>
      ) : serverDown ? (
        <div
          data-testid="server-unreachable"
          title={server.error ?? undefined}
          className="pointer-events-auto rounded-md border border-[var(--down)] bg-[var(--panel)] px-3 py-1.5 text-[11px] text-[var(--down)] shadow-lg"
        >
          Cannot reach the DEVXTRADES server — live feeds unavailable.
        </div>
      ) : serverError ? (
        // The server is running and answered, but with an error: say so instead of claiming it is unreachable.
        <div
          data-testid="server-error"
          className="pointer-events-auto max-w-[min(640px,95vw)] rounded-md border border-[var(--warn)] bg-[var(--panel)] px-3 py-1.5 text-[11px] text-[var(--warn)] shadow-lg"
        >
          The DEVXTRADES server is running but its status check failed: {serverError}
        </div>
      ) : null}
      {updateReady ? (
        <div className="pointer-events-auto flex items-center gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--panel)] px-3 py-1.5 text-[11px] shadow-lg">
          A new version is available.
          <button
            className="btn"
            onClick={() => {
              updateReady.waiting?.postMessage({ type: "SKIP_WAITING" });
              window.location.reload();
            }}
          >
            Reload
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function InstallButton() {
  const [prompt, setPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const installed = useSyncExternalStore(
    subscribeDisplayMode,
    () => window.matchMedia("(display-mode: standalone)").matches,
    () => false,
  );

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  if (installed) return null;
  return (
    <button
      className={`tool-grid-btn ${prompt ? "" : "hidden sm:inline-flex"}`}
      title={prompt ? "Install DEVXTRADES" : "Install via your browser menu"}
      aria-label="Install app"
      onClick={async () => {
        if (!prompt) {
          alert(
            "To install DEVXTRADES:\n\n• Chrome/Edge desktop: address-bar install icon or menu → Cast, save and share → Install page as app.\n• Android Chrome: menu → Install app.\n• iPhone Safari: Share → Add to Home Screen.",
          );
          return;
        }
        await prompt.prompt();
        await prompt.userChoice;
        setPrompt(null);
      }}
    >
      <Icon name="download" size={15} />
    </button>
  );
}