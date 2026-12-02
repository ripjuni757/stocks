(() => {
'use strict';
/* ================= Tradepit ================= */

/* ---------- Helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) { if (k == null || k === false) continue; el.append(k instanceof Node ? k : String(k)); }
  return el;
}
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const intf = new Intl.NumberFormat('en-US');
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
const sgn = v => v > 1e-9 ? '+' : v < -1e-9 ? '−' : '';
const fmtPct = (v, d = 2) => sgn(v) + Math.abs(v * 100).toFixed(d) + '%';
const fmtSigned = v => sgn(v) + usd.format(Math.abs(v));
const tone = v => v > 1e-9 ? 'up' : v < -1e-9 ? 'down' : 'flat';
const pfmt = v => (v == null || v === '' || !Number.isFinite(+v)) ? '–' : (Math.abs(+v) > 0 && Math.abs(+v) < 1) ? '$' + (+v).toFixed(4) : usd.format(+v);
const pnum = v => (v == null || !Number.isFinite(+v)) ? '–' : (Math.abs(+v) > 0 && Math.abs(+v) < 1) ? (+v).toFixed(4) : (+v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const chgText = (chg, pct) => sgn(chg) + pnum(Math.abs(chg)) + ' (' + fmtPct(pct) + ')';
function pDate(d) { const [y, m, dd] = String(d).split('-').map(Number); return new Date(y, (m || 1) - 1, dd || 1); }
const fmtDate = (d, o = { month: 'short', day: 'numeric' }) => pDate(d).toLocaleDateString('en-US', o);
const fmtLong = d => fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };

const ET = 'America/New_York';
const etToday = () => new Date().toLocaleDateString('en-CA', { timeZone: ET });
const etDay = iso => new Date(iso).toLocaleDateString('en-CA', { timeZone: ET });
const fmtTime = iso => new Date(iso).toLocaleTimeString('en-US', { timeZone: ET, hour: 'numeric', minute: '2-digit' });
const fmtShort = iso => new Date(iso).toLocaleDateString('en-US', { timeZone: ET, month: 'short', day: 'numeric' });
const fmtWhen = iso => new Date(iso).toLocaleString('en-US', { timeZone: ET, weekday: 'short', hour: 'numeric', minute: '2-digit' }) + ' ET';
const ETF = new Intl.DateTimeFormat('en-US', { timeZone: ET, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
// Seconds since epoch as if New York wall-clock time were UTC, so charts show market hours, not the viewer's time zone.
function etSeconds(ms) {
  const o = {}; for (const p of ETF.formatToParts(new Date(ms))) if (p.type !== 'literal') o[p.type] = +p.value;
  return Math.floor(Date.UTC(o.year, o.month - 1, o.day, o.hour % 24, o.minute, o.second) / 1000);
}

/* ---------- Config & state ---------- */
const CFG = window.MC_CONFIG || {};
const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(CFG.supabaseUrl || '') && !!CFG.supabaseKey && !String(CFG.supabaseKey).startsWith('YOUR');
const sb = configured && window.supabase ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey) : null;
const FN = configured ? CFG.supabaseUrl + '/functions/v1' : '';
const LWC = window.LightweightCharts;
const POPULAR = ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'TSLA', 'AVGO', 'JPM', 'V', 'WMT', 'COST', 'NFLX', 'AMD', 'XOM', 'KO', 'DIS', 'BA', 'PLTR', 'UBER'];
const INDEXES = [['SPY', 'S&P 500 ETF'], ['QQQ', 'Nasdaq-100 ETF'], ['DIA', 'Dow Jones ETF'], ['IWM', 'Russell 2000 ETF']];
const INTRADAY = { '1D': 5, '5D': 15, '1M': 60 };
const S = {
  names: new Map(), user: null, profile: null, view: 'markets', clock: null, ov: null, quotes: new Map(), flash: new Map(),
  contests: [], mine: new Map(), active: store.get('mc.contest') || '', positions: [], trades: [], snaps: [],
  board: [], boardFor: '', spyDaily: null, notice: '', mkErr: '', lastPoll: null,
  loaded: { contests: false, mine: false, board: false },
  sym: (store.get('tp.sym') || 'SPY').toUpperCase(), range: store.get('tp.range') || '1D', ctype: store.get('tp.ctype') || 'candles',
  dock: ['positions', 'activity', 'stats', 'news'].includes(store.get('tp.dock')) ? store.get('tp.dock') : 'positions', side: 'buy', sparks: {}, bars: null, barsKey: '', barsErr: '',
};
if (!['1D', '5D', '1M', '3M', '1Y', '5Y'].includes(S.range)) S.range = '1D';

/* ---------- Market data ---------- */
async function market(op, params = {}) {
  const r = await fetch(`${FN}/mc-market?${new URLSearchParams({ op, ...params })}`, { headers: { apikey: CFG.supabaseKey } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `Market data error (${r.status}).`);
  return body;
}
function setQuote(q) {
  if (!q || !q.symbol || !Number.isFinite(+q.price)) return;
  const old = S.quotes.get(q.symbol); const price = +q.price;
  if (old && old.price !== price) S.flash.set(q.symbol, price > old.price ? 'up' : 'down');
  const f = v => v == null || !Number.isFinite(+v) ? null : +v;
  S.quotes.set(q.symbol, { symbol: q.symbol, name: q.name || S.names.get(q.symbol) || old?.name || '', price, prev: f(q.prev_close), open: f(q.day_open), high: f(q.day_high), low: f(q.day_low), time: q.quote_time || null });
}
function qv(sym) {
  const q = S.quotes.get(sym); if (!q) return null;
  const prev = q.prev ?? q.price;
  return { ...q, name: q.name || S.names.get(sym) || '', chg: q.price - prev, chgPct: prev ? q.price / prev - 1 : 0 };
}
function neededSymbols() {
  const set = new Set(INDEXES.map(x => x[0]));
  if (S.user) { POPULAR.forEach(s => set.add(s)); S.positions.forEach(p => set.add(p.symbol)); set.add(S.sym); }
  return [...set].slice(0, 60);
}
let quoteTimer = 0, polling = false; const asked = new Map();
async function loadNames(syms) {
  const missing = syms.filter(x => !S.names.has(x));
  if (!missing.length) return;
  const { data } = await sb.from('mc_symbols').select('symbol,name').in('symbol', missing);
  missing.forEach(x => S.names.set(x, ''));
  (data || []).forEach(r => S.names.set(r.symbol, r.name));
}
// Prices come from the shared database cache, refreshed by a server job every 15 seconds in market hours.
// Only a stock nobody is tracking yet (for example one just searched) triggers a direct server request.
async function pollQuotes() {
  clearTimeout(quoteTimer);
  if (!configured) return;
  if (!polling) {
    polling = true;
    try {
      const syms = neededSymbols();
      const { data, error } = await sb.from('mc_quotes').select('symbol,price,prev_close,day_open,day_high,day_low,quote_time,updated_at').in('symbol', syms);
      if (error) throw new Error(error.message);
      const rows = data || [];
      rows.forEach(setQuote);
      await loadNames(syms);
      const now = Date.now(), maxAge = S.clock?.is_open ? 60000 : 6 * 3600e3;
      const stale = syms.filter(x => { const r = rows.find(d => d.symbol === x); return (!r || now - Date.parse(r.updated_at) > maxAge) && now - (asked.get(x) || 0) > 60000; });
      if (stale.length) {
        stale.forEach(x => asked.set(x, now));
        const r = await market('quotes', { symbols: stale.slice(0, 50).join(',') });
        (r.quotes || []).forEach(setQuote); S.mkErr = r.error || '';
      } else S.mkErr = '';
      S.lastPoll = new Date();
    } catch (e) { S.mkErr = e.message; }
    polling = false;
    liveCandle();
    render();
  }
  quoteTimer = setTimeout(pollQuotes, document.hidden ? 60000 : (S.clock?.is_open ? 10000 : 60000));
}
async function pollOverview() {
  try {
    const { data } = await sb.from('mc_market_state').select('*').eq('id', 1).maybeSingle();
    if (data) {
      S.ov = { gainers: data.gainers || [], losers: data.losers || [], actives: data.actives || [] };
      const c = data.clock ? { ...data.clock } : null;
      if (c && c.is_open && c.next_close && Date.now() > Date.parse(c.next_close)) c.is_open = false;
      S.clock = c;
    }
  } catch {}
  render();
  setTimeout(pollOverview, 30000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) pollQuotes(); });

