/**
 * TEST-ONLY preload: `node --import ./e2e/support/twelvedata-mock.mjs …next start…`.
 *
 * Replaces requests to https://api.twelvedata.com inside the spawned server process with a local simulator of the
 * Twelve Data Basic plan, so specs can count exactly how many upstream requests (= API credits) the app makes,
 * without a real key and without spending anyone's credits. Every other host goes to the real network unchanged.
 *
 *  - 8 credits per calendar minute, 800 per UTC day (Basic plan). Every request costs 1 credit (1 symbol).
 *  - Over the limit: HTTP 200 + JSON {code:429,status:"error"} like the real API (TD_MOCK_HTTP_429=1 → HTTP 429).
 *    Rejected requests are counted too: the point is to catch retry storms.
 *  - Response headers api-credits-used / api-credits-left on every response.
 *  - XAU/USD and XAG/USD answer like a Basic key: "available starting with Grow" (code 403).
 *  - A key starting with "E2E-INVALID" answers like the real API for a wrong key (checked 2026-12-07): HTTP 401,
 *    JSON {code:401,status:"error"}, no credit headers, and no credit counted.
 *  - Prices are synthetic and obviously so (EUR/USD ≈ 1.1); they never reach a real user — only test servers load this.
 *
 * Counters are appended to TD_MOCK_LOG (JSON lines: one line per request) so the spec can read them at any time.
 *
 * TD_MOCK_HEADER_LIMIT (default = TD_MOCK_PER_MINUTE) is the limit used to compute api-credits-left. Setting it higher
 * than TD_MOCK_PER_MINUTE simulates another app spending credits on the same key between two of our requests: the
 * last header we saw still shows credits left, but the provider answers 429.
 */
import { appendFileSync } from "node:fs";

const LOG = process.env.TD_MOCK_LOG;
const PER_MINUTE = Number(process.env.TD_MOCK_PER_MINUTE ?? 8);
const PER_DAY = Number(process.env.TD_MOCK_PER_DAY ?? 800);
const HTTP_429 = process.env.TD_MOCK_HTTP_429 === "1";
const HEADER_LIMIT = Number(process.env.TD_MOCK_HEADER_LIMIT ?? PER_MINUTE);
const realFetch = globalThis.fetch;

const minuteCounts = new Map(); // "YYYY-MM-DDTHH:MM" -> credits
let dayKey = "";
let dayCount = 0;

const INTERVAL_SEC = {
  "1min": 60,
  "5min": 300,
  "15min": 900,
  "30min": 1800,
  "45min": 2700,
  "1h": 3600,
  "2h": 7200,
  "4h": 14400,
  "1day": 86400,
  "1week": 604800,
  "1month": 2592000,
};

function basePrice(symbol) {
  const known = { "EUR/USD": 1.1, "GBP/USD": 1.3, "USD/JPY": 150, "AUD/USD": 0.66, "USD/CAD": 1.37, "USD/CHF": 0.88, "NZD/USD": 0.6 };
  return known[symbol] ?? 1;
}

function priceAt(symbol, t) {
  const b = basePrice(symbol);
  return +(b * (1 + 0.002 * Math.sin(t / 3_600_000) + 0.0005 * Math.sin(t / 97_000))).toFixed(5);
}

