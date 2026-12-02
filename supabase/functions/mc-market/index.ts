// Market data for the Tradepit site. Public, read-only.
//   GET ?op=quotes&symbols=AAPL,MSFT   live quotes (cached ~10 s in mc_quotes; marks them watched for 15 min)
//   GET ?op=bars&symbol=AAPL&range=1D  candles for charts (1D, 5D, 1W, 1M, 3M, 1Y, 5Y): t, o, h, l, c, v
//   GET ?op=news&symbols=AAPL,TSLA&limit=12  recent headlines (no symbols: market news)
//   GET ?op=profile&symbol=AAPL        52-week range, average volume and returns from a year of official daily bars
//   Market clock, movers and most-active lists are written to mc_market_state by mc-cron.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { buildQuotes, type Clock } from "./quotes.ts";

const DATA = "https://data.alpaca.markets";
const KEY = Deno.env.get("ALPACA_KEY_ID") ?? "";
const SECRET = Deno.env.get("ALPACA_SECRET_KEY") ?? "";
// Service key: legacy env name first, then the newer secret-keys JSON.
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
  (() => { try { return JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default ?? ""; } catch { return ""; } })();
const admin = createClient(Deno.env.get("SUPABASE_URL")!, SERVICE_KEY, {
  auth: { persistSession: false },
});

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};
const json = (body: unknown, status = 200, cache = "no-store") =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": cache } });

