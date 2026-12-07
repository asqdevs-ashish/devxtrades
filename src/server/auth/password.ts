import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from "node:crypto";

/**
 * Owner password checks. The usual setup is AUTH_PASSWORD (compared in constant time, below); the optional
 * AUTH_PASSWORD_HASH uses Node's built-in scrypt (memory-hard KDF, no native add-on).
 *
 * Stored format (one line, safe in .env files and Vercel — no `$`, which dotenv-expand would treat as a variable):
 *     scrypt:<N>:<r>:<p>:<salt base64url>:<hash base64url>
 * The parameters travel with the hash, so they can be raised later without breaking existing hashes.
 *
 * This module only imports node:crypto so scripts/auth-setup.mjs can load it directly (Node type stripping).
 */
export const SCRYPT_DEFAULTS = { N: 32768, r: 8, p: 1, keyLength: 64, saltLength: 16 };
const PREFIX = "scrypt";
// 128 * N * r bytes = 32 MiB for the defaults; Node's default limit is exactly 32 MiB, so allow headroom.
const MAX_MEM = 96 * 1024 * 1024;

function scrypt(password: string, salt: Buffer, keyLength: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password.normalize("NFKC"), salt, keyLength, { ...opts, maxmem: MAX_MEM }, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

export interface ParsedHash {
  N: number;
  r: number;
  p: number;
  salt: Buffer;
  hash: Buffer;
}

export function parsePasswordHash(value: string | undefined | null): ParsedHash | null {
  if (!value) return null;
  const parts = value.trim().split(":");
  if (parts.length !== 6 || parts[0] !== PREFIX) return null;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  if (![N, r, p].every((n) => Number.isInteger(n) && n > 0)) return null;
  if (N < 16384 || (N & (N - 1)) !== 0 || N > 1_048_576 || r > 32 || p > 16) return null;
  const salt = Buffer.from(parts[4], "base64url");
  const hash = Buffer.from(parts[5], "base64url");
  if (salt.length < 16 || hash.length < 32) return null;
  return { N, r, p, salt, hash };
}

export async function hashPassword(password: string): Promise<string> {
  if (typeof password !== "string" || password.length < 1) throw new Error("Password is empty");
  const { N, r, p, keyLength, saltLength } = SCRYPT_DEFAULTS;
  const salt = randomBytes(saltLength);
  const hash = await scrypt(password, salt, keyLength, { N, r, p });
  return [PREFIX, N, r, p, salt.toString("base64url"), hash.toString("base64url")].join(":");
}

/** Constant-time check. A malformed stored hash never matches (and never throws). */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parsePasswordHash(stored);
  if (!parsed || typeof password !== "string") return false;
  try {
    const candidate = await scrypt(password, parsed.salt, parsed.hash.length, { N: parsed.N, r: parsed.r, p: parsed.p });
    return candidate.length === parsed.hash.length && timingSafeEqual(candidate, parsed.hash);
  } catch {
    return false;
  }
}

/**
 * AUTH_PASSWORD mode: constant-time comparison of the typed password with the configured one. Both sides are first
 * HMAC'd with a per-process random key, so timingSafeEqual always compares two 32-byte values: the time taken reveals
 * neither the content nor the length of the configured password. Unicode is normalised (NFKC) like the scrypt path.
 */
const compareKey = randomBytes(32);
export function verifyPlainPassword(candidate: string, expected: string): boolean {
  if (typeof candidate !== "string" || typeof expected !== "string" || !expected) return false;
  const a = createHmac("sha256", compareKey).update(candidate.normalize("NFKC")).digest();
  const b = createHmac("sha256", compareKey).update(expected.normalize("NFKC")).digest();
  return timingSafeEqual(a, b);
}

/** A real (random) hash used when the username is wrong, so both failure paths cost the same scrypt work. */
let decoy: Promise<string> | null = null;
export function decoyHash(): Promise<string> {
  decoy ??= hashPassword(randomBytes(24).toString("base64url"));
  return decoy;
}
