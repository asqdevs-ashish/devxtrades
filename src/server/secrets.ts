import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * AES-256-GCM authenticated encryption for provider credentials.
 * Master key: APP_ENCRYPTION_KEY in `.env.local` (base64 / hex 32 bytes, or any passphrase which is
 * SHA-256 derived). The key never touches SQLite, the browser or logs.
 *
 * Ciphertext format: `v1:<iv b64>:<tag b64>:<data b64>`.
 */
export class SecretKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SecretKeyError";
  }
}

export function deriveKey(raw: string | undefined): Buffer {
  const value = raw?.trim();
  if (!value) {
    throw new SecretKeyError(
      "APP_ENCRYPTION_KEY is not set. Run `npm run setup` (or `npm run dev`, which runs it automatically).",
    );
  }
  if (/^[0-9a-f]{64}$/i.test(value)) return Buffer.from(value, "hex");
  const b64 = Buffer.from(value, "base64");
  if (b64.length === 32 && /^[A-Za-z0-9+/=]+$/.test(value)) return b64;
  return createHash("sha256").update(value, "utf8").digest();
}

export function encryptSecret(plain: string, key: Buffer = deriveKey(process.env.APP_ENCRYPTION_KEY)): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${data.toString("base64")}`;
}

export function decryptSecret(payload: string, key: Buffer = deriveKey(process.env.APP_ENCRYPTION_KEY)): string {
  const [version, ivB64, tagB64, dataB64] = payload.split(":");
  if (version !== "v1" || !ivB64 || !tagB64 || dataB64 === undefined) {
    throw new SecretKeyError("Unsupported ciphertext format");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  try {
    return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
  } catch {
    throw new SecretKeyError(
      "Stored credential could not be decrypted. APP_ENCRYPTION_KEY changed — re-enter the key in Settings.",
    );
  }
}

/** Last-4 style hint that is safe to show in the UI. */
export function secretHint(plain: string): string {
  const v = plain.trim();
  if (v.length <= 4) return "••••";
  return `••••${v.slice(-4)}`;
}
