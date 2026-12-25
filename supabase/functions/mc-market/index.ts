// Market data for the Tradepit site. Public, read-only.
//   GET ?op=quotes&symbols=AAPL,MSFT   live quotes (cached ~10 s in mc_quotes; marks them watched for 15 min)
//   GET ?op=bars&symbol=AAPL&range=1D  candles for charts (1D, 5D, 1W, 1M, 3M, 1Y, 5Y): t, o, h, l, c, v
//   GET ?op=news&symbols=AAPL,TSLA&limit=12  recent headlines (no symbols: market news)
//   GET ?op=profile&symbol=AAPL        company overview: price stats, valuation (SEC filings), earnings history and
//                                      analyst estimates (Nasdaq), dividends, beta
//   GET ?op=features                   which optional features are configured (email alerts, Finnhub)
//   GET ?op=company&symbol=AAPL        company profile and recent SEC filings, insider trades (SEC Form 4)
//   GET ?op=options&symbol=AAPL[&expiration=YYYY-MM-DD]  options chain (Alpaca indicative feed)
//   Market clock, movers and most-active lists are written to mc_market_state by mc-cron.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { buildQuotes, type Clock } from "./quotes.ts";
import { ANY_SYMBOL, cryptoQuotes, kindOf, optionParts, optionQuotes, sectorForSic, titleCase } from "./assets.ts";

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

const SYM = ANY_SYMBOL;
const STOCK = /^[A-Z][A-Z0-9.]{0,9}$/;
const TRADING = Deno.env.get("ALPACA_TRADING_URL") ?? "https://paper-api.alpaca.markets";
// Finnhub key: any secret whose name mentions Finnhub (FINNHUB_API_KEY, FINNHUB_KEY, Finnihub_api_key, ...).
const FINNHUB = (() => {
  const env = Deno.env.toObject();
  const names = Object.keys(env).filter((k) => /fin+i?hub/i.test(k)).sort((a, b) => (b.toUpperCase() === "FINNHUB_API_KEY" ? 1 : 0) - (a.toUpperCase() === "FINNHUB_API_KEY" ? 1 : 0));
  return (names.map((k) => (env[k] ?? "").trim()).find(Boolean) ?? "");
})();
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

