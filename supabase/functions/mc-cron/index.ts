// Market Cup scheduled jobs, called by pg_cron with the x-cron-secret header (checked against the vault secret mc_cron_secret).
//   POST ?op=refresh   every minute in market hours: refreshes prices 4 times, 15 seconds apart, for the popular list,
//                      every stock held in a running contest, and every stock someone viewed in the last 15 minutes.
//                      Also updates the market clock, top movers and most active list.
//   POST ?op=state     every 30 minutes around the clock: clock, movers and one price refresh (keeps off-hours data right)
//   POST ?op=snapshot  after the close: records each portfolio's end-of-day value for the performance charts
//   POST ?op=assets    daily: reloads the list of every tradable US stock and ETF
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { buildQuotes, type Clock } from "./quotes.ts";

const DATA = "https://data.alpaca.markets";
const TRADING = Deno.env.get("ALPACA_TRADING_URL") ?? "https://paper-api.alpaca.markets";
const KEY = Deno.env.get("ALPACA_KEY_ID") ?? "";
const SECRET = Deno.env.get("ALPACA_SECRET_KEY") ?? "";
// Service key: legacy env name first, then the newer secret-keys JSON.
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
  (() => { try { return JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default ?? ""; } catch { return ""; } })();
const admin = createClient(Deno.env.get("SUPABASE_URL")!, SERVICE_KEY, {
  auth: { persistSession: false },
});
const headers = { "APCA-API-KEY-ID": KEY, "APCA-API-SECRET-KEY": SECRET };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const SYM = /^[A-Z][A-Z0-9.]{0,9}$/;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const POPULAR = ["SPY", "QQQ", "DIA", "IWM", "AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "META", "TSLA", "AVGO", "JPM", "V",
  "WMT", "COST", "NFLX", "AMD", "XOM", "KO", "DIS", "BA", "PLTR", "UBER"];

