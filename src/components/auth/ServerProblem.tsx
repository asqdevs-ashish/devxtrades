import { BrandMark, Wordmark } from "@/components/brand";

/** Shown instead of the app when the server cannot verify the session or reach its database (nothing is faked). */
export function ServerProblem({ title, message }: { title: string; message: string }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-[var(--bg)] px-4">
      <div className="w-full max-w-md rounded-xl border border-[var(--border-strong)] bg-[var(--panel)] p-6" role="alert">
        <div className="mb-4 flex items-center gap-2.5">
          <BrandMark size={26} />
          <Wordmark className="text-[14px]" />
        </div>
        <h1 className="text-[15px] font-semibold text-[var(--text)]">{title}</h1>
        <p className="mt-2 break-words text-[12px] leading-relaxed text-[var(--text-dim)]">{message}</p>
        <p className="mt-3 text-[11px] text-[var(--text-muted)]">
          Nothing was saved or changed. Fix the configuration (see VERCEL_DEPLOYMENT_HINGLISH.md) and reload.
        </p>
        {/* A plain link on purpose: a full page load re-runs the server-side checks. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a className="btn btn-primary mt-4" href="/">
          Reload
        </a>
      </div>
    </main>
  );
}
