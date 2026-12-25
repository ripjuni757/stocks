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
  for (const k of kids.flat(Infinity)) { if (k == null || k === false) continue; el.append(k instanceof Node ? k : String(k)); }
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
const fmtDT = iso => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const fillEl = (el, ...kids) => el.replaceChildren(...kids.flat().filter(x => x != null && x !== false));
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
// Stocks and ETFs (AAPL), crypto pairs (BTC/USD) and options (OCC symbols such as AAPL270115C00190000).
const OPT_RE = /^([A-Z]{1,6})(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/;
const SYM_RE = /^([A-Z][A-Z0-9.]{0,9}|[A-Z]{2,6}\/USD|[A-Z]{1,6}\d{6}[CP]\d{8})$/;
const kindOf = s => OPT_RE.test(s) ? 'option' : /^[A-Z]{2,6}\/USD$/.test(s) ? 'crypto' : 'stock';
function optParts(s) { const m = OPT_RE.exec(s || ''); return m ? { und: m[1], exp: `20${m[2]}-${m[3]}-${m[4]}`, type: m[5] === 'C' ? 'call' : 'put', strike: +m[6] / 1000 } : null; }
function symLabel(s) { const o = optParts(s); return o ? `${o.und} ${fmtDate(o.exp, { month: 'short', day: 'numeric', year: '2-digit' })} $${+o.strike.toFixed(2)} ${o.type === 'call' ? 'Call' : 'Put'}` : s; }
const symTag = s => h('span', { class: 'sym', title: s }, symLabel(s));
function qtyText(s, q) {
  q = +q; const k = kindOf(s);
  if (k === 'option') { const c = q / 100; return intf.format(c) + (Math.abs(c) === 1 ? ' contract' : ' contracts'); }
  if (k === 'crypto') return q.toLocaleString('en-US', { maximumFractionDigits: 8 });
  return intf.format(q);
}
const unitWord = (s, n = 2) => { const k = kindOf(s); return k === 'option' ? (n === 1 ? 'contract' : 'contracts') : k === 'crypto' ? 'units' : (n === 1 ? 'share' : 'shares'); };
// Theme colors from the stylesheet, for charts.
const cssv = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
function chartBase(extra = {}) {
  return { autoSize: true, layout: { background: { type: 'solid', color: cssv('--chart-bg') || '#0B111C' }, textColor: cssv('--text-3') || '#8B98AC', fontFamily: getComputedStyle(document.body).fontFamily, fontSize: 11, attributionLogo: false },
    grid: { vertLines: { color: cssv('--grid') || '#141E2D' }, horzLines: { color: cssv('--grid') || '#141E2D' } },
    rightPriceScale: { borderColor: cssv('--line') || '#1E2A3C' }, timeScale: { borderColor: cssv('--line') || '#1E2A3C' },
    crosshair: { vertLine: { color: cssv('--text-3'), labelBackgroundColor: cssv('--raise') }, horzLine: { color: cssv('--text-3'), labelBackgroundColor: cssv('--raise') } }, ...extra };
}
// Extensions (theme, chart tools, research, analytics, competitions) register here; see the other script files.
const EXT = { views: {}, dock: {}, setTabs: {}, chart: null, onRender: [], onUser: [], onTheme: [], pfExtra: null, lbExtra: null, ticketExtra: null };
const xc = (m, ...a) => { try { return EXT.chart?.[m]?.(...a); } catch (e) { console.error(e); } };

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
  dock: store.get('tp.dock') || 'positions', side: 'buy', sparks: {}, bars: null, barsKey: '', barsErr: '',
  orders: [], adjs: [], watch: new Set(), alerts: [], notifs: [], final: new Map(), prof: new Map(), tradable: new Map(), otype: 'market',
  trail: 5, prefs: {},
  hostHalted: [], pendingJoin: '',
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
  if (S.user) { set.add(S.sym); S.positions.forEach(p => set.add(p.symbol)); S.watch.forEach(s => set.add(s)); S.orders.forEach(o => o.status === 'open' && set.add(o.symbol)); POPULAR.forEach(s => set.add(s)); }
  return [...set].slice(0, 60);
}
let quoteTimer = 0, polling = false; const asked = new Map();
async function loadNames(syms) {
  const missing = syms.filter(x => !S.names.has(x));
  if (!missing.length) return;
  const { data } = await sb.from('mc_symbols').select('symbol,name,tradable').in('symbol', missing);
  missing.forEach(x => S.names.set(x, ''));
  (data || []).forEach(r => { S.names.set(r.symbol, r.name); S.tradable.set(r.symbol, r.tradable); });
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
  if (!p) { S.positions = []; S.trades = []; S.snaps = []; S.orders = []; S.adjs = []; render(); drawMarks(); return; }
  const [row, pos, tr, sn, od, ad] = await Promise.all([
    sb.from('mc_portfolios').select('*').eq('id', p.id).maybeSingle(),
    sb.from('mc_positions').select('*').eq('portfolio_id', p.id),
    sb.from('mc_trades').select('*').eq('portfolio_id', p.id).order('created_at', { ascending: false }).limit(200),
    sb.from('mc_equity_snapshots').select('day,equity').eq('portfolio_id', p.id).order('day'),
    sb.from('mc_orders').select('*').eq('portfolio_id', p.id).order('created_at', { ascending: false }).limit(100),
    sb.from('mc_adjustments').select('*').eq('portfolio_id', p.id).order('created_at', { ascending: false }).limit(100),
  ]);
  if (row.data) S.mine.set(row.data.contest_id, row.data);
  S.positions = pos.data || []; S.trades = tr.data || []; S.snaps = sn.data || []; S.orders = od.data || []; S.adjs = ad.data || [];
  await loadNames(S.positions.map(x => x.symbol));
  render(); pollQuotes(); drawMarks();
}
async function loadBoard() {
  const c = activeContest(); if (!c || !sb) return;
  const [{ data, error }, fin] = await Promise.all([
    sb.rpc('mc_leaderboard', { p_contest: c.id }),
    c.finalized_at && !S.final.has(c.id) ? sb.from('mc_final_standings').select('*').eq('contest_id', c.id).order('rank') : Promise.resolve(null),
  ]);
  if (fin?.data) S.final.set(c.id, fin.data);
  if (!error && S.active === c.id) { S.board = data || []; S.boardFor = c.id; S.loaded.board = true; render(); }
  if (S.user && c.host_id === S.user.id && S.board.length) loadHostHalted(c);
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
const sessionLabel = q => q && kindOf(q.symbol) === 'crypto' ? 'since midnight UTC' : S.clock?.is_open ? 'today' : (q?.time ? fmtShort(q.time) : 'last close');
function asOfLabel(t) {
  if (!t) return '';
  const closeish = !S.clock?.is_open && fmtTime(t) === '4:00 PM';
  return (closeish ? 'Close ' : 'As of ') + (etDay(t) === etToday() ? '' : fmtShort(t) + ', ') + fmtTime(t) + ' ET';
}
function marketStatusText() {
  const c = S.clock;
  return !c ? 'Market hours unavailable' : c.is_open ? 'Market open · closes ' + fmtTime(c.next_close) : 'Market closed · opens ' + fmtWhen(c.next_open);
}
function setStatus(el, sym) {
  if (!el) return;
  const crypto = sym && kindOf(sym) === 'crypto';
  el.classList.toggle('open', crypto || !!S.clock?.is_open);
  el.querySelector('span:last-child').textContent = crypto ? 'Crypto trades 24/7' : marketStatusText();
}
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
  const asig = (S.user?.id || '') + name + '|' + (S.profile?.email_alerts ? 1 : 0) + (S.features?.email ? 1 : 0);
  if (asig === accountSig) return;
  accountSig = asig;
  const box = $('#account');
  if (!S.user) { box.replaceChildren(); return; }
  const menu = h('div', { class: 'menu', hidden: true },
    h('div', { class: 'who' }, h('b', null, name || 'Trader'), h('span', null, S.user.email || '')),
    h('button', { type: 'button', onclick: () => { menu.hidden = true; go('settings'); } }, 'Settings'),
    h('button', { type: 'button', onclick: () => { menu.hidden = true; go('settings/terms'); } }, 'Market terminology'),
    h('button', { type: 'button', onclick: () => { menu.hidden = true; openAlerts(); } }, 'Price alerts'),
    h('button', { type: 'button', id: 'email-toggle', onclick: e => { e.stopPropagation(); toggleEmail(); } }, emailLabel()),
    h('button', { type: 'button', onclick: () => { menu.hidden = true; $('#about-dlg').showModal(); } }, 'How prices work'),
    h('button', { type: 'button', onclick: async () => { menu.hidden = true; await sb.auth.signOut(); } }, 'Log out'));
  box.replaceChildren(h('button', { class: 'me-btn', type: 'button', 'aria-haspopup': 'menu', 'aria-label': 'Account menu', onclick: e => { e.stopPropagation(); $('#notif').hidden = true; menu.hidden = !menu.hidden; } }, (name || S.user.email || '?')[0].toUpperCase()), menu);
}
$('#contest-select').addEventListener('change', e => setActive(e.target.value));
document.addEventListener('click', () => { const m = $('#account .menu'); if (m) m.hidden = true; $('#notif').hidden = true; });
function renderNotice() {
  const el = $('#notice'); let msg = '';
  if (S.notice) msg = S.notice; else if (S.mkErr && !S.quotes.size) msg = S.mkErr;
  el.hidden = !msg; el.textContent = msg;
}

