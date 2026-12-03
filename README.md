# Tradepit

A live stock market challenge: every US stock and ETF, real-time prices, contests with practice cash, and live leaderboards.

- **Website** (`index.html`, `style.css`, `app.js`, `config.js` at the repository root): plain HTML, CSS and JavaScript, no build step. Served by GitHub Pages at https://ripjuni757.github.io/stocks/
- **Backend** (`supabase/`): Supabase Postgres for accounts, contests, portfolios and leaderboards, plus three Edge Functions.
- **Market data**: Alpaca's free plan.
  - During regular hours (9:30–4:00 ET) the price is the latest IEX trade, real time. Pre-market and after-hours trades are ignored.
  - The previous close, the day's open, high and low, and every price outside regular hours come from the official consolidated daily bars, so they match the official close.
  - The logic lives in `supabase/functions/_shared/quotes.ts` and is deployed with `mc-cron` and `mc-market`.

## Live deployment

- **Backend:** installed in the Supabase project *PVD Queen City* (`gfeizhnjedfypuenhret`) next to the Port Valen Exchange game. Every Tradepit object is prefixed `mc_`, so the two never touch each other's data. It shares that project's Alpaca keys.
- **Schedules running:** prices every 15 seconds in market hours (`mc-refresh-prices`), clock and movers every 30 minutes, end-of-day snapshots, and a daily reload of the stock list.
- **Website:** GitHub Pages serves the repository root. `config.js` points it at the Supabase project.

## Competition features

- **Private contests and join codes.** Every contest has a 6-character code; invite links look like `…/#join=CODE`. Private contests are hidden from the public list. Hosts can see every player's trades, remove players, and settle stocks that stop trading.
- **Rules per contest:** max % of the account in one stock, minimum share price, trades per day, and an optional list of allowed symbols. Enforced on the server in `mc_execute_trade`.
- **Limit and stop orders** (`mc_orders`): placed any time, checked against live prices after every refresh (about every 15 seconds in market hours), day or good-till-canceled.
- **Corporate actions:** each morning `mc-cron?op=actions` reads Alpaca's corporate-actions feed and applies splits (cash for fractional shares), dividends (shorts pay), symbol changes, cash and stock mergers, and worthless removals, once per action, only to shares held before the effective date.
- **Final standings** are frozen after the last day's close; players get a notification with their finish.
- **Earnings dates** from Nasdaq's public earnings calendar (refreshed every morning, plus after the morning reports and after the close): an earnings calendar on Markets, upcoming earnings for your holdings, a badge on the stock, and notifications on report day and when results beat or miss.
- **Market cap, P/E and EPS** from SEC filings (shares outstanding and trailing-12-month diluted EPS, restated for later splits), combined with the live price.
- **Spin-offs, stock dividends and stock-plus-cash mergers** are applied too.
- **Email alerts** (opt-in per player, account menu): one email per run with that player's new notifications. Needs an email service key; see below.
- **Company overview under the chart:** the latest earnings report (EPS vs estimate, beat or miss, how the stock moved) and the last four quarters; valuation (market cap, P/E, forward P/E, PEG, price/sales, price/book, dividend yield, beta); growth and profits (revenue, net income, margin, EPS and their year-over-year growth); analyst EPS estimates with ranges and revisions. Analyst data comes from Nasdaq's public pages (Zacks consensus); company figures from SEC filings.
- **Settings** (gear icon): account, notifications, and **Market terminology**, a searchable plain-English glossary of 113 terms. Every metric on the overview has a "?" that explains it and links to the glossary.
- **Watchlists, price alerts and notifications**, chart indicators (SMA, EMA, Bollinger Bands, VWAP, RSI) and drawn lines, and key stats (52-week range, average volume, returns).

## Charts

Charts use [TradingView Lightweight Charts](https://www.tradingview.com/lightweight-charts/) v4.2.3 (Apache-2.0), vendored in `lib/` with its license. The chart shows TradingView's attribution logo, and the "How prices work" note credits the library.

## How it fits together

| Piece | What it does |
|---|---|
| `migrations/0001_market_cup.sql` | Tables, row-level security, and the trading logic (`execute_trade`) that checks buying power, short limits and contest dates inside one locked transaction |
| `functions/mc-market` | Public price API: live quotes (cached 5 s), chart history, market clock, top movers, most active |
| `functions/mc-place-order` | Signed-in players only. Gets the live Alpaca price on the server, then fills the order. Players never send a price |
| `functions/mc-cron` | Called on a schedule: refreshes prices for every held stock each minute during market hours, records end-of-day account values, reloads the stock list daily |
| `migrations/0002_schedules.sql` | The pg_cron schedule that calls `functions/cron` |

Orders fill only during regular market hours (9:30 a.m.–4:00 p.m. ET). To allow trading at the last price when the market is closed, set the Edge Function secret `ALLOW_TRADING_WHEN_CLOSED=true`.

## Launch checklist

1. **Supabase project.** Create a project (the free plan allows two active projects per account).
2. **Alpaca keys.** Sign up at alpaca.markets, open the paper trading dashboard, and generate an API key. In Supabase, go to **Edge Functions → Secrets** and add:
   - `ALPACA_KEY_ID`
   - `ALPACA_SECRET_KEY`
   - `CRON_SECRET`: any long random string
3. **Database.** Run `supabase/migrations/0001_market_cup.sql`.
4. **Functions.** Deploy `market` and `place-order` with JWT verification **off** (they check sign-in themselves), and `cron`.
5. **Schedules.** Fill in the two placeholders in `0002_schedules.sql` and run it. Then call the `cron` function once with `op=assets` to load the stock list.
6. **Auth settings.** In **Authentication → Sign In / Providers → Email**, either turn off *Confirm email* (players can sign in right away) or add your own SMTP server. Supabase's built-in email sender only allows a few messages an hour.
7. **Website.** Put the project URL and publishable key in `config.js`, then publish the repository root (GitHub Pages: Settings → Pages → Deploy from branch `main`, folder `/`).

## Data licensing

Alpaca's free real-time feed is for personal and non-commercial use. A class, club or friend group is fine. A public or commercial site needs a paid data plan with redistribution rights.

## Email alerts setup

Email is off until the server has an email service key. With [Brevo](https://www.brevo.com/) (free plan, no domain needed):

1. Create a Brevo account, verify the sender address you want emails to come from, and create an API key (SMTP & API, then API keys).
2. In Supabase: Edge Functions, Secrets, add `BREVO_API_KEY` (the key) and `EMAIL_FROM` (for example `Tradepit <you@example.com>`, using the verified sender).

Resend also works (`RESEND_API_KEY` instead of `BREVO_API_KEY`), but it needs your own verified domain to email other people. Players turn emails on in the account menu.

Optional: `SEC_USER_AGENT` sets the contact string sent to SEC EDGAR (SEC asks for a name and email).
