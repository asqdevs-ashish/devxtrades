import { requireApiSession } from "@/server/auth/guard";
import type { NextRequest } from "next/server";
import { fail, ok } from "@/lib/api/respond";
import { readJson } from "@/lib/api/guard";
import { backupsAvailable, createBackup, importPersonalData } from "@/server/backup";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;
  try {
    const payload = await readJson<unknown>(req);
    // Local SQLite: file safety backup first. Turso: rely on Turso point-in-time restore (no disk on Vercel).
    const safety = backupsAvailable() ? (await createBackup("pre-import")).file : null;
    return ok({ ...(await importPersonalData(payload)), safetyBackup: safety });
  } catch (err) {
    return fail(400, "IMPORT_FAILED", err instanceof Error ? err.message : "Import failed");
  }
}
