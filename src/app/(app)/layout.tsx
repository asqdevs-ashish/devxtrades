import { redirect } from "next/navigation";
import { AuthClient } from "@/components/auth/AuthClient";
import { ServerProblem } from "@/components/auth/ServerProblem";
import { ThemeManager } from "@/hooks/useTheme";
import { pageSession } from "@/server/auth/page";

export const dynamic = "force-dynamic";

/**
 * Every private page (dashboard, charts, alerts, settings, paper trading, strategy tester, journal …) is rendered
 * inside this layout. The session is verified against the database here, on the server, before any of the trading
 * application is sent to the browser — the proxy's signature check is only the first filter.
 */
export default async function PrivateLayout({ children }: { children: React.ReactNode }) {
  const result = await pageSession();
  if (result.state === "anonymous" || result.state === "not-configured") redirect("/login");
  if (result.state === "error") {
    return <ServerProblem title="The database is not available" message={result.message} />;
  }
  return (
    <>
      <AuthClient username={result.username} />
      <ThemeManager />
      {children}
    </>
  );
}
