import { requireApiSession } from "@/server/auth/guard";
import type { NextRequest } from "next/server";
import { fail, ok } from "@/lib/api/respond";
import { readJson } from "@/lib/api/guard";
import { isDatabaseError } from "@/server/db";
import { catalogEntry, type ProviderKey } from "@/lib/providers/catalog";
import { providerPublicStates, removeProviderConfig, saveProviderConfig } from "@/server/credentials";
import { clearProviderCache } from "@/lib/providers/cache";

export const dynamic = "force-dynamic";

type Body = { enabled?: boolean; environment?: string | null; credentials?: Record<string, string> };

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;

  const { id } = await params;
  if (!catalogEntry(id)) return fail(404, "UNKNOWN_PROVIDER", `Unknown provider ${id}`);
  let body: Body;
  try {
    body = await readJson<Body>(req, 64 * 1024);
  } catch {
    return fail(400, "BAD_JSON", "Body must be JSON");
  }
  try {
    await saveProviderConfig(id as ProviderKey, {
      enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
      environment: body.environment,
      credentials: body.credentials && typeof body.credentials === "object" ? body.credentials : undefined,
    });
  } catch (err) {
    if (isDatabaseError(err)) return fail(503, err.code, err.message);
    return fail(400, "SAVE_FAILED", err instanceof Error ? err.message : "Save failed");
  }
  clearProviderCache();
  return ok({ saved: true, state: providerPublicStates().find((s) => s.id === id) });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;
  const { id } = await params;
  if (!catalogEntry(id)) return fail(404, "UNKNOWN_PROVIDER", `Unknown provider ${id}`);
  try {
    await removeProviderConfig(id as ProviderKey);
  } catch (err) {
    if (isDatabaseError(err)) return fail(503, err.code, err.message);
    throw err;
  }
  clearProviderCache();
  return ok({ removed: true, state: providerPublicStates().find((s) => s.id === id) });
}
