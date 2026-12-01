// Builds accurate quotes for Market Cup.
//
// Sources (Alpaca free plan):
//   - Live price during regular hours: the latest IEX trade, regular-session trades only (real time, one exchange).
//   - Previous close, today's open/high/low, and the price outside regular hours: official daily bars from the
//     consolidated tape (all exchanges; the free plan serves them 15 minutes delayed).
// After-hours and pre-market trades are never used as the price.

const NY = "America/New_York";
const SESSION_OPEN = 9 * 60 + 30, SESSION_CLOSE = 16 * 60;
export type Clock = { is_open?: boolean; next_open?: string; next_close?: string } | null;
// deno-lint-ignore no-explicit-any
type Json = any;
type Fetch = (path: string) => Promise<Json>;

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const MINF = new Intl.DateTimeFormat("en-US", { timeZone: NY, hour: "2-digit", minute: "2-digit", hour12: false });
export const etDate = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: NY });
export const etMinutes = (d: Date) => { const [h, m] = MINF.format(d).split(":").map(Number); return (h % 24) * 60 + m; };
const etParts = (d: Date) => {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: NY, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
  const o: Record<string, number> = {};
  for (const p of f.formatToParts(d)) if (p.type !== "literal") o[p.type] = +p.value;
  if (o.hour === 24) o.hour = 0;
  return o;
};
// A New York wall-clock time on a given date, as a UTC Date (handles EST/EDT).
export function etToUtc(date: string, minutes: number) {
  const [y, mo, d] = date.split("-").map(Number);
  const guess = Date.UTC(y, mo - 1, d, Math.floor(minutes / 60), minutes % 60);
  const p = etParts(new Date(guess));
  const asIf = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  return new Date(guess + (guess - asIf));
}

// Regular session open right now? Uses Alpaca's clock, adjusted if a boundary has passed since it was fetched.
export function sessionOpen(clock: Clock) {
  const now = Date.now();
  if (!clock) {
    const d = new Date(), m = etMinutes(d);
    const wd = d.toLocaleDateString("en-US", { timeZone: NY, weekday: "short" });
    return wd !== "Sat" && wd !== "Sun" && m >= SESSION_OPEN && m < SESSION_CLOSE;
  }
  if (clock.is_open) return !(clock.next_close && now >= Date.parse(clock.next_close));
  return !!(clock.next_open && now >= Date.parse(clock.next_open) && (!clock.next_close || now < Date.parse(clock.next_close)));
}

export async function buildQuotes(symbols: string[], clock: Clock, get: Fetch) {
  const open = sessionOpen(clock);
  const now = new Date();
  const today = etDate(now);

  // Real-time IEX snapshots.
  const snaps: Record<string, Json> = {};
  for (let i = 0; i < symbols.length; i += 100) {
    const res = await get(`/v2/stocks/snapshots?symbols=${encodeURIComponent(symbols.slice(i, i + 100).join(","))}&feed=iex`);
    Object.assign(snaps, res?.snapshots ?? res ?? {});
  }

  // Official consolidated daily bars for the last two weeks, split-adjusted so a split never looks like a price jump
  // (the latest bar is unchanged by the adjustment; earlier closes are restated in current shares). They end 16 minutes
  // ago, as the free plan requires.
  const daily: Record<string, Json[]> = {};
  const start = etDate(new Date(now.getTime() - 14 * 864e5));
  const end = new Date(now.getTime() - 16 * 60e3).toISOString();
  for (let i = 0; i < symbols.length; i += 100) {
    let token = "";
    for (let page = 0; page < 5; page++) {
      const qs = `symbols=${encodeURIComponent(symbols.slice(i, i + 100).join(","))}&timeframe=1Day&start=${start}&end=${end}&feed=sip&adjustment=split&limit=10000${token ? `&page_token=${token}` : ""}`;
      const res = await get(`/v2/stocks/bars?${qs}`);
      for (const [s, arr] of Object.entries(res?.bars ?? {})) (daily[s] ??= []).push(...(arr as Json[]));
      token = res?.next_page_token ?? "";
      if (!token) break;
    }
  }

  const closeToday = etToUtc(today, SESSION_CLOSE);
  const officialTodayReady = now.getTime() - closeToday.getTime() > 16 * 60e3;
  const rows = [];
  for (const symbol of symbols) {
    const s = snaps[symbol] ?? {};
    const bars = (daily[symbol] ?? []).map((b: Json) => ({ ...b, d: etDate(new Date(b.t)) })).sort((a: Json, b: Json) => Date.parse(a.t) - Date.parse(b.t));
    const prior = bars.filter((b: Json) => b.d < today);
    const todayBar = bars.find((b: Json) => b.d === today) ?? null;
    const last = prior[prior.length - 1] ?? null, last2 = prior[prior.length - 2] ?? null;
    const lt = s.latestTrade, ltTime = lt?.t ? new Date(lt.t) : null;
    const ltRegularToday = !!(ltTime && num(lt.p) && etDate(ltTime) === today && etMinutes(ltTime) >= SESSION_OPEN && etMinutes(ltTime) < SESSION_CLOSE);

    let row: Record<string, unknown> | null = null;
    if (open) {
      // Live: latest regular-session IEX trade; if none yet today, the bid/ask midpoint; else the last official close.
      const bid = num(s.latestQuote?.bp), ask = num(s.latestQuote?.ap);
      const quoteToday = s.latestQuote?.t && etDate(new Date(s.latestQuote.t)) === today;
      const mid = bid && ask && ask >= bid && quoteToday ? Math.round(((bid + ask) / 2) * 10000) / 10000 : null;
      const price = ltRegularToday ? lt.p : (mid ?? num(last?.c));
      if (price) {
        const hi = Math.max(num(todayBar?.h) ?? price, price), lo = Math.min(num(todayBar?.l) ?? price, price);
        row = { price, prev_close: num(last?.c), day_open: num(todayBar?.o), day_high: hi, day_low: lo,
          quote_time: ltRegularToday ? lt.t : now.toISOString() };
      }
    } else if (todayBar && officialTodayReady) {
      // After today's close: the official close.
      row = { price: todayBar.c, prev_close: num(last?.c), day_open: todayBar.o, day_high: todayBar.h, day_low: todayBar.l,
        quote_time: closeToday.toISOString() };
    } else if (todayBar && ltRegularToday) {
      // The first minutes after the close, before the official daily bar is final: the last regular-session trade.
      row = { price: lt.p, prev_close: num(last?.c), day_open: todayBar.o, day_high: Math.max(todayBar.h, lt.p), day_low: Math.min(todayBar.l, lt.p),
        quote_time: lt.t };
    } else if (last) {
      // Before the open, weekends and holidays: the last session's official close.
      row = { price: last.c, prev_close: num(last2?.c), day_open: last.o, day_high: last.h, day_low: last.l,
        quote_time: etToUtc(last.d, SESSION_CLOSE).toISOString() };
    }
    if (row && num(row.price)) rows.push({ symbol, ...row, updated_at: now.toISOString() });
  }
  return rows;
}
