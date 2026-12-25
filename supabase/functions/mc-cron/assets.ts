// Options and crypto for Tradepit, from Alpaca's free feeds:
//   options: "indicative" snapshots (delayed, derived from the options market; free plan), traded as 100-share contracts
//   crypto: Alpaca's crypto feed, around the clock
// Symbols: options use OCC format (AAPL270115C00190000 = AAPL, Jan 15 2027, call, $190 strike); crypto is BTC/USD.
// deno-lint-ignore no-explicit-any
type Json = any;
type Fetch = (path: string) => Promise<Json>;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export const OPTION_RE = /^[A-Z]{1,6}\d{6}[CP]\d{8}$/;
export const CRYPTO_RE = /^[A-Z]{2,6}\/USD$/;
export const ANY_SYMBOL = /^([A-Z][A-Z0-9.]{0,9}|[A-Z]{2,6}\/USD|[A-Z]{1,6}\d{6}[CP]\d{8})$/;
export const kindOf = (s: string) => OPTION_RE.test(s) ? "option" : CRYPTO_RE.test(s) ? "crypto" : "stock";
export function optionParts(s: string) {
  const m = /^([A-Z]{1,6})(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/.exec(s);
  return m ? { underlying: m[1], expiry: `20${m[2]}-${m[3]}-${m[4]}`, type: m[5] === "C" ? "call" : "put", strike: Number(m[6]) / 1000 } : null;
}
export const POPULAR_CRYPTO = ["BTC/USD", "ETH/USD", "SOL/USD", "XRP/USD", "DOGE/USD", "LTC/USD", "AVAX/USD", "LINK/USD"];

const mid = (q: Json) => {
  const bid = num(q?.bp), ask = num(q?.ap);
  return bid !== null && ask && ask >= bid ? Math.round(((bid + ask) / 2) * 10000) / 10000 : null;
};

export async function optionQuotes(symbols: string[], get: Fetch) {
  const rows = [];
  const now = new Date().toISOString();
  for (let i = 0; i < symbols.length; i += 100) {
    const res = await get(`/v1beta1/options/snapshots?symbols=${encodeURIComponent(symbols.slice(i, i + 100).join(","))}&feed=indicative&limit=1000`);
    for (const [symbol, s] of Object.entries((res?.snapshots ?? {}) as Record<string, Json>)) {
      const price = mid(s.latestQuote) ?? num(s.latestTrade?.p) ?? num(s.dailyBar?.c);
      if (!price || price <= 0) continue;
      rows.push({ symbol, price, prev_close: num(s.prevDailyBar?.c), day_open: num(s.dailyBar?.o), day_high: num(s.dailyBar?.h), day_low: num(s.dailyBar?.l),
        quote_time: s.latestQuote?.t ?? s.latestTrade?.t ?? now, updated_at: now });
    }
  }
  return rows;
}

export async function cryptoQuotes(symbols: string[], get: Fetch) {
  const rows = [];
  const now = new Date().toISOString();
  for (let i = 0; i < symbols.length; i += 50) {
    const res = await get(`/v1beta3/crypto/us/snapshots?symbols=${encodeURIComponent(symbols.slice(i, i + 50).join(","))}`);
    for (const [symbol, s] of Object.entries((res?.snapshots ?? {}) as Record<string, Json>)) {
      const price = num(s.latestTrade?.p) ?? mid(s.latestQuote) ?? num(s.dailyBar?.c);
      if (!price || price <= 0) continue;
      rows.push({ symbol, price, prev_close: num(s.prevDailyBar?.c), day_open: num(s.dailyBar?.o), day_high: num(s.dailyBar?.h), day_low: num(s.dailyBar?.l),
        quote_time: s.latestTrade?.t ?? now, updated_at: now });
    }
  }
  return rows;
}

// ---------- SEC industry codes (SIC) to plain sectors ----------
export function sectorForSic(sic: number | null): string | null {
  if (!sic) return null;
  const r = (a: number, b: number) => sic >= a && sic <= b;
  if (r(1311, 1399) || r(2900, 2999) || r(4920, 4925)) return "Energy";
  if (r(2830, 2836) || r(3841, 3851) || r(5122, 5122) || r(8000, 8099)) return "Health Care";
  if (r(3570, 3579) || r(3600, 3629) || r(3640, 3699) || r(3810, 3840) || r(3860, 3873) || r(7370, 7379)) return "Technology";
  if (r(4800, 4899) || r(2700, 2799) || r(7800, 7999)) return "Communication Services";
  if (r(4900, 4999)) return "Utilities";
  if (r(6500, 6599) || sic === 6798) return "Real Estate";
  if (r(6000, 6499) || r(6700, 6799)) return "Financials";
  if (r(2000, 2199) || r(2840, 2844) || r(5400, 5499) || sic === 5912 || r(5140, 5149)) return "Consumer Staples";
  if (r(3630, 3639) || r(3711, 3716) || r(2200, 2399) || r(2500, 2599) || r(3900, 3999) || r(5200, 5999) || r(7000, 7099) || r(7200, 7299) || r(5010, 5019)) return "Consumer Discretionary";
  if (r(1000, 1299) || r(1400, 1499) || r(2400, 2499) || r(2600, 2699) || r(2800, 2829) || r(2850, 2899) || r(3000, 3399)) return "Materials";
  if (r(100, 999)) return "Consumer Staples";
  if (r(1500, 1799) || r(3400, 3569) || r(3580, 3599) || r(3700, 3799) || r(4000, 4799) || r(5000, 5199) || r(7380, 7399) || r(7300, 7369) || r(8100, 8999)) return "Industrials";
  return "Other";
}
export const titleCase = (s: string) => s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\b(And|Of|The|For|In|Nec)\b/g, (m) => m === "Nec" ? "(Other)" : m.toLowerCase());