/* ---------- Chart ---------- */
let chart = null, cSeries = null, lSeries = null, vSeries = null, prevLine = null;
function chartTheme() {
  const up = cssv('--up') || '#22B07D', down = cssv('--down') || '#F0525A', gold = cssv('--gold') || '#D4A73F';
  return { up, down, gold, base: chartBase({ rightPriceScale: { borderColor: cssv('--line'), scaleMargins: { top: 0.08, bottom: 0.24 }, minimumWidth: 72 }, timeScale: { borderColor: cssv('--line'), rightOffset: 4, barSpacing: 7 } }) };
}
function ensureChart() {
  if (chart || !LWC) return;
  const t = chartTheme();
  chart = LWC.createChart($('#chart'), { ...t.base, layout: { ...t.base.layout, attributionLogo: true }, crosshair: { mode: LWC.CrosshairMode.Normal, ...t.base.crosshair }, localization: { priceFormatter: p => pnum(p) } });
  cSeries = chart.addCandlestickSeries({ upColor: t.up, downColor: t.down, borderVisible: false, wickUpColor: t.up, wickDownColor: t.down, priceLineColor: t.gold });
  lSeries = chart.addAreaSeries({ lineColor: t.gold, topColor: 'rgba(212,167,63,.22)', bottomColor: 'rgba(212,167,63,0)', lineWidth: 2, priceLineColor: t.gold, visible: false });
  vSeries = chart.addHistogramSeries({ priceFormat: { type: 'volume' }, priceScaleId: 'vol', lastValueVisible: false, priceLineVisible: false });
  chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
  chart.subscribeCrosshairMove(p => { renderOhlc(p?.time != null ? p.seriesData.get(cSeries) : null, p?.time != null ? p.seriesData.get(vSeries) : null); xc('crosshair', p); });
  xc('init', chart);
}
// Re-color every chart after a theme change.
function applyChartTheme() {
  if (chart) {
    const t = chartTheme();
    chart.applyOptions({ layout: t.base.layout, grid: t.base.grid, rightPriceScale: { borderColor: cssv('--line') }, timeScale: { borderColor: cssv('--line') }, crosshair: t.base.crosshair });
    cSeries.applyOptions({ upColor: t.up, downColor: t.down, wickUpColor: t.up, wickDownColor: t.down, priceLineColor: t.gold });
    lSeries.applyOptions({ lineColor: t.gold, priceLineColor: t.gold });
    if (S.bars) vSeries.setData(S.bars.map(b => ({ time: b.time, value: b.volume, color: volColor(b) })));
  }
  for (const c of [pChart, lbChart]) if (c) { const b = chartBase(); c.applyOptions({ layout: { ...b.layout, background: { type: 'solid', color: cssv('--panel') } }, grid: { horzLines: b.grid.horzLines }, rightPriceScale: b.rightPriceScale, timeScale: b.timeScale }); }
  EXT.onTheme.forEach(f => f());
}
const volColor = b => b.close >= b.open ? (cssv('--up-vol') || 'rgba(34,176,125,.35)') : (cssv('--down-vol') || 'rgba(240,82,90,.35)');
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
    S.bars = (r.bars || []).map(b => ({ time: toTime(b.t), ts: Date.parse(b.t), open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v }))
      .filter(b => !seen.has(b.time) && seen.add(b.time));
  } catch (e) { if (S.barsKey === key) { S.bars = []; S.barsErr = e.message; } }
  drawChart();
}
function drawChart() {
  ensureChart(); if (!chart) return;
  const note = $('#chart-note'); const bars = S.bars || [];
  if (!bars.length) { note.hidden = false; note.textContent = S.barsErr || 'No price history for this range.'; cSeries.setData([]); lSeries.setData([]); vSeries.setData([]); xc('draw'); return; }
  note.hidden = true;
  const candles = S.ctype === 'candles';
  chart.applyOptions({ timeScale: { timeVisible: !!INTRADAY[S.range], secondsVisible: false } });
  cSeries.applyOptions({ visible: candles }); lSeries.applyOptions({ visible: !candles });
  cSeries.setData(bars.map(b => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close })));
  lSeries.setData(bars.map(b => ({ time: b.time, value: b.close })));
  vSeries.setData(bars.map(b => ({ time: b.time, value: b.volume, color: volColor(b) })));
  if (prevLine) { cSeries.removePriceLine(prevLine); prevLine = null; }
  const q = qv(S.sym);
  if (S.range === '1D' && q?.prev && kindOf(S.sym) === 'stock') prevLine = cSeries.createPriceLine({ price: q.prev, color: cssv('--text-3'), lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: 'Prev close' });
  liveCandle(true);
  xc('draw'); drawMarks();
  chart.timeScale().fitContent();
  renderOhlc(null, null);
}
// While the market is open, extend the chart with the live price (server candles lag 15 minutes).
function liveCandle(silent) {
  if (!chart || !S.bars?.length || !(S.clock?.is_open || kindOf(S.sym) === 'crypto')) return;
  const tf = INTRADAY[S.range]; if (!tf) return;
  const q = qv(S.sym); if (!q || !q.time || (kindOf(S.sym) !== 'crypto' && etDay(q.time) !== etToday())) return;
  const t = Math.floor(etSeconds(Date.parse(q.time)) / (tf * 60)) * tf * 60;
  const last = S.bars[S.bars.length - 1];
  if (t < last.time) return;
  let bar;
  if (t === last.time) { bar = last; bar.close = q.price; bar.high = Math.max(bar.high, q.price); bar.low = Math.min(bar.low, q.price); }
  else { bar = { time: t, ts: last.ts + (t - last.time) * 1000, open: last.close, high: Math.max(last.close, q.price), low: Math.min(last.close, q.price), close: q.price, volume: 0 }; S.bars.push(bar); }
  cSeries.update({ time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close });
  lSeries.update({ time: bar.time, value: bar.close });
  if (!silent) { renderOhlc(null, null); xc('live', bar); }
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
$('#ctype').addEventListener('click', e => { const b = e.target.closest('button[data-t]'); if (!b) return; setCtype(b.dataset.t); });
function setCtype(t) { S.ctype = t; store.set('tp.ctype', S.ctype); renderToolbar(); drawChart(); }
function setRange(r) { S.range = r; store.set('tp.range', S.range); renderToolbar(); loadBars(); }
function renderToolbar() {
  $$('#ranges button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.r === S.range)));
  $$('#ctype button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.t === S.ctype)));
  $$('#dock-tabs button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.d === S.dock)));
  xc('toolbar');
  const open = S.orders.filter(o => o.status === 'open').length;
  const ob = $('#dock-tabs button[data-d=orders]'); if (ob) ob.textContent = open ? 'Orders · ' + open : 'Orders';
}

/* ---------- Trade workspace ---------- */
function selectSymbol(sym) {
  sym = String(sym || '').toUpperCase(); if (!sym) return;
  const changed = sym !== S.sym;
  S.sym = sym; store.set('tp.sym', sym);
  if (changed) {
    const held = +(S.positions.find(p => p.symbol === sym)?.qty || 0);
    const k = kindOf(sym);
    S.side = held < 0 ? 'cover' : 'buy'; $('#qty').value = held ? Math.abs(k === 'option' ? held / 100 : held) : k === 'option' ? 1 : k === 'crypto' ? '' : 10; $('#ticket-msg').textContent = ''; $('#o-price').value = ''; $('#o-limit').value = ''; $('#o-tp').value = ''; $('#o-sl').value = '';
    xc('symbol', sym);
  }
  if (S.view !== 'trade') go('trade'); else { render(); }
  loadBars();
  if (!S.quotes.has(sym) || changed) market('quotes', { symbols: sym }).then(r => { (r.quotes || []).forEach(setQuote); loadNames([sym]); if (S.otype !== 'market' && !(+$('#o-price').value > 0) && S.sym === sym) { const q = qv(sym); if (q) $('#o-price').value = q.price < 1 ? q.price.toFixed(4) : q.price.toFixed(2); } render(); drawChart(); }).catch(() => {});
}
const openStock = selectSymbol;
function renderSymbol() {
  const q = qv(S.sym);
  $('#s-sym').textContent = symLabel(S.sym);
  const op = optParts(S.sym);
  $('#s-name').textContent = op ? `Option on ${op.und} · 1 contract = 100 shares · expires ${fmtLong(op.exp)}` : q?.name || S.names.get(S.sym) || '';
  const last = $('#s-last'); last.textContent = q ? pnum(q.price) : '–'; last.className = 'px' + flashCls(S.sym);
  const ch = $('#s-chg'); ch.className = 'ch ' + (q ? tone(q.chg) : 'flat'); ch.textContent = q ? chgText(q.chg, q.chgPct) + ' ' + sessionLabel(q) : '';
  $('#s-asof').textContent = q ? asOfLabel(q.time) : '';
  const ne = stockProfile(S.sym)?.next_earnings; const chip = $('#s-earn');
  const soon = ne && (pDate(ne.date) - pDate(etToday())) / 864e5 <= 45;
  chip.hidden = !soon; if (soon) { chip.textContent = 'Earnings ' + earnDate(ne, true); chip.title = 'Next earnings report' + (ne.eps_forecast != null ? ` · EPS estimate $${ne.eps_forecast.toFixed(2)}` : ''); }
  setStatus($('#s-status'), S.sym);
  $('#t-sym').textContent = symLabel(S.sym);
  const on = S.watch.has(S.sym); const star = $('#s-star');
  star.setAttribute('aria-pressed', String(on)); star.title = on ? 'Remove from watchlist' : 'Add to watchlist'; star.setAttribute('aria-label', star.title);
  $('#s-alert').classList.toggle('on', S.alerts.some(a => a.symbol === S.sym));
  document.title = q ? `${S.sym} ${pnum(q.price)} ${fmtPct(q.chgPct)} · Tradepit` : 'Tradepit';
}
function renderAcct() {
  const box = $('#acct'); const c = activeContest(); const p = myPortfolio();
  if (!c) { fillEl(box, h('div', { class: 't2' }, S.loaded.contests ? 'No contests yet.' : 'Loading…'), S.loaded.contests ? h('button', { class: 'btn btn-gold btn-sm', type: 'button', onclick: () => go('contests') }, 'Host or join a contest') : null); return; }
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
  const mine = [...S.watch];
  const kids = [h('div', { class: 'grp' }, 'My watchlist'), ...(mine.length ? mine.map(s => wlRow(s, null, () => selectSymbol(s))) : [h('div', { class: 'wl-hint' }, 'Star a stock next to its name to keep it here.')]),
    h('div', { class: 'grp' }, 'Indexes'), ...INDEXES.map(([s, l]) => wlRow(s, l, () => selectSymbol(s)))];
  const held = S.positions.map(p => p.symbol);
  if (held.length) kids.push(h('div', { class: 'grp' }, 'Your holdings'), ...held.map(s => wlRow(s, null, () => selectSymbol(s))));
  kids.push(h('div', { class: 'grp' }, 'Popular'), ...POPULAR.filter(s => !held.includes(s) && !S.watch.has(s)).map(s => wlRow(s, null, () => selectSymbol(s))));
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
    h('thead', null, h('tr', null, h('th', null, 'Symbol'), h('th', { class: 'r' }, 'Quantity'), h('th', { class: 'r hide-sm' }, 'Avg cost'), h('th', { class: 'r' }, 'Price'), h('th', { class: 'r' }, 'Market value'), h('th', { class: 'r' }, 'Total P&L'), full ? h('th', { class: 'r hide-sm' }, S.clock?.is_open ? 'Today' : 'Last session') : null)),
    h('tbody', null, rows.map(r => h('tr', { class: 'link', onclick: () => selectSymbol(r.sym) },
      h('td', null, symTag(r.sym), r.qty < 0 ? h('span', { class: 'tag short' }, 'Short') : null, kindOf(r.sym) !== 'stock' ? h('span', { class: 'tag' }, kindOf(r.sym) === 'option' ? 'Option' : 'Crypto') : null, S.tradable.get(r.sym) === false ? h('span', { class: 'tag halt', title: 'Not trading. The host can settle this position.' }, 'Not trading') : null, full ? h('span', { class: 'co' }, r.q?.name || ' ') : null),
      h('td', { class: 'r num' }, qtyText(r.sym, Math.abs(r.qty))),
      h('td', { class: 'r num hide-sm t2' }, pnum(r.avg)),
      h('td', { class: 'r num' + flashCls(r.sym) }, pnum(r.px)),
      h('td', { class: 'r num' }, usd.format(r.mv)),
      h('td', { class: 'r num ' + tone(r.gain) }, fmtSigned(r.gain) + ' (' + fmtPct(r.gainPct) + ')'),
      full ? h('td', { class: 'r num hide-sm ' + tone(r.day) }, fmtSigned(r.day)) : null)))));
}
const ADJ_LABEL = { option_expired: 'Option expired', split: 'Split', dividend: 'Dividend', stock_dividend: 'Stock dividend', spin_off: 'Spin-off', rename: 'Symbol change', cash_merger: 'Acquired', stock_merger: 'Merger', worthless: 'Removed', settled: 'Settled' };
function activityTable(full) {
  const items = [...S.trades.map(t => ({ at: t.created_at, t })), ...S.adjs.map(a => ({ at: a.created_at, a }))].sort((x, y) => y.at.localeCompare(x.at)).slice(0, full ? 200 : 50);
  return h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' },
    h('thead', null, h('tr', null, h('th', null, 'Time'), h('th', null, 'Order'), h('th', { class: 'r' }, 'Quantity'), h('th', { class: 'r' }, 'Price'), h('th', { class: 'r' }, 'Amount'))),
    h('tbody', null, items.map(({ t, a }) => {
      if (a) {
        const dq = a.qty_before != null && a.qty_after != null ? +a.qty_after - +a.qty_before : 0; const cash = +a.cash_change;
        return h('tr', { class: 'link', title: a.note, onclick: () => selectSymbol(a.symbol) },
          h('td', { class: 'num t2' }, fmtDT(a.created_at)),
          h('td', { style: 'white-space:normal' }, h('span', { class: 'gold' }, ADJ_LABEL[a.kind] || a.kind), ' ', h('span', { class: 'sym' }, a.symbol), h('span', { class: 'co' }, a.note)),
          h('td', { class: 'r num' }, dq ? (dq > 0 ? '+' : '−') + qtyText(a.symbol, Math.abs(dq)) : '–'),
          h('td', { class: 'r num' }, '–'),
          h('td', { class: 'r num ' + tone(cash) }, cash ? fmtSigned(cash) : '–'));
      }
      const out = t.side === 'buy' || t.side === 'cover';
      const amt = +t.qty * +t.price + (out ? +t.fee : -t.fee);
      return h('tr', { class: 'link', onclick: () => selectSymbol(t.symbol) },
        h('td', { class: 'num t2' }, fmtDT(t.created_at)),
        h('td', null, h('span', { class: out ? 'up' : 'down' }, verbs[t.side] || t.side), ' ', symTag(t.symbol), t.note ? h('span', { class: 'co', title: t.note }, '“' + t.note + '”') : null),
        h('td', { class: 'r num' }, qtyText(t.symbol, +t.qty)),
        h('td', { class: 'r num' }, pnum(+t.price)),
        h('td', { class: 'r num' }, (out ? '−' : '+') + usd.format(amt)));
    }))));
}
function renderDock() {
  const box = $('#dock');
  if (S.dock === 'positions') {
    const rows = holdingRows();
    box.replaceChildren(rows.length ? positionsTable(rows, false) : h('div', { class: 'empty-row' }, myPortfolio() ? 'No open positions. Pick a symbol and place an order.' : 'Join a contest to start trading.'));
  } else if (S.dock === 'orders') {
    box.replaceChildren(S.orders.length ? ordersTable(false) : h('div', { class: 'empty-row' }, myPortfolio() ? 'No limit or stop orders. Choose Limit or Stop on the order ticket to place one.' : 'Join a contest to trade.'));
  } else if (S.dock === 'activity') {
    box.replaceChildren(S.trades.length || S.adjs.length ? activityTable(false) : h('div', { class: 'empty-row' }, 'Your filled orders will show up here.'));
  } else if (S.dock === 'news') {
    box.replaceChildren(newsList([optParts(S.sym)?.und || S.sym], 12, 'No recent headlines for ' + symLabel(S.sym) + '.'));
  } else if (EXT.dock[S.dock]) {
    EXT.dock[S.dock].render(box);
  } else {
    const q = qv(S.sym); const pr = stockProfile(S.sym);
    const kv = (k, v, cls = '') => h('div', null, h('dt', null, k), h('dd', { class: 'num ' + cls }, v));
    const r = v => v == null ? '–' : fmtPct(v);
    const pos52 = pr?.high52 && pr?.low52 && q ? (q.price - pr.low52) / ((pr.high52 - pr.low52) || 1) : null;
    fillEl(box, h('dl', { class: 'kv', style: 'margin:0' },
      kv('Open', pnum(q?.open)), kv('Day high', pnum(q?.high)), kv('Day low', pnum(q?.low)), kv('Prev close', pnum(q?.prev)),
      kv('52-week high', pnum(pr?.high52)), kv('52-week low', pnum(pr?.low52)),
      kv('Avg volume (30 days)', pr?.avg_volume ? compact.format(pr.avg_volume) : '–'), kv('Exchange', pr?.exchange || '–'),
      kv('1 month', r(pr?.ret_1m), tone(pr?.ret_1m || 0)), kv('3 months', r(pr?.ret_3m), tone(pr?.ret_3m || 0)),
      kv('Year to date', r(pr?.ret_ytd), tone(pr?.ret_ytd || 0)), kv('1 year', r(pr?.ret_1y), tone(pr?.ret_1y || 0))),
      pos52 != null ? h('div', { class: 'range52' }, h('span', { class: 't3' }, '52-week range'), h('div', { class: 'bar' }, h('i', { style: `left:${Math.max(0, Math.min(1, pos52)) * 100}%` })), h('span', { class: 't3 num' }, pnum(pr.low52) + ' – ' + pnum(pr.high52))) : null,
      pr && pr.tradable === false ? h('p', { class: 'warn' }, S.sym + ' isn’t trading right now (delisted, halted or acquired). Positions in it keep their last price until the contest host settles them.') : null);
  }
}
function wlRowFrom(x, volume) {
  const pct = Number.isFinite(x.percent_change) ? x.percent_change / 100 : null;
  return h('button', { type: 'button', class: 'wl-row', onclick: () => selectSymbol(x.symbol) },
    h('span', null, h('span', { class: 's' }, x.symbol), volume ? h('span', { class: 'n' }, compact.format(x.volume) + ' shares') : null),
    h('span', { class: 'p num' }, pnum(x.price)),
    h('span', { class: 'c num ' + (pct == null ? 'flat' : tone(pct)) }, pct == null ? '' : fmtPct(pct)));
}
$('#dock-tabs').addEventListener('click', e => { const b = e.target.closest('button[data-d]'); if (!b) return; setDock(b.dataset.d); });
function setDock(d) { S.dock = d; store.set('tp.dock', S.dock); renderToolbar(); renderDock(); }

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
  renderEarningsCal();
}

