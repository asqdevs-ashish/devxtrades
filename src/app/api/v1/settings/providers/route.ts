import { requireApiSession } from "@/server/auth/guard";
import { ok } from "@/lib/api/respond";
import type { NextRequest } from "next/server";
import { PROVIDER_CATALOG } from "@/lib/providers/catalog";
import { encryptionKeyHealth, providerPublicStates } from "@/server/credentials";
import { usageSummary } from "@/server/usage";
import { biquoteHealth } from "@/lib/providers/biquote";

export const dynamic = "force-dynamic";

/** Provider catalogue + secret-free status. Never returns credential values. */
export async function GET(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;
  const states = providerPublicStates();
  return ok({
    encryptionKeyPresent: Boolean(process.env.APP_ENCRYPTION_KEY),
    encryptionKey: encryptionKeyHealth(),
    providers: PROVIDER_CATALOG.map((entry) => ({
      ...entry,
      state: states.find((s) => s.id === entry.id),
      usage: usageSummary(entry.id),
      ...(entry.id === "biquote" ? { health: biquoteHealth() } : {}),
    })),
  });
}
