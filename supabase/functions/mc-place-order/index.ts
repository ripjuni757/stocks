// Places a market order for the signed-in player at the live Alpaca price.
// POST { portfolio_id, symbol, side: "buy"|"sell"|"short"|"cover", qty, note? }
//   stocks: whole shares, market hours; options (OCC symbols): qty in shares (100 per contract), market hours;
//   crypto (BTC/USD): fractional, any time.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const DATA = "https://data.alpaca.markets";
const TRADING = Deno.env.get("ALPACA_TRADING_URL") ?? "https://paper-api.alpaca.markets";
const FEED = Deno.env.get("ALPACA_FEED") ?? "iex";
const KEY = Deno.env.get("ALPACA_KEY_ID") ?? "";
const SECRET = Deno.env.get("ALPACA_SECRET_KEY") ?? "";
const ALLOW_CLOSED = Deno.env.get("ALLOW_TRADING_WHEN_CLOSED") === "true";
// Service key: legacy env name first, then the newer secret-keys JSON.
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
  (() => { try { return JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default ?? ""; } catch { return ""; } })();
const admin = createClient(Deno.env.get("SUPABASE_URL")!, SERVICE_KEY, {
  auth: { persistSession: false },
});

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const headers = { "APCA-API-KEY-ID": KEY, "APCA-API-SECRET-KEY": SECRET };
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: auth } = await admin.auth.getUser(token);
  const user = auth?.user;
  if (!user) return json({ error: "Sign in to trade." }, 401);

  let body: { portfolio_id?: string; symbol?: string; side?: string; qty?: number; note?: string };
  try { body = await req.json(); } catch { return json({ error: "Invalid order." }, 400); }
  const symbol = String(body.symbol ?? "").toUpperCase().trim();
  const side = String(body.side ?? "");
  const qty = Number(body.qty);
  const kind = /^[A-Z]{1,6}\d{6}[CP]\d{8}$/.test(symbol) ? "option" : /^[A-Z]{2,6}\/USD$/.test(symbol) ? "crypto" : "stock";
  if (kind === "stock" && !/^[A-Z][A-Z0-9.]{0,9}$/.test(symbol)) return json({ error: "Unknown symbol." }, 400);
  if (!["buy", "sell", "short", "cover"].includes(side)) return json({ error: "Unknown order type." }, 400);
  if (!Number.isFinite(qty) || qty <= 0) return json({ error: "Enter a quantity above 0." }, 400);
  if (kind !== "crypto" && !Number.isInteger(qty)) return json({ error: "Enter a whole number of shares." }, 400);
  if (kind === "option" && qty % 100 !== 0) return json({ error: "Options trade in whole contracts (100 shares each)." }, 400);
  const note = typeof body.note === "string" ? body.note.slice(0, 500) : null;
  if (!KEY || !SECRET) return json({ error: "Market data isn't connected yet, so orders can't be priced." }, 503);

  const { data: orderable } = await admin.rpc("mc_orderable", { p_symbol: symbol });
  if (!orderable) return json({ error: kind === "option" ? `${symbol} isn't an active option on a listed stock.` : `${symbol} isn't tradable in Tradepit.` }, 400);

  if (!ALLOW_CLOSED && kind !== "crypto") {
    const clock = await fetch(`${TRADING}/v2/clock`, { headers }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (clock && clock.is_open === false) {
      return json({ error: "The market is closed. Orders fill during regular hours, 9:30 a.m. to 4:00 p.m. ET on trading days.", next_open: clock.next_open }, 409);
    }
  }

  const snapUrl = kind === "option" ? `${DATA}/v1beta1/options/snapshots?symbols=${encodeURIComponent(symbol)}&feed=indicative`
    : kind === "crypto" ? `${DATA}/v1beta3/crypto/us/snapshots?symbols=${encodeURIComponent(symbol)}`
    : `${DATA}/v2/stocks/${encodeURIComponent(symbol)}/snapshot?feed=${FEED}`;
  const snapRes = await fetch(snapUrl, { headers });
  if (!snapRes.ok) return json({ error: `Couldn't get a live price for ${symbol}. Try again in a moment.` }, 502);
  const raw = await snapRes.json();
  const s = kind === "stock" ? raw : raw?.snapshots?.[symbol];
  if (!s) return json({ error: `No live price for ${symbol} right now.` }, 502);
  const trade = num(s?.latestTrade?.p);
  const tradeAge = s?.latestTrade?.t ? Date.now() - Date.parse(s.latestTrade.t) : Infinity;
  const bid = num(s?.latestQuote?.bp), ask = num(s?.latestQuote?.ap);
  const mid = bid && ask && ask >= bid ? (bid + ask) / 2 : null;
  // Stocks and crypto: the last trade, or the bid/ask midpoint if the trade is older than 10 minutes.
  // Options: buyers pay the ask and sellers get the bid when there is a quote, like a real market order.
  let price = trade && (tradeAge < 10 * 60e3 || !mid) ? trade : (mid ?? trade);
  if (kind === "option" && bid !== null && ask) price = side === "buy" || side === "cover" ? ask : (bid || mid);
  if (!price) return json({ error: `No live price for ${symbol} right now.` }, 502);
  const rounded = Math.round(price * 10000) / 10000;

  // Record the fill as the latest price. The previous close and day range come only from official bars (mc-cron).
  const { data: existing } = await admin.from("mc_quotes")
    .update({ price: rounded, quote_time: s?.latestTrade?.t ?? new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("symbol", symbol).select("symbol");
  if (!existing?.length) {
    await admin.from("mc_quotes").insert({ symbol, price: rounded, quote_time: s?.latestTrade?.t ?? null, watch_until: new Date(Date.now() + 15 * 60e3).toISOString() });
  }

  const { data, error } = await admin.rpc("mc_execute_trade", {
    p_user: user.id, p_portfolio: body.portfolio_id, p_symbol: symbol, p_side: side, p_qty: qty, p_price: rounded, p_note: note,
  });
  if (error) return json({ error: error.message }, 400);
  return json({ ok: true, fill: data });
});