/* ---------- Order ticket ---------- */
// Quantity typed on the ticket: shares for stocks, contracts for options (100 shares each), units for crypto (fractions ok).
function parseQty(sym, raw) {
  const k = kindOf(sym), n = Number(raw);
  if (!(n > 0) || !Number.isFinite(n)) return { err: k === 'option' ? 'Enter how many contracts.' : k === 'crypto' ? 'Enter an amount above 0.' : 'Enter a whole number of shares.' };
  if (k === 'crypto') { if (Math.round(n * 1e8) / 1e8 !== n) return { err: 'Crypto amounts go to 8 decimal places.' }; return { n, qty: n }; }
  if (!Number.isInteger(n)) return { err: k === 'option' ? 'Options trade in whole contracts.' : 'Enter a whole number of shares.' };
  return { n, qty: k === 'option' ? n * 100 : n };
}
const heldQty = sym => +(S.positions.find(x => x.symbol === sym)?.qty || 0);
// Rules every order shares, market or pending.
function baseCheck(sym, side, pq) {
  const c = activeContest(); const fail = m => ({ ok: false, msg: m }); const k = kindOf(sym); const lbl = symLabel(sym);
  if (!c) return fail('Pick a contest first.');
  if (!myPortfolio()) return fail('Join ' + c.name + ' to trade.');
  if (status(c) === 'ended') return fail('This contest has ended.');
  if (pq.err) return fail(pq.err);
  if (k === 'option' && !c.allow_options && (side === 'buy' || side === 'short')) return fail('Options trading is off in this contest.');
  if (k === 'crypto' && !c.allow_crypto && side === 'buy') return fail('Crypto trading is off in this contest.');
  if (k === 'crypto' && (side === 'short' || side === 'cover')) return fail('Crypto can’t be sold short in Tradepit.');
  const op = optParts(sym); if (op && op.exp < etToday()) return fail('This option has expired.');
  const held = heldQty(sym), n = pq.qty;
  if (side === 'buy' && held < 0) return fail('You’re short ' + lbl + '. Use Cover to buy it back.');
  if (side === 'sell' && held <= 0) return fail('You don’t own any ' + lbl + '.');
  if (side === 'sell' && n > held + 1e-9) return fail('You own ' + qtyText(sym, held) + (k === 'stock' ? ' shares.' : '.'));
  if (side === 'short' && !c.allow_shorts) return fail('Short selling is off in this contest.');
  if (side === 'short' && held > 0) return fail('Sell your ' + lbl + ' before shorting it.');
  if (side === 'cover' && held >= 0) return fail('You have no short position in ' + lbl + '.');
  if (side === 'cover' && n > -held + 1e-9) return fail('You’re short ' + qtyText(sym, -held) + '.');
  return { ok: true };
}
function orderCheck(sym, side, pq) {
  const c = activeContest(); const q = qv(sym); const fail = m => ({ ok: false, msg: m });
  const b = baseCheck(sym, side, pq); if (!b.ok) return b;
  const st = status(c);
  if (st === 'upcoming') return fail('Trading in this contest opens ' + fmtLong(c.starts_on) + '.');
  if (kindOf(sym) !== 'crypto' && S.clock && !S.clock.is_open) return fail('Market closed. Market orders open ' + fmtWhen(S.clock.next_open) + '. Other order types can be placed now.');
  if (!q) return fail('Waiting for a live price…');
  const p = myPortfolio(); const s = summary(p, S.positions); const fee = +c.fee; const gross = pq.qty * q.price;
  if (side === 'buy' && gross + fee > s.bp) return fail('Not enough buying power. Max about ' + maxQtyText(sym, side) + '.');
  if (side === 'short' && s.shortLiab + gross > s.equity) return fail('Shorts can’t exceed your account value. Max about ' + maxQtyText(sym, side) + '.');
  if (side === 'cover' && gross + fee > s.cash) return fail('Not enough cash to cover.');
  return { ok: true };
}
// Largest quantity, in ticket units (shares, contracts or crypto units).
function maxQty(sym, side) {
  const p = myPortfolio(); const q = qv(sym); const c = activeContest(); if (!p || !q || !c) return 0;
  const k = kindOf(sym), per = k === 'option' ? 100 : 1, round = v => k === 'crypto' ? Math.floor(v * 1e6) / 1e6 : Math.floor(v);
  const s = summary(p, S.positions); const held = heldQty(sym); const fee = +c.fee; const unit = q.price * per;
  if (side === 'buy') return Math.max(0, round((s.bp - fee) / unit));
  if (side === 'sell') return Math.max(0, held / per);
  if (side === 'short') return held > 0 ? 0 : Math.max(0, round((s.equity - s.shortLiab) / unit));
  return Math.max(0, Math.min(-held / per, round((s.cash - fee) / unit)));
}
const maxQtyText = (sym, side) => { const m = maxQty(sym, side); return kindOf(sym) === 'option' ? qtyText(sym, m * 100) : qtyText(sym, m) + (kindOf(sym) === 'stock' ? ' shares' : ''); };
let submitting = false;
const exitsWanted = () => !$('#o-exits').hidden && $('#o-exits').open;
function exitPrices() { const tp = Number($('#o-tp').value), sl = Number($('#o-sl').value); return { tp: tp > 0 ? tp : null, sl: sl > 0 ? sl : null }; }
function exitCheck(side, ref) {
  if (!exitsWanted()) return { ok: true };
  const { tp, sl } = exitPrices();
  if (!tp && !sl) return { ok: false, msg: 'Enter a take-profit or stop-loss price, or close the exits section.' };
  if (!ref) return { ok: true };
  if (side === 'buy' && ((tp && tp <= ref) || (sl && sl >= ref))) return { ok: false, msg: 'For a buy, the take-profit goes above ' + pfmt(ref) + ' and the stop-loss below it.' };
  if (side === 'short' && ((tp && tp >= ref) || (sl && sl <= ref))) return { ok: false, msg: 'For a short, the take-profit goes below ' + pfmt(ref) + ' and the stop-loss above it.' };
  return { ok: true };
}
function pendingCheck(sym, side, pq) {
  const c = activeContest(); const fail = m => ({ ok: false, msg: m }); const ot = S.otype;
  const b = baseCheck(sym, side, pq); if (!b.ok) return b;
  const px = Number($('#o-price').value), lim = Number($('#o-limit').value), trail = Number($('#o-trail').value);
  if (ot === 'trailing') { if (!(trail >= 0.1 && trail <= 50)) return fail('Choose a trail between 0.1% and 50%.'); }
  else if (!(px > 0)) return fail('Enter a ' + (ot === 'limit' ? 'limit' : 'stop') + ' price.');
  if (ot === 'stop_limit' && !(lim > 0)) return fail('Enter the limit price: the worst price you’ll accept once the stop triggers.');
  const ex = exitCheck(side, ot === 'limit' ? px : null); if (!ex.ok) return ex;
  const up = side === 'buy' || side === 'cover';
  const verb = { buy: 'Buys', sell: 'Sells', short: 'Shorts', cover: 'Covers' }[side];
  const lbl = symLabel(sym);
  const when = ot === 'limit' ? (up ? `at ${pfmt(px)} or lower` : `at ${pfmt(px)} or higher`)
    : ot === 'stop' ? (up ? `once it rises to ${pfmt(px)} or higher` : `once it falls to ${pfmt(px)} or lower`)
    : ot === 'stop_limit' ? (up ? `once it rises to ${pfmt(px)}, then only at ${pfmt(lim)} or lower` : `once it falls to ${pfmt(px)}, then only at ${pfmt(lim)} or higher`)
    : (up ? `if it rises ${trail}% from its lowest price after you place this` : `if it falls ${trail}% from its highest price after you place this`);
  const cadence = kindOf(sym) === 'crypto' ? 'checked every 2 minutes, any time of day' : 'checked every 15 seconds while the market is open';
  return { ok: true, msg: `${verb} ${lbl} ${when}, ${cadence}.` + (exitsWanted() ? ' Exits start once it fills; when one fills, the other is canceled.' : '') + (status(c) === 'upcoming' ? ' Contest trading starts ' + fmtLong(c.starts_on) + '.' : '') };
}
function renderTicket() {
  const sym = S.sym, side = S.side, k = kindOf(sym);
  const pq = parseQty(sym, $('#qty').value);
  const q = qv(sym); const c = activeContest(); const fee = +(c?.fee || 0); const p = myPortfolio();
  const ot = S.otype, pending = ot !== 'market', px = Number($('#o-price').value);
  $$('#otype button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.t === ot)));
  $('#o-px-row').hidden = !pending; $('#o-px-label').textContent = ot === 'limit' ? 'Limit price' : 'Stop price';
  $('#o-price-f').hidden = ot === 'trailing'; $('#o-limit-f').hidden = ot !== 'stop_limit'; $('#o-trail-f').hidden = ot !== 'trailing';
  $('#qty-label').textContent = k === 'option' ? 'Contracts (100 shares each)' : k === 'crypto' ? 'Amount (units)' : 'Shares';
  const qi = $('#qty'); qi.step = k === 'crypto' ? 'any' : '1'; qi.min = k === 'crypto' ? '0' : '1'; qi.inputMode = k === 'crypto' ? 'decimal' : 'numeric';
  $$('#side button').forEach(b => { b.setAttribute('aria-pressed', String(b.dataset.side === side)); b.hidden = (b.dataset.side === 'short' || b.dataset.side === 'cover') && ((c && !c.allow_shorts) || k === 'crypto'); });
  $('#o-exits').hidden = !(side === 'buy' || side === 'short') || !(ot === 'market' || ot === 'limit');
  const unit = pending ? (ot === 'stop_limit' ? Number($('#o-limit').value) || px : px > 0 ? px : q ? q.price : 0) : q ? q.price : 0;
  const gross = unit && !pq.err ? pq.qty * unit : 0; const inflow = side === 'sell' || side === 'short';
  const line = (k2, v, cls) => h('div', { class: cls || null }, h('dt', null, k2), h('dd', { class: 'num' }, v));
  fillEl($('#lines'),
    line(k === 'crypto' || S.clock?.is_open ? 'Market price' : 'Last close', q ? pnum(q.price) + (k === 'option' ? ' /share' : '') : '–'),
    k === 'option' && q ? line('Per contract', usd.format(q.price * 100)) : null,
    line('Fee', fee ? usd.format(fee) : 'None'), line(inflow ? 'Est. proceeds' : 'Est. cost', usd.format(inflow ? Math.max(0, gross - fee) : gross + fee), 'total'));
  const pos = S.positions.find(x => x.symbol === sym); const held = +(pos?.qty || 0);
  $('#pos-line').textContent = !p ? '' : held > 0 ? `Position: ${qtyText(sym, held)}${k === 'stock' ? ' shares' : ''} · avg ${pnum(pos.avg_price)}` : held < 0 ? `Position: short ${qtyText(sym, -held)} · avg ${pnum(pos.avg_price)}` : `Buying power ${usd.format(summary(p, S.positions).bp)}`;
  const msg = $('#ticket-msg'), btn = $('#ticket-submit');
  const verb = { buy: 'Buy', sell: 'Sell', short: 'Short', cover: 'Cover' }[side];
  if (c && !p && status(c) !== 'ended') { btn.dataset.mode = 'join'; btn.className = 'btn btn-block btn-gold'; btn.textContent = 'Join ' + c.name; btn.disabled = false; msg.className = 'ticket-msg'; msg.textContent = 'Join this contest to place orders.'; return; }
  let chk = pending ? pendingCheck(sym, side, pq) : orderCheck(sym, side, pq);
  if (chk.ok && !pending) { const ex = exitCheck(side, q?.price); if (!ex.ok) chk = ex; }
  btn.dataset.mode = 'order';
  btn.className = 'btn btn-block ' + (inflow ? 'btn-sell' : 'btn-buy');
  const label = pending ? `${OTYPE[ot]} ${verb.toLowerCase()}` : verb;
  const amount = pq.err ? '' : k === 'option' ? `${intf.format(pq.n)} ${unitWord(sym, pq.n)}` : k === 'crypto' ? qtyText(sym, pq.n) : intf.format(pq.n);
  btn.textContent = submitting ? 'Placing order…' : amount ? `${label} ${amount} ${k === 'option' ? '' : sym}`.trim() : label;
  btn.disabled = !chk.ok || submitting;
  msg.className = 'ticket-msg' + (chk.ok ? '' : ' err');
  if (!submitting) msg.textContent = chk.ok ? (pending ? chk.msg : (k === 'option' ? 'Market order · buys at the ask, sells at the bid (indicative, delayed prices).' : 'Market order · fills at the live price.') + (exitsWanted() ? ' Your exits start right after it fills.' : '')) : chk.msg;
  EXT.ticketExtra?.();
}
$('#side').addEventListener('click', e => { const b = e.target.closest('button[data-side]'); if (!b) return; S.side = b.dataset.side; renderTicket(); });
['#qty', '#o-price', '#o-limit', '#o-trail', '#o-tp', '#o-sl'].forEach(id => $(id).addEventListener('input', renderTicket));
$('#o-exits').addEventListener('toggle', renderTicket);
function setOtype(t) {
  S.otype = t;
  const q = qv(S.sym); const fmt = v => v < 1 ? v.toFixed(4) : v.toFixed(2);
  if (t !== 'market' && t !== 'trailing' && q && !(+$('#o-price').value > 0)) $('#o-price').value = fmt(q.price);
  if (t === 'stop_limit' && q && !(+$('#o-limit').value > 0)) $('#o-limit').value = fmt(q.price);
  if (t === 'trailing' && !(+$('#o-trail').value > 0)) $('#o-trail').value = S.trail;
  renderTicket();
}
$('#otype').addEventListener('click', e => { const b = e.target.closest('button[data-t]'); if (b) setOtype(b.dataset.t); });
$('#qty-max').addEventListener('click', () => { $('#qty').value = maxQty(S.sym, S.side); renderTicket(); });
$('#ticket').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = $('#ticket-submit');
  if (btn.dataset.mode === 'join') { const c = activeContest(); if (c) await join(c, btn, true); return; }
  const sym = S.sym, side = S.side, pq = parseQty(sym, $('#qty').value), lbl = symLabel(sym);
  const msg = $('#ticket-msg'); const note = $('#o-note').value.trim() || null;
  const exits = exitsWanted() ? exitPrices() : null;
  const done = async () => { $('#o-note').value = ''; if (exits) { $('#o-tp').value = ''; $('#o-sl').value = ''; $('#o-exits').open = false; } await loadActivePortfolio(); renderToolbar(); };
  if (S.otype !== 'market') {
    if (!pendingCheck(sym, side, pq).ok) { renderTicket(); return; }
    const ot = S.otype, px = Number($('#o-price').value), trail = Number($('#o-trail').value);
    submitting = true; renderTicket();
    if (ot === 'trailing') S.trail = trail;
    const { error } = await sb.rpc('mc_place_order', { p_portfolio: myPortfolio().id, p_symbol: sym, p_side: side, p_type: ot, p_qty: pq.qty, p_price: ot === 'trailing' ? null : px, p_tif: $('#o-tif').value,
      p_limit: ot === 'stop_limit' ? Number($('#o-limit').value) : null, p_trail_pct: ot === 'trailing' ? trail : null, p_take_profit: exits?.tp ?? null, p_stop_loss: exits?.sl ?? null, p_note: note });
    submitting = false;
    if (error) { renderTicket(); msg.className = 'ticket-msg err'; msg.textContent = error.message; return; }
    toast(`${OTYPE[ot]} order placed: ${side} ${qtyText(sym, pq.qty)} ${lbl}${ot === 'trailing' ? ` with a ${trail}% trail` : ` at ${pfmt(px)}`}.`);
    setDock('orders');
    await done();
    return;
  }
  if (!orderCheck(sym, side, pq).ok) { renderTicket(); return; }
  const p = myPortfolio(); submitting = true; renderTicket();
  try {
    const { data: { session } } = await sb.auth.getSession();
    const r = await fetch(`${FN}/mc-place-order`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CFG.supabaseKey, Authorization: 'Bearer ' + (session?.access_token || '') }, body: JSON.stringify({ portfolio_id: p.id, symbol: sym, side, qty: pq.qty, note }) });
    const body = await r.json().catch(() => ({}));
    submitting = false;
    if (!r.ok) { renderTicket(); msg.className = 'ticket-msg err'; msg.textContent = body.error || 'The order didn’t go through. Try again.'; return; }
    const f = body.fill;
    toast(`${verbs[f.side]} ${qtyText(f.symbol, f.qty)} ${symLabel(f.symbol)} at ${pfmt(f.price)}.`);
    if (exits) {
      const { error } = await sb.rpc('mc_place_exits', { p_portfolio: p.id, p_symbol: sym, p_take_profit: exits.tp, p_stop_loss: exits.sl });
      if (error) toast('Filled, but the exits weren’t placed: ' + error.message); else setDock('orders');
    }
    await done(); loadBoard(); loadContests();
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
    if (SYM_RE.test(sym)) pick(sym);
  } else if (e.key === 'Escape') { showResults([]); search.blur(); }
});
search.addEventListener('blur', () => setTimeout(() => showResults([]), 150));
document.addEventListener('keydown', e => { if (e.key === '/' && document.activeElement === document.body && !$('#app').hidden) { e.preventDefault(); search.focus(); } });

