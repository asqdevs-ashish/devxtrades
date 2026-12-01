/**
 * DEVXTRADES brand. The mark is an "X" formed by two moving-average curves crossing (EMA 9 sky / EMA 20 amber),
 * the product's primary signal. Original artwork; no third-party logos or assets.
 */
export function BrandMark({ size = 22, title = "DEVXTRADES" }: { size?: number; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={title}>
      <rect width="64" height="64" rx="12" fill="#0b1220" />
      <rect x="0.75" y="0.75" width="62.5" height="62.5" rx="11.25" fill="none" stroke="#29364a" strokeWidth="1.5" />
      <path d="M13 47 C 25 42, 34 25, 51 16" fill="none" stroke="#38bdf8" strokeWidth="6.5" strokeLinecap="round" />
      <path d="M13 17 C 27 22, 36 40, 51 48" fill="none" stroke="#f59e0b" strokeWidth="6.5" strokeLinecap="round" />
    </svg>
  );
}

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`select-none whitespace-nowrap text-[13px] leading-none tracking-[0.08em] ${className}`}>
      <span className="font-extrabold text-[var(--text)]">DEVX</span>
      <span className="font-medium text-[var(--text-dim)]">TRADES</span>
    </span>
  );
}

export function LoadingScreen({ label = "Loading" }: { label?: string }) {
  return (
    <div className="flex h-dvh items-center justify-center bg-[var(--bg)]" role="status" aria-live="polite">
      <div className="flex flex-col items-center gap-3">
        <div className="flex items-center gap-2.5">
          <BrandMark size={28} />
          <Wordmark className="text-[15px]" />
        </div>
        <span className="text-[11px] text-[var(--text-muted)]">{label}…</span>
      </div>
    </div>
  );
}
