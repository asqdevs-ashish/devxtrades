import { NextResponse, type NextRequest } from "next/server";
import { authConfig } from "@/server/auth/config";
import { databaseFailure, isSecureRequest, requireApiSession, setSessionCookies } from "@/server/auth/guard";
import { renewIfDue } from "@/server/auth/sessions";
import { csrfTokenFor } from "@/server/auth/tokens";

export const dynamic = "force-dynamic";

/**
 * Current session (called by the app on load and when a tab becomes visible again). Renews a remembered device's
 * 30-day window once a day. Returns the CSRF token for this session (the same value as the readable cookie).
 */
export async function GET(req: NextRequest) {
  const auth = await requireApiSession(req, false);
  if (auth instanceof Response) return auth;
  const cfg = authConfig();
  try {
    const renewed = await renewIfDue(auth);
    const res = NextResponse.json(
      {
        authenticated: true,
        username: cfg.username,
        csrfToken: csrfTokenFor(auth.id, cfg.secret),
        session: {
          remember: auth.remember,
          createdAt: auth.createdAt,
          lastSeenAt: auth.lastSeenAt,
          expiresAt: auth.expiresAt,
          label: auth.label,
          renewed: Boolean(renewed),
        },
      },
      { headers: { "Cache-Control": "no-store" } },
    );
    if (renewed) setSessionCookies(res, renewed, isSecureRequest(req));
    return res;
  } catch (err) {
    return databaseFailure(err);
  }
}