/* ---------- Contests & portfolios ---------- */
const statusLabel = { live: 'Live', upcoming: 'Upcoming', ended: 'Ended' };
function status(c) { const t = etToday(); return t < c.starts_on ? 'upcoming' : t > c.ends_on ? 'ended' : 'live'; }
function activeContest() {
  let c = S.contests.find(x => x.id === S.active);
  if (!c) { c = S.contests.find(x => S.mine.has(x.id) && status(x) === 'live') || S.contests.find(x => status(x) === 'live') || S.contests[0] || null; if (c) S.active = c.id; }
  return c;
}
async function setActive(id) {
  S.active = id; store.set('mc.contest', id); S.board = []; S.boardFor = ''; S.loaded.board = false;
  render(); await loadActivePortfolio(); loadBoard();
}
const myPortfolio = () => { const c = activeContest(); return c ? S.mine.get(c.id) || null : null; };
async function loadContests() {
  const { data, error } = await sb.from('mc_contests').select('*, mc_portfolios(count)').order('starts_on', { ascending: true });
  if (error) S.notice = 'Couldn’t load contests: ' + error.message;
  else {
    const order = { live: 0, upcoming: 1, ended: 2 };
    S.contests = (data || []).map(c => ({ ...c, players: c.mc_portfolios?.[0]?.count || 0 }))
      .sort((a, b) => (order[status(a)] - order[status(b)]) || (b.is_official - a.is_official) || a.starts_on.localeCompare(b.starts_on));
  }
  S.loaded.contests = true; render();
}
async function loadMine() {
  S.mine = new Map();
  if (S.user) {
    const { data } = await sb.from('mc_portfolios').select('*').eq('user_id', S.user.id);
    (data || []).forEach(p => S.mine.set(p.contest_id, p));
  }
  S.loaded.mine = true;
  await loadActivePortfolio();
}
async function loadActivePortfolio() {
  const p = myPortfolio();
  if (!p) { S.positions = []; S.trades = []; S.snaps = []; render(); return; }
  const [row, pos, tr, sn] = await Promise.all([
    sb.from('mc_portfolios').select('*').eq('id', p.id).maybeSingle(),
    sb.from('mc_positions').select('*').eq('portfolio_id', p.id),
    sb.from('mc_trades').select('*').eq('portfolio_id', p.id).order('created_at', { ascending: false }).limit(200),
    sb.from('mc_equity_snapshots').select('day,equity').eq('portfolio_id', p.id).order('day'),
  ]);
  if (row.data) S.mine.set(row.data.contest_id, row.data);
  S.positions = pos.data || []; S.trades = tr.data || []; S.snaps = sn.data || [];
  render(); pollQuotes();
}
async function loadBoard() {
  const c = activeContest(); if (!c || !sb) return;
  const { data, error } = await sb.rpc('mc_leaderboard', { p_contest: c.id });
  if (!error && S.active === c.id) { S.board = data || []; S.boardFor = c.id; S.loaded.board = true; render(); }
}
setInterval(() => { if (S.user && !document.hidden && configured) loadBoard(); }, 30000);
async function loadProfile() {
  S.profile = null;
  if (S.user) { const { data } = await sb.from('mc_profiles').select('*').eq('id', S.user.id).maybeSingle(); S.profile = data; }
}
function summary(p, positions) {
  let mv = 0, shortLiab = 0, day = 0;
  for (const x of positions) {
    const q = qv(x.symbol); const px = q ? q.price : +x.avg_price; const qty = +x.qty;
    mv += qty * px; if (qty < 0) shortLiab += -qty * px; if (q && q.prev != null) day += qty * (px - q.prev);
  }
  const cash = +p.cash, start = +p.starting_cash, equity = cash + mv;
  return { cash, equity, mv, shortLiab, bp: Math.max(0, cash - shortLiab), day, dayPct: equity - day ? day / (equity - day) : 0, ret: equity / start - 1, gain: equity - start, start };
}
const myRank = () => { const c = activeContest(); return S.boardFor === c?.id ? S.board.findIndex(r => r.user_id === S.user?.id) + 1 : 0; };

/* ---------- Small UI pieces ---------- */
function flashCls(sym) { const f = S.flash.get(sym); return f ? ' flash-' + f : ''; }
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 4200); }
function empty(title, body, ...actions) { return h('div', { class: 'card' }, h('div', { class: 'empty' }, h('h2', null, title), h('p', null, body), actions.length ? h('div', { class: 'actions' }, actions) : null)); }
function skeleton(rows = 4) { return h('div', { class: 'card' }, h('div', { class: 'empty', style: 'gap:12px;justify-items:stretch' }, Array.from({ length: rows }, (_, i) => h('div', { class: 'skel', style: `width:${90 - i * 12}%` })))); }
const sessionLabel = q => S.clock?.is_open ? 'today' : (q?.time ? fmtShort(q.time) : 'last close');
function asOfLabel(t) {
  if (!t) return '';
  const closeish = !S.clock?.is_open && fmtTime(t) === '4:00 PM';
  return (closeish ? 'Close ' : 'As of ') + (etDay(t) === etToday() ? '' : fmtShort(t) + ', ') + fmtTime(t) + ' ET';
}
function marketStatusText() {
  const c = S.clock;
  return !c ? 'Market hours unavailable' : c.is_open ? 'Market open · closes ' + fmtTime(c.next_close) : 'Market closed · opens ' + fmtWhen(c.next_open);
}
function setStatus(el) { if (!el) return; el.classList.toggle('open', !!S.clock?.is_open); el.querySelector('span:last-child').textContent = marketStatusText(); }
function confirmBtn(label, armedLabel, run, cls = 'btn btn-danger btn-sm') {
  const b = h('button', { class: cls, type: 'button' }, label);
  let t = 0;
  b.addEventListener('click', async () => {
    if (!b.classList.contains('armed')) { b.classList.add('armed'); b.textContent = armedLabel; t = setTimeout(() => { b.classList.remove('armed'); b.textContent = label; }, 4000); return; }
    clearTimeout(t); b.disabled = true; await run(b); b.disabled = false; b.classList.remove('armed'); b.textContent = label;
  });
  return b;
}
function contestActions(c) {
  if (!S.user || !c) return [];
  if (!S.mine.has(c.id)) return status(c) === 'ended' ? [] : [h('button', { class: 'btn btn-gold btn-sm', type: 'button', onclick: e => join(c, e.currentTarget) }, 'Join contest')];
  return [confirmBtn('Leave contest', 'Click again to leave (deletes your portfolio here)', () => leaveContest(c))];
}
function wlRow(sym, label, onclick) {
  const q = qv(sym);
  return h('button', { type: 'button', class: 'wl-row' + (onclick && sym === S.sym && S.view === 'trade' ? ' on' : ''), onclick, tabindex: onclick ? null : '-1' },
    h('span', null, h('span', { class: 's' }, sym), h('span', { class: 'n' }, label || q?.name || S.names.get(sym) || ' ')),
    h('span', { class: 'p num' + flashCls(sym) }, q ? pnum(q.price) : '–'),
    h('span', { class: 'c num ' + (q ? tone(q.chg) : 'flat') }, q ? fmtPct(q.chgPct) : ''));
}

/* ---------- Top bar ---------- */
let accountSig = '', contestSig = '';
function renderTop() {
  $$('.nav button').forEach(b => b.setAttribute('aria-current', b.dataset.view === S.view ? 'page' : 'false'));
  const act = activeContest();
  const sig = S.contests.map(c => c.id + c.name + S.mine.has(c.id)).join('|') + '#' + (act?.id || '');
  if (sig !== contestSig) {
    contestSig = sig;
    $('#contest-select').replaceChildren(...(S.contests.length ? S.contests.map(c => h('option', { value: c.id, selected: c.id === act?.id }, c.name + (S.mine.has(c.id) ? '' : ' (not joined)'))) : [h('option', { value: '' }, S.loaded.contests ? 'No contests' : 'Loading…')]));
  }
  const name = S.profile?.display_name || '';
  const asig = (S.user?.id || '') + name;
  if (asig === accountSig) return;
  accountSig = asig;
  const box = $('#account');
  if (!S.user) { box.replaceChildren(); return; }
  const menu = h('div', { class: 'menu', hidden: true },
    h('div', { class: 'who' }, h('b', null, name || 'Trader'), h('span', null, S.user.email || '')),
    h('button', { type: 'button', onclick: () => { menu.hidden = true; go('contests'); setTimeout(() => $('#n-name').focus(), 60); } }, 'Change trader name'),
    h('button', { type: 'button', onclick: () => { menu.hidden = true; $('#about-dlg').showModal(); } }, 'How prices work'),
    h('button', { type: 'button', onclick: async () => { menu.hidden = true; await sb.auth.signOut(); } }, 'Log out'));
  box.replaceChildren(h('button', { class: 'me-btn', type: 'button', 'aria-haspopup': 'menu', 'aria-label': 'Account menu', onclick: e => { e.stopPropagation(); menu.hidden = !menu.hidden; } }, (name || S.user.email || '?')[0].toUpperCase()), menu);
}
$('#contest-select').addEventListener('change', e => setActive(e.target.value));
document.addEventListener('click', () => { const m = $('#account .menu'); if (m) m.hidden = true; });
function renderNotice() {
  const el = $('#notice'); let msg = '';
  if (S.notice) msg = S.notice; else if (S.mkErr && !S.quotes.size) msg = S.mkErr;
  el.hidden = !msg; el.textContent = msg;
}