/* ---------- Portfolio ---------- */
let pChart = null;
const panelChart = (el, extra = {}) => { const b = chartBase(); return LWC.createChart(el, { ...b, layout: { ...b.layout, background: { type: 'solid', color: cssv('--panel') } }, grid: { vertLines: { visible: false }, horzLines: b.grid.horzLines },
  timeScale: { ...b.timeScale, fixLeftEdge: true, fixRightEdge: true }, localization: { priceFormatter: v => (v > 0 ? '+' : '') + v.toFixed(2) + '%' }, handleScroll: false, handleScale: false, ...extra }); };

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
  const perf = h('section', { class: 'card' }, h('div', { class: 'sec-h' }, h('h2', null, 'Performance'), h('div', { class: 'legend' }, h('span', null, h('i', { style: 'background:var(--gold)' }), 'You'), h('span', null, h('i', { style: 'background:var(--blue)' }), 'S&P 500 (SPY)'))),
    hist ? chartEl : h('div', { class: 'empty-row', style: 'padding:30px 16px' }, 'Your chart starts after the next market close.'));
  const rows = holdingRows();
  const hold = h('section', { class: 'card' }, h('div', { class: 'sec-h' }, h('h2', null, 'Positions'), h('span', { class: 't3' }, rows.length ? rows.length + ' open' : '')), rows.length ? positionsTable(rows, true) : h('div', { class: 'empty-row' }, 'No open positions yet. Search for a stock to place your first trade.'));
  const held = [...new Set(rows.map(r => r.sym))].slice(0, 30);
  const upcoming = holdingsEarnings(held);
  const pearn = held.length ? h('section', { class: 'card' }, h('div', { class: 'sec-h' }, h('h2', null, 'Upcoming earnings'), h('span', { class: 't3' }, 'For stocks you hold')),
    upcoming == null ? h('div', { class: 'empty-row' }, 'Loading…') : upcoming.length ? earningsTable(upcoming, { dates: true }) : h('div', { class: 'empty-row' }, 'None of your holdings has a report scheduled in the next few weeks.')) : null;
  const pnews = h('section', { class: 'card' }, h('div', { class: 'sec-h' }, h('h2', null, 'News for your holdings'), h('span', { class: 't3' }, held.length ? held.slice(0, 6).join(', ') + (held.length > 6 ? ' +' + (held.length - 6) : '') : '')),
    held.length ? newsList(held, 10, 'No recent headlines for the stocks you hold.') : h('div', { class: 'empty-row' }, 'Buy a stock and its headlines will show up here.'));
  const openN = S.orders.filter(o => o.status === 'open').length;
  const ords = S.orders.length ? h('section', { class: 'card' }, h('div', { class: 'sec-h' }, h('h2', null, 'Orders'), h('span', { class: 't3' }, openN ? openN + ' open' : 'None open')), ordersTable(true)) : null;
  const act = h('section', { class: 'card' }, h('div', { class: 'sec-h' }, h('h2', null, 'Activity'), h('span', { class: 't3' }, S.trades.length ? S.trades.length + (S.trades.length === 200 ? '+' : '') + ' trades' : '')), S.trades.length || S.adjs.length ? activityTable(true) : h('div', { class: 'empty-row' }, 'Your trades will show up here.'));
  if (pChart) { pChart.remove(); pChart = null; }
  const extra = EXT.pfExtra ? EXT.pfExtra(p, s, hist) : null;
  box.replaceChildren(h('div', { class: 'page', style: 'padding:0;max-width:none' }, head, figs, perf, extra?.afterPerf || null, hold, extra?.afterHold || null, ords, pearn, pnews, act, extra?.end || null));
  if (hist && LWC) {
    pChart = panelChart(chartEl);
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
  const live = S.boardFor === c.id ? S.board : [];
  const fin = c.finalized_at ? S.final.get(c.id) : null;
  const rows = fin ? fin.map(f => ({ ...f, day_change: null, positions: null })) : live;
  const st = status(c);
  const daysLeft = Math.round((pDate(c.ends_on) - pDate(etToday())) / 864e5);
  const isMe = r => S.user && r.user_id === S.user.id;
  const facts = contestFacts(c, rows.length || c.players);
  facts.prepend(h('div', null, h('dt', null, 'Status'), h('dd', { class: 'status ' + st }, statusLabel[st] + (st === 'live' ? ' · ' + (daysLeft > 0 ? daysLeft + ' day' + (daysLeft === 1 ? '' : 's') + ' left' : 'last day') : ''))));
  const joinedOrHost = S.mine.has(c.id) || (S.user && c.host_id === S.user.id);
  const head = h('div', { class: 'page-h' },
    h('div', null,
      h('h1', null, c.name, c.is_official ? h('span', { class: 'tag official' }, 'Official') : null, c.visibility === 'private' ? h('span', { class: 'tag' }, 'Private') : null),
      c.description ? h('p', { class: 't2' }, c.description) : null, facts),
    h('div', { class: 'actions' }, joinedOrHost && st !== 'ended' ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => copyInvite(c) }, 'Invite players') : null, ...contestActions(c)));
  let banner = null;
  if (fin && fin.length) {
    const w = fin[0], wret = +w.equity / +w.starting_cash - 1; const me = fin.find(isMe);
    banner = h('section', { class: 'card winner' },
      h('div', { class: 'trophy', 'aria-hidden': 'true' }, '🏆'),
      h('div', null, h('div', { class: 't3' }, 'Final results · ' + fmtLong(c.ends_on)),
        h('div', { class: 'w-name' }, w.display_name, ' wins'),
        h('div', { class: 't2' }, usd.format(+w.equity) + ' · ', h('span', { class: tone(wret) }, fmtPct(wret))),
        me && me.rank > 1 ? h('div', { class: 't2' }, `You finished #${me.rank} of ${fin.length}.`) : null));
  } else if (st === 'ended') banner = h('section', { class: 'card' }, h('div', { class: 'empty-row' }, 'Final standings are being tallied after the close.'));
  let table;
  if (!S.loaded.board && !rows.length) table = skeleton(6);
  else if (!rows.length) table = empty('No players yet', 'Be the first to join. Standings update live while the market is open.');
  else {
    table = h('section', { class: 'card' }, h('div', { class: 'sec-h' }, h('h2', null, fin ? 'Final standings' : 'Standings'), h('span', { class: 't3' }, fin ? 'Frozen at the final close' : S.clock?.is_open ? 'Live · click a player for details' : 'As of the last close · click a player for details')),
      h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' },
        h('thead', null, h('tr', null, h('th', { style: 'width:56px' }, '#'), h('th', null, 'Trader'), h('th', { class: 'r' }, 'Account value'), h('th', { class: 'r' }, 'Return'),
          fin ? null : h('th', { class: 'r hide-sm' }, S.clock?.is_open ? 'Today' : 'Last session'), fin ? null : h('th', { class: 'r hide-sm' }, 'Positions'))),
        h('tbody', null, rows.map((r, i) => {
          const eq = +r.equity, ret = eq / +r.starting_cash - 1, day = +r.day_change;
          return h('tr', { class: 'link' + (isMe(r) ? ' mine' : ''), onclick: () => openPlayer(c, r) },
            h('td', null, h('span', { class: 'rank' + (i < 3 ? ' r' + (i + 1) : '') }, i + 1)),
            h('td', null, h('span', { style: 'font-weight:600' }, r.display_name), isMe(r) ? h('span', { class: 'tag you' }, 'You') : null),
            h('td', { class: 'r num' }, usd.format(eq)),
            h('td', { class: 'r num ' + tone(ret) }, fmtPct(ret)),
            fin ? null : h('td', { class: 'r num hide-sm ' + tone(day) }, fmtSigned(day)),
            fin ? null : h('td', { class: 'r num hide-sm' }, r.positions));
        })))));
  }
  const hist = rows.length ? historyCard(c, rows) : null;
  const extra = EXT.lbExtra ? EXT.lbExtra(c, rows) : null;
  box.replaceChildren(h('div', { class: 'page', style: 'padding:0;max-width:none' }, head, banner, extra?.top || null, hostCard(c), table, extra?.mid || null, hist, extra?.end || null));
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
      if ((joined || mine) && st !== 'ended') acts.push(h('button', { class: 'btn btn-ghost btn-sm', type: 'button', title: 'Copy the invite link (code ' + c.join_code + ')', onclick: () => copyInvite(c) }, 'Invite'));
      if (joined) acts.push(h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => { setActive(c.id); go('trade'); } }, 'Trade'), confirmBtn('Leave', 'Confirm', () => leaveContest(c)));
      else if (st !== 'ended') acts.push(h('button', { class: 'btn btn-gold btn-sm', type: 'button', onclick: e => join(c, e.currentTarget) }, 'Join'));
      if (mine) acts.push(confirmBtn('Delete', 'Confirm', () => deleteContest(c)));
      return h('tr', { class: 'c-row' + (joined ? ' mine' : '') },
        h('td', { style: 'white-space:normal' },
          h('div', { class: 'c-name' }, c.name, c.is_official ? h('span', { class: 'tag official' }, 'Official') : null, c.visibility === 'private' ? h('span', { class: 'tag' }, 'Private') : null),
          h('div', { class: 'c-meta' }, h('span', { class: 'status ' + st }, statusLabel[st]), joined ? ' · You’re in' : null, mine ? ' · You host' : null, rulesList(c).length ? h('span', { class: 'c-rules' }, ' · ' + rulesList(c).join(' · ')) : null),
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
  const syms = $('#h-symbols').value.split(/[\s,;]+/).map(x => x.trim().toUpperCase()).filter(Boolean);
  const bad = syms.filter(x => !/^[A-Z][A-Z0-9.]{0,9}$/.test(x));
  if (bad.length) { msg.textContent = 'Check the stock list: ' + bad.slice(0, 3).join(', ') + ' isn’t a symbol. Use symbols like SPY, AAPL.'; return; }
  const opt = id => $(id).value === '' ? null : +$(id).value;
  const btn = $('#h-submit'); btn.disabled = true;
  const { data, error } = await sb.from('mc_contests').insert({ name, description: $('#h-desc').value.trim(), host_id: S.user.id, starting_cash: +$('#h-cash').value, fee: +$('#h-fee').value, allow_shorts: $('#h-shorts').checked, starts_on: start, ends_on: end,
    allow_options: $('#h-options').checked, allow_crypto: $('#h-crypto').checked, teams_enabled: $('#h-teams').checked, chat_enabled: $('#h-chat').checked,
    visibility: $('#h-vis').value, max_position_pct: opt('#h-maxpos'), min_price: opt('#h-minprice'), max_trades_per_day: opt('#h-maxtrades'), allowed_symbols: syms.length ? syms : null }).select().single();
  btn.disabled = false;
  if (error) { msg.textContent = 'Couldn’t create the contest: ' + error.message; return; }
  msg.className = 'form-msg';
  msg.replaceChildren(`Created “${name}”. Join code `, h('b', { class: 'code-inline' }, data.join_code), '. ', h('button', { type: 'button', class: 'link-btn', onclick: () => copyInvite(data) }, 'Copy invite link'), ' and send it to your players. Join it yourself from the list if you want to play too.');
  $('#h-name').value = ''; $('#h-desc').value = ''; $('#h-symbols').value = '';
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

/* ---------- Chart overlays: alerts and open orders (drawings and indicators: chart.js) ---------- */
let marks = [];
function drawMarks() {
  if (!chart) return;
  for (const [s, l] of marks) { try { s.removePriceLine(l); } catch {} }
  marks = [];
  const add = (price, color, title, style = 2) => { if (!(+price > 0)) return; for (const s of [cSeries, lSeries]) marks.push([s, s.createPriceLine({ price: +price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title })]); };
  S.alerts.filter(a => a.symbol === S.sym).forEach(a => add(a.price, cssv('--gold'), 'Alert'));
  S.orders.filter(o => (o.status === 'open' || o.status === 'held') && o.symbol === S.sym).forEach(o => {
    const color = o.side === 'buy' || o.side === 'cover' ? cssv('--up') : cssv('--down');
    const px = o.type === 'trailing' && o.high_water ? (o.side === 'sell' ? o.high_water * (1 - o.trail_pct / 100) : o.high_water * (1 + o.trail_pct / 100)) : (o.stop_price ?? o.limit_price);
    add(px, color, `${orderTypeText(o)} ${o.side}${o.status === 'held' ? ' (waiting)' : ''}`);
  });
  xc('marks');
}

/* ---------- Stock profile (52-week range, returns) ---------- */
const profLoading = new Set();
function stockProfile(sym) {
  const hit = S.prof.get(sym);
  if (!hit && !profLoading.has(sym) && configured) {
    profLoading.add(sym);
    market('profile', { symbol: sym }).then(r => { S.prof.set(sym, r); if (r.tradable === false) S.tradable.set(sym, false); render(); }).catch(() => {}).finally(() => profLoading.delete(sym));
  }
  return hit || null;
}

/* ---------- Orders ---------- */
const cap1 = t => t.charAt(0).toUpperCase() + t.slice(1);
function orderStatus(o) {
  if (o.status === 'filled') return 'Filled at ' + pnum(o.fill_price);
  if (o.status === 'rejected') return 'Not filled';
  return cap1(o.status);
}
const OTYPE = { limit: 'Limit', stop: 'Stop', stop_limit: 'Stop-limit', trailing: 'Trailing stop' };
const orderTypeText = o => OTYPE[o.type] || cap1(o.type);
function orderPriceText(o) {
  if (o.type === 'trailing') { const hw = +o.high_water, p = +o.trail_pct / 100; return (+o.trail_pct) + '% trail' + (hw ? ' · stop ' + pnum(o.side === 'sell' ? hw * (1 - p) : hw * (1 + p)) : ''); }
  if (o.type === 'stop_limit') return 'Stop ' + pnum(o.stop_price) + ' · limit ' + pnum(o.limit_price);
  return pnum(o.limit_price ?? o.stop_price);
}
function ordersTable(full) {
  const open = S.orders.filter(o => o.status === 'open' || o.status === 'held'); const done = S.orders.filter(o => o.status !== 'open' && o.status !== 'held').slice(0, full ? 50 : 20);
  const row = o => h('tr', { class: 'link', onclick: () => selectSymbol(o.symbol) },
    h('td', { class: 'num t2 hide-sm' }, fmtDT(o.created_at)),
    h('td', null, h('span', { class: o.side === 'buy' || o.side === 'cover' ? 'up' : 'down' }, cap1(o.side)), ' ', symTag(o.symbol),
      h('span', { class: 'co' }, orderTypeText(o) + ' · ' + (o.tif === 'gtc' ? 'until canceled' : 'today only') + (o.status === 'held' ? ' · waits for the entry to fill' : o.oco_group ? ' · one cancels the other' : ''))),
    h('td', { class: 'r num' }, qtyText(o.symbol, +o.qty)),
    h('td', { class: 'r num' }, orderPriceText(o)),
    h('td', { class: 'r', style: 'white-space:normal' }, o.status === 'open' || o.status === 'held'
      ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: e => { e.stopPropagation(); cancelOrder(o, e.currentTarget); } }, 'Cancel')
      : h('span', { class: 'ost ' + o.status, title: o.reason || '' }, orderStatus(o), o.status === 'rejected' && o.reason ? h('span', { class: 'co' }, o.reason) : null)));
  const head = h('thead', null, h('tr', null, h('th', { class: 'hide-sm' }, 'Placed'), h('th', null, 'Order'), h('th', { class: 'r' }, 'Quantity'), h('th', { class: 'r' }, 'Price'), h('th', { class: 'r' }, 'Status')));
  return h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' }, head, h('tbody', null,
    open.length ? null : h('tr', null, h('td', { colspan: 5, class: 't3' }, 'No open orders.')), open.map(row),
    done.length ? h('tr', { class: 'grp-row' }, h('td', { colspan: 5 }, 'Recent')) : null, done.map(row))));
}
async function cancelOrder(o, btn) {
  btn.disabled = true;
  const { error } = await sb.rpc('mc_cancel_order', { p_order: o.id });
  if (error) { toast(error.message); btn.disabled = false; }
  else toast(`Canceled your ${orderTypeText(o).toLowerCase()} order for ${symLabel(o.symbol)}.`);
  await loadActivePortfolio(); renderToolbar();
}

