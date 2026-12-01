import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

// Isolated database + key for this test file (never touches data/devxtrades.db).
const dir = mkdtempSync(join(tmpdir(), "devxtrades-test-"));
process.env.SQLITE_DATABASE_PATH = join(dir, "test.db");
process.env.APP_ENCRYPTION_KEY = randomBytes(32).toString("base64");
process.env.DEVXTRADES_DISABLE_WORKER = "true";
delete process.env.OANDA_API_KEY;
delete process.env.TWELVEDATA_API_KEY;

const { decryptSecret, deriveKey, encryptSecret, secretHint, SecretKeyError } = await import("./secrets");
const { closeDb, getDb } = await import("./db");
const creds = await import("./credentials");
const usage = await import("./usage");
const appState = await import("./appState");
const backup = await import("./backup");

afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

describe("AES-256-GCM secrets", () => {
  it("round-trips and uses a fresh IV each time", () => {
    const a = encryptSecret("my-api-key-123");
    const b = encryptSecret("my-api-key-123");
    expect(a).not.toBe(b);
    expect(a.startsWith("v1:")).toBe(true);
    expect(a).not.toContain("my-api-key");
    expect(decryptSecret(a)).toBe("my-api-key-123");
  });

  it("fails authentication with a different key", () => {
    const ct = encryptSecret("secret", deriveKey(randomBytes(32).toString("base64")));
    expect(() => decryptSecret(ct)).toThrow(SecretKeyError);
  });

  it("detects tampering", () => {
    const ct = encryptSecret("secret");
    const parts = ct.split(":");
    const data = Buffer.from(parts[3], "base64");
    data[0] ^= 0xff;
    parts[3] = data.toString("base64");
    expect(() => decryptSecret(parts.join(":"))).toThrow(SecretKeyError);
  });

  it("masks hints to the last four characters", () => {
    expect(secretHint("abcdefgh1234")).toBe("••••1234");
    expect(secretHint("abc")).toBe("••••");
  });

  it("refuses to run without a key", () => {
    expect(() => deriveKey("")).toThrow(SecretKeyError);
  });
});

describe("provider credential store (SQLite)", () => {
  beforeEach(() => {
    creds.removeProviderConfig("twelvedata");
    creds.removeProviderConfig("oanda");
  });

  it("keyless providers are ready by default; key providers report what is missing", () => {
    expect(creds.isProviderReady("binance")).toBe(true);
    expect(creds.isProviderReady("frankfurter")).toBe(true);
    expect(creds.isProviderReady("twelvedata")).toBe(false);
    expect(creds.missingCredentials("oanda")).toEqual(["OANDA v20 (Practice) API token", "OANDA v20 (Practice) Account ID"]);
  });

  it("stores only ciphertext and returns only masked hints", () => {
    creds.saveProviderConfig("twelvedata", { credentials: { apiKey: "td-secret-key-9876" } });
    const row = getDb().prepare("SELECT ciphertext, hint FROM provider_credentials WHERE provider = 'twelvedata'").get() as {
      ciphertext: string;
      hint: string;
    };
    expect(row.ciphertext).not.toContain("td-secret");
    expect(row.hint).toBe("••••9876");
    expect(creds.credential("twelvedata", "apiKey")).toBe("td-secret-key-9876");
    expect(creds.isProviderReady("twelvedata")).toBe(true);
    const pub = JSON.stringify(creds.providerPublicStates());
    expect(pub).not.toContain("td-secret-key-9876");
    expect(pub).toContain("••••9876");
  });

  it("keeps a stored key when saving with an empty field, and validates environments", () => {
    creds.saveProviderConfig("oanda", { credentials: { apiKey: "tok-1111", accountId: "101-001-1-001" }, environment: "practice" });
    creds.saveProviderConfig("oanda", { credentials: { apiKey: "" }, environment: "live" });
    expect(creds.credential("oanda", "apiKey")).toBe("tok-1111");
    expect(creds.getProviderConfig("oanda").environment).toBe("live");
    expect(() => creds.saveProviderConfig("oanda", { environment: "moon" })).toThrow();
  });

  it("survives a restart (new DB handle, same file)", () => {
    creds.saveProviderConfig("twelvedata", { credentials: { apiKey: "persist-me-0001" } });
    closeDb();
    creds.invalidateProviderConfig();
    expect(creds.credential("twelvedata", "apiKey")).toBe("persist-me-0001");
  });

  it("temporary credentials for Test are never written to disk", async () => {
    const seen = await creds.withTemporaryCredentials("twelvedata", { credentials: { apiKey: "typed-not-saved" } }, async () =>
      creds.credential("twelvedata", "apiKey"),
    );
    expect(seen).toBe("typed-not-saved");
    expect(creds.credential("twelvedata", "apiKey")).toBeUndefined();
    const count = getDb().prepare("SELECT COUNT(*) AS n FROM provider_credentials WHERE provider = 'twelvedata'").get() as { n: number };
    expect(count.n).toBe(0);
  });

  it("disabling a keyless provider makes it not ready", () => {
    creds.saveProviderConfig("kraken", { enabled: false });
    expect(creds.isProviderReady("kraken")).toBe(false);
    creds.removeProviderConfig("kraken");
    expect(creds.isProviderReady("kraken")).toBe(true);
  });
});

