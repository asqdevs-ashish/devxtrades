import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Public liveness check (no authentication, no data): only says that the server answers. Database mode, providers
 * and everything else are on the authenticated Status page.
 */
export async function GET() {
  return NextResponse.json({ ok: true, app: "DEVXTRADES", time: Date.now() }, { headers: { "Cache-Control": "no-store" } });
}