/* ---------- Watchlist ---------- */
$('#s-star').addEventListener('click', async () => {
  if (!S.user) return;
  const sym = S.sym, on = S.watch.has(sym);
  on ? S.watch.delete(sym) : S.watch.add(sym); render();
  const { error } = on ? await sb.from('mc_watchlist').delete().eq('user_id', S.user.id).eq('symbol', sym) : await sb.from('mc_watchlist').insert({ user_id: S.user.id, symbol: sym });
  if (error) { on ? S.watch.add(sym) : S.watch.delete(sym); toast(error.message); render(); }
  else toast(on ? `${sym} removed from your watchlist.` : `${sym} added to your watchlist.`);
});

/* ---------- Price alerts ---------- */
function openAlerts() {
  const q = qv(S.sym);
  $('#alert-title').textContent = 'Price alerts';
  $('#alert-now').textContent = q ? `${S.sym} is at ${pfmt(q.price)}. You’ll get a notification (the bell at the top) when it reaches your price. Prices are checked every 15 seconds while the market is open.` : `Set a price for ${S.sym}.`;
  $('#a-price').value = q ? (q.price * 1.05).toFixed(q.price < 1 ? 4 : 2) : ''; $('#a-dir').value = 'above'; $('#a-msg').textContent = '';
  $('#alert-form').querySelector('button[type=submit]').textContent = 'Create alert for ' + S.sym;
  renderAlertList(); $('#alert-dlg').showModal();
}
$('#s-alert').addEventListener('click', openAlerts);
$('#s-earn').addEventListener('click', () => { S.dock = 'stats'; store.set('tp.dock', 'stats'); renderToolbar(); renderDock(); $('#dock').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
$('#a-price').addEventListener('input', () => { const q = qv(S.sym); const v = +$('#a-price').value; if (q && v > 0) $('#a-dir').value = v >= q.price ? 'above' : 'below'; });
function renderAlertList() {
  const list = S.alerts.slice().sort((a, b) => a.symbol.localeCompare(b.symbol) || a.price - b.price);
  $('#alert-list').replaceChildren(h('div', { class: 'sec-h' }, h('h2', null, 'Your active alerts'), h('span', { class: 't3' }, list.length + ' of 50')),
    list.length ? h('div', null, list.map(a => h('div', { class: 'dlg-row' },
      h('span', null, h('b', { class: 'sym' }, a.symbol), ' ' + (a.direction === 'above' ? 'at or above ' : 'at or below '), h('span', { class: 'num' }, pfmt(a.price))),
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: async e => {
        const btn = e.currentTarget; btn.disabled = true;
        const { error } = await sb.from('mc_alerts').delete().eq('id', a.id);
        if (error) { toast(error.message); btn.disabled = false; return; }
        S.alerts = S.alerts.filter(x => x.id !== a.id); renderAlertList(); drawMarks(); render();
      } }, 'Delete')))) : h('div', { class: 'empty-row' }, 'No active alerts.'));
}
$('#alert-form').addEventListener('submit', async e => {
  e.preventDefault();
  const price = +$('#a-price').value, msg = $('#a-msg'); msg.className = 'form-msg err';
  if (!(price > 0)) { msg.textContent = 'Enter a price above $0.'; return; }
  const { data, error } = await sb.from('mc_alerts').insert({ user_id: S.user.id, symbol: S.sym, direction: $('#a-dir').value, price }).select().single();
  if (error) { msg.textContent = error.message; return; }
  S.alerts.push(data); msg.className = 'form-msg'; msg.textContent = `Alert set: ${S.sym} ${data.direction === 'above' ? 'at or above' : 'at or below'} ${pfmt(price)}.`;
  renderAlertList(); drawMarks(); render(); pollQuotes();
});
$$('dialog [data-close]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));

/* ---------- Notifications ---------- */
let notifInit = false, notifMax = 0;
const REFRESH_KINDS = ['fill', 'rejected', 'split', 'dividend', 'rename', 'cash_merger', 'stock_merger', 'worthless', 'settled', 'final'];
function setNotifs(rows) {
  const newest = rows.reduce((m, r) => Math.max(m, +r.id), 0);
  if (notifInit && newest > notifMax) {
    const fresh = rows.filter(r => +r.id > notifMax && !r.read_at);
    if (fresh.length) {
      toast(fresh[0].title + (fresh.length > 1 ? ` (and ${fresh.length - 1} more)` : ''));
      if (fresh.some(r => REFRESH_KINDS.includes(r.kind))) { loadActivePortfolio(); loadBoard(); }
    }
  }
  notifInit = true; notifMax = Math.max(notifMax, newest);
  const wasUnread = new Set(S.notifs.filter(n => n._new).map(n => n.id));
  S.notifs = rows.map(n => ({ ...n, _new: wasUnread.has(n.id) }));
  renderBell();
}
async function loadExtras() {
  if (!S.user || !sb) { S.watch = new Set(); S.alerts = []; S.notifs = []; renderBell(); return; }
  const [w, a, n] = await Promise.all([
    sb.from('mc_watchlist').select('symbol,added_at').order('added_at'),
    sb.from('mc_alerts').select('*').is('triggered_at', null).order('created_at'),
    sb.from('mc_notifications').select('*').order('created_at', { ascending: false }).limit(30),
  ]);
  S.watch = new Set((w.data || []).map(r => r.symbol)); S.alerts = a.data || [];
  setNotifs(n.data || []);
  render(); drawMarks(); pollQuotes();
}
async function pollNotifs() {
  if (!S.user || !configured || document.hidden) return;
  const [n, a] = await Promise.all([
    sb.from('mc_notifications').select('*').order('created_at', { ascending: false }).limit(30),
    sb.from('mc_alerts').select('*').is('triggered_at', null).order('created_at'),
  ]);
  if (n.data) setNotifs(n.data);
  if (a.data && a.data.length !== S.alerts.length) { S.alerts = a.data; drawMarks(); render(); }
}
setInterval(pollNotifs, 30000);
function renderBell() {
  const unread = S.notifs.filter(n => !n.read_at).length;
  const b = $('#bell-n'); b.hidden = !unread; b.textContent = unread > 9 ? '9+' : String(unread);
  const box = $('#notif'); if (box.hidden) return;
  box.replaceChildren(
    h('div', { class: 'notif-h' }, h('b', null, 'Notifications'), h('button', { type: 'button', class: 'link-btn', onclick: () => { box.hidden = true; openAlerts(); } }, S.alerts.length ? `${S.alerts.length} price alert${S.alerts.length === 1 ? '' : 's'}` : 'Set a price alert')),
    S.notifs.length ? h('div', { class: 'notif-list' }, S.notifs.map(n => h('button', { type: 'button', class: 'notif-it' + (n._new || !n.read_at ? ' unread' : ''),
      onclick: () => { box.hidden = true; if (n.kind === 'final' && n.contest_id) { setActive(n.contest_id); go('leaderboard'); } else if (n.symbol) selectSymbol(n.symbol); } },
      h('div', { class: 'n-t' }, n.title), n.body ? h('div', { class: 'n-b' }, n.body) : null, h('div', { class: 'n-w t3' }, ago(n.created_at)))))
      : h('div', { class: 'empty-row' }, 'Order fills, price alerts, dividends, splits and final results show up here.'));
}
$('#bell').addEventListener('click', async e => {
  e.stopPropagation();
  const box = $('#notif'); const m = $('#account .menu'); if (m) m.hidden = true;
  box.hidden = !box.hidden;
  if (box.hidden) return;
  S.notifs = S.notifs.map(n => ({ ...n, _new: n._new || !n.read_at }));
  renderBell();
  if (S.notifs.some(n => !n.read_at)) {
    await sb.rpc('mc_mark_notifications_read');
    const t = new Date().toISOString(); S.notifs = S.notifs.map(n => ({ ...n, read_at: n.read_at || t })); renderBell();
  }
});
$('#notif').addEventListener('click', e => e.stopPropagation());

/* ---------- Contest rules, invites, join by code ---------- */
function rulesList(c) {
  const out = [];
  if (c.max_position_pct) out.push(`Max ${+c.max_position_pct}% of your account in one stock`);
  if (c.min_price) out.push(`Only stocks priced at ${usd.format(c.min_price)} or more`);
  if (c.max_trades_per_day) out.push(`${c.max_trades_per_day} trades a day`);
  if (c.allowed_symbols?.length) out.push(`Only ${c.allowed_symbols.length <= 8 ? c.allowed_symbols.join(', ') : c.allowed_symbols.slice(0, 8).join(', ') + ` and ${c.allowed_symbols.length - 8} more`}`);
  return out;
}
const inviteLink = c => location.origin + location.pathname + '#join=' + c.join_code;
async function copyInvite(c) {
  const link = inviteLink(c);
  try { await navigator.clipboard.writeText(link); toast(`Invite link copied. Join code: ${c.join_code}`); }
  catch { prompt('Copy this invite link:', link); }
}
function contestFacts(c, players) {
  const rules = rulesList(c);
  return h('dl', { class: 'facts' },
    h('div', null, h('dt', null, 'Dates'), h('dd', null, fmtDate(c.starts_on) + ' – ' + fmtDate(c.ends_on, { month: 'short', day: 'numeric', year: 'numeric' }))),
    h('div', null, h('dt', null, 'Players'), h('dd', null, intf.format(players))),
    h('div', null, h('dt', null, 'Starting cash'), h('dd', null, usd0.format(c.starting_cash))),
    h('div', null, h('dt', null, 'Trade fee'), h('dd', null, +c.fee ? usd.format(c.fee) : 'None')),
    h('div', null, h('dt', null, 'Short selling'), h('dd', null, c.allow_shorts ? 'Allowed' : 'Off')),
    h('div', null, h('dt', null, 'Options · crypto'), h('dd', null, (c.allow_options === false ? 'Off' : 'On') + ' · ' + (c.allow_crypto === false ? 'Off' : 'On'))),
    c.teams_enabled ? h('div', null, h('dt', null, 'Teams'), h('dd', null, 'On')) : null,
    rules.length ? h('div', { class: 'wide' }, h('dt', null, 'Rules'), h('dd', null, rules.join(' · '))) : null);
}
async function openJoin(raw) {
  const code = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  const body = $('#join-body'); body.replaceChildren(h('div', { class: 'skel' }), h('div', { class: 'skel', style: 'width:60%;margin-top:10px' }));
  if (!$('#join-dlg').open) $('#join-dlg').showModal();
  const { data, error } = await sb.rpc('mc_contest_by_code', { p_code: code });
  const c = Array.isArray(data) ? data[0] : null;
  if (error || !c) { body.replaceChildren(h('p', null, `No contest has the code ${code || '(blank)'}. Check it with your host.`)); return; }
  const st = status(c);
  let action;
  if (c.joined) action = h('button', { class: 'btn btn-gold', type: 'button', onclick: () => { $('#join-dlg').close(); setActive(c.id); go('trade'); } }, 'Go to this contest');
  else if (st === 'ended') action = h('span', { class: 't2' }, 'This contest has ended.');
  else action = h('button', { class: 'btn btn-gold', type: 'button', onclick: async e => {
    const btn = e.currentTarget; btn.disabled = true;
    const r = await sb.rpc('mc_join_by_code', { p_code: code });
    if (r.error) { toast(r.error.message); btn.disabled = false; return; }
    $('#join-dlg').close(); toast(`You joined ${c.name} with ${usd0.format(c.starting_cash)}.`);
    S.active = c.id; store.set('mc.contest', c.id);
    await Promise.all([loadMine(), loadContests()]); loadBoard(); go('trade');
  } }, `Join with ${usd0.format(c.starting_cash)}`);
  fillEl(body, 
    h('h3', { class: 'jn' }, c.name, c.visibility === 'private' ? h('span', { class: 'tag' }, 'Private') : null, h('span', { class: 'status ' + st }, ' ' + statusLabel[st])),
    c.description ? h('p', { class: 't2' }, c.description) : null,
    contestFacts(c, c.players),
    c.joined ? h('p', { class: 't2' }, 'You’re already in this contest.') : null,
    h('div', { class: 'actions' }, action));
}
$('#code-form').addEventListener('submit', e => {
  e.preventDefault();
  const v = $('#j-code').value.trim(); const msg = $('#j-msg');
  if (!/^[A-Za-z0-9]{6}$/.test(v)) { msg.className = 'form-msg err'; msg.textContent = 'Join codes are 6 letters and numbers.'; return; }
  msg.textContent = ''; openJoin(v);
});
function takeJoinHash() {
  const m = /^#join=([A-Za-z0-9]{1,12})$/.exec(location.hash);
  if (!m) return false;
  S.pendingJoin = m[1];
  history.replaceState(null, '', location.pathname + location.search + '#contests');
  return true;
}

/* ---------- Leaderboard extras: history, players, host tools ---------- */
let lbChart = null, lbHistKey = '', lbHistEl = null, histRows = [], histLoaded = '';
const HIST_COLORS = ['#D4A73F', '#22B07D', '#7C9DE0', '#C084FC', '#F59E0B', '#F0525A'];
async function loadHistory(c, rows, key) {
  lbHistKey = key;
  const ids = rows.map(r => r.portfolio_id);
  const { data } = ids.length ? await sb.from('mc_equity_snapshots').select('portfolio_id,day,equity').in('portfolio_id', ids).order('day') : { data: [] };
  if (lbHistKey !== key) return;
  histRows = data || []; histLoaded = key;
  if (lbChart) { lbChart.remove(); lbChart = null; }
  lbHistEl = null;
  render();
}
function historyCard(c, rows) {
  const top = rows.slice(0, 5); const me = rows.find(r => S.user && r.user_id === S.user.id);
  if (me && !top.includes(me)) top.push(me);
  if (!top.length) return null;
  const key = c.id + ':' + top.map(r => r.portfolio_id).join(',');
  if (key !== lbHistKey) { loadHistory(c, top, key); return null; }
  if (histLoaded !== key) return null;
  if (lbHistEl) return lbHistEl;
  if (lbChart) { lbChart.remove(); lbChart = null; }
  const days = [...new Set(histRows.map(x => x.day))].sort();
  const today = etToday();
  if (!days.includes(today) && today >= c.starts_on && today <= c.ends_on) days.push(today);
  const legend = h('div', { class: 'legend' }, top.map((r, i) => h('span', null, h('i', { style: 'background:' + HIST_COLORS[i % HIST_COLORS.length] }), r.display_name)));
  const el = h('div', { class: 'pchart' });
  lbHistEl = h('section', { class: 'card' }, h('div', { class: 'sec-h' }, h('h2', null, 'Return over time'), legend),
    days.length < 2 ? h('div', { class: 'empty-row', style: 'padding:24px 16px' }, 'The chart fills in after each market close.') : el);
  if (days.length >= 2 && LWC) {
    lbChart = panelChart(el);
    top.forEach((r, i) => {
      const pts = new Map(histRows.filter(x => x.portfolio_id === r.portfolio_id).map(x => [x.day, +x.equity]));
      if (days.includes(today) && status(c) === 'live') pts.set(today, +r.equity);
      const s = lbChart.addLineSeries({ color: HIST_COLORS[i % HIST_COLORS.length], lineWidth: S.user && r.user_id === S.user.id ? 3 : 2, priceLineVisible: false, lastValueVisible: false });
      s.setData(days.filter(d => pts.has(d)).map(d => ({ time: d, value: (pts.get(d) / +r.starting_cash - 1) * 100 })));
    });
    lbChart.timeScale().fitContent();
  }
  return lbHistEl;
}
async function openPlayer(c, r) {
  const dlg = $('#player-dlg'), body = $('#player-body');
  $('#player-title').textContent = r.display_name;
  body.replaceChildren(h('div', { class: 'pad' }, h('div', { class: 'skel' })));
  if (!dlg.open) dlg.showModal();
  const isHost = S.user && c.host_id === S.user.id, isMe = S.user && r.user_id === S.user.id;
  const [pos, tr] = await Promise.all([
    sb.from('mc_positions').select('*').eq('portfolio_id', r.portfolio_id),
    isHost || isMe ? sb.from('mc_trades').select('*').eq('portfolio_id', r.portfolio_id).order('created_at', { ascending: false }).limit(100) : Promise.resolve({ data: null }),
  ]);
  const positions = pos.data || [];
  await loadNames(positions.map(x => x.symbol));
  const eq = +r.equity, ret = eq / +r.starting_cash - 1;
  const kids = [h('div', { class: 'pad figs-mini' },
    h('div', null, h('div', { class: 'k t3' }, 'Account value'), h('div', { class: 'v num' }, usd.format(eq))),
    h('div', null, h('div', { class: 'k t3' }, 'Return'), h('div', { class: 'v num ' + tone(ret) }, fmtPct(ret))),
    h('div', null, h('div', { class: 'k t3' }, 'Positions'), h('div', { class: 'v num' }, positions.length)))];
  kids.push(h('div', { class: 'sec-h' }, h('h2', null, 'Positions')), positions.length ? h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' },
    h('thead', null, h('tr', null, h('th', null, 'Symbol'), h('th', { class: 'r' }, 'Quantity'), h('th', { class: 'r' }, 'Avg cost'), h('th', { class: 'r' }, 'Price'), h('th', { class: 'r' }, 'Value'))),
    h('tbody', null, positions.sort((a, b) => Math.abs(b.qty * (qv(b.symbol)?.price || b.avg_price)) - Math.abs(a.qty * (qv(a.symbol)?.price || a.avg_price))).map(x => {
      const px = qv(x.symbol)?.price ?? +x.avg_price;
      return h('tr', { class: 'link', onclick: () => { dlg.close(); selectSymbol(x.symbol); } }, h('td', null, symTag(x.symbol), +x.qty < 0 ? h('span', { class: 'tag short' }, 'Short') : null),
        h('td', { class: 'r num' }, qtyText(x.symbol, Math.abs(+x.qty))), h('td', { class: 'r num t2' }, pnum(+x.avg_price)), h('td', { class: 'r num' }, pnum(px)), h('td', { class: 'r num' }, usd.format(+x.qty * px)));
    })))) : h('div', { class: 'empty-row' }, 'All cash.'));
  if (tr.data) kids.push(h('div', { class: 'sec-h' }, h('h2', null, 'Trades'), h('span', { class: 't3' }, isHost && !isMe ? 'Visible to you as host' : '')),
    tr.data.length ? h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' },
      h('thead', null, h('tr', null, h('th', null, 'Time'), h('th', null, 'Order'), h('th', { class: 'r' }, 'Quantity'), h('th', { class: 'r' }, 'Price'))),
      h('tbody', null, tr.data.map(t => h('tr', null, h('td', { class: 'num t2' }, fmtDT(t.created_at)), h('td', null, h('span', { class: t.side === 'buy' || t.side === 'cover' ? 'up' : 'down' }, verbs[t.side]), ' ', symTag(t.symbol), t.note ? h('span', { class: 'co' }, '“' + t.note + '”') : null),
        h('td', { class: 'r num' }, qtyText(t.symbol, +t.qty)), h('td', { class: 'r num' }, pnum(+t.price))))))) : h('div', { class: 'empty-row' }, 'No trades yet.'));
  if (isHost && !isMe && !c.is_official) kids.push(h('div', { class: 'pad actions' }, confirmBtn('Remove from contest', 'Click again to remove (deletes their portfolio)', async () => {
    const { error } = await sb.rpc('mc_remove_player', { p_contest: c.id, p_user: r.user_id });
    if (error) { toast(error.message); return; }
    toast(`${r.display_name} was removed.`); dlg.close(); S.loaded.board = false; loadBoard(); loadContests();
  })));
  body.replaceChildren(...kids);
}
let haltedFor = '', haltedAt = 0;
async function loadHostHalted(c) {
  if (haltedFor === c.id && Date.now() - haltedAt < 120000) return;
  haltedFor = c.id; haltedAt = Date.now();
  const { data } = await sb.from('mc_positions').select('symbol').in('portfolio_id', S.board.map(r => r.portfolio_id));
  const syms = [...new Set((data || []).map(x => x.symbol))];
  if (!syms.length) { S.hostHalted = []; return; }
  const { data: rows } = await sb.from('mc_symbols').select('symbol,tradable').in('symbol', syms);
  const listed = new Map((rows || []).map(x => [x.symbol, x.tradable]));
  S.hostHalted = syms.filter(s => listed.get(s) === false);
  render();
}
function hostCard(c) {
  if (!S.user || c.host_id !== S.user.id) return null;
  const settle = S.hostHalted.map(sym => {
    const input = h('input', { type: 'number', min: '0', step: '0.01', inputmode: 'decimal', placeholder: 'Price', value: qv(sym)?.price ?? '' });
    return h('div', { class: 'dlg-row' }, h('span', null, h('b', { class: 'sym' }, sym), h('span', { class: 't3' }, ' stopped trading')),
      h('span', { class: 'actions nowrap' }, input, h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: async e => {
        const btn = e.currentTarget; const price = +input.value;
        if (!(price >= 0) || input.value === '') { toast('Enter a settlement price.'); return; }
        btn.disabled = true;
        const { data, error } = await sb.rpc('mc_settle_position', { p_contest: c.id, p_symbol: sym, p_price: price });
        btn.disabled = false;
        if (error) { toast(error.message); return; }
        toast(`Settled ${data} position${data === 1 ? '' : 's'} in ${sym} at ${pfmt(price)}.`); haltedAt = 0; S.hostHalted = S.hostHalted.filter(x => x !== sym); loadBoard();
      } }, 'Settle')));
  });
  return h('section', { class: 'card' }, h('div', { class: 'sec-h' }, h('h2', null, 'Host tools'), h('span', { class: 't3' }, 'Only you see this')),
    h('div', { class: 'pad host' },
      h('div', null, h('div', { class: 't3' }, 'Join code'), h('div', { class: 'code' }, c.join_code)),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn btn-gold btn-sm', onclick: () => copyInvite(c) }, 'Copy invite link')),
      h('p', { class: 't2', style: 'margin:0' }, (c.visibility === 'private' ? 'This contest is private: players need this code or link to join.' : 'This contest is public, and players can also join with this code or link.') + ' Click a player in the standings to see their trades or remove them.')),
    settle.length ? h('div', null, h('div', { class: 'sec-h' }, h('h2', null, 'Stocks that stopped trading')), h('p', { class: 'pad t2', style: 'margin:0' }, 'Players can’t sell these. Settle them at a fair price (for example the last trade or the buyout price) to close every position in this contest.'), ...settle) : null);
}

