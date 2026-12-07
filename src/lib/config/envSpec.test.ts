import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { ENV_VARS, PROVIDER_ENV, encryptionKeyFormat, envSpec, parseEnvBoolean } from "./envSpec";
import { PROVIDER_CATALOG } from "@/lib/providers/catalog";
import { deriveKey } from "@/server/secrets";

describe("envSpec", () => {
  it("parses explicit boolean flags only", () => {
    expect(parseEnvBoolean(undefined)).toBeUndefined();
    expect(parseEnvBoolean("  ")).toBeUndefined();
    expect(parseEnvBoolean("true")).toBe(true);
    expect(parseEnvBoolean("FALSE")).toBe(false);
    expect(parseEnvBoolean("1")).toBe("invalid");
    expect(parseEnvBoolean("yes")).toBe("invalid");
  });

  it("classifies encryption keys exactly like deriveKey()", () => {
    const b64 = randomBytes(32).toString("base64");
    const hex = randomBytes(32).toString("hex");
    expect(encryptionKeyFormat(undefined)).toBe("missing");
    expect(encryptionKeyFormat(b64)).toBe("base64-32");
    expect(encryptionKeyFormat(hex)).toBe("hex-64");
    expect(encryptionKeyFormat("correct horse battery staple")).toBe("passphrase");
    expect(encryptionKeyFormat("short")).toBe("too-short");
    // deriveKey uses the raw bytes for base64-32 / hex-64 and SHA-256 otherwise.
    expect(deriveKey(b64).equals(Buffer.from(b64, "base64"))).toBe(true);
    expect(deriveKey(hex).equals(Buffer.from(hex, "hex"))).toBe(true);
    const shortB64 = randomBytes(16).toString("base64");
    expect(encryptionKeyFormat(shortB64)).toBe("passphrase");
    expect(deriveKey(shortB64).equals(Buffer.from(shortB64, "base64"))).toBe(false);
  });

  it("maps every catalogue provider and credential field to a documented variable", () => {
    for (const entry of PROVIDER_CATALOG) {
      const map = PROVIDER_ENV[entry.id];
      expect(map, entry.id).toBeDefined();
      expect(envSpec(map.enabled)?.kind, map.enabled).toBe("boolean");
      for (const f of entry.fields) {
        const name = map.fields[f.key];
        expect(name, `${entry.id}.${f.key}`).toBeDefined();
        const spec = envSpec(name)!;
        expect(spec.provider).toBe(entry.id);
        expect(spec.field).toBe(f.key);
        expect(spec.secret).toBe(f.secret);
      }
      if (entry.environments) expect(envSpec(map.environment!)?.values).toEqual(entry.environments.map((e) => e.id));
    }
  });

  it("never declares NEXT_PUBLIC_ secrets and has unique names", () => {
    const names = ENV_VARS.map((v) => v.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.filter((n) => n.startsWith("NEXT_PUBLIC_"))).toEqual([]);
    expect(ENV_VARS.filter((v) => v.required).map((v) => v.name)).toEqual([
      "APP_ENCRYPTION_KEY",
      "AUTH_USERNAME",
      "AUTH_PASSWORD",
      "AUTH_SESSION_SECRET",
    ]);
    // Every secret stays server-side: the browser never needs one.
    for (const v of ENV_VARS.filter((v) => v.secret)) expect(v.name.startsWith("NEXT_PUBLIC_")).toBe(false);
  });
});
