import { requireApiSession } from "@/server/auth/guard";
import type { NextRequest } from "next/server";
import { fail, ok } from "@/lib/api/respond";
import { readJson } from "@/lib/api/guard";
import { readState, writeState } from "@/server/appState";
import { isDatabaseError } from "@/server/db";

export const dynamic = "force-dynamic";

/** Workspace state stored in the database (SQLite locally, Turso on Vercel). */
export async function GET(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;
  try {
    return ok(await readState());
  } catch (err) {
    return dbFailure(err);
  }
}

function dbFailure(err: unknown) {
  if (isDatabaseError(err)) return fail(503, err.code, err.message);
  return fail(500, "DB_ERROR", err instanceof Error ? err.message : "Database error");
}

export async function PUT(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;

  let body: { state?: Record<string, unknown>; version?: number };
  try {
    body = await readJson(req);
  } catch (err) {
    return fail(400, "BAD_JSON", err instanceof Error ? err.message : "Body must be JSON");
  }
  if (!body.state || typeof body.state !== "object") return fail(400, "BAD_STATE", "`state` object required");
  try {
    const res = await writeState(body.state, Number(body.version) || 1);
    return ok({ saved: true, ...res, at: Date.now() });
  } catch (err) {
    // Turso unreachable / outdated schema: 503 with the reason. Never "saved" when it was not.
    return dbFailure(err);
  }
}
