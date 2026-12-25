// Tradepit scheduled jobs, called by pg_cron with the x-cron-secret header (checked against the vault secret mc_cron_secret).
//   POST ?op=refresh   every minute in market hours: refreshes prices 4 times, 15 seconds apart, for the popular list,
//                      every stock held in a running contest, open orders, price alerts, and every stock someone viewed in
//                      the last 15 minutes. After each refresh it fills limit/stop orders and fires price alerts.
//                      Also updates the market clock, top movers and most active list.
//   POST ?op=state     every 30 minutes around the clock: clock, movers and one price refresh (keeps off-hours data right)
//   POST ?op=snapshot  after the close: end-of-day account values, expires day orders, freezes final standings
//   POST ?op=assets    daily: reloads the list of every tradable US stock and ETF; marks delisted ones as not tradable
//   POST ?op=actions   each morning before the open: applies splits, stock dividends, cash dividends, spin-offs, symbol
//                      changes, mergers and worthless removals to held positions
//                      (?dry=1&symbols=..&start=YYYY-MM-DD lists them without applying; &raw=1 shows Alpaca's records)
//   POST ?op=earnings  earnings calendar from Nasdaq (?days=short: yesterday to tomorrow only), then earnings notifications
//   POST ?op=crypto    every 2 minutes, around the clock: crypto prices, crypto order fills, alerts
//   POST ?op=universe  research universe: every listed stock's price (official, 15 min delayed), market cap and P/E
//   POST ?op=sectors   fills in sector, industry and headquarters from SEC company records, a few dozen at a time
//   POST ?op=stream    each minute in market hours: relays live trades for stocks people are viewing (Supabase Realtime)
// Every op ends by emailing and pushing new notifications to players who turned them on.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { buildQuotes, etDate, etMinutes, type Clock } from "./quotes.ts";
import { cryptoQuotes, kindOf, optionParts, optionQuotes, POPULAR_CRYPTO, sectorForSic, titleCase } from "./assets.ts";
import { sendPush, type Vapid } from "./push.ts";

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
const SYM = /^([A-Z][A-Z0-9.]{0,9}|[A-Z]{2,6}\/USD|[A-Z]{1,6}\d{6}[CP]\d{8})$/;
const STOCK = /^[A-Z][A-Z0-9.]{0,9}$/;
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

async function refreshOnce(symbols: string[], clock: Clock, kinds = ["stock", "option", "crypto"]) {
  const get = (path: string) => alpaca(DATA, path);
  const by = (k: string) => kinds.includes(k) ? symbols.filter((x) => kindOf(x) === k) : [];
  const settle = async <T>(p: Promise<T[]>) => { try { return await p; } catch { return [] as T[]; } };
  const [st, op, cr] = await Promise.all([
    by("stock").length ? buildQuotes(by("stock"), clock, get) : [],
    by("option").length ? settle(optionQuotes(by("option"), get)) : [],
    by("crypto").length ? settle(cryptoQuotes(by("crypto"), get)) : [],
  ]);
  const rows = [...st, ...op, ...cr];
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
  const syms = [...new Set(symbols.filter((s) => STOCK.test(s)))].slice(0, 200);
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
  const started = new Date(Date.now() - 60e3).toISOString();
  for (let i = 0; i < rows.length; i += 1000) {
    const { error } = await admin.from("mc_symbols").upsert(rows.slice(i, i + 1000));
    if (error) throw new Error(error.message);
  }
  // Anything Alpaca no longer lists as active and tradable is marked as not trading (only after a full-sized list,
  // so a partial response can't switch off the whole market).
  let delisted = 0;
  if (rows.length > 5000) {
    const { data, error } = await admin.from("mc_symbols").update({ tradable: false }).eq("tradable", true).lt("updated_at", started).select("symbol");
    if (error) throw new Error(error.message);
    delisted = data?.length ?? 0;
  }
  let crypto = 0;
  try {
    const list2 = await alpaca(TRADING, "/v2/assets?status=active&asset_class=crypto");
    // deno-lint-ignore no-explicit-any
    const crows = (Array.isArray(list2) ? list2 : []).filter((a: any) => a?.tradable && /^[A-Z]{2,6}\/USD$/.test(a?.symbol ?? ""))
      // deno-lint-ignore no-explicit-any
      .map((a: any) => ({ symbol: a.symbol, name: String(a.name || a.symbol).replace(/\s*\/\s*US Dollar$/i, "").slice(0, 200), exchange: "CRYPTO", tradable: true, updated_at: new Date().toISOString() }));
    if (crows.length) { const { error } = await admin.from("mc_symbols").upsert(crows); if (!error) crypto = crows.length; }
  } catch { /* crypto list is optional */ }
  return { listed: rows.length, delisted, crypto, sec: await secTickers() };
}