class AlpacaError extends Error { constructor(public status: number, msg: string) { super(msg); } }
async function alpaca(base: string, path: string) {
  if (!KEY || !SECRET) throw new AlpacaError(503, "Market data isn't connected yet. Add the Alpaca keys to the project's Edge Function secrets.");
  const r = await fetch(base + path, { headers: { "APCA-API-KEY-ID": KEY, "APCA-API-SECRET-KEY": SECRET }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new AlpacaError(r.status, `Alpaca ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

const SYM = /^[A-Z][A-Z0-9.]{0,9}$/;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

async function fetchSnapshots(symbols: string[]) {
  const { data: st } = await admin.from("mc_market_state").select("clock").eq("id", 1).maybeSingle();
  const rows = await buildQuotes(symbols, (st?.clock ?? null) as Clock, (path) => alpaca(DATA, path));
  if (rows.length) await admin.from("mc_quotes").upsert(rows);
  return rows;
}

async function quotes(symbols: string[], maxAgeMs = 10000) {
  const { data: cached } = await admin.from("mc_quotes").select("*").in("symbol", symbols);
  const fresh = new Map((cached ?? []).map((r) => [r.symbol, r]));
  const now = Date.now();
  const stale = symbols.filter((s) => { const r = fresh.get(s); return !r || now - Date.parse(r.updated_at) > maxAgeMs; });
  let error: string | null = null;
  if (stale.length) {
    try { for (const r of await fetchSnapshots(stale)) fresh.set(r.symbol, r); }
    catch (e) { error = e instanceof Error ? e.message : String(e); }
  }
  // keep these symbols on the scheduled refresh for the next 15 minutes
  await admin.from("mc_quotes").update({ watch_until: new Date(Date.now() + 15 * 60e3).toISOString() }).in("symbol", symbols);
  const { data: names } = await admin.from("mc_symbols").select("symbol,name").in("symbol", symbols);
  const nameMap = new Map((names ?? []).map((n) => [n.symbol, n.name]));
  return {
    quotes: symbols.filter((s) => fresh.has(s)).map((s) => ({ ...fresh.get(s), name: nameMap.get(s) ?? "" })),
    error,
  };
}

type Bar = { t: string; o: number; h: number; l: number; c: number; v: number };
const RANGES: Record<string, { tf: string; days: number }> = {
  "1D": { tf: "5Min", days: 5 }, "5D": { tf: "15Min", days: 9 }, "1W": { tf: "30Min", days: 8 }, "1M": { tf: "1Hour", days: 32 },
  "3M": { tf: "1Day", days: 95 }, "1Y": { tf: "1Day", days: 366 }, "5Y": { tf: "1Week", days: 1830 },
};
async function bars(symbol: string, range: string) {
  const cfg = RANGES[range] ?? RANGES["1M"];
  const start = new Date(Date.now() - cfg.days * 864e5).toISOString();
  // Free plans may read consolidated (SIP) history older than 15 minutes; fall back to IEX if refused.
  const end = new Date(Date.now() - 16 * 60e3).toISOString();
  const pull = async (feed: string) => {
    const out: Bar[] = [];
    let token = "";
    for (let page = 0; page < 6; page++) {
      const qs = `timeframe=${cfg.tf}&start=${start}&end=${end}&limit=10000&adjustment=split&feed=${feed}&sort=asc${token ? `&page_token=${token}` : ""}`;
      const res = await alpaca(DATA, `/v2/stocks/${encodeURIComponent(symbol)}/bars?${qs}`);
      for (const b of res?.bars ?? []) if (num(b?.c)) out.push({ t: b.t, o: num(b.o) ?? b.c, h: num(b.h) ?? b.c, l: num(b.l) ?? b.c, c: b.c, v: num(b.v) ?? 0 });
      token = res?.next_page_token ?? "";
      if (!token) break;
    }
    return out;
  };
  let out: Bar[];
  try { out = await pull("sip"); } catch (e) { if (e instanceof AlpacaError && (e.status === 403 || e.status === 422)) out = await pull("iex"); else throw e; }
  if ((range === "1D" || range === "5D" || range === "1W" || range === "1M") && out.length) {
    // regular trading hours only (9:30 a.m.–4:00 p.m. New York time)
    const et = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false });
    const mins = (t: string) => { const [h, m] = et.format(new Date(t)).split(":").map(Number); return (h % 24) * 60 + m; };
    out = out.filter((b) => { const m = mins(b.t); return m >= 570 && m < 960; });
  }
  if (range === "5D" && out.length) {
    // keep the last five sessions (New York dates)
    const day = (t: string) => new Date(t).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    const keep = new Set([...new Set(out.map((x) => day(x.t)))].sort().slice(-5));
    out = out.filter((x) => keep.has(day(x.t)));
  }
  if (range === "1D" && out.length) {
    // keep only the most recent session (New York date)
    const day = (t: string) => new Date(t).toLocaleDateString("en-US", { timeZone: "America/New_York" });
    const last = day(out[out.length - 1].t);
    out = out.filter((b) => day(b.t) === last);
  }
  return out;
}

// News from Alpaca's feed (Benzinga). With no symbols: headlines about the major index ETFs and largest companies.
// Roundups that tag many tickers at once are skipped so the list stays about specific companies.
const MARKET_NEWS = ["SPY", "QQQ", "DIA", "AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "META", "TSLA", "AVGO", "JPM", "XOM", "WMT", "COST", "NFLX", "AMD", "LLY", "UNH", "BRK.B"];
const newsCache = new Map<string, { at: number; body: unknown }>();
async function news(symbols: string[], limit: number) {
  const syms = symbols.length ? symbols : MARKET_NEWS;
  const key = syms.slice().sort().join(",") + "|" + limit;
  const hit = newsCache.get(key);
  if (hit && Date.now() - hit.at < 120000) return hit.body;
  const res = await alpaca(DATA, `/v1beta1/news?symbols=${encodeURIComponent(syms.join(","))}&limit=50&sort=desc&include_content=false&exclude_contentless=true`);
  // deno-lint-ignore no-explicit-any
  const all = (Array.isArray(res?.news) ? res.news : []).filter((n: any) => n?.headline && /^https:\/\//.test(n?.url ?? ""))
    // deno-lint-ignore no-explicit-any
    .map((n: any) => ({
      id: n.id,
      headline: String(n.headline).slice(0, 300),
      summary: String(n.summary ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim().slice(0, 360),
      source: String(n.source ?? "").slice(0, 40),
      url: String(n.url),
      symbols: (Array.isArray(n.symbols) ? n.symbols : []).filter((x: string) => SYM.test(x)).slice(0, 8),
      created_at: n.created_at,
    }));
  // deno-lint-ignore no-explicit-any
  const seen = new Set<string>();
  // deno-lint-ignore no-explicit-any
  const focused = all.filter((n: any) => n.symbols.length > 0 && n.symbols.length <= 5)
    // deno-lint-ignore no-explicit-any
    .filter((n: any) => { const k = n.url.split("?")[0]; if (seen.has(k)) return false; seen.add(k); return true; });
  const body = { news: (focused.length >= Math.min(5, all.length) ? focused : all).slice(0, limit) };
  newsCache.set(key, { at: Date.now(), body });
  return body;
}

// Key statistics from a year of official (consolidated, split-adjusted) daily bars.
const profileCache = new Map<string, { at: number; body: unknown }>();
async function profile(symbol: string) {
  const hit = profileCache.get(symbol);
  if (hit && Date.now() - hit.at < 600000) return hit.body;
  const daily = await bars(symbol, "1Y");
  const { data: meta } = await admin.from("mc_symbols").select("name,exchange,tradable").eq("symbol", symbol).maybeSingle();
  const closes = daily.map((b) => b.c);
  const last = closes[closes.length - 1] ?? null;
  const back = (n: number) => (closes.length > n ? closes[closes.length - 1 - n] : null);
  const ret = (from: number | null) => (from && last ? last / from - 1 : null);
  const year = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }).slice(0, 4);
  const ytdBase = [...daily].reverse().find((b) => new Date(b.t).toLocaleDateString("en-CA", { timeZone: "America/New_York" }).slice(0, 4) < year)?.c ?? null;
  const recent = daily.slice(-30);
  const body = {
    symbol, name: meta?.name ?? "", exchange: meta?.exchange ?? "", tradable: meta?.tradable ?? null,
    high52: daily.length ? Math.max(...daily.map((b) => b.h)) : null,
    low52: daily.length ? Math.min(...daily.map((b) => b.l)) : null,
    avg_volume: recent.length ? Math.round(recent.reduce((a, b) => a + b.v, 0) / recent.length) : null,
    ret_1m: ret(back(21)), ret_3m: ret(back(63)), ret_ytd: ret(ytdBase), ret_1y: ret(closes[0] ?? null),
    as_of: daily[daily.length - 1]?.t ?? null,
  };
  profileCache.set(symbol, { at: Date.now(), body });
  return body;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  const op = url.searchParams.get("op");
  try {
    if (op === "quotes") {
      const symbols = [...new Set((url.searchParams.get("symbols") ?? "").toUpperCase().split(",").map((s) => s.trim()).filter((s) => SYM.test(s)))].slice(0, 60);
      if (!symbols.length) return json({ quotes: [] });
      return json(await quotes(symbols));
    }
    if (op === "bars") {
      const symbol = (url.searchParams.get("symbol") ?? "").toUpperCase();
      if (!SYM.test(symbol)) return json({ error: "Unknown symbol." }, 400);
      return json({ symbol, range: url.searchParams.get("range"), bars: await bars(symbol, url.searchParams.get("range") ?? "1M") }, 200, "public, max-age=60");
    }
    if (op === "profile") {
      const symbol = (url.searchParams.get("symbol") ?? "").toUpperCase();
      if (!SYM.test(symbol)) return json({ error: "Unknown symbol." }, 400);
      return json(await profile(symbol), 200, "public, max-age=600");
    }
    if (op === "news") {
      const symbols = [...new Set((url.searchParams.get("symbols") ?? "").toUpperCase().split(",").map((s) => s.trim()).filter((s) => SYM.test(s)))].slice(0, 30);
      const limit = Math.max(1, Math.min(30, Number(url.searchParams.get("limit")) || 12));
      return json(await news(symbols, limit), 200, "public, max-age=120");
    }
    return json({ error: "Unknown request." }, 400);
  } catch (e) {
    const status = e instanceof AlpacaError ? (e.status === 503 ? 503 : 502) : 500;
    return json({ error: e instanceof Error ? e.message : "Market data is unavailable." }, status);
  }
});
