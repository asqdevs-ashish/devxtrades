import { requireApiSession } from "@/server/auth/guard";
import type { NextRequest } from "next/server";
import { fail, ok } from "@/lib/api/respond";
import { readJson } from "@/lib/api/guard";
import { restoreBackup } from "@/server/backup";
import { clearProviderCache } from "@/lib/providers/cache";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;
  try {
    const { file, confirm } = await readJson<{ file?: string; confirm?: string }>(req, 4096);
    if (confirm !== "RESTORE") return fail(400, "CONFIRM_REQUIRED", "Send confirm = RESTORE");
    if (!file) return fail(400, "MISSING_FILE", "`file` is required");
    const res = await restoreBackup(file);
    clearProviderCache();
    return ok(res);
  } catch (err) {
    return fail(400, "RESTORE_FAILED", err instanceof Error ? err.message : "Restore failed");
  }
}
