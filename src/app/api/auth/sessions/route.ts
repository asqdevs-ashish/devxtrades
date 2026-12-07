import { NextResponse, type NextRequest } from "next/server";
import { fail, ok } from "@/lib/api/respond";
import { readJson } from "@/lib/api/guard";
import { authConfig } from "@/server/auth/config";
import { clearSessionCookies, databaseFailure, isSecureRequest, requireApiSession } from "@/server/auth/guard";
import { failedLoginSummary } from "@/server/auth/rateLimit";
import { listSessions, revokeSession } from "@/server/auth/sessions";

export const dynamic = "force-dynamic";

/** Settings → Security → Active devices. */
export async function GET(req: NextRequest) {
  const auth = await requireApiSession(req, false);
  if (auth instanceof Response) return auth;
  const cfg = authConfig();
  try {
    return ok({
      devices: await listSessions(auth.idHash),
      rememberDays: cfg.rememberDays,
      sessionVersion: cfg.sessionVersion,
      lockout: { maxAttempts: cfg.maxAttempts, minutes: cfg.lockoutMinutes, ...(await failedLoginSummary()) },
    });
  } catch (err) {
    return databaseFailure(err);
  }
}

/** Body `{ id }`: sign out one device. Signing out the current device also clears this browser's cookies. */
export async function DELETE(req: NextRequest) {
  const auth = await requireApiSession(req, true);
  if (auth instanceof Response) return auth;
  const { id } = await readJson<{ id?: string }>(req, 1024).catch(() => ({ id: undefined }));
  if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)) return fail(400, "BAD_REQUEST", "Unknown device.");
  try {
    const revoked = await revokeSession(id);
    const res = NextResponse.json({ ok: true, revoked, current: id === auth.idHash }, { headers: { "Cache-Control": "no-store" } });
    if (id === auth.idHash) clearSessionCookies(res, isSecureRequest(req));
    return res;
  } catch (err) {
    return databaseFailure(err);
  }
}
