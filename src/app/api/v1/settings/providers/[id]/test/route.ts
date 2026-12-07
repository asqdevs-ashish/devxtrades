import { requireApiSession } from "@/server/auth/guard";
import type { NextRequest } from "next/server";
import { fail, ok } from "@/lib/api/respond";
import { readJson } from "@/lib/api/guard";
import { catalogEntry, type ProviderKey } from "@/lib/providers/catalog";
import { testProvider } from "@/lib/providers";
import { clearProviderCache } from "@/lib/providers/cache";
import { providerPublicStates, recordTestResult, withTemporaryCredentials } from "@/server/credentials";
import { usageSummary } from "@/server/usage";

export const dynamic = "force-dynamic";

/**
 * Real network test. Optional body `{ credentials, environment }` tests values typed in Settings BEFORE they are
 * saved (they are never persisted by this route). The result message never contains the key.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;

  const { id } = await params;
  if (!catalogEntry(id)) return fail(404, "UNKNOWN_PROVIDER", `Unknown provider ${id}`);
  const body = await readJson<{ credentials?: Record<string, string>; environment?: string | null }>(req, 64 * 1024).catch(
    () => ({}) as { credentials?: Record<string, string>; environment?: string | null },
  );
  const started = Date.now();
  const unsaved = Boolean(body.credentials && Object.values(body.credentials).some((v) => String(v ?? "").trim()));
  const result =
    unsaved || body.environment
      ? await withTemporaryCredentials(id as ProviderKey, body, () => testProvider(id as ProviderKey))
      : await testProvider(id as ProviderKey);
  clearProviderCache();
  if (!unsaved) await recordTestResult(id as ProviderKey, result.ok, result.message, result.status).catch(() => undefined);
  // Never echo anything that could contain the submitted secret.
  const secrets = Object.values(body.credentials ?? {}).filter((v) => typeof v === "string" && v.length >= 4);
  const message = secrets.reduce((m, s) => m.split(s).join("••••"), result.message);
  return ok({
    ok: result.ok,
    status: result.status,
    message,
    details: result.details,
    testedUnsavedValues: unsaved,
    latencyMs: Date.now() - started,
    testedAt: Date.now(),
    state: providerPublicStates().find((s) => s.id === id),
    usage: usageSummary(id),
  });
}
