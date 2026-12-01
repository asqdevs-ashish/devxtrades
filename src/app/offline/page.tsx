import Link from "next/link";

export const metadata = { title: "Offline — MarketPulse" };

export default function OfflinePage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
      <div className="text-[11px] uppercase tracking-[0.2em] text-[var(--text-muted)]">MarketPulse</div>
      <h1 className="text-[16px] font-semibold">You are offline</h1>
      <p className="max-w-md text-[12px] leading-relaxed text-[var(--text-muted)]">
        The application shell and your saved drawings/layouts are still available. Market prices are not shown while
        offline because MarketPulse never presents cached prices as live. Reconnect to resume streaming data.
      </p>
      <Link className="btn btn-primary" href="/">
        Try again
      </Link>
    </main>
  );
}