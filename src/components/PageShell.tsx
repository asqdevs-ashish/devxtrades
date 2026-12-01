"use client";

import type { ReactNode } from "react";
import { AppTopBar } from "./AppTopBar";

export function PageShell({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[var(--bg)]">
      <AppTopBar />
      <main className="scroll-area flex-1">
        <div className="mx-auto max-w-[1500px] px-3 py-3">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
            <div>
              <h1 className="text-[15px] font-semibold tracking-tight">{title}</h1>
              {description ? (
                <p className="mt-0.5 max-w-3xl text-[11px] leading-relaxed text-[var(--text-muted)]">{description}</p>
              ) : null}
            </div>
            {actions}
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}