/* ---------- Chart ---------- */
let chart = null, cSeries = null, lSeries = null, vSeries = null, prevLine = null;
function ensureChart() {
  if (chart || !LWC) return;
  chart = LWC.createChart($('#chart'), {
    autoSize: true,
    layout: { background: { type: 'solid', color: '#0B111C' }, textColor: '#8B98AC', fontFamily: getComputedStyle(document.body).fontFamily, fontSize: 11 },
    grid: { vertLines: { color: '#141E2D' }, horzLines: { color: '#141E2D' } },
    rightPriceScale: { borderColor: '#1E2A3C', scaleMargins: { top: 0.08, bottom: 0.24 } },
    timeScale: { borderColor: '#1E2A3C', rightOffset: 4, barSpacing: 7 },
    crosshair: { mode: LWC.CrosshairMode.Normal, vertLine: { color: '#55647A', labelBackgroundColor: '#1A273C' }, horzLine: { color: '#55647A', labelBackgroundColor: '#1A273C' } },
    localization: { priceFormatter: p => pnum(p) },
  });
  cSeries = chart.addCandlestickSeries({ upColor: '#22B07D', downColor: '#F0525A', borderVisible: false, wickUpColor: '#22B07D', wickDownColor: '#F0525A', priceLineColor: '#D4A73F' });
  lSeries = chart.addAreaSeries({ lineColor: '#D4A73F', topColor: 'rgba(212,167,63,.22)', bottomColor: 'rgba(212,167,63,0)', lineWidth: 2, priceLineColor: '#D4A73F', visible: false });
  vSeries = chart.addHistogramSeries({ priceFormat: { type: 'volume' }, priceScaleId: 'vol', lastValueVisible: false, priceLineVisible: false });
  chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
  chart.subscribeCrosshairMove(p => renderOhlc(p?.time != null ? p.seriesData.get(cSeries) : null, p?.time != null ? p.seriesData.get(vSeries) : null));
}
function toTime(iso) { return INTRADAY[S.range] ? etSeconds(Date.parse(iso)) : etDay(iso); }
async function loadBars() {
  const sym = S.sym, range = S.range, key = sym + range;
  if (S.barsKey === key && S.bars) { drawChart(); return; }
  S.bars = null; S.barsKey = key; S.barsErr = '';
  const note = $('#chart-note'); note.hidden = false; note.textContent = 'Loading chart…';
  try {
    const r = await market('bars', { symbol: sym, range });
    if (S.barsKey !== key) return;
    const seen = new Set();
    S.bars = (r.bars || []).map(b => ({ time: toTime(b.t), open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v }))
      .filter(b => !seen.has(b.time) && seen.add(b.time));
  } catch (e) { if (S.barsKey === key) { S.bars = []; S.barsErr = e.message; } }
  drawChart();
}
function drawChart() {
  ensureChart(); if (!chart) return;
  const note = $('#chart-note'); const bars = S.bars || [];
  if (!bars.length) { note.hidden = false; note.textContent = S.barsErr || 'No price history for this range.'; cSeries.setData([]); lSeries.setData([]); vSeries.setData([]); return; }
  note.hidden = true;
  const candles = S.ctype === 'candles';
  chart.applyOptions({ timeScale: { timeVisible: !!INTRADAY[S.range], secondsVisible: false } });
  cSeries.applyOptions({ visible: candles }); lSeries.applyOptions({ visible: !candles });
  cSeries.setData(bars.map(b => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close })));
  lSeries.setData(bars.map(b => ({ time: b.time, value: b.close })));
  vSeries.setData(bars.map(b => ({ time: b.time, value: b.volume, color: b.close >= b.open ? 'rgba(34,176,125,.35)' : 'rgba(240,82,90,.35)' })));
  if (prevLine) { cSeries.removePriceLine(prevLine); prevLine = null; }
  const q = qv(S.sym);
  if (S.range === '1D' && q?.prev) prevLine = cSeries.createPriceLine({ price: q.prev, color: '#55647A', lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: 'Prev close' });
  liveCandle(true);
  chart.timeScale().fitContent();
  renderOhlc(null, null);
}
// While the market is open, extend the chart with the live price (server candles lag 15 minutes).
function liveCandle(silent) {
  if (!chart || !S.bars?.length || !S.clock?.is_open) return;
  const tf = INTRADAY[S.range]; if (!tf) return;
  const q = qv(S.sym); if (!q || !q.time || etDay(q.time) !== etToday()) return;
  const t = Math.floor(etSeconds(Date.parse(q.time)) / (tf * 60)) * tf * 60;
  const last = S.bars[S.bars.length - 1];
  if (t < last.time) return;
  let bar;
  if (t === last.time) { bar = last; bar.close = q.price; bar.high = Math.max(bar.high, q.price); bar.low = Math.min(bar.low, q.price); }
  else { bar = { time: t, open: last.close, high: Math.max(last.close, q.price), low: Math.min(last.close, q.price), close: q.price, volume: 0 }; S.bars.push(bar); }
  cSeries.update({ time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close });
  lSeries.update({ time: bar.time, value: bar.close });
  if (!silent) renderOhlc(null, null);
}
function renderOhlc(c, v) {
  const el = $('#ohlc');
  const b = c || (S.bars && S.bars[S.bars.length - 1]);
  if (!b) { el.replaceChildren(); return; }
  const vol = v ? v.value : (c ? null : b.volume);
  const t = tone((b.close ?? 0) - (b.open ?? 0));
  const parts = ['O', h('b', { class: t }, pnum(b.open)), ' H', h('b', { class: t }, pnum(b.high)), ' L', h('b', { class: t }, pnum(b.low)), ' C', h('b', { class: t }, pnum(b.close))];
  if (vol) parts.push(' Vol', h('b', null, compact.format(vol)));
  el.replaceChildren(...parts);
}
$('#ranges').addEventListener('click', e => { const b = e.target.closest('button[data-r]'); if (!b) return; S.range = b.dataset.r; store.set('tp.range', S.range); renderToolbar(); loadBars(); });
$('#ctype').addEventListener('click', e => { const b = e.target.closest('button[data-t]'); if (!b) return; S.ctype = b.dataset.t; store.set('tp.ctype', S.ctype); renderToolbar(); drawChart(); });
function renderToolbar() {
  $$('#ranges button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.r === S.range)));
  $$('#ctype button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.t === S.ctype)));
  $$('#dock-tabs button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.d === S.dock)));
}

/* ---------- Trade workspace ---------- */
function selectSymbol(sym) {
  sym = String(sym || '').toUpperCase(); if (!sym) return;
  const changed = sym !== S.sym;
  S.sym = sym; store.set('tp.sym', sym);
  if (changed) {
    const held = +(S.positions.find(p => p.symbol === sym)?.qty || 0);
    S.side = held < 0 ? 'cover' : 'buy'; $('#qty').value = held ? Math.abs(held) : 10; $('#ticket-msg').textContent = '';
  }
  if (S.view !== 'trade') go('trade'); else { render(); }
  loadBars();
  if (!S.quotes.has(sym) || changed) market('quotes', { symbols: sym }).then(r => { (r.quotes || []).forEach(setQuote); render(); drawChart(); }).catch(() => {});
}
const openStock = selectSymbol;
function renderSymbol() {
  const q = qv(S.sym);
  $('#s-sym').textContent = S.sym;
  $('#s-name').textContent = q?.name || S.names.get(S.sym) || '';
  const last = $('#s-last'); last.textContent = q ? pnum(q.price) : '–'; last.className = 'px' + flashCls(S.sym);
  const ch = $('#s-chg'); ch.className = 'ch ' + (q ? tone(q.chg) : 'flat'); ch.textContent = q ? chgText(q.chg, q.chgPct) + ' ' + sessionLabel(q) : '';
  $('#s-asof').textContent = q ? asOfLabel(q.time) : '';
  setStatus($('#s-status'));
  $('#t-sym').textContent = S.sym;
  document.title = q ? `${S.sym} ${pnum(q.price)} ${fmtPct(q.chgPct)} · Tradepit` : 'Tradepit';
}
function renderAcct() {
  const box = $('#acct'); const c = activeContest(); const p = myPortfolio();
  if (!c) { box.replaceChildren(h('div', { class: 't2' }, S.loaded.contests ? 'No contests yet.' : 'Loading…'), S.loaded.contests ? h('button', { class: 'btn btn-gold btn-sm', type: 'button', onclick: () => go('contests') }, 'Host or join a contest') : null); return; }
  if (!p) { box.replaceChildren(h('div', { class: 'cname' }, c.name), h('div', { class: 't2' }, `Join to get ${usd0.format(c.starting_cash)} in practice cash and start trading.`), h('div', null, ...contestActions(c))); return; }
  const s = summary(p, S.positions); const rk = myRank();
  const row = (k, v, cls = '') => h('div', { class: 'row' }, h('span', { class: 'k' }, k), h('span', { class: 'v num ' + cls }, v));
  box.replaceChildren(
    h('div', { class: 'row' }, h('span', { class: 'cname' }, c.name), rk ? h('span', { class: 'v' + (rk === 1 ? ' rank r1' : '') }, 'Rank ' + rk + ' of ' + S.board.length) : null),
    h('div', null, h('div', { class: 'k t3' }, 'Account value'), h('div', { class: 'big num' }, usd.format(s.equity))),
    row(S.clock?.is_open ? 'Today' : 'Last session', fmtSigned(s.day) + ' (' + fmtPct(s.dayPct) + ')', tone(s.day)),
    row('All time', fmtSigned(s.gain) + ' (' + fmtPct(s.ret) + ')', tone(s.gain)),
    row('Buying power', usd.format(s.bp)),
    row('Cash', usd.format(s.cash)));
}
function renderWatchlist() {
  const wl = $('#wl');
  const kids = [h('div', { class: 'grp' }, 'Indexes'), ...INDEXES.map(([s, l]) => wlRow(s, l, () => selectSymbol(s)))];
  const held = S.positions.map(p => p.symbol);
  if (held.length) kids.push(h('div', { class: 'grp' }, 'Your holdings'), ...held.map(s => wlRow(s, null, () => selectSymbol(s))));
  kids.push(h('div', { class: 'grp' }, 'Popular'), ...POPULAR.filter(s => !held.includes(s)).map(s => wlRow(s, null, () => selectSymbol(s))));
  wl.replaceChildren(...kids);
}
const verbs = { buy: 'Bought', sell: 'Sold', short: 'Shorted', cover: 'Covered' };
function holdingRows() {
  return S.positions.map(x => {
    const q = qv(x.symbol); const qty = +x.qty, avg = +x.avg_price, px = q ? q.price : avg;
    return { sym: x.symbol, q, qty, avg, px, mv: qty * px, gain: qty * (px - avg), gainPct: avg ? (px / avg - 1) * Math.sign(qty) : 0, day: q && q.prev != null ? qty * (px - q.prev) : 0 };
  }).sort((a, b) => Math.abs(b.mv) - Math.abs(a.mv));
}
function positionsTable(rows, full) {
  return h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' },
    h('thead', null, h('tr', null, h('th', null, 'Symbol'), h('th', { class: 'r' }, 'Shares'), h('th', { class: 'r hide-sm' }, 'Avg cost'), h('th', { class: 'r' }, 'Price'), h('th', { class: 'r' }, 'Market value'), h('th', { class: 'r' }, 'Total P&L'), full ? h('th', { class: 'r hide-sm' }, S.clock?.is_open ? 'Today' : 'Last session') : null)),
    h('tbody', null, rows.map(r => h('tr', { class: 'link', onclick: () => selectSymbol(r.sym) },
      h('td', null, h('span', { class: 'sym' }, r.sym), r.qty < 0 ? h('span', { class: 'tag short' }, 'Short') : null, full ? h('span', { class: 'co' }, r.q?.name || ' ') : null),
      h('td', { class: 'r num' }, intf.format(r.qty)),
      h('td', { class: 'r num hide-sm t2' }, pnum(r.avg)),
      h('td', { class: 'r num' + flashCls(r.sym) }, pnum(r.px)),
      h('td', { class: 'r num' }, usd.format(r.mv)),
      h('td', { class: 'r num ' + tone(r.gain) }, fmtSigned(r.gain) + ' (' + fmtPct(r.gainPct) + ')'),
      full ? h('td', { class: 'r num hide-sm ' + tone(r.day) }, fmtSigned(r.day)) : null)))));
}
function activityTable(full) {
  return h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' },
    h('thead', null, h('tr', null, h('th', null, 'Time'), h('th', null, 'Order'), h('th', { class: 'r' }, 'Shares'), h('th', { class: 'r' }, 'Price'), h('th', { class: 'r' }, 'Amount'))),
    h('tbody', null, S.trades.slice(0, full ? 200 : 50).map(t => {
      const out = t.side === 'buy' || t.side === 'cover';
      const amt = +t.qty * +t.price + (out ? +t.fee : -t.fee);
      return h('tr', { class: 'link', onclick: () => selectSymbol(t.symbol) },
        h('td', { class: 'num t2' }, new Date(t.created_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })),
        h('td', null, h('span', { class: out ? 'up' : 'down' }, verbs[t.side] || t.side), ' ', h('span', { class: 'sym' }, t.symbol)),
        h('td', { class: 'r num' }, intf.format(+t.qty)),
        h('td', { class: 'r num' }, pnum(+t.price)),
        h('td', { class: 'r num' }, (out ? '−' : '+') + usd.format(amt)));
    }))));
}
function renderDock() {
  const box = $('#dock');
  if (S.dock === 'positions') {
    const rows = holdingRows();
    box.replaceChildren(rows.length ? positionsTable(rows, false) : h('div', { class: 'empty-row' }, myPortfolio() ? 'No open positions. Pick a symbol and place an order.' : 'Join a contest to start trading.'));
  } else if (S.dock === 'activity') {
    box.replaceChildren(S.trades.length ? activityTable(false) : h('div', { class: 'empty-row' }, 'Your filled orders will show up here.'));
  } else if (S.dock === 'news') {
    box.replaceChildren(newsList([S.sym], 12, 'No recent headlines for ' + S.sym + '.'));
  } else {
    const q = qv(S.sym);
    const kv = (k, v) => h('div', null, h('dt', null, k), h('dd', { class: 'num' }, v));
    box.replaceChildren(h('dl', { class: 'kv', style: 'margin:0' },
      kv('Open', pnum(q?.open)), kv('Day high', pnum(q?.high)), kv('Day low', pnum(q?.low)), kv('Prev close', pnum(q?.prev)),
      kv('Change', q ? sgn(q.chg) + pnum(Math.abs(q.chg)) : '–'), kv('% Change', q ? fmtPct(q.chgPct) : '–'),
      kv('Day range', q?.low != null && q?.high != null ? pnum(q.low) + ' – ' + pnum(q.high) : '–'), kv('Price time', q ? asOfLabel(q.time) : '–')));
  }
}
function wlRowFrom(x, volume) {
  const pct = Number.isFinite(x.percent_change) ? x.percent_change / 100 : null;
  return h('button', { type: 'button', class: 'wl-row', onclick: () => selectSymbol(x.symbol) },
    h('span', null, h('span', { class: 's' }, x.symbol), volume ? h('span', { class: 'n' }, compact.format(x.volume) + ' shares') : null),
    h('span', { class: 'p num' }, pnum(x.price)),
    h('span', { class: 'c num ' + (pct == null ? 'flat' : tone(pct)) }, pct == null ? '' : fmtPct(pct)));
}
$('#dock-tabs').addEventListener('click', e => { const b = e.target.closest('button[data-d]'); if (!b) return; S.dock = b.dataset.d; store.set('tp.dock', S.dock); renderToolbar(); renderDock(); });