// SEC ticker -> CIK map, for market cap and P/E from company filings.
const SEC_UA = Deno.env.get("SEC_USER_AGENT") ?? "Tradepit stock game admin@tradepit.invalid";
async function secTickers() {
  try {
    const r = await fetch("https://www.sec.gov/files/company_tickers.json", { headers: { "User-Agent": SEC_UA }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) return `SEC ${r.status}`;
    const data = await r.json();
    // deno-lint-ignore no-explicit-any
    const rows = Object.values(data ?? {}).map((x: any) => ({ ticker: String(x.ticker ?? "").toUpperCase().replace(/-/g, "."), cik: Number(x.cik_str), title: String(x.title ?? "").slice(0, 200) }))
      .filter((x) => SYM.test(x.ticker) && Number.isInteger(x.cik));
    const seen = new Set<string>(); const uniq = rows.filter((x) => !seen.has(x.ticker) && seen.add(x.ticker));
    for (let i = 0; i < uniq.length; i += 1000) {
      const { error } = await admin.from("mc_sec_ciks").upsert(uniq.slice(i, i + 1000));
      if (error) return error.message;
    }
    return uniq.length;
  } catch (e) { return e instanceof Error ? e.message : String(e); }
}

// ---------- Earnings calendar (Nasdaq's public calendar) ----------
const NASDAQ_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
  "Accept": "application/json, text/plain, */*", "Origin": "https://www.nasdaq.com", "Referer": "https://www.nasdaq.com/",
};
const money = (v: unknown) => {
  const s = String(v ?? "").trim(); if (!s || /n\/a/i.test(s)) return null;
  const neg = /^\(.*\)$/.test(s) || s.startsWith("-") || s.startsWith("$-");
  const n = Number(s.replace(/[^0-9.]/g, "")); return Number.isFinite(n) && s.replace(/[^0-9]/g, "") !== "" ? (neg ? -n : n) : null;
};
const mdy = (v: unknown) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(v ?? "")); return m ? `${m[3]}-${m[1]}-${m[2]}` : null; };
async function earningsDay(date: string) {
  const r = await fetch(`https://api.nasdaq.com/api/calendar/earnings?date=${date}`, { headers: NASDAQ_HEADERS, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`Nasdaq ${r.status}`);
  const body = await r.json();
  const rows = Array.isArray(body?.data?.rows) ? body.data.rows : [];
  const out = [];
  for (const x of rows) {
    const symbol = String(x?.symbol ?? "").trim().toUpperCase().replace(/\//g, ".");
    if (!SYM.test(symbol)) continue;
    const t = String(x?.time ?? "");
    out.push({
      symbol, report_date: date, time: t.includes("pre-market") ? "bmo" : t.includes("after-hours") ? "amc" : "unknown",
      name: String(x?.name ?? "").slice(0, 120), fiscal_quarter: String(x?.fiscalQuarterEnding ?? "").slice(0, 20),
      eps_forecast: money(x?.epsForecast), num_ests: Number.isFinite(Number(x?.noOfEsts)) ? Number(x.noOfEsts) : null,
      eps_actual: money(x?.eps), surprise_pct: money(x?.surprise),
      last_year_date: mdy(x?.lastYearRptDt), last_year_eps: money(x?.lastYearEPS),
      market_cap: money(x?.marketCap), updated_at: new Date().toISOString(),
    });
  }
  return out;
}
// Finnhub key: any secret whose name mentions Finnhub (FINNHUB_API_KEY, FINNHUB_KEY, Finnihub_api_key, ...).
const FINNHUB = (() => {
  const env = Deno.env.toObject();
  const names = Object.keys(env).filter((k) => /fin+i?hub/i.test(k)).sort((a, b) => (b.toUpperCase() === "FINNHUB_API_KEY" ? 1 : 0) - (a.toUpperCase() === "FINNHUB_API_KEY" ? 1 : 0));
  return (names.map((k) => (env[k] ?? "").trim()).find(Boolean) ?? "");
})();
async function finnhub(path: string) {
  const r = await fetch(`https://finnhub.io/api/v1${path}${path.includes("?") ? "&" : "?"}token=${encodeURIComponent(FINNHUB)}`, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`Finnhub ${r.status}`);
  return r.json();
}
// Earnings calendar from Finnhub (free key): dates, before-open/after-close, EPS and revenue estimates and actuals.
async function earningsFinnhub(short: boolean) {
  const base = Date.now();
  const [from, to] = short ? [-1, 1] : [-7, 75];
  const caps = new Map<string, number>();
  let saved = 0; const failed: string[] = [];
  for (let start = from; start <= to; start += 7) {
    const a = etDate(new Date(base + start * 864e5)), b = etDate(new Date(base + Math.min(start + 6, to) * 864e5));
    try {
      const res = await finnhub(`/calendar/earnings?from=${a}&to=${b}`);
      // deno-lint-ignore no-explicit-any
      const list = (res?.earningsCalendar ?? []).filter((x: any) => STOCK.test(String(x?.symbol ?? "")) && x?.date);
      const syms = [...new Set(list.map((x: { symbol: string }) => x.symbol))] as string[];
      for (let i = 0; i < syms.length; i += 500) {
        const { data } = await admin.from("mc_universe").select("symbol,name,market_cap").in("symbol", syms.slice(i, i + 500));
        for (const u of data ?? []) caps.set(u.symbol, Number(u.market_cap) || 0);
      }
      // deno-lint-ignore no-explicit-any
      const rows = list.map((x: any) => ({
        symbol: x.symbol, report_date: x.date, time: x.hour === "bmo" ? "bmo" : x.hour === "amc" ? "amc" : "unknown",
        fiscal_quarter: x.quarter && x.year ? `Q${x.quarter} ${x.year}` : "", eps_forecast: num(x.epsEstimate), eps_actual: num(x.epsActual),
        surprise_pct: num(x.epsActual) !== null && num(x.epsEstimate) ? Math.round((x.epsActual / x.epsEstimate - 1) * 10000) / 100 * Math.sign(x.epsEstimate) : null,
        market_cap: caps.get(x.symbol) || null, updated_at: new Date().toISOString(),
      }));
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await admin.from("mc_earnings").upsert(rows.slice(i, i + 500));
        if (error) throw new Error(error.message);
      }
      saved += rows.length;
    } catch (e) { failed.push(`${a}: ${e instanceof Error ? e.message : e}`); }
  }
  const notified = await rpcNum("mc_notify_earnings");
  return { source: "finnhub", saved, failed: failed.slice(0, 5), notified };
}
async function earnings(short: boolean) {
  if (FINNHUB) return earningsFinnhub(short);
  const days: string[] = [];
  const base = Date.now();
  const [from, to] = short ? [-1, 1] : [-7, 75];
  for (let i = from; i <= to; i++) {
    const d = new Date(base + i * 864e5);
    const wd = d.toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "short" });
    if (wd !== "Sat" && wd !== "Sun") days.push(etDate(d));
  }
  let saved = 0; const failed: string[] = [];
  for (let i = 0; i < days.length; i += 4) {
    await Promise.all(days.slice(i, i + 4).map(async (day) => {
      try {
        const rows = await earningsDay(day);
        // A company that moved its date drops off this day.
        await admin.from("mc_earnings").delete().eq("report_date", day).not("symbol", "in", `(${rows.map((r) => `"${r.symbol}"`).join(",") || '""'})`);
        for (let j = 0; j < rows.length; j += 500) {
          const { error } = await admin.from("mc_earnings").upsert(rows.slice(j, j + 500));
          if (error) throw new Error(error.message);
        }
        saved += rows.length;
      } catch (e) { failed.push(`${day}: ${e instanceof Error ? e.message : e}`); }
    }));
  }
  await admin.from("mc_earnings").delete().lt("report_date", etDate(new Date(base - 400 * 864e5)));
  const notified = await rpcNum("mc_notify_earnings");
  return { days: days.length, saved, failed: failed.slice(0, 5), notified };
}

