import { requireApiSession } from "@/server/auth/guard";
import type { NextRequest } from "next/server";
import { fail, ok } from "@/lib/api/respond";
import { readJson } from "@/lib/api/guard";
import { resetApplication } from "@/server/backup";
import { clearProviderCache } from "@/lib/providers/cache";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;
  try {
    const { confirm, includeCredentials } = await readJson<{ confirm?: string; includeCredentials?: boolean }>(req, 4096);
    if (confirm !== "RESET") return fail(400, "CONFIRM_REQUIRED", "Send confirm = RESET");
    const res = await resetApplication(Boolean(includeCredentials));
    clearProviderCache();
    return ok({ reset: true, ...res });
  } catch (err) {
    return fail(500, "RESET_FAILED", err instanceof Error ? err.message : "Reset failed");
  }
}
