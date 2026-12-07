import webpush from "web-push";
import { getStore } from "./db";

/**
 * Web Push (VAPID). Keys live in `.env.local` (generate with `npm run vapid`). Browsers only allow push on
 * secure origins: http://localhost counts as secure; a LAN IP over plain http does not.
 */
export function pushConfigured(): boolean {
  return Boolean(process.env.WEB_PUSH_PUBLIC_KEY && process.env.WEB_PUSH_PRIVATE_KEY);
}

let configured = false;
function ensureVapid(): boolean {
  if (!pushConfigured()) return false;
  if (!configured) {
    webpush.setVapidDetails(
      process.env.WEB_PUSH_SUBJECT || "mailto:devxtrades@localhost",
      process.env.WEB_PUSH_PUBLIC_KEY!,
      process.env.WEB_PUSH_PRIVATE_KEY!,
    );
    configured = true;
  }
  return true;
}

export function publicVapidKey(): string | null {
  return process.env.WEB_PUSH_PUBLIC_KEY || null;
}

export interface PushSubscriptionJson {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  expirationTime?: number | null;
}

export async function saveSubscription(sub: PushSubscriptionJson): Promise<void> {
  if (!sub?.endpoint || !sub.keys?.p256dh || !sub.keys?.auth) throw new Error("Invalid push subscription");
  if (!/^https:\/\//.test(sub.endpoint)) throw new Error("Push endpoint must be https");
  await (await getStore()).run(
    `INSERT INTO push_subscriptions (endpoint, json, created_at) VALUES (?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET json = excluded.json`,
    [sub.endpoint, JSON.stringify(sub), Date.now()],
  );
}

export async function removeSubscription(endpoint: string): Promise<void> {
  await (await getStore()).run("DELETE FROM push_subscriptions WHERE endpoint = ?", [endpoint]);
}

export async function subscriptionCount(): Promise<number> {
  return Number((await (await getStore()).get<{ n: number }>("SELECT COUNT(*) AS n FROM push_subscriptions"))?.n ?? 0);
}

/** Sends to every stored subscription; prunes subscriptions the push service reports as gone. */
export async function sendPushToAll(payload: { title: string; body: string; tag?: string; url?: string }): Promise<number> {
  if (!ensureVapid()) return 0;
  const rows = await (await getStore()).all<{ endpoint: string; json: string }>("SELECT endpoint, json FROM push_subscriptions");
  let sent = 0;
  await Promise.all(
    rows.map(async (row) => {
      try {
        await webpush.sendNotification(JSON.parse(row.json), JSON.stringify(payload), { TTL: 3600 });
        sent++;
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) await removeSubscription(row.endpoint).catch(() => undefined);
      }
    }),
  );
  return sent;
}