/* ---------- News ---------- */
// Headlines from Alpaca's news feed (Benzinga), cached for three minutes per symbol list.
const newsCache = new Map();
function newsEntry(symbols, limit) {
  const key = symbols.slice().sort().join(',') + '|' + limit;
  let e = newsCache.get(key);
  if (!e || (!e.loading && Date.now() - e.at > 180000)) {
    e = { at: Date.now(), items: e?.items || null, err: '', loading: true };
    newsCache.set(key, e);
    const params = { limit: String(limit) }; if (symbols.length) params.symbols = symbols.join(',');
    market('news', params).then(r => { e.items = Array.isArray(r.news) ? r.news : []; e.err = ''; })
      .catch(err => { e.err = err.message; }).finally(() => { e.loading = false; e.at = Date.now(); render(); });
  }
  return e;
}
function ago(iso) {
  const t = Date.parse(iso); if (!Number.isFinite(t)) return '';
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return m + 'm ago';
  if (m < 24 * 60) return Math.round(m / 60) + 'h ago';
  if (m < 7 * 24 * 60) return Math.round(m / 1440) + 'd ago';
  return fmtShort(iso);
}
function newsList(symbols, limit, emptyText, opts = {}) {
  if (!configured) return h('div', { class: 'empty-row' }, 'News appears once the site is connected.');
  const e = newsEntry(symbols, limit);
  if (!e.items) return e.err ? h('div', { class: 'empty-row' }, 'News is unavailable right now.')
    : h('div', { class: 'news' }, Array.from({ length: 3 }, () => h('div', { class: 'news-it' }, h('div', { class: 'skel', style: 'width:80%' }), h('div', { class: 'skel', style: 'width:55%;margin-top:8px' }))));
  if (!e.items.length) return h('div', { class: 'empty-row' }, emptyText);
  const mine = new Set(symbols);
  return h('div', { class: 'news' + (opts.grid ? ' news-grid' : '') }, e.items.map(n => {
    const url = /^https:\/\//.test(n.url || '') ? n.url : null;
    const tags = (n.symbols || []).slice().sort((a, b) => (mine.has(b) ? 1 : 0) - (mine.has(a) ? 1 : 0)).slice(0, 4);
    return h('article', { class: 'news-it' },
      h('div', { class: 'news-meta' },
        tags.map(t => h('button', { type: 'button', class: 'chip' + (mine.has(t) && symbols.length ? ' on' : ''), title: 'Open ' + t, onclick: () => selectSymbol(t) }, t)),
        h('span', { class: 't3' }, [n.source, ago(n.created_at)].filter(Boolean).join(' · '))),
      url ? h('a', { class: 'news-h', href: url, target: '_blank', rel: 'noopener noreferrer' }, n.headline) : h('div', { class: 'news-h' }, n.headline),
      n.summary && n.summary !== n.headline ? h('p', { class: 'news-s' }, n.summary) : null);
  }));
}