// ---------- Email alerts ----------
// Sends new notifications to players who turned on email alerts, one email per player per run.
// Brevo (BREVO_API_KEY) or Resend (RESEND_API_KEY), from EMAIL_FROM ("Name <address>").
const BREVO = Deno.env.get("BREVO_API_KEY") ?? "", RESEND = Deno.env.get("RESEND_API_KEY") ?? "";
const EMAIL_FROM = Deno.env.get("EMAIL_FROM") ?? "";
const SITE = Deno.env.get("SITE_URL") ?? "https://ripjuni757.github.io/stocks/";
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
async function sendEmails() {
  if (!(BREVO || RESEND) || !EMAIL_FROM) return { sent: 0, reason: "email not configured" };
  const { data, error } = await admin.rpc("mc_pending_emails");
  if (error) throw new Error(error.message);
  // deno-lint-ignore no-explicit-any
  const rows = (data ?? []) as any[];
  const byUser = new Map<string, typeof rows>();
  for (const r of rows) (byUser.get(r.user_id) ?? byUser.set(r.user_id, []).get(r.user_id)!).push(r);
  const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(EMAIL_FROM); const fromName = m?.[1] || "Tradepit", fromEmail = m?.[2] || EMAIL_FROM.trim();
  const done: number[] = []; let sent = 0; const errors: string[] = [];
  for (const items of byUser.values()) {
    const to = items[0].email, name = items[0].display_name || "";
    const subject = items.length === 1 ? items[0].title : `${items[0].title} (+${items.length - 1} more)`;
    const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;color:#0B111C">
      <p style="font-weight:700;font-size:18px;margin:0 0 12px">trade<span style="color:#B8892B">pit</span></p>
      ${items.map((n) => `<div style="border-left:3px solid #D4A73F;padding:6px 0 6px 12px;margin:0 0 12px"><div style="font-weight:600">${esc(n.title)}</div>${n.body ? `<div style="color:#475569;font-size:14px">${esc(n.body)}</div>` : ""}</div>`).join("")}
      <p><a href="${SITE}" style="color:#B8892B">Open Tradepit</a></p>
      <p style="color:#64748B;font-size:12px">You're getting this because email alerts are on. Turn them off in Tradepit: account menu, Email alerts.</p></div>`;
    const text = items.map((n) => `${n.title}\n${n.body ?? ""}`).join("\n\n") + `\n\nOpen Tradepit: ${SITE}\nTurn off email alerts in Tradepit: account menu, Email alerts.`;
    try {
      const r = BREVO
        ? await fetch("https://api.brevo.com/v3/smtp/email", { method: "POST", headers: { "api-key": BREVO, "Content-Type": "application/json", "Accept": "application/json" },
            body: JSON.stringify({ sender: { name: fromName, email: fromEmail }, to: [{ email: to, name }], subject, htmlContent: html, textContent: text }), signal: AbortSignal.timeout(15000) })
        : await fetch("https://api.resend.com/emails", { method: "POST", headers: { "Authorization": `Bearer ${RESEND}`, "Content-Type": "application/json" },
            body: JSON.stringify({ from: `${fromName} <${fromEmail}>`, to: [to], subject, html, text }), signal: AbortSignal.timeout(15000) });
      if (!r.ok) { errors.push(`${r.status} ${(await r.text()).slice(0, 120)}`); continue; }
      done.push(...items.map((n) => Number(n.id))); sent++;
    } catch (e) { errors.push(e instanceof Error ? e.message : String(e)); }
  }
  if (done.length || rows.length === 0) await admin.rpc("mc_mark_emailed", { p_ids: done });
  return { sent, errors: errors.slice(0, 3) };
}

