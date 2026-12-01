#!/usr/bin/env node
/**
 * `npm run vapid` — generates a Web Push VAPID key pair locally and stores it in .env.local.
 * Existing keys are kept unless you pass --force (rotating keys invalidates existing browser subscriptions).
 * Restart DEVXTRADES afterwards.
 */
import webpush from "web-push";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const envPath = resolve(process.cwd(), ".env.local");
let content = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
const force = process.argv.includes("--force");

if (/^\s*WEB_PUSH_PUBLIC_KEY\s*=\s*\S+/m.test(content) && !force) {
  console.log("VAPID keys already exist in .env.local (use `npm run vapid -- --force` to rotate).");
  process.exit(0);
}

const keys = webpush.generateVAPIDKeys();
const set = (name, value) => {
  const re = new RegExp(`^\\s*${name}\\s*=.*$`, "m");
  content = re.test(content) ? content.replace(re, `${name}=${value}`) : `${content.replace(/\s*$/, "")}\n${name}=${value}\n`;
};
set("WEB_PUSH_PUBLIC_KEY", keys.publicKey);
set("WEB_PUSH_PRIVATE_KEY", keys.privateKey);
if (!/^\s*WEB_PUSH_SUBJECT\s*=/m.test(content)) set("WEB_PUSH_SUBJECT", "mailto:devxtrades@localhost");
writeFileSync(envPath, content, "utf8");
console.log("VAPID keys written to .env.local. Restart DEVXTRADES, then enable push in Settings → Notifications.");
