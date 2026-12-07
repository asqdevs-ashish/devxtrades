import { requireApiSession } from "@/server/auth/guard";
import type { NextRequest } from "next/server";
import { exportPersonalData } from "@/server/backup";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;
  const body = JSON.stringify(await exportPersonalData(), null, 2);
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="devxtrades-export-${stamp}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