// ---------- Push notifications (installed app / browser) ----------
const VAPID_PUBLIC = "BGw_6HhrhTFKgvYHPZe418gJwpPmnCsxeTJlEdWj2nLGAaDDPGUcOehVYNdWnK4K4v7szmJRVxs4zap07U3nSKE";
let vapid: Vapid | null = null;
async function pushAll() {
  const { data, error } = await admin.rpc("mc_pending_push");
  if (error) throw new Error(error.message);
  // deno-lint-ignore no-explicit-any
  const rows = (data ?? []) as any[];
  if (!rows.length) return { sent: 0 };
  if (!vapid) {
    const { data: key } = await admin.rpc("mc_vapid");
    if (!key) return { sent: 0, reason: "no push key" };
    vapid = { jwk: JSON.parse(key), publicKey: VAPID_PUBLIC, subject: "mailto:admin@tradepit.invalid" };
  }
  const done = new Set<number>(), dead = new Set<number>(); let sent = 0;
  for (let i = 0; i < rows.length; i += 10) {
    await Promise.all(rows.slice(i, i + 10).map(async (r) => {
      try {
        const st = await sendPush(r, { title: r.title, body: r.body ?? "", symbol: r.symbol, kind: r.kind, url: SITE }, vapid!);
        if (st === 404 || st === 410) dead.add(Number(r.sub_id)); else if (st < 300) sent++;
      } catch { /* try again next run */ return; }
      done.add(Number(r.id));
    }));
  }
  await admin.rpc("mc_mark_pushed", { p_ids: [...done], p_dead: [...dead] });
  return { sent, gone: dead.size };
}
const mail = async () => {
  const email = await sendEmails().catch((e) => ({ sent: 0, error: e instanceof Error ? e.message : String(e) }));
  const push = await pushAll().catch((e) => ({ sent: 0, error: e instanceof Error ? e.message : String(e) }));
  return { ...email, push };
};

async function rpcNum(fn: string) {
  const { data, error } = await admin.rpc(fn);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return typeof data === "number" ? data : 0;
}

// ---------- Corporate actions ----------
// Alpaca's corporate-actions feed, for every symbol held (or with an open order) in a contest that is still running.
// Each action is applied once, on its effective date, by mc_apply_corporate_action (which records it by id).
type Action = { id: string; kind: string; symbol: string; date: string; data: Record<string, unknown> };
const TYPES = "forward_split,reverse_split,cash_dividend,stock_dividend,spin_off,name_change,cash_merger,stock_merger,stock_and_cash_merger,worthless_removal";

// Last official close before a date (split-adjusted), for paying cash for fractional shares.
async function closeBefore(symbol: string, date: string) {
  const start = etDate(new Date(Date.parse(date + "T12:00:00Z") - 12 * 864e5));
  const end = new Date(Math.min(Date.now() - 16 * 60e3, Date.parse(date + "T23:59:00Z"))).toISOString();
  try {
    const res = await alpaca(DATA, `/v2/stocks/bars?symbols=${encodeURIComponent(symbol)}&timeframe=1Day&start=${start}&end=${end}&adjustment=split&feed=sip&limit=50`);
    // deno-lint-ignore no-explicit-any
    const bars = ((res?.bars ?? {})[symbol] ?? []).filter((b: any) => etDate(new Date(b.t)) < date);
    return num(bars[bars.length - 1]?.c) ?? 0;
  } catch { return 0; }
}

async function fetchActions(symbols: string[], start: string, end: string) {
  // deno-lint-ignore no-explicit-any
  const out: Record<string, any[]> = {};
  for (let i = 0; i < symbols.length; i += 100) {
    let token = "";
    for (let page = 0; page < 10; page++) {
      const qs = `symbols=${encodeURIComponent(symbols.slice(i, i + 100).join(","))}&types=${TYPES}&start=${start}&end=${end}&limit=1000&sort=asc${token ? `&page_token=${token}` : ""}`;
      const res = await alpaca(DATA, `/v1/corporate-actions?${qs}`);
      for (const [k, v] of Object.entries(res?.corporate_actions ?? {})) if (Array.isArray(v)) (out[k] ??= []).push(...v);
      token = res?.next_page_token ?? "";
      if (!token) break;
    }
  }
  return out;
}