function fmt(t, daily) {
  const iso = new Date(t).toISOString();
  return daily ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 19)}`;
}

function log(entry) {
  if (!LOG) return;
  try {
    appendFileSync(LOG, `${JSON.stringify(entry)}\n`);
  } catch {
    /* logging must not break the server */
  }
}

function respond(status, body, used, left) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "api-credits-used": String(used), "api-credits-left": String(left) },
  });
}

function handle(url) {
  const now = Date.now();
  const minute = new Date(now).toISOString().slice(0, 16);
  const day = minute.slice(0, 10);
  if (day !== dayKey) {
    dayKey = day;
    dayCount = 0;
  }
  const path = url.pathname.replace(/^\//, "");
  const p = url.searchParams;
  const symbol = p.get("symbol") ?? "";
  if (/^E2E-INVALID/.test(p.get("apikey") ?? "")) {
    log({ t: now, minute, path, symbol, interval: p.get("interval") ?? undefined, hasKey: true, result: 401, httpStatus: 401 });
    return new Response(
      JSON.stringify({
        code: 401,
        message:
          "**apikey** parameter is incorrect or not specified. You can get your free API key instantly following this link: https://twelvedata.com/pricing. If you believe that everything is correct, you can contact us at https://twelvedata.com/contact/customer",
        status: "error",
      }),
      { status: 401, headers: { "content-type": "application/json; charset=utf-8" } },
    );
  }
  const used = (minuteCounts.get(minute) ?? 0) + 1;
  minuteCounts.set(minute, used);
  dayCount += 1;
  const entry = {
    t: now,
    minute,
    path,
    symbol,
    interval: p.get("interval") ?? undefined,
    outputsize: p.get("outputsize") ?? undefined,
    end_date: p.get("end_date") ?? undefined,
    hasKey: Boolean(p.get("apikey")),
  };

  if (!p.get("apikey")) {
    log({ ...entry, result: 401 });
    return respond(200, { code: 401, message: "apikey parameter is incorrect or not specified.", status: "error" }, used, Math.max(0, HEADER_LIMIT - used));
  }
  if (used > PER_MINUTE) {
    log({ ...entry, result: 429 });
    return respond(
      HTTP_429 ? 429 : 200,
      {
        code: 429,
        message: `You have run out of API credits for the current minute. ${used} API credits were used, with the current limit being ${PER_MINUTE}. Wait for the next minute or consider switching to a higher tier plan at https://twelvedata.com/pricing`,
        status: "error",
      },
      used,
      0,
    );
  }
  if (dayCount > PER_DAY) {
    log({ ...entry, result: "429-day" });
    return respond(
      HTTP_429 ? 429 : 200,
      { code: 429, message: `You have run out of API credits for the day. ${dayCount} API credits were used, with the current limit being ${PER_DAY}.`, status: "error" },
      used,
      0,
    );
  }
  const left = Math.max(0, HEADER_LIMIT - used);
  if (/^X(AU|AG)\//.test(symbol)) {
    log({ ...entry, result: 403 });
    return respond(200, { code: 403, message: `${symbol} is available starting with Grow plan. Consider upgrading at https://twelvedata.com/pricing`, status: "error" }, used, left);
  }

  if (path === "api_usage") {
    log({ ...entry, result: 200 });
    return respond(200, { timestamp: fmt(now, false), current_usage: used, plan_limit: PER_MINUTE, daily_usage: dayCount, plan_daily_limit: PER_DAY, plan_category: "basic" }, used, left);
  }
  if (path === "price") {
    log({ ...entry, result: 200 });
    return respond(200, { price: String(priceAt(symbol, now)) }, used, left);
  }
  if (path === "quote") {
    log({ ...entry, result: 200 });
    const lastMinute = Math.floor(now / 60_000) * 60_000;
    const dayOpen = Math.floor(now / 86_400_000) * 86_400_000;
    const close = priceAt(symbol, now);
    const open = priceAt(symbol, dayOpen);
    return respond(
      200,
      {
        symbol,
        name: symbol,
        exchange: "Forex",
        datetime: fmt(dayOpen, true),
        timestamp: dayOpen / 1000,
        last_quote_at: lastMinute / 1000,
        open: String(open),
        high: String(Math.max(open, close) * 1.001),
        low: String(Math.min(open, close) * 0.999),
        close: String(close),
        previous_close: String(open),
        change: String(close - open),
        percent_change: String(((close - open) / open) * 100),
        is_market_open: true,
      },
      used,
      left,
    );
  }
  if (path === "time_series") {
    const interval = p.get("interval") ?? "1min";
    const sec = INTERVAL_SEC[interval];
    if (!sec) {
      log({ ...entry, result: 400 });
      return respond(200, { code: 400, message: `**interval** ${interval} is not supported`, status: "error" }, used, left);
    }
    const size = Math.min(5000, Math.max(1, Number(p.get("outputsize") ?? 30)));
    const end = p.get("end_date") ? Date.parse(`${p.get("end_date").replace(" ", "T")}Z`) : now;
    const lastOpen = Math.floor(end / (sec * 1000)) * sec * 1000;
    const values = [];
    for (let i = size - 1; i >= 0; i--) {
      const t = lastOpen - i * sec * 1000;
      const o = priceAt(symbol, t);
      const c = priceAt(symbol, t + sec * 1000 - 1);
      values.push({
        datetime: fmt(t, sec >= 86400),
        open: String(o),
        high: String(Math.max(o, c) * 1.0002),
        low: String(Math.min(o, c) * 0.9998),
        close: String(c),
      });
    }
    if ((p.get("order") ?? "desc").toLowerCase() !== "asc") values.reverse();
    log({ ...entry, result: 200 });
    return respond(200, { meta: { symbol, interval, exchange_timezone: "UTC", type: "Physical Currency" }, values, status: "ok" }, used, left);
  }
  log({ ...entry, result: 404 });
  return respond(200, { code: 404, message: `Unknown endpoint ${path}`, status: "error" }, used, left);
}

/**
 * TD_MOCK_PASSTHROUGH=1: no simulation. Requests go to the REAL api.twelvedata.com with the real key; only the
 * endpoint, symbol, interval, HTTP status, JSON error code and the api-credits-* headers are logged (never the key,
 * never the URL). Used for measuring real credit consumption with a real key.
 */
async function passthrough(raw, input, init) {
  const url = new URL(raw);
  const p = url.searchParams;
  const t = Date.now();
  const entry = {
    t,
    minute: new Date(t).toISOString().slice(0, 16),
    path: url.pathname.replace(/^\//, ""),
    symbol: p.get("symbol") ?? "",
    interval: p.get("interval") ?? undefined,
    outputsize: p.get("outputsize") ?? undefined,
    end_date: p.get("end_date") ?? undefined,
  };
  try {
    const res = await realFetch(input, init);
    let code;
    try {
      const body = await res.clone().json();
      code = body && body.status === "error" ? body.code : undefined;
    } catch {
      code = "non-json";
    }
    log({
      ...entry,
      result: code === 429 || res.status === 429 ? 429 : code ?? res.status,
      httpStatus: res.status,
      creditsUsed: res.headers.get("api-credits-used"),
      creditsLeft: res.headers.get("api-credits-left"),
      ms: Date.now() - t,
    });
    return res;
  } catch (err) {
    log({ ...entry, result: "network-error", error: err instanceof Error ? err.name : "error" });
    throw err;
  }
}

globalThis.fetch = async function mockedFetch(input, init) {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url;
  if (raw && raw.startsWith("https://api.twelvedata.com/") && process.env.TD_MOCK_PASSTHROUGH === "1") return passthrough(raw, input, init);
  if (raw && raw.startsWith("https://api.twelvedata.com/")) {
    // A tiny delay so concurrent callers really overlap (a real request takes ~100-300 ms).
    await new Promise((r) => setTimeout(r, 120));
    return handle(new URL(raw));
  }
  return realFetch(input, init);
};
