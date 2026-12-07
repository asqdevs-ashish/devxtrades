import { NextResponse, type NextRequest } from "next/server";
import { readJson } from "@/lib/api/guard";
import { clearSessionCookies, databaseFailure, isSecureRequest, requireApiSession } from "@/server/auth/guard";
import { revokeAllSessions, revokeSession } from "@/server/auth/sessions";

export const dynamic = "force-dynamic";

/** Body `{ scope: "this" | "all" }`. "all" signs out every browser / device, including this one. */
export async function POST(req: NextRequest) {
  const auth = await requireApiSession(req, true);
  if (auth instanceof Response) return auth;
  const { scope } = await readJson<{ scope?: string }>(req, 1024).catch(() => ({ scope: "this" }));
  try {
    const revoked = scope === "all" ? await revokeAllSessions() : Number(await revokeSession(auth.idHash));
    const res = NextResponse.json({ ok: true, scope: scope === "all" ? "all" : "this", revoked }, { headers: { "Cache-Control": "no-store" } });
    clearSessionCookies(res, isSecureRequest(req));
    return res;
  } catch (err) {
    return databaseFailure(err);
  }
}
