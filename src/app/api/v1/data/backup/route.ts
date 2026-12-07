import { requireApiSession } from "@/server/auth/guard";
import type { NextRequest } from "next/server";
import { fail, ok } from "@/lib/api/respond";
import { backupDir, backupsAvailable, createBackup, listBackups } from "@/server/backup";
import { databaseDescription, isDatabaseError } from "@/server/db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;
  const db = databaseDescription();
  return ok({
    database: db.location,
    mode: db.mode,
    available: backupsAvailable(),
    directory: backupsAvailable() ? backupDir() : null,
    backups: listBackups(),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;
  try {
    return ok({ created: await createBackup("manual"), backups: listBackups() });
  } catch (err) {
    if (isDatabaseError(err)) return fail(409, "BACKUP_UNAVAILABLE", err.message);
    return fail(500, "BACKUP_FAILED", err instanceof Error ? err.message : "Backup failed");
  }
}