async function corporateActions(dry: boolean, symbolsParam: string | null, startParam: string | null, rawOut = false) {
  const today = etDate(new Date());
  let symbols: string[];
  if (symbolsParam) symbols = symbolsParam.toUpperCase().split(",").map((s) => s.trim()).filter((s) => SYM.test(s)).slice(0, 100);
  else {
    const { data, error } = await admin.rpc("mc_action_symbols");
    if (error) throw new Error(error.message);
    symbols = ((data ?? []) as string[]).filter((s) => STOCK.test(s));
  }
  if (!symbols.length) return { symbols: 0, actions: [] };
  const start = startParam && /^\d{4}-\d{2}-\d{2}$/.test(startParam) ? startParam : etDate(new Date(Date.now() - 10 * 864e5));
  const raw = await fetchActions(symbols, start, today);
  if (dry && rawOut) return { symbols: symbols.length, raw };
  const held = new Set(symbols);
  const list: Action[] = [];
  const id = (k: string, x: Record<string, unknown>, sym: string, date: string) => `${k}:${x.id ?? `${sym}:${date}`}`;
  // deno-lint-ignore no-explicit-any
  for (const x of [...(raw.forward_splits ?? []), ...(raw.reverse_splits ?? [])] as any[]) {
    const nr = num(x.new_rate), or = num(x.old_rate);
    if (!x.symbol || !x.ex_date || !nr || !or) continue;
    list.push({ id: id("split", x, x.symbol, x.ex_date), kind: "split", symbol: x.symbol, date: x.ex_date, data: { ratio: nr / or, new_rate: String(nr), old_rate: String(or) } });
  }
  // deno-lint-ignore no-explicit-any
  for (const x of (raw.cash_dividends ?? []) as any[]) {
    const rate = num(x.rate);
    if (!x.symbol || !x.ex_date || rate === null || x.foreign) continue;
    list.push({ id: id("dividend", x, x.symbol, x.ex_date), kind: "dividend", symbol: x.symbol, date: x.ex_date, data: { rate } });
  }
  // deno-lint-ignore no-explicit-any
  for (const x of (raw.name_changes ?? []) as any[]) {
    if (!x.old_symbol || !x.new_symbol || !x.process_date || x.old_symbol === x.new_symbol) continue;
    list.push({ id: id("rename", x, x.old_symbol, x.process_date), kind: "rename", symbol: x.old_symbol, date: x.process_date, data: { new_symbol: x.new_symbol } });
  }
  // deno-lint-ignore no-explicit-any
  for (const x of (raw.cash_mergers ?? []) as any[]) {
    const rate = num(x.rate), date = x.effective_date ?? x.process_date;
    if (!x.acquiree_symbol || !date || rate === null) continue;
    list.push({ id: id("cash_merger", x, x.acquiree_symbol, date), kind: "cash_merger", symbol: x.acquiree_symbol, date, data: { rate } });
  }
  // deno-lint-ignore no-explicit-any
  for (const x of (raw.stock_mergers ?? []) as any[]) {
    const ar = num(x.acquirer_rate), qr = num(x.acquiree_rate), date = x.effective_date ?? x.process_date;
    if (!x.acquiree_symbol || !x.acquirer_symbol || !date || !ar || !qr) continue;
    list.push({ id: id("stock_merger", x, x.acquiree_symbol, date), kind: "stock_merger", symbol: x.acquiree_symbol, date, data: { new_symbol: x.acquirer_symbol, ratio: ar / qr } });
  }
  // deno-lint-ignore no-explicit-any
  for (const x of (raw.stock_dividends ?? []) as any[]) {
    const rate = num(x.rate);
    if (!x.symbol || !x.ex_date || !rate || rate <= 0) continue;
    list.push({ id: id("stock_dividend", x, x.symbol, x.ex_date), kind: "stock_dividend", symbol: x.symbol, date: x.ex_date, data: { rate } });
  }
  // deno-lint-ignore no-explicit-any
  for (const x of (raw.spin_offs ?? []) as any[]) {
    const nr = num(x.new_rate), sr = num(x.source_rate);
    if (!x.source_symbol || !x.new_symbol || !x.ex_date || !nr || !sr) continue;
    list.push({ id: id("spin_off", x, x.source_symbol, x.ex_date), kind: "spin_off", symbol: x.source_symbol, date: x.ex_date, data: { new_symbol: x.new_symbol, ratio: nr / sr } });
  }
  // deno-lint-ignore no-explicit-any
  for (const x of (raw.stock_and_cash_mergers ?? []) as any[]) {
    const ar = num(x.acquirer_rate), qr = num(x.acquiree_rate), cash = num(x.cash_rate) ?? 0, date = x.effective_date ?? x.process_date;
    if (!x.acquiree_symbol || !x.acquirer_symbol || !date || !ar || !qr) continue;
    list.push({ id: id("stock_merger", x, x.acquiree_symbol, date), kind: "stock_merger", symbol: x.acquiree_symbol, date, data: { new_symbol: x.acquirer_symbol, ratio: ar / qr, cash: cash / qr } });
  }
  // deno-lint-ignore no-explicit-any
  for (const x of (raw.worthless_removals ?? []) as any[]) {
    if (!x.symbol || !x.process_date) continue;
    list.push({ id: id("worthless", x, x.symbol, x.process_date), kind: "worthless", symbol: x.symbol, date: x.process_date, data: {} });
  }
  // Due today or earlier, for symbols we track; oldest first, so a rename happens before a later split of the new symbol.
  const due = list.filter((a) => held.has(a.symbol) && a.date <= today).sort((a, b) => a.date.localeCompare(b.date));
  if (dry) return { symbols: symbols.length, found: list.length, actions: due };
  const { data: done } = await admin.from("mc_corporate_actions").select("id").in("id", due.map((a) => a.id));
  const doneIds = new Set((done ?? []).map((d) => d.id));
  const applied = [];
  for (const a of due) {
    if (doneIds.has(a.id)) continue;
    if (a.kind === "split") a.data.price = await closeBefore(a.symbol, a.date);
    if (a.kind === "stock_merger") a.data.price = await closeBefore(String(a.data.new_symbol), a.date);
    if (a.kind === "stock_dividend") a.data.price = await closeBefore(a.symbol, a.date);
    if (a.kind === "spin_off") {
      a.data.price_src = await closeBefore(a.symbol, a.date);
      const tomorrow = etDate(new Date(Date.parse(a.date + "T12:00:00Z") + 864e5));
      a.data.price_new = await closeBefore(String(a.data.new_symbol), tomorrow);
    }
    const { data, error } = await admin.rpc("mc_apply_corporate_action", { p_id: a.id, p_kind: a.kind, p_symbol: a.symbol, p_date: a.date, p_data: a.data });
    applied.push({ ...a, positions: error ? null : data, error: error?.message });
  }
  return { symbols: symbols.length, found: list.length, applied };
}