/* ---------- Markets overview ---------- */
function sparkline(values) {
  const W = 120, H = 34, svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('class', 'spark'); svg.setAttribute('aria-hidden', 'true');
  if (!values || values.length < 2) return svg;
  const mn = Math.min(...values), mx = Math.max(...values), sp = mx - mn || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1) * W).toFixed(1)},${(2 + (1 - (v - mn) / sp) * (H - 4)).toFixed(1)}`).join(' ');
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
  line.setAttribute('points', pts); line.setAttribute('fill', 'none'); line.setAttribute('stroke', values.at(-1) >= values[0] ? '#22B07D' : '#F0525A');
  line.setAttribute('stroke-width', '1.6'); line.setAttribute('vector-effect', 'non-scaling-stroke'); line.setAttribute('stroke-linejoin', 'round');
  svg.append(line); return svg;
}
let sparksAt = 0;
async function loadSparks() {
  if (Date.now() - sparksAt < 5 * 60e3) return;
  sparksAt = Date.now();
  await Promise.all(INDEXES.map(async ([sym]) => { try { const r = await market('bars', { symbol: sym, range: '1D' }); S.sparks[sym] = (r.bars || []).map(b => b.c); } catch {} }));
  render();
}
function renderOverview() {
  if (S.user && configured) loadSparks();
  setStatus($('#ov-status'));
  $('#ov-updated').textContent = S.lastPoll ? (S.clock?.is_open ? 'Live · updated ' + S.lastPoll.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : 'Closing prices') : '';
  $('#ov-index').replaceChildren(...INDEXES.map(([sym, label]) => {
    const q = qv(sym); const sp = (S.sparks[sym] || []).slice(); if (q && sp.length && S.clock?.is_open) sp.push(q.price);
    return h('button', { type: 'button', onclick: () => selectSymbol(sym) },
      h('div', { class: 'b-top' }, h('span', { class: 'sym' }, sym), h('span', { class: 't3' }, label)),
      h('div', { class: 'b-px num' + flashCls(sym) }, q ? pnum(q.price) : '–'),
      h('div', { class: 'b-ch num ' + (q ? tone(q.chg) : 'flat') }, q ? chgText(q.chg, q.chgPct) : ''),
      sparkline(sp));
  }));
  const rows = POPULAR.map(qv).filter(Boolean);
  $('#ov-popular').replaceChildren(...(rows.length ? rows.map(q => h('tr', { class: 'link', onclick: () => selectSymbol(q.symbol) },
    h('td', null, h('span', { class: 'sym' }, q.symbol), h('span', { class: 'co' }, q.name || ' ')),
    h('td', { class: 'r num' + flashCls(q.symbol) }, pnum(q.price)),
    h('td', { class: 'r num hide-sm ' + tone(q.chg) }, sgn(q.chg) + pnum(Math.abs(q.chg))),
    h('td', { class: 'r' }, h('span', { class: 'pct num ' + tone(q.chg) }, fmtPct(q.chgPct))),
    h('td', { class: 'r num hide-sm t2' }, q.low != null && q.high != null ? pnum(q.low) + ' – ' + pnum(q.high) : '–'),
    h('td', { class: 'r hide-sm' }, h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: e => { e.stopPropagation(); selectSymbol(q.symbol); } }, 'Trade'))))
    : Array.from({ length: 8 }, () => h('tr', null, Array.from({ length: 6 }, () => h('td', null, h('div', { class: 'skel' })))))));
  $('#ov-when').textContent = S.clock && !S.clock.is_open ? 'Last session' : 'Today';
  const fill = (el, items, vol) => el.replaceChildren(...(items.length ? items.map(x => wlRowFrom(x, vol)) : [h('div', { class: 'empty-row' }, S.ov ? 'Nothing right now.' : 'Loading…')]));
  fill($('#ov-gainers'), S.ov?.gainers || []); fill($('#ov-losers'), S.ov?.losers || []); fill($('#ov-actives'), S.ov?.actives || [], true);
  $('#ov-news').replaceChildren(newsList([], 12, 'No headlines right now.', { grid: true }));
}

/* ---------- Order ticket ---------- */
function orderCheck(sym, side, n) {
  const c = activeContest(); const q = qv(sym); const fail = m => ({ ok: false, msg: m });
  if (!c) return fail('Pick a contest first.');
  const p = myPortfolio(); if (!p) return fail('Join ' + c.name + ' to trade.');
  const st = status(c);
  if (st === 'upcoming') return fail('Trading in this contest opens ' + fmtLong(c.starts_on) + '.');
  if (st === 'ended') return fail('This contest has ended.');
  if (S.clock && !S.clock.is_open) return fail('Market closed. Orders open ' + fmtWhen(S.clock.next_open) + '.');
  if (!q) return fail('Waiting for a live price…');
  if (!Number.isInteger(n) || n <= 0) return fail('Enter a whole number of shares.');
  const s = summary(p, S.positions); const fee = +c.fee; const held = +(S.positions.find(x => x.symbol === sym)?.qty || 0); const gross = n * q.price;
  if (side === 'buy') { if (held < 0) return fail('You’re short ' + sym + '. Use Cover to buy it back.'); if (gross + fee > s.bp) return fail('Not enough buying power. Max about ' + maxQty(sym, side) + ' shares.'); }
  if (side === 'sell') { if (held <= 0) return fail('You don’t own any ' + sym + '.'); if (n > held) return fail('You own ' + held + ' shares.'); }
  if (side === 'short') { if (!c.allow_shorts) return fail('Short selling is off in this contest.'); if (held > 0) return fail('Sell your ' + sym + ' shares before shorting it.'); if (s.shortLiab + gross > s.equity) return fail('Shorts can’t exceed your account value. Max about ' + maxQty(sym, side) + ' shares.'); }
  if (side === 'cover') { if (held >= 0) return fail('You have no short position in ' + sym + '.'); if (n > -held) return fail('You’re short ' + (-held) + ' shares.'); if (gross + fee > s.cash) return fail('Not enough cash to cover.'); }
  return { ok: true };
}
function maxQty(sym, side) {
  const p = myPortfolio(); const q = qv(sym); const c = activeContest(); if (!p || !q || !c) return 0;
  const s = summary(p, S.positions); const held = +(S.positions.find(x => x.symbol === sym)?.qty || 0); const fee = +c.fee;
  if (side === 'buy') return Math.max(0, Math.floor((s.bp - fee) / q.price));
  if (side === 'sell') return Math.max(0, held);
  if (side === 'short') return held > 0 ? 0 : Math.max(0, Math.floor((s.equity - s.shortLiab) / q.price));
  return Math.max(0, Math.min(-held, Math.floor((s.cash - fee) / q.price)));
}
let submitting = false;
function renderTicket() {
  const sym = S.sym, side = S.side, n = Number($('#qty').value);
  const q = qv(sym); const c = activeContest(); const fee = +(c?.fee || 0); const p = myPortfolio();
  $$('#side button').forEach(b => { b.setAttribute('aria-pressed', String(b.dataset.side === side)); b.hidden = (b.dataset.side === 'short' || b.dataset.side === 'cover') && c && !c.allow_shorts; });
  const gross = q && Number.isFinite(n) && n > 0 ? n * q.price : 0; const inflow = side === 'sell' || side === 'short';
  const line = (k, v, cls) => h('div', { class: cls || null }, h('dt', null, k), h('dd', { class: 'num' }, v));
  $('#lines').replaceChildren(line(S.clock?.is_open ? 'Market price' : 'Last close', q ? pnum(q.price) : '–'), line('Fee', fee ? usd.format(fee) : 'None'), line(inflow ? 'Est. proceeds' : 'Est. cost', usd.format(inflow ? Math.max(0, gross - fee) : gross + fee), 'total'));
  const pos = S.positions.find(x => x.symbol === sym); const held = +(pos?.qty || 0);
  $('#pos-line').textContent = !p ? '' : held > 0 ? `Position: ${intf.format(held)} shares · avg ${pnum(pos.avg_price)}` : held < 0 ? `Position: short ${intf.format(-held)} · avg ${pnum(pos.avg_price)}` : `Buying power ${usd.format(summary(p, S.positions).bp)}`;
  const msg = $('#ticket-msg'), btn = $('#ticket-submit');
  const verb = { buy: 'Buy', sell: 'Sell', short: 'Short', cover: 'Cover' }[side];
  if (c && !p && status(c) !== 'ended') { btn.dataset.mode = 'join'; btn.className = 'btn btn-block btn-gold'; btn.textContent = 'Join ' + c.name; btn.disabled = false; msg.className = 'ticket-msg'; msg.textContent = 'Join this contest to place orders.'; return; }
  const chk = orderCheck(sym, side, n);
  btn.dataset.mode = 'order';
  btn.className = 'btn btn-block ' + (inflow ? 'btn-sell' : 'btn-buy');
  btn.textContent = submitting ? 'Placing order…' : Number.isInteger(n) && n > 0 ? `${verb} ${intf.format(n)} ${sym}` : verb;
  btn.disabled = !chk.ok || submitting;
  msg.className = 'ticket-msg' + (chk.ok ? '' : ' err');
  if (!submitting) msg.textContent = chk.ok ? 'Market order · fills at the live price.' : chk.msg;
}
$('#side').addEventListener('click', e => { const b = e.target.closest('button[data-side]'); if (!b) return; S.side = b.dataset.side; renderTicket(); });
$('#qty').addEventListener('input', renderTicket);
$('#qty-max').addEventListener('click', () => { $('#qty').value = maxQty(S.sym, S.side); renderTicket(); });
$('#ticket').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = $('#ticket-submit');
  if (btn.dataset.mode === 'join') { const c = activeContest(); if (c) await join(c, btn, true); return; }
  const sym = S.sym, side = S.side, n = Number($('#qty').value);
  if (!orderCheck(sym, side, n).ok) { renderTicket(); return; }
  const p = myPortfolio(); submitting = true; renderTicket();
  const msg = $('#ticket-msg');
  try {
    const { data: { session } } = await sb.auth.getSession();
    const r = await fetch(`${FN}/mc-place-order`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CFG.supabaseKey, Authorization: 'Bearer ' + (session?.access_token || '') }, body: JSON.stringify({ portfolio_id: p.id, symbol: sym, side, qty: n }) });
    const body = await r.json().catch(() => ({}));
    submitting = false;
    if (!r.ok) { renderTicket(); msg.className = 'ticket-msg err'; msg.textContent = body.error || 'The order didn’t go through. Try again.'; return; }
    const f = body.fill;
    toast(`${verbs[f.side]} ${intf.format(f.qty)} ${f.symbol} at ${pfmt(f.price)}.`);
    await loadActivePortfolio(); loadBoard(); loadContests();
  } catch {
    submitting = false; renderTicket(); msg.className = 'ticket-msg err'; msg.textContent = 'Couldn’t reach the order desk. Check your connection, then check Activity before trying again.';
  }
});

/* ---------- Search ---------- */
let searchT = 0, searchSel = -1, searchList = [];
const results = $('#results'), search = $('#search');
function showResults(list) {
  searchList = list; searchSel = list.length ? 0 : -1;
  results.hidden = !list.length; search.setAttribute('aria-expanded', String(!!list.length));
  results.replaceChildren(...list.map((r, i) => h('button', { type: 'button', role: 'option', 'aria-selected': String(i === searchSel), onmousedown: e => e.preventDefault(), onclick: () => pick(r.symbol) }, h('b', null, r.symbol), h('span', null, r.name))));
}
function pick(sym) { showResults([]); search.value = ''; search.blur(); selectSymbol(sym); }
search.addEventListener('input', () => {
  clearTimeout(searchT);
  const q = search.value.trim();
  if (!q || !sb) { showResults([]); return; }
  searchT = setTimeout(async () => { const { data } = await sb.rpc('mc_search_symbols', { q }); if (search.value.trim() === q) showResults(data || []); }, 120);
});
search.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!searchList.length) return; e.preventDefault();
    searchSel = (searchSel + (e.key === 'ArrowDown' ? 1 : -1) + searchList.length) % searchList.length;
    $$('button', results).forEach((b, i) => b.setAttribute('aria-selected', String(i === searchSel)));
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const sym = searchList[searchSel]?.symbol || search.value.trim().toUpperCase();
    if (/^[A-Z][A-Z0-9.]{0,9}$/.test(sym)) pick(sym);
  } else if (e.key === 'Escape') { showResults([]); search.blur(); }
});
search.addEventListener('blur', () => setTimeout(() => showResults([]), 150));
document.addEventListener('keydown', e => { if (e.key === '/' && document.activeElement === document.body && !$('#app').hidden) { e.preventDefault(); search.focus(); } });

/* ---------- Portfolio ---------- */
let pChart = null;
function renderPortfolio() {
  const box = $('#pf-content'); const c = activeContest();
  if (!S.loaded.contests || !S.loaded.mine) { box.replaceChildren(skeleton(5)); return; }
  if (!c) { box.replaceChildren(empty('No contest yet', 'Join a contest or host your own to get a practice balance.', h('button', { class: 'btn btn-gold', onclick: () => go('contests') }, 'Browse contests'))); return; }
  const p = myPortfolio();
  if (!p) { box.replaceChildren(empty('You’re not in ' + c.name, `Join to get ${usd0.format(c.starting_cash)} in practice cash. Highest account value on ${fmtLong(c.ends_on)} wins.`, ...contestActions(c))); return; }
  const s = summary(p, S.positions);
  const head = h('div', { class: 'page-h' }, h('div', null, h('h1', null, 'Portfolio'), h('p', { class: 't2' }, c.name + ' · joined ' + fmtShort(p.joined_at))), h('div', { class: 'actions' }, ...contestActions(c)));
  const fig = (k, v, sub, cls = '') => h('div', { class: cls }, h('div', { class: 'k' }, k), h('div', { class: 'v num' }, v), sub || null);
  const figs = h('section', { class: 'card figs' },
    fig('Account value', usd.format(s.equity), h('div', { class: 's ' + tone(s.gain) }, fmtSigned(s.gain) + ' (' + fmtPct(s.ret) + ') all time'), 'big'),
    fig(S.clock?.is_open ? 'Today' : 'Last session', h('span', { class: tone(s.day) }, fmtSigned(s.day)), h('div', { class: 's ' + tone(s.day) }, fmtPct(s.dayPct))),
    fig('Cash', usd.format(s.cash)), fig('Buying power', usd.format(s.bp)), fig('Invested', usd.format(s.mv)));
  const hist = perfHistory(p, s);
  const chartEl = h('div', { class: 'pchart' });
  const perf = h('section', { class: 'card' }, h('div', { class: 'sec-h' }, h('h2', null, 'Performance'), h('div', { class: 'legend' }, h('span', null, h('i', { style: 'background:#D4A73F' }), 'You'), h('span', null, h('i', { style: 'background:#7C9DE0' }), 'S&P 500 (SPY)'))),
    hist ? chartEl : h('div', { class: 'empty-row', style: 'padding:30px 16px' }, 'Your chart starts after the next market close.'));
  const rows = holdingRows();
  const hold = h('section', { class: 'card' }, h('div', { class: 'sec-h' }, h('h2', null, 'Positions'), h('span', { class: 't3' }, rows.length ? rows.length + ' open' : '')), rows.length ? positionsTable(rows, true) : h('div', { class: 'empty-row' }, 'No open positions yet. Search for a stock to place your first trade.'));
  const held = [...new Set(rows.map(r => r.sym))].slice(0, 30);
  const pnews = h('section', { class: 'card' }, h('div', { class: 'sec-h' }, h('h2', null, 'News for your holdings'), h('span', { class: 't3' }, held.length ? held.slice(0, 6).join(', ') + (held.length > 6 ? ' +' + (held.length - 6) : '') : '')),
    held.length ? newsList(held, 10, 'No recent headlines for the stocks you hold.') : h('div', { class: 'empty-row' }, 'Buy a stock and its headlines will show up here.'));
  const act = h('section', { class: 'card' }, h('div', { class: 'sec-h' }, h('h2', null, 'Activity'), h('span', { class: 't3' }, S.trades.length ? S.trades.length + (S.trades.length === 200 ? '+' : '') + ' trades' : '')), S.trades.length ? activityTable(true) : h('div', { class: 'empty-row' }, 'Your trades will show up here.'));
  if (pChart) { pChart.remove(); pChart = null; }
  box.replaceChildren(h('div', { class: 'page', style: 'padding:0;max-width:none' }, head, figs, perf, hold, pnews, act));
  if (hist && LWC) {
    pChart = LWC.createChart(chartEl, { autoSize: true, layout: { background: { type: 'solid', color: '#101826' }, textColor: '#8B98AC', fontSize: 11 }, grid: { vertLines: { visible: false }, horzLines: { color: '#162133' } },
      rightPriceScale: { borderColor: '#1E2A3C' }, timeScale: { borderColor: '#1E2A3C', fixLeftEdge: true, fixRightEdge: true }, localization: { priceFormatter: v => (v > 0 ? '+' : '') + v.toFixed(2) + '%' }, handleScroll: false, handleScale: false });
    const you = pChart.addAreaSeries({ lineColor: '#D4A73F', topColor: 'rgba(212,167,63,.2)', bottomColor: 'rgba(212,167,63,0)', lineWidth: 2, title: 'You' });
    you.setData(hist.labels.map((d, i) => ({ time: d, value: hist.you[i] * 100 })));
    if (hist.bench) { const b = pChart.addLineSeries({ color: '#7C9DE0', lineWidth: 2, lineStyle: 2, title: 'SPY' }); b.setData(hist.labels.map((d, i) => ({ time: d, value: hist.bench[i] * 100 }))); }
    pChart.timeScale().fitContent();
  }
}
function perfHistory(p, s) {
  const start = +p.starting_cash; const joinDay = etDay(p.joined_at);
  const pts = new Map([[joinDay, start]]);
  for (const x of S.snaps) pts.set(x.day, +x.equity);
  pts.set(etToday(), s.equity);
  const days = [...pts.keys()].sort();
  if (days.length < 2) return null;
  const you = days.map(d => pts.get(d) / start - 1);
  let bench = null;
  if (S.spyDaily?.length) {
    const closes = new Map(S.spyDaily.map(b => [etDay(b.t), b.c]));
    const sorted = [...closes.keys()].sort();
    const closeOn = d => { let v = null; for (const k of sorted) { if (k <= d) v = closes.get(k); else break; } return v; };
    const spyNow = qv('SPY')?.price;
    const series = days.map(d => d === etToday() && spyNow ? spyNow : closeOn(d));
    if (series[0]) bench = series.map(v => (v ?? series[0]) / series[0] - 1);
  }
  return { labels: days, you, bench };
}
async function join(c, btn, stay) {
  if (btn) btn.disabled = true;
  const { error } = await sb.rpc('mc_join_contest', { p_contest: c.id });
  if (error) { toast(error.message); if (btn) btn.disabled = false; return; }
  toast(`You joined ${c.name} with ${usd0.format(c.starting_cash)}.`);
  S.active = c.id; store.set('mc.contest', c.id);
  await Promise.all([loadMine(), loadContests()]);
  loadBoard();
  if (!stay) go('trade');
}
async function leaveContest(c) {
  const { error } = await sb.rpc('mc_leave_contest', { p_contest: c.id });
  if (error) { toast('Couldn’t leave: ' + error.message); return; }
  toast(`You left ${c.name}. Your portfolio in it was deleted.`);
  S.board = []; S.boardFor = ''; S.loaded.board = false;
  await Promise.all([loadMine(), loadContests()]);
  loadBoard();
}

/* ---------- Leaderboard ---------- */
function renderLeaderboard() {
  const box = $('#lb-content'); const c = activeContest();
  if (!S.loaded.contests) { box.replaceChildren(skeleton(6)); return; }
  if (!c) { box.replaceChildren(empty('No contests yet', 'Host one from the Contests page and the standings will show up here.', h('button', { class: 'btn btn-gold', onclick: () => go('contests') }, 'Host a contest'))); return; }
  if (S.boardFor !== c.id && !S.loaded.board) loadBoard();
  const rows = S.boardFor === c.id ? S.board : [];
  const st = status(c);
  const daysLeft = Math.round((pDate(c.ends_on) - pDate(etToday())) / 864e5);
  const head = h('div', { class: 'page-h' },
    h('div', null,
      h('h1', null, c.name, c.is_official ? h('span', { class: 'tag official' }, 'Official') : null),
      c.description ? h('p', { class: 't2' }, c.description) : null,
      h('dl', { class: 'facts' },
        h('div', null, h('dt', null, 'Status'), h('dd', { class: 'status ' + st }, statusLabel[st] + (st === 'live' ? ' · ' + (daysLeft > 0 ? daysLeft + ' day' + (daysLeft === 1 ? '' : 's') + ' left' : 'last day') : ''))),
        h('div', null, h('dt', null, 'Players'), h('dd', null, intf.format(rows.length || c.players))),
        h('div', null, h('dt', null, 'Starting cash'), h('dd', null, usd0.format(c.starting_cash))),
        h('div', null, h('dt', null, 'Dates'), h('dd', null, fmtDate(c.starts_on) + ' – ' + fmtDate(c.ends_on, { month: 'short', day: 'numeric', year: 'numeric' }))),
        h('div', null, h('dt', null, 'Trade fee'), h('dd', null, +c.fee ? usd.format(c.fee) : 'None')),
        h('div', null, h('dt', null, 'Short selling'), h('dd', null, c.allow_shorts ? 'Allowed' : 'Off')))),
    h('div', { class: 'actions' }, ...contestActions(c)));
  let table;
  if (!S.loaded.board && !rows.length) table = skeleton(6);
  else if (!rows.length) table = empty('No players yet', 'Be the first to join. Standings update live while the market is open.');
  else {
    const isMe = r => S.user && r.user_id === S.user.id;
    table = h('section', { class: 'card' }, h('div', { class: 'sec-h' }, h('h2', null, 'Standings'), h('span', { class: 't3' }, S.clock?.is_open ? 'Live' : 'As of the last close')),
      h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' },
        h('thead', null, h('tr', null, h('th', { style: 'width:56px' }, '#'), h('th', null, 'Trader'), h('th', { class: 'r' }, 'Account value'), h('th', { class: 'r' }, 'Return'), h('th', { class: 'r hide-sm' }, S.clock?.is_open ? 'Today' : 'Last session'), h('th', { class: 'r hide-sm' }, 'Positions'))),
        h('tbody', null, rows.map((r, i) => {
          const eq = +r.equity, ret = eq / +r.starting_cash - 1, day = +r.day_change;
          return h('tr', { class: isMe(r) ? 'mine' : '' },
            h('td', null, h('span', { class: 'rank' + (i < 3 ? ' r' + (i + 1) : '') }, i + 1)),
            h('td', null, h('span', { style: 'font-weight:600' }, r.display_name), isMe(r) ? h('span', { class: 'tag you' }, 'You') : null),
            h('td', { class: 'r num' }, usd.format(eq)),
            h('td', { class: 'r num ' + tone(ret) }, fmtPct(ret)),
            h('td', { class: 'r num hide-sm ' + tone(day) }, fmtSigned(day)),
            h('td', { class: 'r num hide-sm' }, r.positions));
        })))));
  }
  box.replaceChildren(h('div', { class: 'page', style: 'padding:0;max-width:none' }, head, table));
}

/* ---------- Contests ---------- */
function renderContests() {
  const box = $('#ct-list');
  $('#ct-count').textContent = S.contests.length ? S.contests.length + ' contest' + (S.contests.length === 1 ? '' : 's') : '';
  if (!S.loaded.contests) box.replaceChildren(h('div', { class: 'empty', style: 'justify-items:stretch' }, h('div', { class: 'skel' }), h('div', { class: 'skel', style: 'width:70%' })));
  else if (!S.contests.length) box.replaceChildren(h('div', { class: 'empty-row' }, 'No contests yet. Host the first one with the form on this page.'));
  else box.replaceChildren(h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' },
    h('thead', null, h('tr', null, h('th', null, 'Contest'), h('th', { class: 'hide-sm' }, 'Dates'), h('th', { class: 'r hide-sm' }, 'Cash'), h('th', { class: 'r' }, 'Players'), h('th', { class: 'r' }, ''))),
    h('tbody', null, S.contests.map(c => {
      const st = status(c); const joined = S.mine.has(c.id); const mine = S.user && c.host_id === S.user.id;
      const acts = [h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => { setActive(c.id); go('leaderboard'); } }, 'Standings')];
      if (joined) acts.push(h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => { setActive(c.id); go('trade'); } }, 'Trade'), confirmBtn('Leave', 'Confirm', () => leaveContest(c)));
      else if (st !== 'ended') acts.push(h('button', { class: 'btn btn-gold btn-sm', type: 'button', onclick: e => join(c, e.currentTarget) }, 'Join'));
      if (mine) acts.push(confirmBtn('Delete', 'Confirm', () => deleteContest(c)));
      return h('tr', { class: 'c-row' + (joined ? ' mine' : '') },
        h('td', { style: 'white-space:normal' },
          h('div', { class: 'c-name' }, c.name, c.is_official ? h('span', { class: 'tag official' }, 'Official') : null),
          h('div', { class: 'c-meta' }, h('span', { class: 'status ' + st }, statusLabel[st]), joined ? ' · You’re in' : null),
          c.description ? h('div', { class: 'c-desc' }, c.description) : null),
        h('td', { class: 'hide-sm t2' }, fmtDate(c.starts_on) + ' – ' + fmtDate(c.ends_on)),
        h('td', { class: 'r num hide-sm' }, usd0.format(c.starting_cash)),
        h('td', { class: 'r num' }, c.players),
        h('td', { class: 'r' }, h('div', { class: 'actions nowrap' }, acts)));
    })))));
  const nm = $('#n-name');
  if (document.activeElement !== nm && !nm.dataset.touched) nm.value = S.profile?.display_name || '';
}
async function deleteContest(c) {
  const { error } = await sb.from('mc_contests').delete().eq('id', c.id);
  if (error) { toast('Couldn’t delete: ' + error.message); return; }
  toast('Contest deleted.'); await loadContests(); await loadMine();
}
$('#host-form').addEventListener('submit', async e => {
  e.preventDefault();
  const msg = $('#h-msg'); msg.className = 'form-msg err';
  const name = $('#h-name').value.trim(), start = $('#h-start').value, end = $('#h-end').value;
  if (!name) { msg.textContent = 'Give your contest a name.'; $('#h-name').focus(); return; }
  if (!start || !end) { msg.textContent = 'Choose a start and end date.'; return; }
  if (end < start) { msg.textContent = 'The end date has to be on or after the start date.'; return; }
  const btn = $('#h-submit'); btn.disabled = true;
  const { data, error } = await sb.from('mc_contests').insert({ name, description: $('#h-desc').value.trim(), host_id: S.user.id, starting_cash: +$('#h-cash').value, fee: +$('#h-fee').value, allow_shorts: $('#h-shorts').checked, starts_on: start, ends_on: end }).select().single();
  btn.disabled = false;
  if (error) { msg.textContent = 'Couldn’t create the contest: ' + error.message; return; }
  msg.className = 'form-msg'; msg.textContent = `Created “${name}”. Join it from the list, then share this site’s link with your players.`;
  $('#h-name').value = ''; $('#h-desc').value = '';
  await loadContests(); setActive(data.id);
});
$('#n-name').addEventListener('input', e => e.target.dataset.touched = '1');
$('#name-form').addEventListener('submit', async e => {
  e.preventDefault();
  const msg = $('#n-msg'); const name = $('#n-name').value.trim();
  if (!name) { msg.className = 'form-msg err'; msg.textContent = 'Enter a name between 1 and 32 characters.'; return; }
  const { error } = await sb.from('mc_profiles').update({ display_name: name }).eq('id', S.user.id);
  if (error) { msg.className = 'form-msg err'; msg.textContent = 'Couldn’t save: ' + error.message; return; }
  msg.className = 'form-msg'; msg.textContent = 'Saved. Leaderboards now show “' + name + '”.';
  delete $('#n-name').dataset.touched; await loadProfile(); accountSig = ''; loadBoard(); render();
});

/* ---------- Login page ---------- */
let authMode = 'in';
function gate() {
  $('#boot').hidden = true;
  const inApp = !!S.user && authMode !== 'reset';
  $('#login').hidden = inApp;
  $('#app').hidden = !inApp;
  if (inApp && S.view === 'trade') setTimeout(() => { loadBars(); }, 0);
}
function setAuthMode(mode) {
  authMode = mode;
  const text = { in: ['Log in', 'Trade any US stock with practice money and compete with your class, club or friends.', 'Log in'],
                 up: ['Create your account', 'Pick a trader name. It’s what other players see on the leaderboard.', 'Create account'],
                 forgot: ['Reset your password', 'Enter your email and we’ll send you a link to set a new password.', 'Send reset link'],
                 reset: ['Set a new password', 'Choose a new password for your account.', 'Save new password'] }[mode];
  $('#auth-title').textContent = text[0]; $('#auth-lede').textContent = text[1]; $('#auth-submit').textContent = text[2];
  $('#auth-tabs').hidden = mode === 'forgot' || mode === 'reset';
  $$('#auth-tabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.mode === mode)));
  $('#auth-name-row').hidden = mode !== 'up';
  $('#auth-email-row').hidden = mode === 'reset';
  $('#auth-pass-row').hidden = mode === 'forgot';
  $('#auth-pass-label').textContent = mode === 'reset' ? 'New password' : 'Password';
  $('#auth-pass').autocomplete = mode === 'in' ? 'current-password' : 'new-password';
  $('#auth-forgot').textContent = mode === 'forgot' ? 'Back to log in' : 'Forgot your password?';
  $('#auth-forgot').hidden = mode === 'up' || mode === 'reset';
  $('#auth-msg').textContent = ''; $('#auth-msg').className = 'form-msg';
}
$('#auth-tabs').addEventListener('click', e => { const b = e.target.closest('button[data-mode]'); if (b) setAuthMode(b.dataset.mode); });
$('#auth-forgot').addEventListener('click', () => setAuthMode(authMode === 'forgot' ? 'in' : 'forgot'));
$('#auth-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (!sb) return;
  const msg = $('#auth-msg'); msg.className = 'form-msg err';
  const email = $('#auth-email').value.trim(), password = $('#auth-pass').value, name = $('#auth-name').value.trim();
  if (authMode !== 'reset' && !/^\S+@\S+\.\S+$/.test(email)) { msg.textContent = 'Enter a valid email address.'; $('#auth-email').focus(); return; }
  if (authMode !== 'forgot' && password.length < 6) { msg.textContent = 'Passwords need at least 6 characters.'; $('#auth-pass').focus(); return; }
  if (authMode === 'up' && !name) { msg.textContent = 'Pick a trader name.'; $('#auth-name').focus(); return; }
  const btn = $('#auth-submit'); btn.disabled = true;
  const here = location.origin + location.pathname;
  let res;
  if (authMode === 'up') res = await sb.auth.signUp({ email, password, options: { data: { display_name: name.slice(0, 32) }, emailRedirectTo: here } });
  else if (authMode === 'in') res = await sb.auth.signInWithPassword({ email, password });
  else if (authMode === 'forgot') res = await sb.auth.resetPasswordForEmail(email, { redirectTo: here });
  else res = await sb.auth.updateUser({ password });
  btn.disabled = false;
  if (res.error) { msg.textContent = res.error.message === 'Invalid login credentials' ? 'That email and password don’t match an account.' : res.error.message; return; }
  msg.className = 'form-msg';
  if (authMode === 'forgot') { msg.textContent = 'If that email has an account, a reset link is on its way.'; return; }
  if (authMode === 'up' && !res.data.session) { msg.textContent = 'Check your email for a confirmation link, then come back and log in.'; return; }
  if (authMode === 'reset') { setAuthMode('in'); toast('Password updated.'); }
  $('#auth-pass').value = '';
  gate();
});
$('#about-close').addEventListener('click', () => $('#about-dlg').close());
function renderLogin() {
  setStatus($('#login-status'));
  $('#login-quotes').replaceChildren(...INDEXES.map(([s, l]) => wlRow(s, l, null)));
}

/* ---------- Routing & render ---------- */
const VIEWS = ['markets', 'trade', 'portfolio', 'leaderboard', 'contests'];
function go(v) { if (location.hash !== '#' + v) location.hash = v; else show(v); }
function show(v) {
  const prev = S.view;
  S.view = VIEWS.includes(v) ? v : 'markets';
  VIEWS.forEach(x => $('#v-' + x).hidden = x !== S.view);
  if (S.view !== 'portfolio' && pChart) { pChart.remove(); pChart = null; }
  render(); window.scrollTo({ top: 0 });
  if (S.view === 'trade' && prev !== 'trade' && S.user) loadBars();
  if (S.view === 'markets' && S.user) loadSparks();
  if (S.view === 'leaderboard' && configured) loadBoard();
  if (configured) pollQuotes();
}
window.addEventListener('hashchange', () => show(location.hash.slice(1)));
$$('.nav button').forEach(b => b.addEventListener('click', () => go(b.dataset.view)));
let rq = 0;
function render() {
  cancelAnimationFrame(rq);
  rq = requestAnimationFrame(() => {
    if (!S.user) { renderLogin(); S.flash.clear(); return; }
    renderTop(); renderNotice();
    if (S.view === 'markets') renderOverview();
    else if (S.view === 'trade') { renderSymbol(); renderToolbar(); renderAcct(); renderTicket(); renderWatchlist(); renderDock(); }
    else if (S.view === 'portfolio') renderPortfolio();
    else if (S.view === 'leaderboard') renderLeaderboard();
    else renderContests();
    S.flash.clear();
  });
}

/* ---------- Boot ---------- */
(function initForm() {
  const t = etToday(); const d = pDate(t); d.setDate(d.getDate() + 28);
  $('#h-start').value = t;
  $('#h-end').value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();
setAuthMode('in');
S.view = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'markets';
VIEWS.forEach(x => $('#v-' + x).hidden = x !== S.view);
if (!configured) { $('#boot').textContent = 'This copy of Tradepit isn’t connected to its database yet.'; }
else {
  pollOverview(); pollQuotes(); loadContests();
  market('bars', { symbol: 'SPY', range: '1Y' }).then(r => { S.spyDaily = r.bars || []; render(); }).catch(() => {});
  let first = true;
  sb.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') setAuthMode('reset');
    const changed = first || (session?.user?.id || null) !== (S.user?.id || null);
    first = false;
    S.user = session?.user || null;
    if (!S.user && authMode === 'reset') setAuthMode('in');
    gate();
    if (changed) setTimeout(async () => { accountSig = ''; contestSig = ''; await loadProfile(); S.loaded.mine = false; await loadMine(); loadBoard(); render(); pollQuotes(); }, 0);
  });
}
})();
