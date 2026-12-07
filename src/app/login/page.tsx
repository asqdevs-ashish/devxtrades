import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginScreen } from "@/components/auth/LoginScreen";
import { safeRedirect } from "@/lib/auth/redirect";
import { authConfig } from "@/server/auth/config";
import { pageSession } from "@/server/auth/page";

export const metadata: Metadata = { title: "Sign in", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** Public sign-in page. A browser that already has a valid session goes straight to the app. */
export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const next = safeRedirect(typeof params.next === "string" ? params.next : "/");
  const result = await pageSession();
  if (result.state === "ok") redirect(next);
  const cfg = authConfig();
  return (
    <LoginScreen
      next={next}
      configured={cfg.configured}
      setupIssues={result.state === "not-configured" ? result.issues : []}
      serverError={result.state === "error" ? result.message : null}
      rememberDays={cfg.rememberDays}
    />
  );
}