/* ---------- Earnings & fundamentals ---------- */
const TIME_LABEL = { bmo: 'Before open', amc: 'After close', unknown: 'Time not set' };
function earnDate(e, short) {
  const d = fmtDate(e.date, short ? { month: 'short', day: 'numeric' } : { weekday: 'short', month: 'short', day: 'numeric' });
  const t = e.time === 'bmo' ? 'before open' : e.time === 'amc' ? 'after close' : '';
  return e.date === etToday() ? 'today' + (t ? ' ' + t : '') : d + (t ? ' · ' + t : '');
}
function lastReport(e) {
  const a = '$' + e.eps_actual.toFixed(2);
  if (e.eps_forecast == null) return a + ' EPS';
  const word = e.eps_actual > e.eps_forecast ? 'beat' : e.eps_actual < e.eps_forecast ? 'missed' : 'met';
  return `${a} (${word} $${e.eps_forecast.toFixed(2)})`;
}
const bigMoney = v => v >= 1e12 ? '$' + (v / 1e12).toFixed(2) + 'T' : v >= 1e9 ? '$' + (v / 1e9).toFixed(1) + 'B' : v >= 1e6 ? '$' + (v / 1e6).toFixed(0) + 'M' : usd0.format(v);
// Market cap and P/E use the live price with share count and trailing EPS from SEC filings.
function mcapOf(pr, q) { if (!pr) return '–'; const v = pr.shares_out && q ? pr.shares_out * q.price : pr.market_cap; return v ? bigMoney(v) : '–'; }
function peOf(pr, q) { if (!pr || pr.eps_ttm == null) return '–'; if (pr.eps_ttm <= 0) return 'n/a (loss)'; const px = q?.price; return px ? (px / pr.eps_ttm).toFixed(1) : (pr.pe ?? '–'); }

let ecRows = null, ecAt = 0, ecLoading = false, ecTab = store.get('tp.ec') || '';
async function loadEarningsCal() {
  if (ecLoading || (ecRows && Date.now() - ecAt < 10 * 60e3) || !configured) return;
  ecLoading = true;
  const from = new Date(Date.now() - 6 * 864e5).toLocaleDateString('en-CA', { timeZone: ET });
  const to = new Date(Date.now() + 16 * 864e5).toLocaleDateString('en-CA', { timeZone: ET });
  const { data } = await sb.from('mc_earnings').select('symbol,report_date,time,name,eps_forecast,eps_actual,surprise_pct,last_year_eps,market_cap,fiscal_quarter')
    .gte('report_date', from).lte('report_date', to).order('market_cap', { ascending: false, nullsFirst: false }).limit(1500);
  ecRows = data || []; ecAt = Date.now(); ecLoading = false; render();
}
const mineSet = () => new Set([...S.positions.map(p => p.symbol), ...S.watch]);
function earningsTable(rows, opts = {}) {
  const mine = mineSet();
  const reported = rows.some(r => r.eps_actual != null);
  return h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' },
    h('thead', null, h('tr', null, h('th', null, 'Company'), opts.dates ? h('th', null, 'Date') : null, h('th', { class: 'hide-sm' }, 'When'),
      h('th', { class: 'r' }, reported ? 'EPS (actual)' : 'EPS estimate'), h('th', { class: 'r' }, reported ? 'vs estimate' : 'Last year'), h('th', { class: 'r hide-sm' }, 'Market cap'))),
    h('tbody', null, rows.map(r => {
      const surprise = r.eps_actual != null && r.eps_forecast != null ? r.eps_actual - r.eps_forecast : null;
      return h('tr', { class: 'link' + (mine.has(r.symbol) ? ' mine' : ''), onclick: () => selectSymbol(r.symbol) },
        h('td', null, h('span', { class: 'sym' }, r.symbol), mine.has(r.symbol) ? h('span', { class: 'tag you' }, S.positions.some(p => p.symbol === r.symbol) ? 'You hold' : 'Watching') : null, h('span', { class: 'co' }, r.name || S.names.get(r.symbol) || ' '), h('span', { class: 'co show-sm' }, TIME_LABEL[r.time] || '')),
        opts.dates ? h('td', { class: 't2 nowrap' }, fmtDate(r.report_date, { month: 'short', day: 'numeric' })) : null,
        h('td', { class: 't2 nowrap hide-sm' }, TIME_LABEL[r.time] || '–'),
        h('td', { class: 'r num' }, r.eps_actual != null ? '$' + (+r.eps_actual).toFixed(2) : r.eps_forecast != null ? '$' + (+r.eps_forecast).toFixed(2) : '–'),
        h('td', { class: 'r num ' + (surprise != null ? tone(surprise) : 't2') }, r.eps_actual != null
          ? (r.eps_forecast != null ? (surprise > 0 ? 'Beat ' : surprise < 0 ? 'Missed ' : 'Met ') + '$' + (+r.eps_forecast).toFixed(2) : '–') + (r.surprise_pct != null ? ` (${r.surprise_pct > 0 ? '+' : ''}${(+r.surprise_pct).toFixed(1)}%)` : '')
          : r.last_year_eps != null ? '$' + (+r.last_year_eps).toFixed(2) : '–'),
        h('td', { class: 'r num hide-sm t2' }, r.market_cap ? bigMoney(+r.market_cap) : '–'));
    }))));
}
function renderEarningsCal() {
  loadEarningsCal();
  const tabs = $('#ec-tabs'), box = $('#ec-list');
  if (!ecRows) { box.replaceChildren(h('div', { class: 'empty-row' }, 'Loading…')); return; }
  const today = etToday();
  const byDay = new Map();
  for (const r of ecRows) (byDay.get(r.report_date) || byDay.set(r.report_date, []).get(r.report_date)).push(r);
  const upcoming = [...byDay.keys()].filter(d => d >= today).sort().slice(0, 6);
  const recent = ecRows.filter(r => r.report_date < today || (r.report_date === today && r.eps_actual != null)).filter(r => r.eps_actual != null);
  const keys = [...(recent.length ? ['recent'] : []), ...upcoming];
  if (!keys.length) { tabs.replaceChildren(); box.replaceChildren(h('div', { class: 'empty-row' }, 'No earnings reports scheduled in the next two weeks.')); return; }
  if (!keys.includes(ecTab)) ecTab = upcoming[0] || keys[0];
  const label = d => d === 'recent' ? 'Recent results' : d === today ? 'Today' : fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric' });
  tabs.replaceChildren(...keys.map(k => h('button', { type: 'button', 'aria-pressed': String(k === ecTab), onclick: () => { ecTab = k; store.set('tp.ec', k); renderEarningsCal(); } },
    label(k), h('span', { class: 'ec-n' }, ' ' + (k === 'recent' ? recent.length : byDay.get(k).length)))));
  const mine = mineSet();
  let rows = ecTab === 'recent' ? recent.slice().sort((a, b) => b.report_date.localeCompare(a.report_date) || (+b.market_cap || 0) - (+a.market_cap || 0)) : byDay.get(ecTab) || [];
  rows = [...rows.filter(r => mine.has(r.symbol)), ...rows.filter(r => !mine.has(r.symbol))];
  const shown = rows.slice(0, 25);
  fillEl(box, earningsTable(shown, { dates: ecTab === 'recent' }), rows.length > 25 ? h('div', { class: 'empty-row' }, `and ${rows.length - 25} smaller companies`) : null);
}
let heldEarn = { key: '', rows: null };
function holdingsEarnings(held) {
  const key = held.slice().sort().join(',');
  if (heldEarn.key !== key) {
    heldEarn = { key, rows: null };
    if (held.length && configured) sb.from('mc_earnings').select('symbol,report_date,time,name,eps_forecast,eps_actual,surprise_pct,last_year_eps,market_cap')
      .in('symbol', held).gte('report_date', etToday()).order('report_date').limit(50).then(({ data }) => { if (heldEarn.key === key) { heldEarn.rows = data || []; render(); } });
  }
  return heldEarn.rows;
}