async function fetchSnapshots(symbols: string[]) {
  const { data: st } = await admin.from("mc_market_state").select("clock").eq("id", 1).maybeSingle();
  const get = (path: string) => alpaca(DATA, path);
  const stocks = symbols.filter((x) => kindOf(x) === "stock"), opts = symbols.filter((x) => kindOf(x) === "option"), cr = symbols.filter((x) => kindOf(x) === "crypto");
  const rows = [
    ...(stocks.length ? await buildQuotes(stocks, (st?.clock ?? null) as Clock, get) : []),
    ...(opts.length ? await optionQuotes(opts, get).catch(() => []) : []),
    ...(cr.length ? await cryptoQuotes(cr, get).catch(() => []) : []),
  ];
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
// Crypto trades around the clock and options have their own bar endpoints.
async function otherBars(symbol: string, range: string, kind: string) {
  const cfg = RANGES[range] ?? RANGES["1M"];
  const start = new Date(Date.now() - (kind === "crypto" && range === "1D" ? 1 : cfg.days) * 864e5).toISOString();
  const base = kind === "crypto" ? "/v1beta3/crypto/us/bars" : "/v1beta1/options/bars";
  const out: Bar[] = []; let token = "";
  for (let page = 0; page < 6; page++) {
    const res = await alpaca(DATA, `${base}?symbols=${encodeURIComponent(symbol)}&timeframe=${cfg.tf}&start=${start}&limit=10000&sort=asc${token ? `&page_token=${token}` : ""}`);
    for (const b of (res?.bars ?? {})[symbol] ?? []) if (num(b?.c)) out.push({ t: b.t, o: num(b.o) ?? b.c, h: num(b.h) ?? b.c, l: num(b.l) ?? b.c, c: b.c, v: num(b.v) ?? 0 });
    token = res?.next_page_token ?? ""; if (!token) break;
  }
  return out;
}
async function bars(symbol: string, range: string) {
  if (kindOf(symbol) !== "stock") return otherBars(symbol, range, kindOf(symbol));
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

// ---------- Fundamentals from SEC filings ----------
// Shares outstanding, trailing-12-month (TTM) diluted EPS, revenue and net income, and shareholders' equity from
// XBRL company facts, cached for a week. Market cap, P/E, P/S and P/B are computed with the live price on the page.
const SEC_UA = Deno.env.get("SEC_USER_AGENT") ?? "Tradepit stock game admin@tradepit.invalid";
type Fact = { start?: string; end: string; val: number; filed: string; form?: string };
async function secConcept(cik: number, tax: string, tag: string, unit: string): Promise<Fact[]> {
  const url = `https://data.sec.gov/api/xbrl/companyconcept/CIK${String(cik).padStart(10, "0")}/${tax}/${tag}.json`;
  const r = await fetch(url, { headers: { "User-Agent": SEC_UA, "Accept": "application/json" }, signal: AbortSignal.timeout(10000) });
  if (r.status === 404) return [];
  if (!r.ok) throw new Error(`SEC ${r.status}`);
  const body = await r.json();
  return (body?.units?.[unit] ?? []).filter((f: Fact) => typeof f?.val === "number" && f.end && f.filed);
}
const DAY = 864e5;
const days = (f: Fact) => f.start ? (Date.parse(f.end) - Date.parse(f.start)) / DAY : 0;
const near = (a: string, b: number, tol: number) => Math.abs(Date.parse(a) - b) < tol * DAY;
function dedupe(facts: Fact[]) {
  const best = new Map<string, Fact>();
  for (const f of facts) if (f.start) { const k = f.start + "|" + f.end; const o = best.get(k); if (!o || f.filed > o.filed) best.set(k, f); }
  return [...best.values()];
}
// Twelve months ending at `end`: a fiscal year ending then, or last fiscal year + this year-to-date - last year's same
// period, or the last four quarters.
function ttmAt(list: Fact[], end: string) {
  const e = Date.parse(end);
  const fyExact = list.find((f) => days(f) > 350 && days(f) < 380 && near(f.end, e, 10));
  if (fyExact) return { val: fyExact.val, end: fyExact.end, filed: fyExact.filed };
  const ytd = list.filter((f) => near(f.end, e, 10) && days(f) > 80 && days(f) < 290).sort((a, b) => days(b) - days(a))[0];
  if (ytd) {
    const fy = list.find((f) => days(f) > 350 && days(f) < 380 && near(f.end, Date.parse(ytd.start!) - DAY, 10));
    const prior = list.find((f) => near(f.end, Date.parse(ytd.end) - 364 * DAY, 15) && Math.abs(days(f) - days(ytd)) < 15);
    if (fy && prior) return { val: fy.val + ytd.val - prior.val, end: ytd.end, filed: ytd.filed };
  }
  const q: Fact[] = [];
  for (let i = 0; i < 4; i++) {
    const f = list.find((x) => days(x) > 80 && days(x) < 100 && near(x.end, e - i * 91 * DAY, 20));
    if (!f) break; q.push(f);
  }
  if (q.length === 4) return { val: q.reduce((a, f) => a + f.val, 0), end: q[0].end, filed: q[0].filed };
  return null;
}
function ttmPair(facts: Fact[]) {
  const list = dedupe(facts);
  if (!list.length) return { now: null, prev: null };
  const lastEnd = list.reduce((m, f) => f.end > m ? f.end : m, "");
  const now = ttmAt(list, lastEnd);
  const prev = now ? ttmAt(list, new Date(Date.parse(now.end) - 364 * DAY).toISOString().slice(0, 10)) : null;
  return { now, prev };
}
function latestShares(facts: Fact[]) {
  if (!facts.length) return null;
  const filed = facts.reduce((m, f) => f.filed > m ? f.filed : m, "");
  const recent = facts.filter((f) => f.filed === filed);
  const end = recent.reduce((m, f) => f.end > m ? f.end : m, "");
  const sum = recent.filter((f) => f.end === end).reduce((a, f) => a + f.val, 0);
  return sum > 0 ? { shares: sum, asOf: end, filed } : null;
}
function latestInstant(facts: Fact[]) {
  const inst = facts.filter((f) => !f.start).sort((a, b) => a.end.localeCompare(b.end) || a.filed.localeCompare(b.filed));
  const f = inst[inst.length - 1];
  return f ? { val: f.val, end: f.end } : null;
}
// Splits since a filing, so pre-split share counts and EPS are restated.
async function splitFactor(symbol: string, since: string) {
  try {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    const res = await alpaca(DATA, `/v1/corporate-actions?symbols=${encodeURIComponent(symbol)}&types=forward_split,reverse_split&start=${since}&end=${today}&limit=50`);
    let f = 1;
    // deno-lint-ignore no-explicit-any
    for (const x of [...(res?.corporate_actions?.forward_splits ?? []), ...(res?.corporate_actions?.reverse_splits ?? [])] as any[]) {
      if (x.ex_date > since && num(x.new_rate) && num(x.old_rate)) f *= x.new_rate / x.old_rate;
    }
    return f;
  } catch { return 1; }
}
const REVENUE_TAGS = ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet", "RevenueFromContractWithCustomerIncludingAssessedTax", "RevenuesNetOfInterestExpense"];
async function fundamentals(symbol: string) {
  const { data: cached } = await admin.from("mc_fundamentals").select("*").eq("symbol", symbol).maybeSingle();
  if (cached && Date.now() - Date.parse(cached.updated_at) < 7 * DAY) return cached;
  const { data: map } = await admin.from("mc_sec_ciks").select("cik").eq("ticker", symbol).maybeSingle();
  const row: Record<string, unknown> = { symbol, cik: map?.cik ?? null, shares_out: null, shares_as_of: null, eps_ttm: null, eps_as_of: null, extra: null, updated_at: new Date().toISOString() };
  if (map?.cik) {
    try {
      const cik = map.cik;
      const [sh, wsh, epsD, epsB, ni, eq, eq2, ...revs] = await Promise.all([
        secConcept(cik, "dei", "EntityCommonStockSharesOutstanding", "shares"),
        secConcept(cik, "us-gaap", "WeightedAverageNumberOfDilutedSharesOutstanding", "shares"),
        secConcept(cik, "us-gaap", "EarningsPerShareDiluted", "USD/shares"),
        secConcept(cik, "us-gaap", "EarningsPerShareBasic", "USD/shares"),
        secConcept(cik, "us-gaap", "NetIncomeLoss", "USD"),
        secConcept(cik, "us-gaap", "StockholdersEquity", "USD"),
        secConcept(cik, "us-gaap", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", "USD"),
        ...REVENUE_TAGS.map((t) => secConcept(cik, "us-gaap", t, "USD").catch(() => [] as Fact[])),
      ]);
      const fresh = (d?: string | null) => !!d && Date.now() - Date.parse(d) < 500 * DAY;
      const shares = latestShares(sh) ?? latestShares(wsh.filter((f) => days(f) > 80 && days(f) < 100));
      if (shares && fresh(shares.asOf)) {
        const f = await splitFactor(symbol, shares.filed);
        row.shares_out = Math.round(shares.shares * f); row.shares_as_of = shares.asOf;
      }
      const eps = ttmPair(epsD.length ? epsD : epsB);
      if (eps.now && fresh(eps.now.end)) {
        const f = await splitFactor(symbol, eps.now.filed);
        row.eps_ttm = Math.round(eps.now.val / f * 10000) / 10000; row.eps_as_of = eps.now.end;
      }
      // Revenue: the tag this company uses most recently.
      const rev = revs.map((r) => ttmPair(r)).filter((p) => p.now).sort((a, b) => b.now!.end.localeCompare(a.now!.end))[0];
      const inc = ttmPair(ni);
      const equity = latestInstant(eq) ?? latestInstant(eq2);
      // Quarterly EPS (3-month periods; the fourth quarter is the year minus the first nine months).
      const qList = dedupe(epsD.length ? epsD : epsB);
      const quarters = qList.filter((f) => days(f) > 80 && days(f) < 100).map((f) => ({ end: f.end, eps: f.val }));
      for (const fy of qList.filter((f) => days(f) > 350 && days(f) < 380)) {
        const nine = qList.find((f) => f.end !== fy.end && near(f.start!, Date.parse(fy.start!), 10) && days(f) > 260 && days(f) < 290);
        if (nine && !quarters.some((q) => near(q.end, Date.parse(fy.end), 10))) quarters.push({ end: fy.end, eps: Math.round((fy.val - nine.val) * 100) / 100 });
      }
      quarters.sort((a, b) => b.end.localeCompare(a.end));
      row.extra = {
        eps_quarters: quarters.slice(0, 8),
        eps_prev_ttm: eps.prev && fresh(eps.now?.end) ? eps.prev.val : null,
        revenue_ttm: rev?.now && fresh(rev.now.end) ? rev.now.val : null, revenue_prev_ttm: rev?.prev?.val ?? null, revenue_as_of: rev?.now?.end ?? null,
        net_income_ttm: inc.now && fresh(inc.now.end) ? inc.now.val : null, net_income_prev_ttm: inc.prev?.val ?? null,
        equity: equity && fresh(equity.end) ? equity.val : null, equity_as_of: equity?.end ?? null,
      };
    } catch { if (cached) return cached; }
  }
  await admin.from("mc_fundamentals").upsert(row);
  return row;
}

// ---------- Analyst data (Nasdaq's public pages) and dividends, cached 12 hours ----------
const NASDAQ_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
  "Accept": "application/json, text/plain, */*", "Origin": "https://www.nasdaq.com", "Referer": "https://www.nasdaq.com/",
};
const nq = async (path: string) => {
  try {
    const r = await fetch("https://api.nasdaq.com/api/" + path, { headers: NASDAQ_HEADERS, signal: AbortSignal.timeout(8000) });
    return r.ok ? (await r.json())?.data ?? null : null;
  } catch { return null; }
};
const n = (v: unknown) => { const x = Number(String(v ?? "").replace(/[$,%]/g, "")); return v == null || v === "" || !Number.isFinite(x) ? null : x; };
const mdyIso = (v: unknown) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(v ?? "")); return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null; };
async function analyst(symbol: string) {
  const { data: cached } = await admin.from("mc_analyst").select("*").eq("symbol", symbol).maybeSingle();
  if (cached && Date.now() - Date.parse(cached.updated_at) < 12 * 3600e3) return cached.data;
  const s = symbol.replace(".", "-").toLowerCase();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const yearAgo = new Date(Date.now() - 365 * DAY).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const [sur, fc, peg, divs] = await Promise.all([
    nq(`company/${s}/earnings-surprise`), nq(`analyst/${s}/earnings-forecast`), nq(`analyst/${s}/peg-ratio`),
    alpaca(DATA, `/v1/corporate-actions?symbols=${encodeURIComponent(symbol)}&types=cash_dividend&start=${yearAgo}&end=${today}&limit=50`).catch(() => null),
  ]);
  // deno-lint-ignore no-explicit-any
  const rows = (x: any) => Array.isArray(x?.rows) ? x.rows : [];
  // deno-lint-ignore no-explicit-any
  const divList = ((divs?.corporate_actions?.cash_dividends ?? []) as any[]).filter((d) => d.ex_date >= yearAgo && d.ex_date <= today && !d.foreign);
  // Nasdaq blocks some cloud servers; Finnhub (free key) is the fallback for past results and analyst ratings.
  // deno-lint-ignore no-explicit-any
  let fhHistory: any[] = [], recs: any = null;
  if (!rows(sur?.earningsSurpriseTable).length && FINNHUB) {
    const fh = async (p: string) => { try { const r = await fetch(`https://finnhub.io/api/v1${p}&token=${encodeURIComponent(FINNHUB)}`, { signal: AbortSignal.timeout(8000) }); return r.ok ? r.json() : null; } catch { return null; } };
    const [ern, rec] = await Promise.all([fh(`/stock/earnings?symbol=${encodeURIComponent(symbol)}&limit=8`), fh(`/stock/recommendation?symbol=${encodeURIComponent(symbol)}`)]);
    // deno-lint-ignore no-explicit-any
    fhHistory = (Array.isArray(ern) ? ern : []).map((e: any) => ({ quarter: e.period ? new Date(e.period + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", year: "numeric" }) : "", date: null, eps: num(e.actual), estimate: num(e.estimate), surprise_pct: num(e.surprisePercent) }));
    recs = Array.isArray(rec) && rec[0] ? rec[0] : null;
  }
  const data = {
    recommendation: recs ? { period: recs.period, strong_buy: recs.strongBuy, buy: recs.buy, hold: recs.hold, sell: recs.sell, strong_sell: recs.strongSell } : null,
    source: rows(sur?.earningsSurpriseTable).length ? "nasdaq" : fhHistory.length ? "finnhub" : "none",
    // deno-lint-ignore no-explicit-any
    history: fhHistory.length ? fhHistory : rows(sur?.earningsSurpriseTable).slice(0, 8).map((r: any) => ({ quarter: String(r.fiscalQtrEnd ?? ""), date: mdyIso(r.dateReported), eps: n(r.eps), estimate: n(r.consensusForecast), surprise_pct: n(r.percentageSurprise) })),
    // deno-lint-ignore no-explicit-any
    quarterly: rows(fc?.quarterlyForecast).slice(0, 4).map((r: any) => ({ period: String(r.fiscalEnd ?? ""), eps: n(r.consensusEPSForecast), high: n(r.highEPSForecast), low: n(r.lowEPSForecast), analysts: n(r.noOfEstimates), up: n(r.up), down: n(r.down) })),
    // deno-lint-ignore no-explicit-any
    yearly: rows(fc?.yearlyForecast).slice(0, 3).map((r: any) => ({ period: String(r.fiscalEnd ?? ""), eps: n(r.consensusEPSForecast), high: n(r.highEPSForecast), low: n(r.lowEPSForecast), analysts: n(r.noOfEstimates), up: n(r.up), down: n(r.down) })),
    peg_forward: n(peg?.pegr?.pegValue),
    // deno-lint-ignore no-explicit-any
    growth: (Array.isArray(peg?.gr?.peGrowthChart) ? peg.gr.peGrowthChart : []).filter((g: any) => g?.z === "Growth").map((g: any) => ({ year: String(g.x), pct: n(g.y) })).slice(0, 3),
    // deno-lint-ignore no-explicit-any
    dividends: divList.map((d: any) => ({ ex_date: d.ex_date, rate: num(d.rate), special: !!d.special })).sort((a: any, b: any) => b.ex_date.localeCompare(a.ex_date)),
  };
  // If every source came back empty (for example a temporary block), keep older results instead of erasing them.
  if (cached && !data.history.length && cached.data?.history?.length) {
    const merged = { ...cached.data, dividends: data.dividends };
    await admin.from("mc_analyst").upsert({ symbol, data: merged, updated_at: new Date().toISOString() });
    return merged;
  }
  await admin.from("mc_analyst").upsert({ symbol, data, updated_at: new Date().toISOString() });
  return data;
}

// Beta: how much the stock moved with the S&P 500 (SPY) over the last year of daily closes.
let spyDaily: { at: number; bars: Bar[] } | null = null;
async function betaOf(daily: Bar[]) {
  if (!spyDaily || Date.now() - spyDaily.at > 6 * 3600e3) spyDaily = { at: Date.now(), bars: await bars("SPY", "1Y") };
  const day = (t: string) => t.slice(0, 10);
  const spy = new Map(spyDaily.bars.map((b) => [day(b.t), b.c]));
  const xs: number[] = [], ys: number[] = [];
  for (let i = 1; i < daily.length; i++) {
    const a = spy.get(day(daily[i - 1].t)), b = spy.get(day(daily[i].t));
    if (!a || !b) continue;
    xs.push(b / a - 1); ys.push(daily[i].c / daily[i - 1].c - 1);
  }
  if (xs.length < 120) return null;
  const mx = xs.reduce((s, v) => s + v, 0) / xs.length, my = ys.reduce((s, v) => s + v, 0) / ys.length;
  let cov = 0, vx = 0;
  for (let i = 0; i < xs.length; i++) { cov += (xs[i] - mx) * (ys[i] - my); vx += (xs[i] - mx) ** 2; }
  return vx ? Math.round(cov / vx * 100) / 100 : null;
}
// How the stock moved around a report: the close before the report day to the close of the next trading day.
function reportMove(daily: Bar[], date: string | null) {
  if (!date) return null;
  const day = (t: string) => new Date(t).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const i = daily.findIndex((b) => day(b.t) >= date);
  if (i < 1 || i + 1 >= daily.length) return null;
  return Math.round((daily[i + 1].c / daily[i - 1].c - 1) * 10000) / 10000;
}

// Key statistics from a year of official (consolidated, split-adjusted) daily bars, plus fundamentals and analyst data.
const profileCache = new Map<string, { at: number; body: unknown }>();
async function profile(symbol: string) {
  const hit = profileCache.get(symbol);
  if (hit && Date.now() - hit.at < 600000) return hit.body;
  const daily = await bars(symbol, "1Y");
  const { data: meta } = await admin.from("mc_symbols").select("name,exchange,tradable").eq("symbol", symbol).maybeSingle();
  const closes = daily.map((b) => b.c);
  const last = closes[closes.length - 1] ?? null;
  const back = (k: number) => (closes.length > k ? closes[closes.length - 1 - k] : null);
  const ret = (from: number | null) => (from && last ? last / from - 1 : null);
  const year = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }).slice(0, 4);
  const ytdBase = [...daily].reverse().find((b) => new Date(b.t).toLocaleDateString("en-CA", { timeZone: "America/New_York" }).slice(0, 4) < year)?.c ?? null;
  const recent = daily.slice(-30);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const isStock = kindOf(symbol) === "stock";
  const [fund, nextE, lastE, an, beta] = await Promise.all([
    isStock ? fundamentals(symbol).catch(() => null) : null,
    admin.from("mc_earnings").select("*").eq("symbol", symbol).gte("report_date", today).order("report_date").limit(1).then((r) => r.data?.[0] ?? null),
    admin.from("mc_earnings").select("*").eq("symbol", symbol).not("eps_actual", "is", null).lte("report_date", today).order("report_date", { ascending: false }).limit(1).then((r) => r.data?.[0] ?? null),
    isStock ? analyst(symbol).catch(() => null) : null,
    isStock ? betaOf(daily).catch(() => null) : null,
  ]);
  const shares = num(Number(fund?.shares_out)) || null, eps = fund?.eps_ttm == null ? null : Number(fund.eps_ttm);
  const marketCapFallback = Number(nextE?.market_cap ?? lastE?.market_cap) || null;
  const pick = (e: Record<string, unknown> | null) => e && ({ date: e.report_date, time: e.time, fiscal_quarter: e.fiscal_quarter, eps_forecast: e.eps_forecast == null ? null : Number(e.eps_forecast),
    eps_actual: e.eps_actual == null ? null : Number(e.eps_actual), surprise_pct: e.surprise_pct == null ? null : Number(e.surprise_pct), last_year_eps: e.last_year_eps == null ? null : Number(e.last_year_eps) });
  // Latest reported quarter: Nasdaq's history, or this week's calendar if newer.
  const hist = an?.history ?? [];
  let latest = hist[0] ? { ...hist[0] } : null;
  if (lastE && (!latest || String(lastE.report_date) > String(latest.date))) {
    latest = { quarter: String(lastE.fiscal_quarter ?? ""), date: String(lastE.report_date), eps: Number(lastE.eps_actual), estimate: lastE.eps_forecast == null ? null : Number(lastE.eps_forecast), surprise_pct: lastE.surprise_pct == null ? null : Number(lastE.surprise_pct) };
  }
  if (latest) (latest as Record<string, unknown>).move = reportMove(daily, latest.date);
  const x = (fund?.extra ?? {}) as Record<string, number | null>;
  const divTtm = (an?.dividends ?? []).reduce((s: number, d: { rate: number | null }) => s + (d.rate ?? 0), 0);
  const body = {
    shares_out: shares, eps_ttm: eps, eps_as_of: fund?.eps_as_of ?? null,
    market_cap: shares && last ? Math.round(shares * last) : marketCapFallback,
    pe: eps && eps > 0 && last ? Math.round(last / eps * 100) / 100 : null,
    eps_prev_ttm: x.eps_prev_ttm ?? null,
    revenue_ttm: x.revenue_ttm ?? null, revenue_prev_ttm: x.revenue_prev_ttm ?? null, revenue_as_of: x.revenue_as_of ?? null,
    net_income_ttm: x.net_income_ttm ?? null, net_income_prev_ttm: x.net_income_prev_ttm ?? null,
    equity: x.equity ?? null, equity_as_of: x.equity_as_of ?? null,
    sec_filer: !!fund?.cik, kind: kindOf(symbol),
    eps_quarters: (x as Record<string, unknown>).eps_quarters ?? [],
    recommendation: an?.recommendation ?? null, analyst_source: an?.source ?? null,
    next_earnings: pick(nextE), last_earnings: pick(lastE),
    latest_report: latest, history: hist,
    forecast_quarterly: an?.quarterly ?? [], forecast_yearly: an?.yearly ?? [],
    peg_forward: an?.peg_forward ?? null, growth_forecast: an?.growth ?? [],
    dividends: an?.dividends ?? [], dividend_ttm: divTtm || null,
    beta,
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

// ---------- Company profile, filings and insider trades (SEC EDGAR, cached 12 hours) ----------
const FORM4_CODES: Record<string, string> = { P: "Bought", S: "Sold", A: "Award", M: "Option exercise", F: "Tax withholding", G: "Gift", D: "Returned to company", C: "Conversion", X: "Option exercise", J: "Other" };
const tag = (xml: string, name: string) => { const m = new RegExp(`<${name}>(?:\\s*<value>([^<]*)</value>|([^<]*))`, "i").exec(xml); const v = m ? (m[1] ?? m[2] ?? "").trim() : ""; return v || null; };
async function company(symbol: string) {
  const { data: cached } = await admin.from("mc_company_cache").select("*").eq("symbol", symbol).maybeSingle();
  if (cached && Date.now() - Date.parse(cached.updated_at) < 12 * 3600e3) return cached.data;
  const { data: u } = await admin.from("mc_universe").select("*").eq("symbol", symbol).maybeSingle();
  const { data: map } = await admin.from("mc_sec_ciks").select("cik,title").eq("ticker", symbol).maybeSingle();
  const cik = map?.cik ?? u?.cik ?? null;
  const out: Record<string, unknown> = { symbol, name: u?.name ?? map?.title ?? "", sector: u?.sector ?? null, industry: u?.industry ?? null,
    city: u?.city ?? null, state: u?.state ?? null, website: u?.website ?? null, exchange: u?.exchange ?? null, kind: u?.kind ?? null, cik,
    filings: [], insiders: [], former_names: [], fiscal_year_end: null };
  if (cik) {
    const H = { "User-Agent": SEC_UA, "Accept": "application/json" };
    try {
      const r = await fetch(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`, { headers: H, signal: AbortSignal.timeout(12000) });
      if (r.ok) {
        const j = await r.json();
        const sic = Number(j?.sic) || null;
        out.sector = out.sector ?? sectorForSic(sic); out.industry = out.industry ?? (j?.sicDescription ? titleCase(j.sicDescription) : null);
        out.city = out.city ?? (j?.addresses?.business?.city ? titleCase(j.addresses.business.city) : null); out.state = out.state ?? j?.addresses?.business?.stateOrCountry ?? null;
        out.website = out.website ?? (/^https?:\/\//.test(String(j?.website ?? "")) ? j.website : null);
        out.fiscal_year_end = j?.fiscalYearEnd ?? null; out.entity_name = j?.name ?? null;
        // deno-lint-ignore no-explicit-any
        out.former_names = (j?.formerNames ?? []).slice(0, 3).map((f: any) => ({ name: f.name, to: String(f.to ?? "").slice(0, 10) }));
        const rec = j?.filings?.recent ?? {};
        const n = Math.min((rec.form ?? []).length, 400);
        const filings = [], form4: { accn: string; doc: string; date: string }[] = [];
        for (let i = 0; i < n; i++) {
          const form = rec.form[i], accn = String(rec.accessionNumber[i]), doc = String(rec.primaryDocument[i] ?? ""), date = rec.filingDate[i];
          const url = `https://www.sec.gov/Archives/edgar/data/${cik}/${accn.replace(/-/g, "")}/${doc}`;
          if (["10-K", "10-Q", "8-K", "DEF 14A", "S-1", "20-F", "6-K"].includes(form) && filings.length < 8) filings.push({ form, date, url, description: String(rec.primaryDocDescription?.[i] ?? "") });
          if (form === "4" && form4.length < 12) form4.push({ accn, doc, date });
        }
        out.filings = filings;
        // Insider trades: read each Form 4's XML (the raw file sits next to the rendered one).
        const insiders: Record<string, unknown>[] = [];
        for (const f of form4) {
          const raw = f.doc.replace(/^xsl[^/]+\//, "");
          try {
            const x = await fetch(`https://www.sec.gov/Archives/edgar/data/${cik}/${f.accn.replace(/-/g, "")}/${raw}`, { headers: { "User-Agent": SEC_UA }, signal: AbortSignal.timeout(8000) });
            if (!x.ok) continue;
            const xml = await x.text();
            const who = tag(xml, "rptOwnerName") ?? "Insider";
            const title = tag(xml, "officerTitle") ?? (/<isDirector>\s*(1|true)/i.test(xml) ? "Director" : /<isTenPercentOwner>\s*(1|true)/i.test(xml) ? "10% owner" : "");
            for (const block of xml.match(/<nonDerivativeTransaction>[\s\S]*?<\/nonDerivativeTransaction>/gi) ?? []) {
              const code = (/<transactionCode>\s*([A-Z])\s*<\/transactionCode>/i.exec(block) ?? [])[1] ?? "";
              const shares = Number(tag(block, "transactionShares")), price = Number(tag(block, "transactionPricePerShare"));
              const ad = tag(block, "transactionAcquiredDisposedCode");
              insiders.push({ date: tag(block, "transactionDate") ?? f.date, filed: f.date, who: titleCase(who), title, code, action: FORM4_CODES[code] ?? code,
                shares: Number.isFinite(shares) ? shares : null, price: Number.isFinite(price) && price > 0 ? price : null, direction: ad === "A" ? "in" : ad === "D" ? "out" : null,
                owned_after: Number(tag(block, "sharesOwnedFollowingTransaction")) || null,
                url: `https://www.sec.gov/Archives/edgar/data/${cik}/${f.accn.replace(/-/g, "")}/${f.doc}` });
            }
          } catch { /* skip this filing */ }
          await new Promise((res) => setTimeout(res, 110));
        }
        out.insiders = insiders.sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 25);
      }
    } catch { if (cached) return cached.data; }
  }
  await admin.from("mc_company_cache").upsert({ symbol, data: out, updated_at: new Date().toISOString() });
  return out;
}

// ---------- Options chain (Alpaca indicative feed; contracts list from the trading API) ----------
const chainCache = new Map<string, { at: number; body: unknown }>();
async function optionsChain(underlying: string, expiration: string | null) {
  const key = underlying + "|" + (expiration ?? "");
  const hit = chainCache.get(key);
  if (hit && Date.now() - hit.at < 60000) return hit.body;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  // Expiration dates (within ~1 year).
  const exps = new Set<string>(); let token = "";
  const until = new Date(Date.now() + 400 * DAY).toISOString().slice(0, 10);
  for (let page = 0; page < 4; page++) {
    const res = await alpaca(TRADING, `/v2/options/contracts?underlying_symbols=${encodeURIComponent(underlying)}&status=active&expiration_date_gte=${today}&expiration_date_lte=${until}&limit=10000${token ? `&page_token=${token}` : ""}`);
    for (const c of res?.option_contracts ?? []) exps.add(c.expiration_date);
    token = res?.next_page_token ?? ""; if (!token) break;
  }
  const expirations = [...exps].sort();
  // After 4 p.m. ET today's contracts have expired, so the default is the next date.
  const etNow = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", hour12: false }).format(new Date());
  const firstLive = Number(etNow) % 24 >= 16 ? expirations.find((d) => d > today) : expirations.find((d) => d >= today);
  const exp = expiration && expirations.includes(expiration) ? expiration : firstLive ?? null;
  // deno-lint-ignore no-explicit-any
  const contracts: any[] = [];
  if (exp) {
    let tk = "";
    for (let page = 0; page < 5; page++) {
      const res = await alpaca(DATA, `/v1beta1/options/snapshots/${encodeURIComponent(underlying)}?feed=indicative&expiration_date=${exp}&limit=1000${tk ? `&page_token=${tk}` : ""}`);
      for (const [sym, sn] of Object.entries((res?.snapshots ?? {}) as Record<string, Record<string, Record<string, number>>>)) {
        const p = optionParts(sym); if (!p) continue;
        const bid = num(sn.latestQuote?.bp), ask = num(sn.latestQuote?.ap);
        contracts.push({ symbol: sym, type: p.type, strike: p.strike, bid, ask, mid: bid !== null && ask ? Math.round((bid + ask) / 2 * 100) / 100 : null,
          last: num(sn.latestTrade?.p), volume: num(sn.dailyBar?.v), change: sn.prevDailyBar?.c && sn.dailyBar?.c ? sn.dailyBar.c / sn.prevDailyBar.c - 1 : null,
          iv: num((sn as Record<string, unknown>).impliedVolatility as number), delta: num(sn.greeks?.delta), theta: num(sn.greeks?.theta) });
      }
      tk = res?.next_page_token ?? ""; if (!tk) break;
    }
  }
  contracts.sort((a, b) => a.strike - b.strike);
  const body = { underlying, expirations, expiration: exp, contracts, note: "Indicative prices from Alpaca's free options feed (delayed; not the full options market)." };
  chainCache.set(key, { at: Date.now(), body });
  return body;
}

// ---------- Chart markers: earnings, dividends and splits over five years, cached 12 hours ----------
const eventsCache = new Map<string, { at: number; body: unknown }>();
async function events(symbol: string) {
  const hit = eventsCache.get(symbol);
  if (hit && Date.now() - hit.at < 12 * 3600e3) return hit.body;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const start = new Date(Date.now() - 5 * 366 * 864e5).toISOString().slice(0, 10);
  // deno-lint-ignore no-explicit-any
  const acts: any = { cash_dividends: [], forward_splits: [], reverse_splits: [], stock_dividends: [] };
  let token = "";
  for (let page = 0; page < 4; page++) {
    const res = await alpaca(DATA, `/v1/corporate-actions?symbols=${encodeURIComponent(symbol)}&types=cash_dividend,forward_split,reverse_split,stock_dividend&start=${start}&end=${today}&limit=1000${token ? "&page_token=" + token : ""}`).catch(() => null);
    const ca = res?.corporate_actions ?? {};
    for (const k of Object.keys(acts)) acts[k].push(...(ca[k] ?? []));
    token = res?.next_page_token ?? "";
    if (!token) break;
  }
  const { data: earn } = await admin.from("mc_earnings").select("report_date,time,eps_actual,eps_forecast,surprise_pct").eq("symbol", symbol).gte("report_date", start).order("report_date");
  const an = await analyst(symbol).catch(() => null);
  const seen = new Set<string>();
  const earnings = [...(earn ?? []).map((e) => ({ date: String(e.report_date), time: e.time, eps: e.eps_actual == null ? null : Number(e.eps_actual), estimate: e.eps_forecast == null ? null : Number(e.eps_forecast), surprise_pct: e.surprise_pct == null ? null : Number(e.surprise_pct) })),
    // deno-lint-ignore no-explicit-any
    ...((an?.history ?? []) as any[]).filter((x) => x.date).map((x) => ({ date: String(x.date), time: null, eps: x.eps, estimate: x.estimate, surprise_pct: x.surprise_pct }))]
    .filter((e) => !seen.has(e.date.slice(0, 7)) && seen.add(e.date.slice(0, 7))).sort((a, b) => a.date.localeCompare(b.date));
  const body = {
    symbol, earnings,
    // deno-lint-ignore no-explicit-any
    dividends: (acts.cash_dividends as any[]).filter((d) => !d.foreign).map((d) => ({ date: d.ex_date, rate: num(d.rate), special: !!d.special })).sort((a, b) => a.date.localeCompare(b.date)),
    // deno-lint-ignore no-explicit-any
    splits: [...acts.forward_splits, ...acts.reverse_splits, ...acts.stock_dividends.map((x: any) => ({ ...x, stock_dividend: true }))].map((x: any) => ({ date: x.ex_date, new_rate: num(x.new_rate) ?? (x.rate ? 1 + Number(x.rate) : null), old_rate: num(x.old_rate) ?? 1, stock_dividend: !!x.stock_dividend })).sort((a, b) => a.date.localeCompare(b.date)),
  };
  eventsCache.set(symbol, { at: Date.now(), body });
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
    if (op === "features") return json({ email: !!((Deno.env.get("BREVO_API_KEY") || Deno.env.get("RESEND_API_KEY")) && Deno.env.get("EMAIL_FROM")), finnhub: !!FINNHUB }, 200, "public, max-age=300");
    if (op === "company") {
      const symbol = (url.searchParams.get("symbol") ?? "").toUpperCase();
      if (!STOCK.test(symbol)) return json({ error: "Unknown symbol." }, 400);
      return json(await company(symbol), 200, "public, max-age=3600");
    }
    if (op === "events") {
      const symbol = (url.searchParams.get("symbol") ?? "").toUpperCase();
      if (!STOCK.test(symbol)) return json({ symbol, earnings: [], dividends: [], splits: [] });
      return json(await events(symbol), 200, "public, max-age=3600");
    }
    if (op === "options") {
      const symbol = (url.searchParams.get("symbol") ?? "").toUpperCase();
      if (!STOCK.test(symbol)) return json({ error: "Unknown symbol." }, 400);
      const exp = url.searchParams.get("expiration");
      return json(await optionsChain(symbol, exp && /^\d{4}-\d{2}-\d{2}$/.test(exp) ? exp : null), 200, "public, max-age=60");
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