// ---------- Crypto, around the clock ----------
async function cryptoRefresh() {
  const { data } = await admin.rpc("mc_held_symbols");
  const syms = [...new Set([...POPULAR_CRYPTO, ...((data ?? []) as string[]).filter((x) => kindOf(x) === "crypto")])];
  const saved = await refreshOnce(syms, null, ["crypto"]);
  const filled = await admin.rpc("mc_fill_orders", { p_crypto_only: true }).then((r) => r.data ?? 0);
  const alerts = await rpcNum("mc_check_alerts");
  return { saved, filled, alerts };
}

// ---------- Research universe ----------
const SEC_HEADERS = { "User-Agent": SEC_UA, "Accept": "application/json" };
async function secFrame(path: string) {
  const r = await fetch(`https://data.sec.gov/api/xbrl/frames/${path}.json`, { headers: SEC_HEADERS, signal: AbortSignal.timeout(30000) });
  if (!r.ok) return [] as { cik: number; val: number; end: string }[];
  return ((await r.json())?.data ?? []) as { cik: number; val: number; end: string }[];
}
const ETF_NAME = /\b(ETF|ETN|Fund|Trust|iShares|SPDR|Invesco|Vanguard|ProShares|Direxion|Index|Portfolio)\b/i;
async function universe() {
  const t0 = Date.now();
  // Listed stocks and funds.
  const all: { symbol: string; name: string; exchange: string }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from("mc_symbols").select("symbol,name,exchange").eq("tradable", true).neq("exchange", "CRYPTO").range(from, from + 999);
    if (error) throw new Error(error.message);
    all.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  const ciks = new Map<string, number>();
  for (let from = 0; ; from += 1000) {
    const { data } = await admin.from("mc_sec_ciks").select("ticker,cik").range(from, from + 999);
    for (const r of data ?? []) ciks.set(r.ticker, r.cik);
    if (!data || data.length < 1000) break;
  }
  // Fundamentals from SEC "frames" (every filer at once), refreshed weekly.
  const { data: fresh } = await admin.from("mc_universe").select("fundamentals_at").not("fundamentals_at", "is", null).order("fundamentals_at", { ascending: false }).limit(1);
  const needFund = !fresh?.length || Date.now() - Date.parse(fresh[0].fundamentals_at) > 7 * 864e5;
  const fund = new Map<number, { shares?: number; eps?: number; rev?: number; ni?: number }>();
  if (needFund) {
    const now = new Date(); const y = now.getUTCFullYear(); const q = Math.floor(now.getUTCMonth() / 3) + 1;
    const quarters: string[] = []; let yy = y, qq = q - 1;
    for (let i = 0; i < 3; i++) { if (qq < 1) { qq = 4; yy--; } quarters.push(`CY${yy}Q${qq}I`); qq--; }
    const put = (cik: number, k: "shares" | "eps" | "rev" | "ni", v: number) => { const f = fund.get(cik) ?? {}; if (f[k] === undefined) { f[k] = v; fund.set(cik, f); } };
    for (const fr of quarters) for (const d of await secFrame(`dei/EntityCommonStockSharesOutstanding/shares/${fr}`)) put(d.cik, "shares", d.val);
    for (const yr of [y - 1, y - 2]) {
      for (const d of await secFrame(`us-gaap/EarningsPerShareDiluted/USD-per-shares/CY${yr}`)) put(d.cik, "eps", d.val);
      for (const d of await secFrame(`us-gaap/NetIncomeLoss/USD/CY${yr}`)) put(d.cik, "ni", d.val);
      for (const tag of ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax"]) for (const d of await secFrame(`us-gaap/${tag}/USD/CY${yr}`)) put(d.cik, "rev", d.val);
    }
  }
  // Official daily bars (consolidated, 15 minutes delayed) for price, change and volume.
  const px = new Map<string, { price: number; prev: number | null; vol: number }>();
  const syms = all.map((a) => a.symbol).filter((x) => STOCK.test(x));
  const start = etDate(new Date(Date.now() - 8 * 864e5)), end = new Date(Date.now() - 16 * 60e3).toISOString();
  const chunks: string[][] = []; for (let i = 0; i < syms.length; i += 200) chunks.push(syms.slice(i, i + 200));
  for (let i = 0; i < chunks.length; i += 3) {
    await Promise.all(chunks.slice(i, i + 3).map(async (c) => {
      let token = "";
      for (let page = 0; page < 10; page++) {
        try {
          const res = await alpaca(DATA, `/v2/stocks/bars?symbols=${encodeURIComponent(c.join(","))}&timeframe=1Day&start=${start}&end=${end}&feed=sip&adjustment=split&limit=10000${token ? `&page_token=${token}` : ""}`);
          for (const [sym, bars] of Object.entries((res?.bars ?? {}) as Record<string, { c: number; v: number }[]>)) {
            const b = bars[bars.length - 1], p = bars[bars.length - 2];
            const cur = px.get(sym);
            if (b && (!cur || true)) px.set(sym, { price: b.c, prev: p?.c ?? cur?.prev ?? null, vol: b.v });
          }
          token = res?.next_page_token ?? "";
          if (!token) break;
        } catch { break; }
      }
    }));
    if (Date.now() - t0 > 110000) break;
  }
  const nowIso = new Date().toISOString();
  const rows = all.filter((a) => STOCK.test(a.symbol)).map((a) => {
    const cik = ciks.get(a.symbol) ?? null; const p = px.get(a.symbol); const f = cik ? fund.get(cik) : undefined;
    const etf = !cik || (a.exchange === "ARCA" && ETF_NAME.test(a.name)) || /\bETF\b/i.test(a.name);
    const row: Record<string, unknown> = { symbol: a.symbol, name: a.name, exchange: a.exchange, kind: etf ? "etf" : "stock", cik };
    if (p) Object.assign(row, { price: p.price, prev_close: p.prev, change_pct: p.prev ? Math.round((p.price / p.prev - 1) * 1e6) / 1e6 : null, volume: p.vol, price_at: nowIso });
    if (needFund && f) Object.assign(row, { shares_out: f.shares ?? null, eps_ttm: f.eps ?? null, revenue_ttm: f.rev ?? null, net_income_ttm: f.ni ?? null, fundamentals_at: nowIso });
    if (etf && !cik) row.sector = "Funds (ETFs)";
    return row;
  });
  for (let i = 0; i < rows.length; i += 1000) {
    const { error } = await admin.from("mc_universe").upsert(rows.slice(i, i + 1000));
    if (error) throw new Error(error.message);
  }
  // Market cap and P/E from the stored shares and EPS (one pass in SQL).
  await admin.rpc("mc_universe_recalc").then(() => null, () => null);
  return { symbols: rows.length, priced: px.size, fundamentals: needFund ? fund.size : "cached", ms: Date.now() - t0 };
}

// Sector, industry and headquarters from SEC company records (biggest companies first).
async function sectors(batch = 40) {
  const { data } = await admin.from("mc_universe").select("symbol,cik").not("cik", "is", null).is("profile_at", null)
    .order("market_cap", { ascending: false, nullsFirst: false }).limit(batch);
  let done = 0;
  for (const r of data ?? []) {
    try {
      const res = await fetch(`https://data.sec.gov/submissions/CIK${String(r.cik).padStart(10, "0")}.json`, { headers: SEC_HEADERS, signal: AbortSignal.timeout(15000) });
      if (!res.ok) { if (res.status === 404) await admin.from("mc_universe").update({ profile_at: new Date().toISOString() }).eq("symbol", r.symbol); continue; }
      const j = await res.json();
      const sic = Number(j?.sic) || null;
      await admin.from("mc_universe").update({
        sic, sector: sectorForSic(sic) ?? (j?.entityType === "other" ? "Funds (ETFs)" : null), industry: j?.sicDescription ? titleCase(String(j.sicDescription)).slice(0, 120) : null,
        city: j?.addresses?.business?.city ? titleCase(String(j.addresses.business.city)).slice(0, 60) : null, state: j?.addresses?.business?.stateOrCountry ?? null,
        website: /^https?:\/\//.test(String(j?.website ?? "")) ? String(j.website).slice(0, 200) : null, profile_at: new Date().toISOString(),
      }).eq("symbol", r.symbol);
      done++;
    } catch { /* retry next run */ }
    await sleep(120); // stay well under SEC's 10 requests a second
  }
  return { done };
}

// ---------- Live trades relay (Supabase Realtime broadcast) ----------
// Alpaca's IEX trade stream for the stocks people are looking at right now, batched once a second to the
// public "ticks" channel. Runs ~50 seconds per minute while the market is open.
async function stream() {
  const { data: st } = await admin.from("mc_market_state").select("clock").eq("id", 1).maybeSingle();
  if (!st?.clock?.is_open) return { skipped: "market closed" };
  const { data: watched } = await admin.from("mc_quotes").select("symbol").gt("watch_until", new Date(Date.now() + 12 * 60e3).toISOString()).limit(60);
  const syms = [...new Set(["SPY", "QQQ", "DIA", "IWM", ...(watched ?? []).map((w) => w.symbol).filter((x) => STOCK.test(x))])].slice(0, 30);
  const url = Deno.env.get("SUPABASE_URL")!;
  const latest = new Map<string, { p: number; t: string; v: number }>();
  let sentBatches = 0, trades = 0, err = "";
  await new Promise<void>((resolve) => {
    const ws = new WebSocket("wss://stream.data.alpaca.markets/v2/iex");
    const stop = () => { try { ws.close(); } catch { /* closed */ } clearInterval(tick); resolve(); };
    const timer = setTimeout(stop, 50000);
    const tick = setInterval(async () => {
      if (!latest.size) return;
      const payload = [...latest.entries()].map(([s, x]) => ({ s, p: x.p, t: x.t, v: x.v })); latest.clear();
      try {
        await fetch(`${url}/realtime/v1/api/broadcast`, { method: "POST", headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
          body: JSON.stringify({ messages: [{ topic: "ticks", event: "t", payload: { ticks: payload } }] }), signal: AbortSignal.timeout(4000) });
        sentBatches++;
      } catch { /* next second */ }
    }, 1000);
    ws.onmessage = (ev) => {
      // deno-lint-ignore no-explicit-any
      let msgs: any[]; try { msgs = JSON.parse(String(ev.data)); } catch { return; }
      for (const m of msgs) {
        if (m.T === "success" && m.msg === "connected") ws.send(JSON.stringify({ action: "auth", key: KEY, secret: SECRET }));
        else if (m.T === "success" && m.msg === "authenticated") ws.send(JSON.stringify({ action: "subscribe", trades: syms }));
        else if (m.T === "t" && typeof m.p === "number") { trades++; const cur = latest.get(m.S); latest.set(m.S, { p: m.p, t: m.t, v: (cur?.v ?? 0) + (m.s ?? 0) }); }
        else if (m.T === "error") { err = `${m.code}: ${m.msg}`; clearTimeout(timer); stop(); }
      }
    };
    ws.onerror = () => { err = err || "socket error"; clearTimeout(timer); stop(); };
    ws.onclose = () => { clearTimeout(timer); stop(); };
  });
  return { symbols: syms.length, trades, batches: sentBatches, error: err || undefined };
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
      let filled = 0, alerts = 0;
      for (let r = 0; r < rounds; r++) {
        if (r) await sleep(15000);
        saved += await refreshOnce(await symbolsToRefresh(), clock);
        if (clock?.is_open) filled += await rpcNum("mc_fill_orders");
        alerts += await rpcNum("mc_check_alerts");
      }
      return json({ rounds, saved, filled, alerts, email: await mail() });
    }
    if (op === "state") { const clock = await marketState(); return json({ saved: await refreshOnce(await symbolsToRefresh(), clock), email: await mail() }); }
    if (op === "assets") return json(await assets());
    if (op === "actions") {
      const u = new URL(req.url);
      const out = await corporateActions(u.searchParams.get("dry") === "1", u.searchParams.get("symbols"), u.searchParams.get("start"), u.searchParams.get("raw") === "1");
      return json({ ...out, email: await mail() });
    }
    if (op === "earnings") {
      const out = await earnings(new URL(req.url).searchParams.get("days") === "short");
      return json({ ...out, email: await mail() });
    }
    if (op === "email") return json(await mail());
    if (op === "crypto") { const out = await cryptoRefresh(); return json({ ...out, notify: await mail() }); }
    if (op === "universe") return json(await universe());
    if (op === "sectors") return json(await sectors(Number(new URL(req.url).searchParams.get("n")) || 40));
    if (op === "stream") {
      // Respond right away and keep streaming in the background.
      // deno-lint-ignore no-explicit-any
      const rt = (globalThis as any).EdgeRuntime;
      if (rt?.waitUntil) { rt.waitUntil(stream().catch(() => null)); return json({ started: true }); }
      return json(await stream());
    }
    if (op === "snapshot") {
      await refreshOnce(await symbolsToRefresh(), await marketState());
      const snapshots = await rpcNum("mc_snapshot_equity");
      // Only after the close: day orders expire and finished contests are frozen.
      const after = etMinutes(new Date()) >= 16 * 60 + 5 || etMinutes(new Date()) < 9 * 60;
      const expired = after ? await rpcNum("mc_expire_orders") : 0;
      // Options that expire today settle at the underlying's official close.
      let options = 0;
      if (after) {
        const { data: unders } = await admin.rpc("mc_expiring_underlyings");
        if ((unders ?? []).length) {
          const { data: qs } = await admin.from("mc_quotes").select("symbol,price").in("symbol", unders as string[]);
          const prices = Object.fromEntries((qs ?? []).map((q) => [q.symbol, Number(q.price)]));
          options = await admin.rpc("mc_settle_options", { p_prices: prices }).then((r) => r.data ?? 0);
        }
      }
      const finalized = after ? await rpcNum("mc_finalize_contests") : 0;
      // Weekly challenge after Friday's close.
      let weekly: number | string = 0;
      const wd = new Date().toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "short" });
      if (after && wd === "Fri") {
        try {
          const monday = etDate(new Date(Date.now() - 4 * 864e5));
          const res = await alpaca(DATA, `/v2/stocks/SPY/bars?timeframe=1Day&start=${etDate(new Date(Date.now() - 12 * 864e5))}&end=${new Date(Date.now() - 16 * 60e3).toISOString()}&feed=sip&adjustment=split&limit=20`);
          const bars = (res?.bars ?? []) as { t: string; c: number }[];
          const before = [...bars].reverse().find((b) => etDate(new Date(b.t)) < monday);
          const { data: spy } = await admin.from("mc_quotes").select("price").eq("symbol", "SPY").maybeSingle();
          const spyWeek = before && spy?.price ? Number(spy.price) / before.c - 1 : null;
          weekly = await admin.rpc("mc_weekly_challenge", { p_spy_week: spyWeek }).then((r) => r.data ?? 0);
        } catch (e) { weekly = e instanceof Error ? e.message : String(e); }
      }
      return json({ snapshots, expired, options, finalized, weekly, email: await mail() });
    }
    return json({ error: "Unknown op." }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