/* ---------- Email alerts setting ---------- */
S.features = null;
function emailLabel() {
  if (S.features && !S.features.email) return 'Email alerts: not set up on this site';
  return 'Email alerts: ' + (S.profile?.email_alerts ? 'On' : 'Off');
}
async function toggleEmail() {
  if (!S.user || !S.profile) return;
  if (S.features && !S.features.email) { toast('Email alerts need an email service key on the server. See the README.'); return; }
  const on = !S.profile.email_alerts;
  const { error } = await sb.from('mc_profiles').update({ email_alerts: on }).eq('id', S.user.id);
  if (error) { toast('Couldn’t save: ' + error.message); return; }
  S.profile.email_alerts = on;
  const b = $('#email-toggle'); if (b) b.textContent = emailLabel();
  toast(on ? 'Email alerts on: fills, price alerts, dividends, earnings and results go to ' + (S.user.email || 'your email') + '.' : 'Email alerts off.');
}
if (configured) market('features').then(f => { S.features = f; accountSig = ''; render(); }).catch(() => {});

/* ---------- Term help: "?" buttons with plain-English definitions ---------- */
const GL = (window.TP_GLOSSARY || []);
const GLX = new Map(GL.map(t => [t.id, t]));
function termBtn(id) {
  if (!GLX.has(id)) return null;
  return h('button', { type: 'button', class: 'qmark', 'aria-label': 'What is ' + GLX.get(id).term + '?', onclick: e => { e.stopPropagation(); showTerm(id, e.currentTarget); } }, '?');
}
function showTerm(id, anchor) {
  const t = GLX.get(id); const pop = $('#term-pop'); if (!t) return;
  pop.replaceChildren(h('b', null, t.term), h('p', null, t.def), t.ex ? h('p', { class: 't2' }, h('i', null, 'Example: '), t.ex) : null,
    h('button', { type: 'button', class: 'link-btn', onclick: () => { pop.hidden = true; go('settings/terms/' + id); } }, 'See all market terms →'));
  pop.hidden = false;
  const r = anchor.getBoundingClientRect(), w = Math.min(320, innerWidth - 24);
  pop.style.width = w + 'px';
  pop.style.left = Math.max(12, Math.min(innerWidth - w - 12, r.left + r.width / 2 - w / 2)) + 'px';
  const below = r.bottom + 8, ph = pop.offsetHeight;
  pop.style.top = (below + ph > innerHeight - 8 ? Math.max(8, r.top - ph - 8) : below) + 'px';
}
$('#term-pop').addEventListener('click', e => e.stopPropagation());
document.addEventListener('click', () => { $('#term-pop').hidden = true; });
document.addEventListener('keydown', e => { if (e.key === 'Escape') $('#term-pop').hidden = true; });
window.addEventListener('scroll', () => { $('#term-pop').hidden = true; }, { passive: true });
const label = (text, id) => h('span', { class: 'lbl' }, text, termBtn(id));

/* ---------- Company overview under the chart ---------- */
const pctTxt = (v, d = 1) => v == null || !Number.isFinite(v) ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v * 100).toFixed(d) + '%';
const growth = (a, b) => a != null && b != null && b > 0 ? a / b - 1 : null;
const money2 = v => v == null ? '–' : (v < 0 ? '−$' : '$') + Math.abs(v).toFixed(2);
function qLabel(q) { const m = /^(\w{3})\w*\s+(\d{4})$/.exec(String(q || '').trim()); return m ? `${m[1]} ${m[2]}` : (q || ''); }
function dividendInfo(pr, price) {
  const list = (pr?.dividends || []).filter(d => d.rate > 0 && !d.special);
  if (!list.length || !price) return null;
  let perYear = list.length;
  if (list.length >= 2) {
    const gaps = []; for (let i = 1; i < list.length; i++) gaps.push((Date.parse(list[i - 1].ex_date) - Date.parse(list[i].ex_date)) / 864e5);
    gaps.sort((a, b) => a - b); const g = gaps[Math.floor(gaps.length / 2)];
    perYear = g < 45 ? 12 : g < 135 ? 4 : g < 270 ? 2 : 1;
  }
  const annual = list[0].rate * perYear;
  return { annual, yield: annual / price, perYear, last: list[0] };
}
function ovRow(lbl, termId, value, sub, cls = '') {
  return h('div', { class: 'ov-row' }, label(lbl, termId), h('span', { class: 'ov-v num ' + cls }, value, sub ? h('small', null, sub) : null));
}
let ovwKey = '';
function renderOverviewPanel() {
  const box = $('#ovw'); const pr = stockProfile(S.sym); const q = qv(S.sym); const price = q?.price;
  if (!pr) { if (ovwKey !== 'loading' + S.sym) { ovwKey = 'loading' + S.sym; box.replaceChildren(h('div', { class: 'ovw-grid' }, Array.from({ length: 4 }, () => h('div', { class: 'ov-card' }, h('div', { class: 'skel', style: 'width:50%' }), h('div', { class: 'skel', style: 'margin-top:12px' }), h('div', { class: 'skel', style: 'width:70%;margin-top:8px' }))))); } return; }
  const key = S.sym + '|' + (price ? price.toFixed(2) : '') + '|' + (pr.as_of || '');
  if (key === ovwKey) return;
  ovwKey = key;
  const isFund = pr.eps_ttm == null && pr.revenue_ttm == null && !(pr.history || []).length;
  const mcap = pr.shares_out && price ? pr.shares_out * price : pr.market_cap;
  const pe = pr.eps_ttm > 0 && price ? price / pr.eps_ttm : null;
  const fy = (pr.forecast_yearly || [])[0];
  const fpe = fy?.eps > 0 && price ? price / fy.eps : null;
  const epsGrowth = growth(pr.eps_ttm, pr.eps_prev_ttm);
  const fwdGrowth = (pr.growth_forecast || [])[0]?.pct;
  const peg = pr.peg_forward > 0 ? pr.peg_forward : pe && fwdGrowth > 0 ? pe / fwdGrowth : pe && epsGrowth > 0 ? pe / (epsGrowth * 100) : null;
  const div = dividendInfo(pr, price);
  const cards = [];

  // Latest earnings
  const lr = pr.latest_report; const hist = (pr.history || []).slice(0, 4).reverse();
  const ne = pr.next_earnings; const nq = (pr.forecast_quarterly || [])[0];
  if (isFund) {
    cards.push(h('div', { class: 'ov-card' }, h('h3', null, label('Earnings', 'earnings')),
      h('p', { class: 't2 ov-note' }, `${S.sym} is a fund (ETF), which holds many stocks at once. Funds don't report earnings, so earnings results, P/E and PEG don't apply. Its price follows the stocks it holds.`)));
  } else {
    const diff = lr && lr.eps != null && lr.estimate != null ? lr.eps - lr.estimate : null;
    const verdict = diff == null ? null : Math.abs(diff) < 0.005 ? ['Met estimates', 'flat'] : diff > 0 ? ['Beat by ' + (lr.surprise_pct != null ? Math.abs(lr.surprise_pct).toFixed(1) + '%' : money2(diff)), 'up'] : ['Missed by ' + (lr.surprise_pct != null ? Math.abs(lr.surprise_pct).toFixed(1) + '%' : money2(-diff)), 'down'];
    cards.push(h('div', { class: 'ov-card' },
      h('h3', null, label('Latest earnings report', 'earnings-report')),
      lr ? h('div', null,
        h('div', { class: 't3 ov-sub' }, `Quarter ended ${qLabel(lr.quarter)} · reported ${lr.date ? fmtDate(lr.date, { month: 'short', day: 'numeric', year: 'numeric' }) : '–'}`),
        h('div', { class: 'ov-big' }, h('span', { class: 'num' }, money2(lr.eps)), h('span', { class: 't3' }, ' EPS'), verdict ? h('span', { class: 'pill ' + verdict[1] }, verdict[0]) : null, termBtn('beat-miss')),
        h('div', { class: 't2 ov-sub' }, lr.estimate != null ? `Analysts expected ${money2(lr.estimate)}.` : '', lr.move != null ? h('span', null, ' Stock moved ', h('b', { class: tone(lr.move) }, pctTxt(lr.move)), ' around the report.') : null),
        hist.length > 1 ? h('div', { class: 'ov-hist', role: 'list', 'aria-label': 'Last quarters: actual vs expected EPS' }, hist.map(x => {
          const d = x.eps != null && x.estimate != null ? x.eps - x.estimate : null;
          return h('div', { class: 'ov-q', role: 'listitem', title: `${qLabel(x.quarter)}: EPS ${money2(x.eps)} vs ${money2(x.estimate)} expected` },
            h('span', { class: 't3' }, qLabel(x.quarter).replace(/ 20(\d\d)$/, " '$1")), h('b', { class: 'num' }, money2(x.eps)),
            h('span', { class: 'pill sm ' + (d == null ? 'flat' : d > 0.004 ? 'up' : d < -0.004 ? 'down' : 'flat') }, d == null ? '–' : d > 0.004 ? 'Beat' : d < -0.004 ? 'Miss' : 'Met'));
        })) : null)
        : h('p', { class: 't2 ov-note' }, 'No recent earnings report on file.'),
      h('div', { class: 'ov-next' }, h('span', { class: 't3' }, 'Next report: '),
        ne ? h('b', null, earnDate(ne)) : h('span', null, 'date not announced yet'),
        (ne?.eps_forecast ?? nq?.eps) != null ? h('span', { class: 't2' }, ` · estimate ${money2(ne?.eps_forecast ?? nq.eps)}${nq ? ` (${nq.analysts || '?'} analysts)` : ''}`) : null)));
  }

  // Valuation
  cards.push(h('div', { class: 'ov-card' }, h('h3', null, isFund ? label('Fund stats', 'etf') : label('Valuation', 'valuation')),
    isFund && !mcap ? null : ovRow('Market cap', 'market-cap', mcap ? bigMoney(mcap) : '–'),
    isFund ? null : ovRow('P/E ratio', 'pe-ratio', pr.eps_ttm != null && pr.eps_ttm <= 0 ? 'n/a' : pe ? pe.toFixed(1) : '–', pr.eps_ttm != null && pr.eps_ttm <= 0 ? 'losing money' : 'last 12 months'),
    isFund ? null : ovRow('Forward P/E', 'forward-pe', fpe ? fpe.toFixed(1) : '–', fy ? 'FY ' + qLabel(fy.period) : ''),
    isFund ? null : ovRow('PEG ratio', 'peg-ratio', peg ? peg.toFixed(2) : '–', peg ? (peg < 1 ? 'cheap for its growth' : peg <= 2 ? 'about fair for its growth' : 'pricey for its growth') : ''),
    isFund ? null : ovRow('Price / sales', 'ps-ratio', mcap && pr.revenue_ttm > 0 ? (mcap / pr.revenue_ttm).toFixed(1) : '–'),
    isFund ? null : ovRow('Price / book', 'pb-ratio', mcap && pr.equity > 0 ? (mcap / pr.equity).toFixed(1) : pr.equity != null && pr.equity <= 0 ? 'n/a' : '–'),
    ovRow('Dividend yield', 'dividend-yield', div ? (div.yield * 100).toFixed(2) + '%' : 'None', div ? `${money2(div.annual)} a year` : 'no dividend in the last year'),
    ovRow('Beta', 'beta', pr.beta != null ? pr.beta.toFixed(2) : '–', pr.beta != null ? (pr.beta > 1.3 ? 'swings more than the market' : pr.beta < 0.7 ? 'calmer than the market' : 'moves like the market') : '')));

  // Growth & profitability
  if (!isFund) {
    const revG = growth(pr.revenue_ttm, pr.revenue_prev_ttm), niG = growth(pr.net_income_ttm, pr.net_income_prev_ttm);
    const margin = pr.revenue_ttm > 0 && pr.net_income_ttm != null ? pr.net_income_ttm / pr.revenue_ttm : null;
    cards.push(h('div', { class: 'ov-card' }, h('h3', null, label('Growth & profits', 'growth-rate'), h('span', { class: 't3 ov-tag' }, 'last 12 months')),
      ovRow('Revenue', 'revenue', pr.revenue_ttm ? bigMoney(pr.revenue_ttm) : '–', revG != null ? h('span', { class: tone(revG) }, pctTxt(revG) + ' YoY') : ''),
      ovRow('Net income', 'net-income', pr.net_income_ttm != null ? (pr.net_income_ttm < 0 ? '−' : '') + bigMoney(Math.abs(pr.net_income_ttm)) : '–', niG != null ? h('span', { class: tone(niG) }, pctTxt(niG) + ' YoY') : ''),
      ovRow('Profit margin', 'profit-margin', margin != null ? (margin * 100).toFixed(1) + '%' : '–'),
      ovRow('EPS', 'eps', money2(pr.eps_ttm), epsGrowth != null ? h('span', { class: tone(epsGrowth) }, pctTxt(epsGrowth) + ' YoY') : 'diluted'),
      ovRow('Expected EPS growth', 'growth-rate', fwdGrowth != null ? pctTxt(fwdGrowth / 100) : '–', (pr.growth_forecast || [])[0] ? 'next fiscal year' : ''),
      h('div', { class: 't3 ov-foot' }, 'From SEC filings' + (pr.revenue_as_of ? ' through ' + fmtDate(pr.revenue_as_of, { month: 'short', day: 'numeric', year: 'numeric' }) : '') + '.')));

    // Analyst estimates
    const rows = [...(pr.forecast_quarterly || []).slice(0, 2).map(r => ({ ...r, kind: 'Quarter' })), ...(pr.forecast_yearly || []).slice(0, 2).map(r => ({ ...r, kind: 'Year' }))];
    cards.push(h('div', { class: 'ov-card' }, h('h3', null, label('Analyst EPS estimates', 'consensus')),
      rows.length ? h('table', { class: 'ov-tbl' },
        h('thead', null, h('tr', null, h('th', null, 'Period'), h('th', { class: 'r' }, 'Estimate'), h('th', { class: 'r hide-sm' }, 'Range'), h('th', { class: 'r' }, h('span', { class: 'lbl' }, 'Revisions', termBtn('estimate-revisions'))))),
        h('tbody', null, rows.map(r => h('tr', null,
          h('td', null, (r.kind === 'Quarter' ? 'Q ending ' : 'FY ending ') + qLabel(r.period), h('span', { class: 'co' }, (r.analysts ?? '?') + ' analysts')),
          h('td', { class: 'r num' }, money2(r.eps)),
          h('td', { class: 'r num t2 hide-sm' }, r.low != null && r.high != null ? `${money2(r.low)}–${money2(r.high)}` : '–'),
          h('td', { class: 'r num' }, h('span', { class: 'up' }, '↑' + (r.up ?? 0)), ' ', h('span', { class: 'down' }, '↓' + (r.down ?? 0)))))))
        : h('p', { class: 't2 ov-note' }, 'No analyst estimates available for this company.'),
      h('div', { class: 't3 ov-foot' }, 'Consensus of professional analysts (Zacks, via Nasdaq). Estimates use adjusted EPS.')));
  }
  box.replaceChildren(h('div', { class: 'ovw-h' }, h('h2', null, isFund ? 'Fund overview' : 'Company overview'), h('span', { class: 't3' }, 'Tap any ', h('span', { class: 'qmark static' }, '?'), ' for a plain-English explanation')),
    h('div', { class: 'ovw-grid' + (isFund ? ' fund' : '') }, cards));
}

