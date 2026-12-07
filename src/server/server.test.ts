import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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
  beforeEach(async () => {
    await creds.removeProviderConfig("twelvedata");
    await creds.removeProviderConfig("oanda");
  });

  it("keyless providers are ready by default; key providers report what is missing", () => {
    expect(creds.isProviderReady("binance")).toBe(true);
    expect(creds.isProviderReady("frankfurter")).toBe(true);
    expect(creds.isProviderReady("twelvedata")).toBe(false);
    expect(creds.missingCredentials("oanda")).toEqual([
      "OANDA v20 (Practice) API token (OANDA_API_KEY in .env.local, or Settings)",
      "OANDA v20 (Practice) Account ID (OANDA_ACCOUNT_ID in .env.local, or Settings)",
    ]);
  });

  it("stores only ciphertext and returns only masked hints", async () => {
    await creds.saveProviderConfig("twelvedata", { credentials: { apiKey: "td-secret-key-9876" } });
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

  it("keeps a stored key when saving with an empty field, and validates environments", async () => {
    await creds.saveProviderConfig("oanda", { credentials: { apiKey: "tok-1111", accountId: "101-001-1-001" }, environment: "practice" });
    await creds.saveProviderConfig("oanda", { credentials: { apiKey: "" }, environment: "live" });
    expect(creds.credential("oanda", "apiKey")).toBe("tok-1111");
    expect(creds.getProviderConfig("oanda").environment).toBe("live");
    await expect(creds.saveProviderConfig("oanda", { environment: "moon" })).rejects.toThrow();
  });

  it("survives a restart (new DB handle, same file)", async () => {
    await creds.saveProviderConfig("twelvedata", { credentials: { apiKey: "persist-me-0001" } });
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

  it("disabling a keyless provider makes it not ready", async () => {
    await creds.saveProviderConfig("kraken", { enabled: false });
    expect(creds.isProviderReady("kraken")).toBe(false);
    await creds.removeProviderConfig("kraken");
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
  it("writes only changed slices and ignores unknown keys", async () => {
    const first = await appState.writeState({ watchlists: [{ id: "w", name: "FX", instruments: ["forex:EUR_USD"] }], bogus: 1 }, 2);
    expect(first.written).toBe(1);
    const again = await appState.writeState({ watchlists: [{ id: "w", name: "FX", instruments: ["forex:EUR_USD"] }] }, 2);
    expect(again.written).toBe(0);
    const state = await appState.readState();
    expect(state.version).toBe(2);
    expect(state.state.bogus).toBeUndefined();
    expect((state.state.watchlists as Array<{ name: string }>)[0].name).toBe("FX");
  });

  it("syncs alert definitions into the worker table", async () => {
    await appState.writeState({ alerts: [{ id: "a1", instrumentId: "crypto:binance:BTCUSDT", timeframe: "1h", enabled: true }] }, 2);
    expect((getDb().prepare("SELECT COUNT(*) AS n FROM alerts").get() as { n: number }).n).toBe(1);
    await appState.writeState({ alerts: [] }, 2);
    expect((getDb().prepare("SELECT COUNT(*) AS n FROM alerts").get() as { n: number }).n).toBe(0);
  });

  beforeAll(() => {
    getDb();
  });

  it("backup → change → restore brings the old workspace back", async () => {
    await appState.writeState({ journal: [{ id: "j1" }] }, 2);
    const b = await backup.createBackup("test");
    await appState.writeState({ journal: [{ id: "j2" }] }, 2);
    await backup.restoreBackup(b.file);
    expect(((await appState.readSlice<Array<{ id: string }>>("journal")) ?? [])[0].id).toBe("j1");
  });

  it("export excludes credentials; import rejects foreign files", async () => {
    await creds.saveProviderConfig("twelvedata", { credentials: { apiKey: "never-exported-42" } });
    const exported = JSON.stringify(await backup.exportPersonalData());
    expect(exported).not.toContain("never-exported-42");
    expect(exported).not.toContain("v1:");
    await expect(backup.importPersonalData({ app: "Other" })).rejects.toThrow();
  });
});

describe(".env.local precedence over encrypted Settings", () => {
  const ENV_NAMES = [
    "OANDA_API_KEY",
    "OANDA_ACCOUNT_ID",
    "OANDA_ENV",
    "OANDA_ENABLED",
    "TWELVEDATA_API_KEY",
    "KRAKEN_ENABLED",
    "ALPHAVANTAGE_API_KEY",
  ];
  const setEnv = (vars: Record<string, string>) => {
    Object.assign(process.env, vars);
    creds.invalidateProviderConfig();
  };
  beforeEach(async () => {
    for (const p of ["twelvedata", "oanda", "kraken"] as const) await creds.removeProviderConfig(p);
  });
  afterEach(() => {
    for (const n of ENV_NAMES) delete process.env[n];
    creds.invalidateProviderConfig();
    vi.unstubAllGlobals();
  });

  it("an .env.local key wins over the Settings copy, which stays as the fallback", async () => {
    await creds.saveProviderConfig("twelvedata", { credentials: { apiKey: "settings-key-1111" } });
    setEnv({ TWELVEDATA_API_KEY: "env-key-2222" });
    const cfg = creds.getProviderConfig("twelvedata");
    expect(creds.credential("twelvedata", "apiKey")).toBe("env-key-2222");
    expect(cfg.source).toBe("env");
    expect(cfg.fieldSources).toEqual({ apiKey: "env" });
    expect(cfg.shadowed).toEqual(["apiKey"]);

    const state = creds.providerPublicStates().find((s) => s.id === "twelvedata")!;
    expect(state.credentialSource).toBe("env");
    expect(state.envVars).toEqual({ apiKey: "TWELVEDATA_API_KEY" });
    expect(state.storedFields).toEqual({ apiKey: "••••1111" }); // hint of the encrypted copy only
    const pub = JSON.stringify(creds.providerPublicStates());
    expect(pub).not.toContain("env-key-2222");
    expect(pub).not.toContain("2222");
    expect(pub).not.toContain("settings-key-1111");

    delete process.env.TWELVEDATA_API_KEY;
    creds.invalidateProviderConfig();
    expect(creds.credential("twelvedata", "apiKey")).toBe("settings-key-1111");
    expect(creds.getProviderConfig("twelvedata").source).toBe("settings");
  });

  it("resolves per field: token from .env.local, account ID from Settings", async () => {
    await creds.saveProviderConfig("oanda", { credentials: { accountId: "101-001-7-001" } });
    setEnv({ OANDA_API_KEY: "env-oanda-token" });
    const cfg = creds.getProviderConfig("oanda");
    expect(cfg.fieldSources).toEqual({ apiKey: "env", accountId: "settings" });
    expect(creds.isProviderReady("oanda")).toBe(true);
  });

  it("an .env.local token without account ID names the missing variable", () => {
    setEnv({ OANDA_API_KEY: "env-oanda-token" });
    expect(creds.missingCredentials("oanda")).toEqual([
      "OANDA v20 (Practice) Account ID (OANDA_ACCOUNT_ID in .env.local, or Settings)",
    ]);
  });

  it("explicit enable flags beat the Settings toggle; invalid flags are reported and ignored", async () => {
    await creds.saveProviderConfig("kraken", { enabled: true });
    setEnv({ KRAKEN_ENABLED: "false" });
    expect(creds.isProviderReady("kraken")).toBe(false);
    expect(creds.getProviderConfig("kraken").enabledSource).toBe("env");
    expect(creds.missingCredentials("kraken")).toEqual(["Kraken is disabled by KRAKEN_ENABLED=false in .env.local"]);

    await creds.saveProviderConfig("kraken", { enabled: false });
    setEnv({ KRAKEN_ENABLED: "TRUE" });
    expect(creds.isProviderReady("kraken")).toBe(true);

    setEnv({ KRAKEN_ENABLED: "maybe" });
    const cfg = creds.getProviderConfig("kraken");
    expect(cfg.enabled).toBe(false); // falls back to the Settings toggle
    expect(cfg.enabledSource).toBe("settings");
    expect(cfg.envIssues).toEqual(["KRAKEN_ENABLED must be true or false (ignored)"]);
  });

  it("OANDA_ENV beats the Settings selector; an invalid value is reported and ignored", async () => {
    await creds.saveProviderConfig("oanda", { environment: "practice" });
    setEnv({ OANDA_ENV: "live" });
    expect(creds.getProviderConfig("oanda").environment).toBe("live");
    expect(creds.getProviderConfig("oanda").environmentSource).toBe("env");
    setEnv({ OANDA_ENV: "demo" });
    const cfg = creds.getProviderConfig("oanda");
    expect(cfg.environment).toBe("practice");
    expect(cfg.envIssues[0]).toMatch(/OANDA_ENV must be one of practice, live/);
  });

  it("values typed in Settings are what Test uses, even when .env.local has a key", async () => {
    setEnv({ TWELVEDATA_API_KEY: "env-key-2222" });
    const seen = await creds.withTemporaryCredentials("twelvedata", { credentials: { apiKey: "typed-3333" } }, async () =>
      creds.credential("twelvedata", "apiKey"),
    );
    expect(seen).toBe("typed-3333");
    expect(creds.credential("twelvedata", "apiKey")).toBe("env-key-2222");
  });

  it("a rejected .env.local token is reported as AUTHENTICATION FAILED without echoing it", async () => {
    const { testProvider, testStatusForError } = await import("@/lib/providers");
    const { ProviderError } = await import("@/lib/market/types");
    const calls: Array<{ url: string; auth: string | undefined }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), auth: (init?.headers as Record<string, string> | undefined)?.Authorization });
        return new Response(JSON.stringify({ errorMessage: "Insufficient authorization to perform request." }), { status: 401 });
      }),
    );
    setEnv({ OANDA_API_KEY: "env-oanda-bad-token", OANDA_ACCOUNT_ID: "101-001-1234567-001", OANDA_ENV: "practice" });
    const result = await testProvider("oanda");
    expect(result.ok).toBe(false);
    expect(result.status).toBe("auth_failed");
    expect(result.message).toMatch(/^Authentication failed: OANDA rejected the API token for the practice environment/);
    expect(result.message).not.toContain("env-oanda-bad-token");
    expect(calls).toHaveLength(1); // 401 is not retried
    expect(calls[0].url).toBe("https://api-fxpractice.oanda.com/v3/accounts");
    expect(calls[0].auth).toBe("Bearer env-oanda-bad-token");

    expect(testStatusForError(new ProviderError("kraken", "x", "RATE_LIMITED"))).toBe("rate_limited");
    expect(testStatusForError(new ProviderError("kraken", "x", "NETWORK"))).toBe("disconnected");
    expect(testStatusForError(new ProviderError("kraken", "x", "UPSTREAM"))).toBe("data_unavailable");
    expect(testStatusForError(new Error("boom"))).toBe("data_unavailable");
  });

  it("OANDA: a valid token with a foreign account ID names OANDA_ACCOUNT_ID; OANDA_ENV=live uses the live host", async () => {
    const { testProvider } = await import("@/lib/providers");
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(String(url));
        return new Response(JSON.stringify({ accounts: [{ id: "001-001-1111111-001" }] }), { status: 200 });
      }),
    );
    setEnv({ OANDA_API_KEY: "env-live-token-xyz", OANDA_ACCOUNT_ID: "001-001-2222222-001", OANDA_ENV: "live" });
    const result = await testProvider("oanda");
    expect(result.status).toBe("auth_failed");
    expect(result.message).toContain("account 001-001-2222222-001 is not one of its live accounts (001-001-1111111-001)");
    expect(result.message).toContain("OANDA_ACCOUNT_ID");
    expect(urls).toEqual(["https://api-fxtrade.oanda.com/v3/accounts"]);
  });

  it("Alpha Vantage: classifies its HTTP-200 error bodies and never repeats the key", async () => {
    const { detectAvError, alphaVantage } = await import("@/lib/providers/alphavantage");
    const { testProvider } = await import("@/lib/providers");
    const code = (body: Record<string, string>, key?: string) => {
      try {
        detectAvError(body, key);
        return null;
      } catch (err) {
        return { code: (err as { code: string }).code, message: (err as Error).message };
      }
    };
    // Texts as returned by www.alphavantage.co (checked 2026-12-06).
    const burst = code({
      Information:
        "Thank you for using Alpha Vantage! Please consider spreading out your free API requests more sparingly (1 request per second). You may subscribe to any of the premium plans at https://www.alphavantage.co/premium/ to lift the free key rate limit (25 requests per day) and instantly unlock all premium endpoints",
    });
    expect(burst?.code).toBe("RATE_LIMITED");
    const daily = code(
      {
        Information:
          "We have detected your API key as AVKEY9876XYZ and our standard API rate limit is 25 requests per day. Please subscribe to any of the premium plans at https://www.alphavantage.co/premium/ to instantly remove all daily rate limits.",
      },
      "AVKEY9876XYZ",
    );
    expect(daily?.code).toBe("RATE_LIMITED");
    expect(daily?.message).not.toContain("AVKEY9876XYZ");
    expect(daily?.message).toContain("API key as ••••");
    expect(
      code({ Information: "Thank you for using Alpha Vantage! This is a premium endpoint. You may subscribe to any of the premium plans at https://www.alphavantage.co/premium/ to instantly unlock all premium endpoints" })?.code,
    ).toBe("UPSTREAM");
    expect(code({ "Error Message": "the parameter apikey is invalid or missing. Please claim your free API key on (https://www.alphavantage.co/support/#api-key)." })?.code).toBe("AUTH_FAILED");
    expect(code({ "Error Message": "Invalid API call. Please retry or visit the documentation (https://www.alphavantage.co/documentation/) for TIME_SERIES_DAILY." })?.code).toBe("BAD_REQUEST");
    expect(code({ "Realtime Currency Exchange Rate": "x" })).toBeNull();

    // A successful Test never claims the key was authenticated (Alpha Vantage serves free endpoints for any key).
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ "Realtime Currency Exchange Rate": { "5. Exchange Rate": "1.0836", "6. Last Refreshed": "2026-12-06 08:44:09" } }), { status: 200 }),
      ),
    );
    getDb().prepare("DELETE FROM api_usage WHERE provider = 'alphavantage'").run(); // budget test above used all 25
    setEnv({ ALPHAVANTAGE_API_KEY: "AVKEY9876XYZ" });
    const ok = await testProvider("alphavantage");
    expect(ok.status).toBe("connected");
    expect(ok.message).toContain("does not verify keys");
    expect(ok.details).toEqual({ keyVerified: false });
    expect(alphaVantage.provider).toBe("alphavantage");
  });

  it("a provider message that echoes the key is scrubbed before it leaves testProvider", async () => {
    const { testProvider } = await import("@/lib/providers");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ errorMessage: "Malformed token OANDA-ECHO-4242" }), { status: 400 })),
    );
    setEnv({ OANDA_API_KEY: "OANDA-ECHO-4242", OANDA_ACCOUNT_ID: "101-001-1234567-001" });
    const res = await testProvider("oanda");
    expect(res.ok).toBe(false);
    expect(res.status).toBe("data_unavailable");
    expect(res.message).toContain("Upstream 400");
    expect(res.message).not.toContain("OANDA-ECHO-4242");
    expect(res.message).toContain("Malformed token ••••");
  });

  it("keyed providers without a key are NOT CONFIGURED and make no request", async () => {
    const { testProvider } = await import("@/lib/providers");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const result = await testProvider("twelvedata");
    expect(result.status).toBe("not_configured");
    expect(result.message).toContain("TWELVEDATA_API_KEY");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("encryption-key health detects a changed key without exposing it", async () => {
    await creds.saveProviderConfig("twelvedata", { credentials: { apiKey: "settings-key-1111" } });
    const original = process.env.APP_ENCRYPTION_KEY!;
    const ok = creds.encryptionKeyHealth();
    expect(ok).toMatchObject({ present: true, format: "base64-32", decryptsStored: true });
    process.env.APP_ENCRYPTION_KEY = randomBytes(32).toString("hex");
    try {
      const bad = creds.encryptionKeyHealth();
      expect(bad).toMatchObject({ present: true, format: "hex-64", decryptsStored: false });
      expect(bad.message).toMatch(/does not match/);
      expect(JSON.stringify(bad)).not.toContain(process.env.APP_ENCRYPTION_KEY);
      creds.invalidateProviderConfig();
      expect(creds.missingCredentials("twelvedata")[0]).toMatch(/re-enter: encryption key changed/);
    } finally {
      process.env.APP_ENCRYPTION_KEY = original;
      creds.invalidateProviderConfig();
    }
    expect(JSON.stringify(ok)).not.toContain(original);
  });
});
