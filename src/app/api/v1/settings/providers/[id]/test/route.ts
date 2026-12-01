import type { NextRequest } from "next/server";
import { fail, ok } from "@/lib/api/respond";
import { rejectCrossSite } from "@/lib/api/guard";
import { catalogEntry, type ProviderKey } from "@/lib/providers/catalog";
import { testProvider } from "@/lib/providers";
import { providerPublicStates, recordTestResult } from "@/server/credentials";
import { usageSummary } from "@/server/usage";

export const dynamic = "force-dynamic";

/** Real network test with the stored credentials. The result message never contains the key. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const { id } = await params;
  if (!catalogEntry(id)) return fail(404, "UNKNOWN_PROVIDER", `Unknown provider ${id}`);
  const started = Date.now();
  const result = await testProvider(id as ProviderKey);
  recordTestResult(id as ProviderKey, result.ok, result.message);
  return ok({
    ...result,
    latencyMs: Date.now() - started,
    testedAt: Date.now(),
    state: providerPublicStates().find((s) => s.id === id),
    usage: usageSummary(id),
  });
}
