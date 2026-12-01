import type { NextRequest } from "next/server";
import { fail, ok } from "@/lib/api/respond";
import { readJson, rejectCrossSite } from "@/lib/api/guard";
import { readState, writeState } from "@/server/appState";

export const dynamic = "force-dynamic";

/** Workspace state stored in SQLite (data/devxtrades.db). */
export async function GET() {
  try {
    return ok(readState());
  } catch (err) {
    return fail(500, "DB_ERROR", err instanceof Error ? err.message : "Database error");
  }
}

export async function PUT(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  let body: { state?: Record<string, unknown>; version?: number };
  try {
    body = await readJson(req);
  } catch (err) {
    return fail(400, "BAD_JSON", err instanceof Error ? err.message : "Body must be JSON");
  }
  if (!body.state || typeof body.state !== "object") return fail(400, "BAD_STATE", "`state` object required");
  try {
    const res = writeState(body.state, Number(body.version) || 1);
    return ok({ saved: true, ...res, at: Date.now() });
  } catch (err) {
    return fail(500, "DB_ERROR", err instanceof Error ? err.message : "Database error");
  }
}
