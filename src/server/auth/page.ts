import { cookies } from "next/headers";
import { authConfig } from "./config";
import { validateSession, type ActiveSession } from "./sessions";
import { readCookieValue, SESSION_COOKIE, SESSION_COOKIE_SECURE } from "./tokens";

export type PageSessionResult =
  | { state: "ok"; session: ActiveSession; username: string }
  | { state: "anonymous" }
  | { state: "not-configured"; issues: string[] }
  | { state: "error"; message: string };

/** Server Components: the database-verified session for this request (never throws). */
export async function pageSession(): Promise<PageSessionResult> {
  const cfg = authConfig();
  if (!cfg.configured) return { state: "not-configured", issues: cfg.issues };
  const jar = await cookies();
  const token = readCookieValue((n) => jar.get(n)?.value, SESSION_COOKIE_SECURE, SESSION_COOKIE);
  if (!token) return { state: "anonymous" };
  try {
    const session = await validateSession(token);
    return session ? { state: "ok", session, username: cfg.username } : { state: "anonymous" };
  } catch (err) {
    return { state: "error", message: err instanceof Error ? err.message : String(err) };
  }
}