async function alpaca(base: string, path: string) {
  const r = await fetch(base + path, { headers, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`Alpaca ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

async function symbolsToRefresh() {
  const { data, error } = await admin.rpc("mc_held_symbols");
  if (error) throw new Error(error.message);
  return [...new Set([...POPULAR, ...((data ?? []) as string[])])].filter((s) => SYM.test(s));
}

async function refreshOnce(symbols: string[], clock: Clock) {
  const rows = await buildQuotes(symbols, clock, (path) => alpaca(DATA, path));
  if (rows.length) {
    const { error } = await admin.from("mc_quotes").upsert(rows);
    if (error) throw new Error(error.message);
  }
  return rows.length;
}

// Movers and most-active lists: candidates from Alpaca's screener, re-priced with the same official logic as every
// other quote (regular-session prices, official previous close), then re-ranked. Warrants, units, rights and
// stocks under $1 are left out.
const NOT_COMMON = /\b(warrants?|units?|rights?)\b/i;
async function screenedQuotes(symbols: string[], clock: Clock) {
  const syms = [...new Set(symbols.filter((s) => SYM.test(s)))].slice(0, 200);
  if (!syms.length) return new Map<string, Record<string, unknown>>();
  const { data: names } = await admin.from("mc_symbols").select("symbol,name").in("symbol", syms);
  const ok = new Set((names ?? []).filter((n) => !NOT_COMMON.test(n.name ?? "")).map((n) => n.symbol));
  const rows = await buildQuotes(syms.filter((s) => ok.has(s)), clock, (path) => alpaca(DATA, path));
  if (rows.length) { const { error } = await admin.from("mc_quotes").upsert(rows); if (error) throw new Error(error.message); }
  return new Map(rows.map((r) => [r.symbol as string, r as Record<string, unknown>]));
}

async function marketState() {
  const settle = async <T>(p: Promise<T>) => { try { return await p; } catch { return null; } };
  const [rawClock, movers, actives] = await Promise.all([
    settle(alpaca(TRADING, "/v2/clock")),
    settle(alpaca(DATA, "/v1beta1/screener/stocks/movers?top=50")),
    settle(alpaca(DATA, "/v1beta1/screener/stocks/most-actives?by=volume&top=100")),
  ]);
  const clock: Clock = rawClock ? { is_open: !!rawClock.is_open, next_open: rawClock.next_open, next_close: rawClock.next_close } : null;
  const row: Record<string, unknown> = { id: 1, updated_at: new Date().toISOString() };
  if (clock) row.clock = { ...clock, timestamp: rawClock.timestamp };

  // deno-lint-ignore no-explicit-any
  const moverSyms: string[] = movers ? [...(movers.gainers ?? []), ...(movers.losers ?? [])].map((x: any) => x?.symbol) : [];
  // deno-lint-ignore no-explicit-any
  const activeList: { symbol: string; volume: number }[] = actives ? (actives.most_actives ?? []).map((x: any) => ({ symbol: x?.symbol, volume: x?.volume })) : [];
  const quotes = await screenedQuotes([...moverSyms, ...activeList.map((a) => a.symbol)], clock);
  const view = (r: Record<string, unknown>) => {
    const price = r.price as number, prev = r.prev_close as number;
    return { symbol: r.symbol, price, change: Math.round((price - prev) * 10000) / 10000, percent_change: Math.round((price / prev - 1) * 10000) / 100 };
  };
  const usable = (r: Record<string, unknown> | undefined) => !!r && num(r.price) !== null && (r.price as number) >= 1 && !!num(r.prev_close);
  if (movers) {
    const set = new Set(moverSyms);
    const list = [...quotes.values()].filter((r) => set.has(r.symbol as string) && usable(r)).map(view);
    row.gainers = list.filter((x) => x.percent_change > 0).sort((a, b) => b.percent_change - a.percent_change).slice(0, 8);
    row.losers = list.filter((x) => x.percent_change < 0).sort((a, b) => a.percent_change - b.percent_change).slice(0, 8);
  }
  if (actives) {
    row.actives = activeList.filter((a) => usable(quotes.get(a.symbol))).slice(0, 8)
      .map((a) => ({ ...view(quotes.get(a.symbol)!), volume: a.volume }));
  }
  const { error } = await admin.from("mc_market_state").upsert(row);
  if (error) throw new Error(error.message);
  return clock;
}

async function assets() {
  const list = await alpaca(TRADING, "/v2/assets?status=active&asset_class=us_equity");
  const rows = (Array.isArray(list) ? list : [])
    // deno-lint-ignore no-explicit-any
    .filter((a: any) => a?.tradable && SYM.test(a?.symbol ?? "") && a?.name && ["NYSE", "NASDAQ", "ARCA", "AMEX", "BATS"].includes(a?.exchange))
    // deno-lint-ignore no-explicit-any
    .map((a: any) => ({ symbol: a.symbol, name: String(a.name).slice(0, 200), exchange: String(a.exchange), tradable: true, updated_at: new Date().toISOString() }));
  for (let i = 0; i < rows.length; i += 1000) {
    const { error } = await admin.from("mc_symbols").upsert(rows.slice(i, i + 1000));
    if (error) throw new Error(error.message);
  }
  return { listed: rows.length };
}

Deno.serve(async (req) => {
  // The shared secret lives in the database vault; pg_cron sends it in this header.
  const { data: token } = await admin.rpc("mc_cron_token");
  if (!token || req.headers.get("x-cron-secret") !== token) return json({ error: "Forbidden" }, 403);
  if (!KEY || !SECRET) return json({ error: "Alpaca keys are not set." }, 503);
  const op = new URL(req.url).searchParams.get("op");
  try {
    if (op === "refresh") {
      const clock = await marketState();
      const rounds = clock && clock.is_open === false ? 1 : 4;
      let saved = 0;
      for (let r = 0; r < rounds; r++) {
        if (r) await sleep(15000);
        saved += await refreshOnce(await symbolsToRefresh(), clock);
      }
      return json({ rounds, saved });
    }
    if (op === "state") { const clock = await marketState(); return json({ saved: await refreshOnce(await symbolsToRefresh(), clock) }); }
    if (op === "assets") return json(await assets());
    if (op === "snapshot") {
      await refreshOnce(await symbolsToRefresh(), await marketState());
      const { data, error } = await admin.rpc("mc_snapshot_equity");
      if (error) throw new Error(error.message);
      return json({ snapshots: data });
    }
    return json({ error: "Unknown op." }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
