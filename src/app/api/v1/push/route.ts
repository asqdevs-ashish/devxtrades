import { requireApiSession } from "@/server/auth/guard";
import type { NextRequest } from "next/server";
import { fail, ok } from "@/lib/api/respond";
import { readJson } from "@/lib/api/guard";
import {
  pushConfigured,
  publicVapidKey,
  removeSubscription,
  saveSubscription,
  sendPushToAll,
  subscriptionCount,
  type PushSubscriptionJson,
} from "@/server/push";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;
  return ok({ configured: pushConfigured(), publicKey: publicVapidKey(), subscriptions: await subscriptionCount() });
}

export async function POST(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;

  if (!pushConfigured()) return fail(400, "PUSH_NOT_CONFIGURED", "Run `npm run vapid` and restart DEVXTRADES.");
  try {
    const body = await readJson<{ subscription?: PushSubscriptionJson; test?: boolean }>(req, 16 * 1024);
    if (body.subscription) await saveSubscription(body.subscription);
    if (body.test) {
      const sent = await sendPushToAll({ title: "DEVXTRADES", body: "Test notification: Web Push is working.", tag: "test" });
      return ok({ saved: Boolean(body.subscription), sent });
    }
    return ok({ saved: true, subscriptions: await subscriptionCount() });
  } catch (err) {
    return fail(400, "PUSH_FAILED", err instanceof Error ? err.message : "Push failed");
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireApiSession(req);
  if (auth instanceof Response) return auth;

  const { endpoint } = await readJson<{ endpoint?: string }>(req, 8 * 1024).catch(() => ({ endpoint: undefined }));
  if (endpoint) await removeSubscription(endpoint);
  return ok({ removed: Boolean(endpoint) });
}