/* ---------- Settings ---------- */
S.setTab = S.setTab || 'account'; S.termFocus = S.termFocus || '';
let glKey = '', glCat = 'All';
$('#set-tabs').addEventListener('click', e => { const b = e.target.closest('button[data-tab]'); if (b) go('settings/' + b.dataset.tab); });
$('#gear').addEventListener('click', () => go('settings'));
$('#gl-q').addEventListener('input', () => { S.termFocus = ''; renderGlossary.lastFocus = ''; renderGlossary(); });
$('#set-new-alert').addEventListener('click', () => openAlerts());
function renderSettings() {
  $$('#set-tabs button').forEach(b => b.setAttribute('aria-current', String(b.dataset.tab === S.setTab)));
  setTabs().forEach(t => { const el = $('#set-' + t); if (el) el.hidden = t !== S.setTab; });
  if (EXT.setTabs[S.setTab]) EXT.setTabs[S.setTab]($('#set-' + S.setTab));
  if (S.setTab === 'notifications') EXT.setTabs._notifications?.($('#set-push'));
  if (S.setTab === 'account') {
    const nm = $('#n-name'); if (document.activeElement !== nm && !nm.dataset.touched) nm.value = S.profile?.display_name || '';
    const rows = $('#set-signin');
    if (rows.dataset.uid !== (S.user?.id || '')) {
      rows.dataset.uid = S.user?.id || '';
      rows.replaceChildren(
        h('div', { class: 'set-row' }, h('span', { class: 't2' }, 'Email'), h('b', null, S.user?.email || '–')),
        h('div', { class: 'set-row' }, h('span', { class: 't2' }, 'Password'), h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: async e => {
          const btn = e.currentTarget; btn.disabled = true;
          const { error } = await sb.auth.resetPasswordForEmail(S.user.email, { redirectTo: location.origin + location.pathname });
          btn.disabled = false; toast(error ? error.message : 'Password reset link sent to ' + S.user.email + '.');
        } }, 'Email me a reset link')),
        h('div', { class: 'set-row' }, h('span', { class: 't2' }, 'How prices work'), h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => $('#about-dlg').showModal() }, 'Read')),
        h('div', { class: 'set-row' }, h('span', { class: 't2' }, 'Session'), h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: async () => { await sb.auth.signOut(); } }, 'Log out')));
    }
  } else if (S.setTab === 'notifications') {
    const on = !!S.profile?.email_alerts, ready = !S.features || S.features.email;
    $('#set-email').replaceChildren(
      h('label', { class: 'set-row switch-row' }, h('span', null, h('b', null, 'Email me alerts'), h('span', { class: 't2 block' }, ready ? `Sent to ${S.user?.email || 'your email'}, at most one email per update.` : 'Email isn’t set up on this site yet. The site owner needs to add an email service key (see the README).')),
        h('input', { type: 'checkbox', class: 'switch', checked: on, disabled: !ready, onchange: () => toggleEmail().then(() => render()) })));
    const list = S.alerts.slice().sort((a, b) => a.symbol.localeCompare(b.symbol) || a.price - b.price);
    $('#set-alerts').replaceChildren(list.length ? h('div', null, list.map(a => h('div', { class: 'dlg-row' },
      h('span', null, h('b', { class: 'sym' }, a.symbol), ' ' + (a.direction === 'above' ? 'at or above ' : 'at or below '), h('span', { class: 'num' }, pfmt(a.price))),
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: async e => { const btn = e.currentTarget; btn.disabled = true; const { error } = await sb.from('mc_alerts').delete().eq('id', a.id); if (error) { toast(error.message); btn.disabled = false; return; } S.alerts = S.alerts.filter(x => x.id !== a.id); render(); } }, 'Delete'))))
      : h('div', { class: 'empty-row' }, 'No active price alerts. Use the bell next to a stock’s name on the Trade page, or “New alert” here.'));
  } else if (S.setTab === 'terms') renderGlossary();
}
function renderGlossary() {
  // A link to a specific term clears any search or category that would hide it.
  if (S.termFocus && GLX.has(S.termFocus) && S.termFocus !== renderGlossary.lastFocus) { $('#gl-q').value = ''; glCat = 'All'; }
  renderGlossary.lastFocus = S.termFocus;
  const q = $('#gl-q').value.trim().toLowerCase();
  const cats = ['All', ...new Set(GL.map(t => t.cat))];
  const key = q + '|' + glCat + '|' + S.termFocus;
  if (key === glKey) return;
  glKey = key;
  $('#gl-cats').replaceChildren(...cats.map(c => h('button', { type: 'button', 'aria-pressed': String(c === glCat), onclick: () => { glCat = c; S.termFocus = ''; renderGlossary(); } }, c)));
  const match = t => (glCat === 'All' || t.cat === glCat) && (!q || (t.term + ' ' + t.def + ' ' + (t.ex || '')).toLowerCase().includes(q));
  const items = GL.filter(match);
  $('#gl-count').textContent = items.length === GL.length ? GL.length + ' terms' : `${items.length} of ${GL.length} terms`;
  const groups = new Map(); for (const t of items) (groups.get(t.cat) || groups.set(t.cat, []).get(t.cat)).push(t);
  $('#gl-list').replaceChildren(...(items.length ? [...groups].map(([cat, list]) => h('div', { class: 'gl-group' },
    h('h3', null, cat),
    h('dl', null, list.map(t => h('div', { class: 'gl-item' + (t.id === S.termFocus ? ' focus' : ''), id: 'gl-' + t.id },
      h('dt', null, t.term), h('dd', null, t.def, t.ex ? h('span', { class: 'gl-ex' }, h('b', null, 'Example: '), t.ex) : null))))))
    : [h('div', { class: 'empty-row' }, 'No terms match “' + q + '”.')]));
  if (S.termFocus) requestAnimationFrame(() => { const el = $('#gl-' + S.termFocus); if (el) el.scrollIntoView({ block: 'center' }); });
}

/* ---------- Routing & render ---------- */
const VIEWS = ['markets', 'trade', 'portfolio', 'leaderboard', 'research', 'contests', 'learn', 'settings'];
const setTabs = () => $$('#set-tabs button').map(b => b.dataset.tab);
function go(v) { if (location.hash !== '#' + v) location.hash = v; else show(v); }
function show(v) {
  const prev = S.view;
  const [base, sub, term] = String(v || '').split('/');
  if (base === 'settings') { S.setTab = setTabs().includes(sub) ? sub : 'account'; S.termFocus = term || ''; }
  S.view = VIEWS.includes(base) ? base : 'markets';
  S.sub = base === 'settings' ? '' : sub || ''; S.sub2 = base === 'settings' ? '' : term || '';
  let linked = null;
  if (S.view === 'trade' && sub) { const sym = decodeURIComponent(sub).toUpperCase(); S.sub = ''; if (SYM_RE.test(sym) && sym !== S.sym) linked = sym; }
  VIEWS.forEach(x => $('#v-' + x).hidden = x !== S.view);
  if (S.view !== 'portfolio' && pChart) { pChart.remove(); pChart = null; }
  if (S.view !== 'leaderboard') { if (lbChart) lbChart.remove(); lbChart = null; lbHistEl = null; lbHistKey = ''; histLoaded = ''; }
  if (S.view !== 'trade') xc('cancel');
  render(); window.scrollTo({ top: 0 });
  if (S.view === 'trade' && prev !== 'trade' && S.user) loadBars();
  if (S.view === 'markets' && S.user) loadSparks();
  if (S.view === 'leaderboard' && configured) loadBoard();
  if (configured) pollQuotes();
  if (linked) selectSymbol(linked);
}
window.addEventListener('hashchange', () => {
  if (takeJoinHash()) { if (S.user) { openJoin(S.pendingJoin); S.pendingJoin = ''; } show('contests'); return; }
  show(location.hash.slice(1));
});
$$('.nav button').forEach(b => b.addEventListener('click', () => go(b.dataset.view)));
let rq = 0;
function render() {
  cancelAnimationFrame(rq);
  rq = requestAnimationFrame(() => {
    if (!S.user) { renderLogin(); S.flash.clear(); return; }
    renderTop(); renderNotice();
    if (S.view === 'markets') renderOverview();
    else if (S.view === 'trade') { renderSymbol(); renderToolbar(); renderOverviewPanel(); renderAcct(); renderTicket(); renderWatchlist(); renderDock(); }
    else if (S.view === 'portfolio') renderPortfolio();
    else if (S.view === 'leaderboard') renderLeaderboard();
    else if (S.view === 'settings') renderSettings();
    else if (EXT.views[S.view]) EXT.views[S.view]($('#v-' + S.view));
    else renderContests();
    for (const f of EXT.onRender) { try { f(S.view); } catch (e) { console.error(e); } }
    S.flash.clear();
  });
}

/* ---------- Interface for the other script files ---------- */
window.TP = {
  S, EXT, h, $, $$, sb, CFG, FN, store, market, render, go, show, qv, toast, fillEl, empty, skeleton, confirmBtn,
  pnum, pfmt, usd, usd0, intf, fmtPct, fmtSigned, fmtDate, fmtShort, fmtLong, fmtDT, fmtTime, ago, tone, etToday, etDay, pDate,
  kindOf, optParts, symLabel, symTag, qtyText, SYM_RE, OPT_RE, cssv, chartBase, applyChartTheme, volColor,
  selectSymbol, setRange, setCtype, setDock, setOtype, drawChart, drawMarks, loadBars, renderTicket, renderDock, renderToolbar, openAlerts, pollQuotes,
  myPortfolio, activeContest, setActive, summary, holdingRows, loadActivePortfolio, loadBoard, loadContests, loadMine, loadProfile, status, verbs, orderTypeText,
  newsList, earningsTable, perfHistory, LWC, INTRADAY, toTime, etSeconds, setQuote, liveCandle, renderOhlc, compact, loadNames, panelChart, maxQty, wlRow, showTerm, GLX,
  get chart() { return chart; }, get cSeries() { return cSeries; }, get lSeries() { return lSeries; }, get vSeries() { return vSeries; },
  get configured() { return configured; },
};

/* ---------- Boot ---------- */
(function initForm() {
  const t = etToday(); const d = pDate(t); d.setDate(d.getDate() + 28);
  $('#h-start').value = t;
  $('#h-end').value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();
setAuthMode('in');
takeJoinHash();
{ const [b, sub, term] = location.hash.slice(1).split('/'); S.view = VIEWS.includes(b) ? b : 'markets'; if (b === 'settings') { S.setTab = sub || 'account'; S.termFocus = term || ''; } else { S.sub = sub || ''; S.sub2 = term || ''; }
  if (b === 'trade' && sub && SYM_RE.test(decodeURIComponent(sub).toUpperCase())) { S.sym = decodeURIComponent(sub).toUpperCase(); S.sub = ''; } }
if (S.pendingJoin) $('#auth-lede').textContent = 'Log in or create an account to join the contest you were invited to.';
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
    if (changed) setTimeout(async () => {
      accountSig = ''; contestSig = ''; notifInit = false; notifMax = 0; S.final = new Map(); lbHistKey = ''; lbHistEl = null; histLoaded = '';
      await loadProfile(); S.loaded.mine = false; await loadMine(); loadBoard(); loadExtras(); render(); pollQuotes();
      for (const f of EXT.onUser) { try { f(S.user); } catch (e) { console.error(e); } }
      if (S.user && S.pendingJoin) { openJoin(S.pendingJoin); S.pendingJoin = ''; }
    }, 0);
  });
}
})();