describe("free-tier request budgets", () => {
  it("refuses the 9th Twelve Data request within a minute", () => {
    for (let i = 0; i < 8; i++) usage.reserveRequest("twelvedata");
    expect(() => usage.reserveRequest("twelvedata")).toThrow(/8 requests\/min/);
    const sum = usage.usageSummary("twelvedata");
    expect(sum.requestsToday).toBe(8);
    expect(sum.rateLimitedToday).toBe(1);
    expect(sum.limited).toBe(true);
  });

  it("refuses Alpha Vantage beyond 25 per day (persisted counter)", () => {
    getDb().prepare("INSERT OR REPLACE INTO api_usage (provider, day, requests, rate_limited) VALUES ('alphavantage', ?, 25, 0)").run(usage.utcDay());
    expect(() => usage.reserveRequest("alphavantage")).toThrow(/daily limit of 25/);
  });
});

describe("workspace state + backup", () => {
  it("writes only changed slices and ignores unknown keys", () => {
    const first = appState.writeState({ watchlists: [{ id: "w", name: "FX", instruments: ["forex:EUR_USD"] }], bogus: 1 }, 2);
    expect(first.written).toBe(1);
    const again = appState.writeState({ watchlists: [{ id: "w", name: "FX", instruments: ["forex:EUR_USD"] }] }, 2);
    expect(again.written).toBe(0);
    const state = appState.readState();
    expect(state.version).toBe(2);
    expect(state.state.bogus).toBeUndefined();
    expect((state.state.watchlists as Array<{ name: string }>)[0].name).toBe("FX");
  });

  it("syncs alert definitions into the worker table", () => {
    appState.writeState({ alerts: [{ id: "a1", instrumentId: "crypto:binance:BTCUSDT", timeframe: "1h", enabled: true }] }, 2);
    expect((getDb().prepare("SELECT COUNT(*) AS n FROM alerts").get() as { n: number }).n).toBe(1);
    appState.writeState({ alerts: [] }, 2);
    expect((getDb().prepare("SELECT COUNT(*) AS n FROM alerts").get() as { n: number }).n).toBe(0);
  });

  beforeAll(() => {
    getDb();
  });

  it("backup → change → restore brings the old workspace back", async () => {
    appState.writeState({ journal: [{ id: "j1" }] }, 2);
    const b = await backup.createBackup("test");
    appState.writeState({ journal: [{ id: "j2" }] }, 2);
    await backup.restoreBackup(b.file);
    expect((appState.readSlice<Array<{ id: string }>>("journal") ?? [])[0].id).toBe("j1");
  });

  it("export excludes credentials; import rejects foreign files", () => {
    creds.saveProviderConfig("twelvedata", { credentials: { apiKey: "never-exported-42" } });
    const exported = JSON.stringify(backup.exportPersonalData());
    expect(exported).not.toContain("never-exported-42");
    expect(exported).not.toContain("v1:");
    expect(() => backup.importPersonalData({ app: "Other" })).toThrow();
  });
});
