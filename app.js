(() => {
'use strict';
const SVGNS = 'http://www.w3.org/2000/svg';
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
function sv(tag, attrs, ...kids) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, v);
  for (const k of kids.flat()) if (k != null) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
}
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const intf = new Intl.NumberFormat('en-US');
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const sgn = v => v > 0 ? '+' : v < 0 ? '−' : '';
const fmtPct = (v, d = 2) => sgn(v) + Math.abs(v * 100).toFixed(d) + '%';
const fmtSigned = v => sgn(v) + usd.format(Math.abs(v));
const tone = v => v > 1e-9 ? 'up' : v < -1e-9 ? 'down' : 'flat';
function pDate(d) { const [y, m, dd] = String(d).split('-').map(Number); return new Date(y, (m || 1) - 1, dd || 1); }
const fmtDate = (d, o = { month: 'short', day: 'numeric' }) => pDate(d).toLocaleDateString('en-US', o);
const fmtLong = d => fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
function todayStr() { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; }
const clone = o => JSON.parse(JSON.stringify(o || {}));
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
const str = (v, max = 200) => (typeof v === 'string' ? v : '').slice(0, max);
const n0 = v => Number.isFinite(+v) ? +v : 0;

/* ---------- Charts ---------- */
function niceTicks(min, max, count = 4) {
  const span = max - min || Math.abs(max) || 1;
  const raw = span / count, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) || raw;
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const out = []; for (let v = lo; v <= hi + step / 2; v += step) out.push(+v.toFixed(10));
  return out;
}
function sparkline(values, cls = 'spark') {
  const W = 110, H = 30;
  const svg = sv('svg', { class: cls, viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  if (!values || values.length < 2) return svg;
  const mn = Math.min(...values), mx = Math.max(...values), sp = mx - mn || 1;
  const pts = values.map((v, i) => [i / (values.length - 1) * W, 3 + (1 - (v - mn) / sp) * (H - 6)]);
  const up = values.at(-1) >= values[0];
  const col = up ? 'var(--green)' : 'var(--loss)';
  svg.append(sv('path', { d: 'M' + pts.map(p => p.map(n => n.toFixed(1)).join(',')).join('L'), fill: 'none', stroke: col, 'stroke-width': 1.75, 'vector-effect': 'non-scaling-stroke', 'stroke-linejoin': 'round' }));
  return svg;
}
/* cfg: {labels, series:[{values,color,label,dash,area}], yFmt, height, zero} */
function buildChart(cfg, W) {
  const H = cfg.height || 240, pad = { l: 58, r: cfg.endLabels ? 78 : 14, t: 12, b: 26 };
  const wrap = h('div', { style: 'position:relative' });
  const all = cfg.series.flatMap(s => s.values).filter(Number.isFinite);
  if (cfg.zero) all.push(0);
  let mn = Math.min(...all), mx = Math.max(...all);
  if (mn === mx) { mn -= Math.abs(mn) * 0.01 || 0.01; mx += Math.abs(mx) * 0.01 || 0.01; }
  const ticks = niceTicks(mn, mx);
  mn = ticks[0]; mx = ticks.at(-1);
  const n = cfg.labels.length;
  const iw = Math.max(40, W - pad.l - pad.r), ih = H - pad.t - pad.b;
  const X = i => pad.l + (n === 1 ? iw / 2 : i / (n - 1) * iw);
  const Y = v => pad.t + (1 - (v - mn) / (mx - mn)) * ih;
  const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': cfg.aria || 'Chart' });
  const gid = 'g' + Math.random().toString(36).slice(2, 8);
  for (const t of ticks) {
    svg.append(sv('line', { class: 'grid', x1: pad.l, x2: pad.l + iw, y1: Y(t), y2: Y(t) }));
    svg.append(sv('text', { x: pad.l - 8, y: Y(t) + 4, 'text-anchor': 'end' }, cfg.yFmt(t)));
  }
  if (cfg.zero && mn < 0 && mx > 0) svg.append(sv('line', { class: 'zero', x1: pad.l, x2: pad.l + iw, y1: Y(0), y2: Y(0) }));
  const xi = n <= 1 ? [0] : [0, Math.round((n - 1) / 2), n - 1];
  xi.forEach((i, k) => svg.append(sv('text', { x: X(i), y: H - 6, 'text-anchor': n <= 1 ? 'middle' : k === 0 ? 'start' : k === xi.length - 1 ? 'end' : 'middle' }, (cfg.xFmt || fmtDate)(cfg.labels[i]))));
  const defs = sv('defs'); svg.append(defs);
  cfg.series.forEach((s, si) => {
    const pts = s.values.map((v, i) => [X(i), Y(v)]);
    const d = 'M' + pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('L');
    if (s.area && pts.length > 1) {
      const g = sv('linearGradient', { id: gid + si, x1: 0, x2: 0, y1: 0, y2: 1 },
        sv('stop', { offset: '0%', 'stop-color': s.color, 'stop-opacity': .22 }), sv('stop', { offset: '100%', 'stop-color': s.color, 'stop-opacity': 0 }));
      defs.append(g);
      svg.append(sv('path', { d: d + `L${pts.at(-1)[0].toFixed(1)},${pad.t + ih}L${pts[0][0].toFixed(1)},${pad.t + ih}Z`, fill: `url(#${gid + si})` }));
    }
    svg.append(sv('path', { d, fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'stroke-dasharray': s.dash ? '6 4' : null }));
    const e = pts.at(-1);
    svg.append(sv('circle', { cx: e[0], cy: e[1], r: 4.5, fill: s.color, stroke: 'var(--surface)', 'stroke-width': 2 }));
  });
  if (cfg.endLabels) {
    const ends = cfg.series.map(s => ({ y: Y(s.values.at(-1)), s })).sort((a, b) => a.y - b.y);
    for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 26) ends[i].y = ends[i - 1].y + 26;
    for (const e of ends) {
      const t = sv('text', { x: pad.l + iw + 10, y: e.y - 2, style: 'fill:var(--ink);font-weight:600' }, e.s.label);
      const t2 = sv('text', { x: pad.l + iw + 10, y: e.y + 11 }, cfg.yFmt(e.s.values.at(-1)));
      svg.append(t, t2);
    }
  }
  // hover layer
  const cross = sv('line', { x1: 0, x2: 0, y1: pad.t, y2: pad.t + ih, stroke: 'var(--ink-3)', 'stroke-width': 1, visibility: 'hidden' });
  const dots = cfg.series.map(s => sv('circle', { r: 4.5, fill: s.color, stroke: 'var(--surface)', 'stroke-width': 2, visibility: 'hidden' }));
  svg.append(cross, ...dots);
  const hit = sv('rect', { x: pad.l, y: pad.t, width: iw, height: ih, fill: 'transparent', style: 'cursor:crosshair' });
  svg.append(hit);
  const tip = h('div', { class: 'tip', hidden: true });
  const move = ev => {
    const r = svg.getBoundingClientRect();
    const x = ev.clientX - r.left;
    const i = n === 1 ? 0 : Math.max(0, Math.min(n - 1, Math.round((x - pad.l) / iw * (n - 1))));
    cross.setAttribute('x1', X(i)); cross.setAttribute('x2', X(i)); cross.setAttribute('visibility', 'visible');
    let topY = H;
    cfg.series.forEach((s, k) => { const y = Y(s.values[i]); topY = Math.min(topY, y); dots[k].setAttribute('cx', X(i)); dots[k].setAttribute('cy', y); dots[k].setAttribute('visibility', 'visible'); });
    tip.replaceChildren(h('div', { class: 'small', style: 'opacity:.8' }, (cfg.tipFmt || fmtLong)(cfg.labels[i])),
      ...cfg.series.map(s => h('div', { class: 'tip-row' }, h('span', { class: 'tip-sw', style: `background:${s.color}` }), cfg.series.length > 1 ? s.label + ' ' : '', h('span', { class: 'mono' }, cfg.yFmt(s.values[i], true)))));
    tip.hidden = false;
    const tx = Math.max(70, Math.min(W - 70, X(i)));
    tip.style.left = tx + 'px'; tip.style.top = Math.max(40, topY - 10) + 'px';
  };
  const leave = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); dots.forEach(d => d.setAttribute('visibility', 'hidden')); };
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', leave);
  wrap.append(svg, tip);
  return wrap;
}
function mountChart(el, cfg) {
  const draw = () => { el._w = el.clientWidth || 600; el.replaceChildren(buildChart(cfg, el._w)); };
  draw();
  if (el._ro) el._ro.disconnect();
  el._ro = new ResizeObserver(() => { if (Math.abs((el.clientWidth || 0) - (el._w || 0)) > 4) draw(); });
  el._ro.observe(el);
}


/* ================= Market Cup live app ================= */
const CFG = window.MC_CONFIG || {};
const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(CFG.supabaseUrl || '') && !!CFG.supabaseKey && !String(CFG.supabaseKey).startsWith('YOUR');
const sb = configured && window.supabase ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey) : null;
const FN = configured ? CFG.supabaseUrl + '/functions/v1' : '';
const POPULAR = ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'TSLA', 'AVGO', 'JPM', 'V', 'WMT', 'COST', 'NFLX', 'AMD', 'XOM', 'KO', 'DIS', 'BA', 'PLTR', 'UBER'];
const INDEXES = [['SPY', 'S&P 500 ETF'], ['QQQ', 'Nasdaq-100 ETF'], ['DIA', 'Dow Jones ETF'], ['IWM', 'Russell 2000 ETF']];
const ET = 'America/New_York';
const etToday = () => new Date().toLocaleDateString('en-CA', { timeZone: ET });
const etDay = iso => new Date(iso).toLocaleDateString('en-CA', { timeZone: ET });
const fmtTime = iso => new Date(iso).toLocaleTimeString('en-US', { timeZone: ET, hour: 'numeric', minute: '2-digit' });
const pfmt = v => (v == null || v === '' || !Number.isFinite(+v)) ? '–' : (Math.abs(+v) > 0 && Math.abs(+v) < 1) ? '$' + (+v).toFixed(4) : usd.format(+v);
const fmtWhen = iso => new Date(iso).toLocaleString('en-US', { timeZone: ET, weekday: 'short', hour: 'numeric', minute: '2-digit' }) + ' ET';

const S = {
  names: new Map(), user: null, profile: null, view: 'markets', clock: null, ov: null, quotes: new Map(), flash: new Map(), spark: {},
  contests: [], mine: new Map(), active: store.get('mc.contest') || '', positions: [], trades: [], snaps: [],
  board: [], boardFor: '', spyDaily: null, notice: '', mkErr: '', lastPoll: null,
  loaded: { contests: false, mine: false, board: false },
  dlg: { sym: null, side: 'buy', range: '1D', bars: null, barsKey: '', barsErr: '' },
};

/* ---------- Market data API ---------- */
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
  if (S.view === 'markets') POPULAR.forEach(s => set.add(s));
  S.positions.forEach(p => set.add(p.symbol));
  if (dlg.open && S.dlg.sym) set.add(S.dlg.sym);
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
// Prices come from the shared database cache, which a server job refreshes every 15 seconds in market hours.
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
async function loadSparks() {
  await Promise.all(INDEXES.map(async ([sym]) => {
    try { const r = await market('bars', { symbol: sym, range: '1D' }); S.spark[sym] = (r.bars || []).map(b => b.c); } catch {}
  }));
  render();
  setTimeout(loadSparks, 5 * 60e3);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) pollQuotes(); });

/* ---------- Contests & portfolios ---------- */
const statusLabel = { live: 'Live', upcoming: 'Upcoming', ended: 'Ended' };
function status(c) { const t = etToday(); return t < c.starts_on ? 'upcoming' : t > c.ends_on ? 'ended' : 'live'; }
function activeContest() {
  let c = S.contests.find(x => x.id === S.active);
  if (!c) { c = S.contests.find(x => status(x) === 'live') || S.contests[0] || null; if (c) S.active = c.id; }
  return c;
}
async function setActive(id) {
  S.active = id; store.set('mc.contest', id); S.board = []; S.boardFor = ''; S.loaded.board = false;
  render(); await loadActivePortfolio(); if (S.view === 'leaderboard') loadBoard();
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
  const c = activeContest(); if (!c) return;
  const { data, error } = await sb.rpc('mc_leaderboard', { p_contest: c.id });
  if (!error && S.active === c.id) { S.board = data || []; S.boardFor = c.id; S.loaded.board = true; render(); }
}
setInterval(() => { if (S.view === 'leaderboard' && !document.hidden && configured) loadBoard(); }, 20000);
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

/* ---------- Common UI ---------- */
function pill(v, txt) { return h('span', { class: 'pill ' + tone(v) }, txt); }
function symBadge(sym) { return h('div', { class: 'sym-badge', 'aria-hidden': 'true' }, sym.slice(0, 4)); }
function flashCls(sym) { const f = S.flash.get(sym); return f ? ' flash-' + f : ''; }
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 4000); }
function emptyCard(title, body, action) { return h('div', { class: 'card empty' }, h('h2', null, title), h('p', { class: 'muted' }, body), action || null); }
function skeleton(hgt = 120) { return h('div', { class: 'card card-pad' }, h('div', { class: 'skel', style: `height:${hgt}px` })); }
function signInButton(label = 'Sign in to play') { return h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openAuth('in') }, label); }
// "today" while the market is open; otherwise the date of the close the change belongs to, e.g. "on Nov 30".
function sessionLabel(q) {
  if (S.clock?.is_open) return 'today';
  return q?.time ? 'on ' + new Date(q.time).toLocaleDateString('en-US', { timeZone: ET, month: 'short', day: 'numeric' }) : 'at last close';
}
function asOfLabel(t) {
  if (!t) return '–';
  const sameDay = etDay(t) === etToday();
  return (sameDay ? '' : new Date(t).toLocaleDateString('en-US', { timeZone: ET, month: 'short', day: 'numeric' }) + ', ') + fmtTime(t) + ' ET' + (!S.clock?.is_open && fmtTime(t) === '4:00 PM' ? ' (close)' : '');
}
function marketStatus(el) {
  const c = S.clock; const label = el.querySelector('span:last-child');
  el.classList.toggle('open', !!c?.is_open);
  label.textContent = !c ? 'Market hours unavailable' : c.is_open ? 'Market open · closes ' + fmtTime(c.next_close) + ' ET' : 'Market closed · opens ' + fmtWhen(c.next_open);
}

function renderNotice() {
  const el = $('#notice'); let msg = '';
  if (!configured) msg = 'This copy of Market Cup isn’t connected to its database yet. Put the Supabase project URL and publishable key in config.js.';
  else if (S.notice) msg = S.notice;
  else if (S.mkErr && !S.quotes.size) msg = S.mkErr;
  el.hidden = !msg;
  if (msg) el.replaceChildren(sv('svg', { width: 18, height: 18, viewBox: '0 0 24 24', 'aria-hidden': 'true' }, sv('circle', { cx: 12, cy: 12, r: 10, fill: 'none', stroke: 'currentColor', 'stroke-width': 2 }), sv('path', { d: 'M12 7v6M12 16.5v.5', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' })), h('p', null, msg));
}
let contestSig = '', accountSig = '';
function renderHeader() {
  $$('.nav button').forEach(b => b.setAttribute('aria-current', b.dataset.view === S.view ? 'page' : 'false'));
  const act = activeContest();
  const sig = S.contests.map(c => c.id + c.name).join('|') + '#' + (act?.id || '');
  if (sig !== contestSig) {
    contestSig = sig;
    $('#contest-select').replaceChildren(...(S.contests.length ? S.contests.map(c => h('option', { value: c.id, selected: c.id === act?.id }, c.name)) : [h('option', { value: '' }, S.loaded.contests ? 'No contests yet' : 'Loading…')]));
  }
  const name = S.profile?.display_name || S.user?.email || '';
  const asig = (S.user?.id || '') + name;
  if (asig !== accountSig) {
    accountSig = asig;
    const box = $('#account');
    if (!configured) box.replaceChildren();
    else if (!S.user) box.replaceChildren(h('button', { class: 'signin-btn', type: 'button', onclick: () => openAuth('in') }, 'Sign in'));
    else {
      const menu = h('div', { class: 'menu', hidden: true },
        h('div', { class: 'muted small', style: 'padding:6px 10px' }, S.user.email || ''),
        h('button', { type: 'button', onclick: () => { menu.hidden = true; go('contests'); setTimeout(() => $('#n-name').focus(), 50); } }, 'Change trader name'),
        h('button', { type: 'button', onclick: async () => { menu.hidden = true; await sb.auth.signOut(); toast('Signed out.'); } }, 'Sign out'));
      const btn = h('button', { class: 'me-btn', type: 'button', 'aria-haspopup': 'menu', onclick: e => { e.stopPropagation(); menu.hidden = !menu.hidden; } },
        h('span', { class: 'initial', 'aria-hidden': 'true' }, (name[0] || '?').toUpperCase()), h('span', { class: 'hide-sm' }, name));
      box.replaceChildren(btn, menu);
    }
  }
}
document.addEventListener('click', () => { const m = $('#account .menu'); if (m) m.hidden = true; });
let tapeSig = '';
function renderTape() {
  const syms = [...INDEXES.map(x => x[0]), ...POPULAR].filter(s => S.quotes.has(s));
  const tape = $('#tape');
  if (syms.join() !== tapeSig) {
    tapeSig = syms.join();
    if (!syms.length) { tape.replaceChildren(h('div', { class: 'tape-empty' }, configured ? 'Loading prices…' : 'Prices appear once the site is connected.')); return; }
    const items = () => syms.map(s => h('span', { class: 'tape-item', 'data-tape': s }, h('b', null, s), h('span', { 'data-p': '' }), h('span', { 'data-c': '' })));
    tape.replaceChildren(h('div', { class: 'tape-track' }, items(), items()));
  }
  $$('[data-tape]', tape).forEach(el => {
    const q = qv(el.dataset.tape); if (!q) return;
    el.querySelector('[data-p]').textContent = pfmt(q.price);
    const c = el.querySelector('[data-c]'); c.className = 't-' + tone(q.chg); c.textContent = (q.chg >= 0 ? '▲ ' : '▼ ') + fmtPct(q.chgPct).replace(/^[+−]/, '');
  });
}

/* ---------- Markets ---------- */
function renderMarkets() {
  marketStatus($('#mk-status'));
  $('#mk-updated').textContent = S.lastPoll ? 'Updated ' + S.lastPoll.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '';
  const tiles = INDEXES.map(([sym, label]) => {
    const q = qv(sym);
    if (!q) return h('div', { class: 'tile' }, h('span', { class: 'eyebrow' }, label), h('div', { class: 'skel', style: 'height:24px;width:70%' }), h('div', { class: 'skel', style: 'height:30px' }));
    const sp = (S.spark[sym] || []).slice(); if (sp.length) sp.push(q.price);
    return h('button', { type: 'button', class: 'tile', onclick: () => openStock(sym) },
      h('div', { class: 'tile-top' }, h('span', { class: 'eyebrow' }, label), pill(q.chg, fmtPct(q.chgPct))),
      h('div', { class: 'tile-top' }, h('span', { class: 'tile-sym' }, sym), h('span', { class: 'tile-price' + flashCls(sym) }, pfmt(q.price))),
      h('div', { class: 'muted small' }, fmtSigned(q.chg) + ' ' + sessionLabel(q)),
      sp.length > 1 ? sparkline(sp, 'tile-spark') : h('div', { style: 'height:36px' }));
  });
  $('#mk-tiles').replaceChildren(...tiles);

  const col = (title, list, val) => h('div', null, h('h3', null, title),
    list.length ? list.map(x => h('button', { type: 'button', class: 'mover', onclick: () => openStock(x.symbol) }, h('b', null, x.symbol), val(x))) : h('p', { class: 'muted small', style: 'padding:8px 18px' }, S.ov ? 'Not available right now.' : 'Loading…'));
  $('#mk-movers').replaceChildren(
    col('Top gainers', S.ov?.gainers || [], x => h('span', { style: 'display:flex;gap:10px;align-items:center' }, h('span', { class: 'num small' }, pfmt(x.price)), pill(x.percent_change, fmtPct(x.percent_change / 100)))),
    col('Top losers', S.ov?.losers || [], x => h('span', { style: 'display:flex;gap:10px;align-items:center' }, h('span', { class: 'num small' }, pfmt(x.price)), pill(x.percent_change, fmtPct(x.percent_change / 100)))),
    col('Most active', S.ov?.actives || [], x => h('span', { style: 'display:flex;gap:10px;align-items:center' }, h('span', { class: 'num small muted' }, compact.format(x.volume) + ' sh'), h('span', { class: 'num small' }, pfmt(x.price)), Number.isFinite(x.percent_change) ? pill(x.percent_change, fmtPct(x.percent_change / 100)) : null)));

  const rows = POPULAR.map(qv).filter(Boolean);
  $('#mk-body').replaceChildren(...(rows.length ? rows.map(q => h('tr', { class: 'row-link', onclick: () => openStock(q.symbol) },
    h('td', null, h('div', { class: 'sym-cell' }, symBadge(q.symbol), h('div', null, h('b', null, q.symbol), h('span', { class: 'muted' }, q.name)))),
    h('td', { class: 'r num' + flashCls(q.symbol) }, pfmt(q.price)),
    h('td', { class: 'r' }, h('span', { class: 'num small t-' + tone(q.chg), style: 'margin-right:8px' }, fmtSigned(q.chg)), pill(q.chg, fmtPct(q.chgPct))),
    h('td', { class: 'r num small muted hide-sm' }, q.low != null && q.high != null ? pfmt(q.low) + ' – ' + pfmt(q.high) : '–'),
    h('td', { class: 'r' }, h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: e => { e.stopPropagation(); openStock(q.symbol); } }, 'Trade'))))
    : Array.from({ length: 6 }, () => h('tr', null, Array.from({ length: 5 }, () => h('td', null, h('div', { class: 'skel' })))))));
}

/* search across every listed stock */
let searchT = 0, searchSel = -1, searchList = [];
const results = $('#results'), search = $('#search');
function showResults(list) {
  searchList = list; searchSel = list.length ? 0 : -1;
  results.hidden = !list.length; search.setAttribute('aria-expanded', String(!!list.length));
  results.replaceChildren(...list.map((r, i) => h('button', { type: 'button', role: 'option', 'aria-selected': String(i === searchSel), onmousedown: e => e.preventDefault(), onclick: () => pick(r.symbol) }, h('b', null, r.symbol), h('span', null, r.name))));
}
function pick(sym) { showResults([]); search.value = ''; openStock(sym); }
search.addEventListener('input', () => {
  clearTimeout(searchT);
  const q = search.value.trim();
  if (!q || !sb) { showResults([]); return; }
  searchT = setTimeout(async () => {
    const { data } = await sb.rpc('mc_search_symbols', { q });
    if (search.value.trim() === q) showResults(data || []);
  }, 150);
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
  } else if (e.key === 'Escape') showResults([]);
});
search.addEventListener('blur', () => setTimeout(() => showResults([]), 150));

/* ---------- Portfolio ---------- */
function renderPortfolio() {
  const box = $('#pf-content'); const c = activeContest();
  $('#pf-eyebrow').textContent = c ? c.name : 'Your portfolio';
  $('#pf-trade').hidden = true;
  if (!configured) { box.replaceChildren(emptyCard('Not connected yet', 'Portfolios appear once this site is connected to its database.')); return; }
  if (!S.loaded.contests) { box.replaceChildren(skeleton(200)); return; }
  if (!S.user) { box.replaceChildren(emptyCard('Sign in to see your portfolio', 'Create a free account, join a contest and start trading with practice cash.', signInButton())); return; }
  if (!c) { box.replaceChildren(emptyCard('No contest selected', 'Pick a contest to see your account, or host your own.', h('button', { class: 'btn btn-primary', onclick: () => go('contests') }, 'Browse contests'))); return; }
  const p = myPortfolio();
  if (!S.loaded.mine) { box.replaceChildren(skeleton(200)); return; }
  if (!p) { box.replaceChildren(emptyCard('You haven’t joined ' + c.name, `Join to get ${usd0.format(c.starting_cash)} in practice cash. The best account value on ${fmtLong(c.ends_on)} wins.`, joinButton(c))); return; }
  $('#pf-trade').hidden = false;
  const s = summary(p, S.positions);
  const me = S.boardFor === c.id ? S.board.findIndex(r => r.user_id === S.user.id) + 1 : 0;
  const strip = h('div', { class: 'card stats-strip' },
    h('div', { class: 'hero' }, h('div', { class: 'eyebrow' }, 'Account value'), h('div', { class: 'val' }, usd.format(s.equity))),
    h('div', null, h('div', { class: 'eyebrow' }, 'Today'), h('div', { class: 'val t-' + tone(s.day) }, fmtSigned(s.day)), h('div', { class: 'small t-' + tone(s.day) }, fmtPct(s.dayPct))),
    h('div', null, h('div', { class: 'eyebrow' }, 'Total return'), h('div', { class: 'val t-' + tone(s.ret) }, fmtPct(s.ret)), h('div', { class: 'small t-' + tone(s.gain) }, fmtSigned(s.gain))),
    h('div', null, h('div', { class: 'eyebrow' }, 'Cash'), h('div', { class: 'val' }, usd.format(s.cash))),
    h('div', null, h('div', { class: 'eyebrow' }, 'Buying power'), h('div', { class: 'val' }, usd.format(s.bp))),
    h('div', null, h('div', { class: 'eyebrow' }, 'Rank'), h('div', { class: 'val' }, h('span', { class: 'rank-badge' }, me ? '#' + me : '–'), me ? h('span', { class: 'muted small' }, ' of ' + S.board.length) : null)));

  const hist = perfHistory(p, s);
  const chartCard = h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Performance vs S&P 500'),
    h('div', { class: 'legend' }, h('span', null, h('i', { style: 'background:var(--series-you)' }), 'Your portfolio'), h('span', null, h('i', { class: 'dash', style: 'background:var(--series-bench)' }), 'S&P 500 (SPY)'))));
  const chartEl = h('div', { class: 'chart', style: 'margin:8px 10px 12px' });
  chartCard.append(hist ? chartEl : h('div', { class: 'empty' }, h('p', { class: 'muted' }, 'Your chart fills in after each market close. Check back tomorrow to see how you did against the S&P 500.')));

  const holdings = S.positions.map(x => {
    const q = qv(x.symbol); const qty = +x.qty, avg = +x.avg_price, px = q ? q.price : avg;
    return { sym: x.symbol, q, qty, avg, px, mv: qty * px, gain: qty * (px - avg), gainPct: avg ? (px / avg - 1) * Math.sign(qty) : 0, day: q && q.prev != null ? qty * (px - q.prev) : 0 };
  }).sort((a, b) => Math.abs(b.mv) - Math.abs(a.mv));
  const holdCard = h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Holdings'), h('span', { class: 'muted small' }, holdings.length + ' position' + (holdings.length === 1 ? '' : 's'))));
  if (!holdings.length) holdCard.append(h('div', { class: 'empty' }, h('p', { class: 'muted' }, 'You’re all cash. Search for any stock on the Markets tab to make your first trade.'), h('button', { class: 'btn btn-primary', onclick: () => { go('markets'); setTimeout(() => search.focus(), 50); } }, 'Find a stock')));
  else holdCard.append(h('div', { class: 'tbl-wrap' }, h('table', null,
    h('thead', null, h('tr', null, h('th', null, 'Symbol'), h('th', { class: 'r' }, 'Shares'), h('th', { class: 'r hide-sm' }, 'Avg cost'), h('th', { class: 'r' }, 'Last'), h('th', { class: 'r' }, 'Value'), h('th', { class: 'r' }, 'Gain'), h('th', { class: 'r hide-sm' }, 'Today'))),
    h('tbody', null, holdings.map(r => h('tr', { class: 'row-link', onclick: () => openStock(r.sym) },
      h('td', null, h('div', { class: 'sym-cell' }, symBadge(r.sym), h('div', null, h('b', null, r.sym), r.qty < 0 ? h('span', { class: 'you-tag', style: 'margin-left:6px' }, 'Short') : null, h('span', { class: 'muted' }, r.q?.name || '')))),
      h('td', { class: 'r num' }, intf.format(r.qty)),
      h('td', { class: 'r num hide-sm' }, pfmt(r.avg)),
      h('td', { class: 'r num' + flashCls(r.sym) }, pfmt(r.px)),
      h('td', { class: 'r num' }, usd.format(r.mv)),
      h('td', { class: 'r' }, h('div', { class: 'num t-' + tone(r.gain) }, fmtSigned(r.gain)), h('div', { class: 'small t-' + tone(r.gain) }, fmtPct(r.gainPct))),
      h('td', { class: 'r num hide-sm t-' + tone(r.day) }, fmtSigned(r.day))))))));

  const labels = { buy: 'Buy', sell: 'Sell', short: 'Short', cover: 'Cover' };
  const histCard = h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Trade history'), h('span', { class: 'muted small' }, S.trades.length + (S.trades.length === 200 ? '+' : '') + ' trades')));
  if (!S.trades.length) histCard.append(h('div', { class: 'empty' }, h('p', { class: 'muted' }, 'Your filled orders will be listed here.')));
  else histCard.append(h('div', { class: 'tbl-wrap', style: 'max-height:440px;overflow:auto' }, h('table', null,
    h('thead', null, h('tr', null, h('th', null, 'When'), h('th', null, 'Order'), h('th', { class: 'r' }, 'Shares'), h('th', { class: 'r' }, 'Price'), h('th', { class: 'r' }, 'Total'))),
    h('tbody', null, S.trades.map(t => h('tr', null,
      h('td', { class: 'num small' }, new Date(t.created_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })),
      h('td', null, h('span', { class: 't-' + (t.side === 'buy' || t.side === 'cover' ? 'up' : 'down'), style: 'font-weight:600' }, labels[t.side] || t.side), ' ', h('b', null, t.symbol)),
      h('td', { class: 'r num' }, intf.format(+t.qty)),
      h('td', { class: 'r num' }, pfmt(+t.price)),
      h('td', { class: 'r num' }, usd.format(+t.qty * +t.price + (t.side === 'buy' || t.side === 'cover' ? +t.fee : -t.fee)))))))));

  box.replaceChildren(h('div', { class: 'view' }, strip, chartCard, h('div', { class: 'grid-2' }, holdCard, histCard)));
  if (hist) mountChart(chartEl, { labels: hist.labels, series: [
    { values: hist.you, color: 'var(--series-you)', label: 'You', area: true },
    ...(hist.bench ? [{ values: hist.bench, color: 'var(--series-bench)', label: 'S&P 500', dash: true }] : [])],
    yFmt: v => fmtPct(v, 1), zero: true, endLabels: true, height: 260, aria: 'Your return compared with the S&P 500' });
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
function joinButton(c) {
  if (!S.user) return signInButton('Sign in to join');
  if (status(c) === 'ended') return h('button', { class: 'btn btn-ghost', disabled: true }, 'Contest ended');
  return h('button', { class: 'btn btn-primary', type: 'button', onclick: e => join(c, e.currentTarget) }, 'Join contest');
}
async function join(c, btn, stay) {
  if (!S.user) { openAuth('in'); return; }
  if (btn) btn.disabled = true;
  const { error } = await sb.rpc('mc_join_contest', { p_contest: c.id });
  if (error) { toast(error.message); if (btn) btn.disabled = false; return; }
  toast(`You joined ${c.name} with ${usd0.format(c.starting_cash)}.`);
  S.active = c.id; store.set('mc.contest', c.id);
  await Promise.all([loadMine(), loadContests()]);
  loadBoard();
  if (!stay) go('portfolio');
}

/* ---------- Leaderboard ---------- */
function renderLeaderboard() {
  const box = $('#lb-content'); const c = activeContest();
  if (!configured) { box.replaceChildren(emptyCard('Not connected yet', 'Standings appear once this site is connected to its database.')); return; }
  if (!S.loaded.contests) { box.replaceChildren(skeleton()); return; }
  if (!c) { box.replaceChildren(emptyCard('No contests yet', 'Host one from the Contests tab and the standings will appear here.', h('button', { class: 'btn btn-primary', onclick: () => go('contests') }, 'Host a contest'))); return; }
  if (S.boardFor !== c.id && !S.loaded.board) loadBoard();
  const rows = S.boardFor === c.id ? S.board : [];
  const st = status(c);
  const daysLeft = Math.round((pDate(c.ends_on) - pDate(etToday())) / 864e5);
  const banner = h('div', { class: 'contest-banner' },
    h('div', { style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap' }, h('span', { class: 'status ' + st }, statusLabel[st]), c.is_official ? h('span', { class: 'official' }, 'Official') : null,
      st === 'live' ? h('span', { class: 'muted small' }, daysLeft > 0 ? daysLeft + ' day' + (daysLeft === 1 ? '' : 's') + ' left' : 'Final day') : null),
    h('div', null, h('h2', null, c.name), c.description ? h('p', { class: 'muted', style: 'margin-top:4px;max-width:65ch' }, c.description) : null),
    h('dl', { class: 'facts', style: 'margin:0' },
      h('div', null, h('dt', null, 'Players'), h('dd', null, intf.format(rows.length || c.players))),
      h('div', null, h('dt', null, 'Starting cash'), h('dd', null, usd0.format(c.starting_cash))),
      h('div', null, h('dt', null, 'Runs'), h('dd', null, fmtDate(c.starts_on) + ' – ' + fmtDate(c.ends_on, { month: 'short', day: 'numeric', year: 'numeric' }))),
      h('div', null, h('dt', null, 'Fee per trade'), h('dd', null, +c.fee ? usd.format(c.fee) : 'None')),
      h('div', null, h('dt', null, 'Short selling'), h('dd', null, c.allow_shorts ? 'Allowed' : 'Off'))));
  const joined = !!myPortfolio();
  const parts = [h('div', { class: 'head' }, h('div', null, h('div', { class: 'mstatus' + (S.clock?.is_open ? ' open' : '') }, h('span', { class: 'dot' }), h('span', null, S.clock?.is_open ? 'Live standings' : 'Standings at last price')), h('h1', null, 'Leaderboard')), joined ? null : joinButton(c)), banner];
  if (!S.loaded.board && !rows.length) parts.push(skeleton());
  else if (!rows.length) parts.push(emptyCard('No players yet', 'Be the first to join. Standings update live while the market is open.', joined ? null : joinButton(c)));
  else {
    const ranked = rows.map((r, i) => ({ ...r, rank: i + 1, equity: +r.equity, ret: +r.equity / +r.starting_cash - 1, day: +r.day_change }));
    const top = ranked.slice(0, 3);
    const ordered = top.length === 3 ? [top[1], top[0], top[2]] : top;
    const isMe = r => S.user && r.user_id === S.user.id;
    const avatar = r => h('span', { class: 'avatar', style: 'display:grid;place-items:center;font-weight:700;font-size:.8rem;color:var(--ink-2)', 'aria-hidden': 'true' }, (r.display_name || '?')[0].toUpperCase());
    parts.push(h('div', { class: 'podium' }, ordered.map(r => h('div', { class: 'card place p' + r.rank },
      h('div', { class: 'place-rank' }, ['1st', '2nd', '3rd'][r.rank - 1] + ' place'),
      h('div', { class: 'place-who' }, avatar(r), h('b', null, r.display_name), isMe(r) ? h('span', { class: 'you-tag' }, 'You') : null),
      h('div', { class: 'place-val' }, usd.format(r.equity)), pill(r.ret, fmtPct(r.ret) + ' total')))));
    parts.push(h('div', { class: 'card' }, h('div', { class: 'tbl-wrap' }, h('table', null,
      h('thead', null, h('tr', null, h('th', null, 'Rank'), h('th', null, 'Trader'), h('th', { class: 'r' }, 'Account value'), h('th', { class: 'r' }, 'Return'), h('th', { class: 'r hide-sm' }, 'Today'), h('th', { class: 'r hide-sm' }, 'Positions'))),
      h('tbody', null, ranked.map(r => h('tr', { class: isMe(r) ? 'me' : '' },
        h('td', null, h('span', { class: 'rank-num', style: r.rank === 1 ? 'color:var(--gold)' : '' }, '#' + r.rank)),
        h('td', null, h('div', { class: 'who' }, avatar(r), h('span', null, r.display_name), isMe(r) ? h('span', { class: 'you-tag' }, 'You') : null)),
        h('td', { class: 'r num' }, usd.format(r.equity)),
        h('td', { class: 'r' }, pill(r.ret, fmtPct(r.ret))),
        h('td', { class: 'r num hide-sm t-' + tone(r.day) }, fmtSigned(r.day)),
        h('td', { class: 'r num hide-sm' }, r.positions))))))));
  }
  box.replaceChildren(h('div', { class: 'view' }, ...parts));
}

/* ---------- Contests ---------- */
function renderContests() {
  const box = $('#ct-list');
  if (!configured) box.replaceChildren(emptyCard('Not connected yet', 'Contests appear once this site is connected to its database.'));
  else if (!S.loaded.contests) box.replaceChildren(skeleton(80));
  else if (!S.contests.length) box.replaceChildren(emptyCard('No contests yet', 'Host the first one with the form on this page.'));
  else box.replaceChildren(...S.contests.map(c => {
    const st = status(c); const joined = S.mine.has(c.id); const mine = S.user && c.host_id === S.user.id;
    return h('div', { class: 'card contest-row' },
      h('div', { style: 'min-width:0' },
        h('h3', null, c.name, h('span', { class: 'status ' + st }, statusLabel[st]), c.is_official ? h('span', { class: 'official' }, 'Official') : null),
        c.description ? h('p', { class: 'muted small', style: 'margin-top:4px' }, c.description) : null,
        h('dl', { class: 'facts' },
          h('div', null, h('dt', null, 'Dates'), h('dd', null, fmtDate(c.starts_on) + ' – ' + fmtDate(c.ends_on))),
          h('div', null, h('dt', null, 'Cash'), h('dd', null, usd0.format(c.starting_cash))),
          h('div', null, h('dt', null, 'Fee'), h('dd', null, +c.fee ? usd.format(c.fee) : 'None')),
          h('div', null, h('dt', null, 'Players'), h('dd', null, c.players)))),
      h('div', { class: 'contest-actions' },
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => { setActive(c.id); go('leaderboard'); } }, 'Standings'),
        joined ? h('button', { class: 'btn btn-gold btn-sm', type: 'button', onclick: () => { setActive(c.id); go('portfolio'); } }, 'My portfolio')
          : st === 'ended' ? null : h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: e => S.user ? join(c, e.currentTarget) : openAuth('in') }, 'Join'),
        mine ? h('button', { class: 'btn btn-danger btn-sm', type: 'button', onclick: e => deleteContest(c, e.currentTarget) }, 'Delete') : null));
  }));
  const nm = $('#n-name');
  if (document.activeElement !== nm && !nm.dataset.touched) nm.value = S.profile?.display_name || '';
  $('#h-submit').textContent = S.user ? 'Create contest' : 'Sign in to host';
  $('#n-submit').disabled = !S.user; nm.disabled = !S.user;
}
async function deleteContest(c, btn) {
  if (btn.dataset.confirm !== '1') { btn.dataset.confirm = '1'; btn.textContent = 'Click again to delete'; setTimeout(() => { btn.dataset.confirm = ''; btn.textContent = 'Delete'; }, 4000); return; }
  const { error } = await sb.from('mc_contests').delete().eq('id', c.id);
  if (error) { toast('Couldn’t delete: ' + error.message); return; }
  toast('Contest deleted.'); await loadContests(); await loadMine();
}
$('#host-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (!S.user) { openAuth('in'); return; }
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
  delete $('#n-name').dataset.touched; await loadProfile(); loadBoard(); render();
});

/* ---------- Stock dialog & orders ---------- */
const dlg = $('#dlg');
async function openStock(sym) {
  S.dlg.sym = sym;
  const held = +(S.positions.find(p => p.symbol === sym)?.qty || 0);
  S.dlg.side = held < 0 ? 'cover' : 'buy'; S.dlg.range = '1D';
  $('#qty').value = held ? Math.abs(held) : 10;
  $('#ticket-msg').textContent = '';
  renderDialog();
  if (!dlg.open) dlg.showModal();
  loadBars();
  try { const r = await market('quotes', { symbols: sym }); (r.quotes || []).forEach(setQuote); if (!(r.quotes || []).length) S.dlg.barsErr = r.error || `No price data for ${sym}.`; } catch (e) { S.dlg.barsErr = e.message; }
  renderDialog(); pollQuotes();
}
async function loadBars() {
  const { sym, range } = S.dlg; const key = sym + range;
  if (S.dlg.barsKey === key) { mountDlgChart(); return; }
  S.dlg.bars = null; S.dlg.barsKey = key; S.dlg.barsErr = '';
  $('#dlg-chart').replaceChildren(h('div', { class: 'chart-note' }, h('div', { class: 'skel', style: 'width:100%;height:180px' })));
  try { const r = await market('bars', { symbol: sym, range }); if (S.dlg.barsKey === key) S.dlg.bars = r.bars || []; }
  catch (e) { if (S.dlg.barsKey === key) { S.dlg.bars = []; S.dlg.barsErr = e.message; } }
  mountDlgChart();
}
function mountDlgChart() {
  const el = $('#dlg-chart'); const { sym, range, bars } = S.dlg; if (!dlg.open || !bars) return;
  const pts = bars.map(b => ({ t: b.t, c: b.c }));
  const q = qv(sym);
  if (q && (range === '1D' || range === '1W') && (!pts.length || etDay(pts.at(-1).t) === etDay(new Date().toISOString()) || range === '1W')) pts.push({ t: q.time || new Date().toISOString(), c: q.price });
  if (pts.length < 2) { el.replaceChildren(h('div', { class: 'chart-note' }, S.dlg.barsErr || 'No price history for this range yet.')); return; }
  const intraday = range === '1D' || range === '1W';
  const col = pts.at(-1).c >= pts[0].c ? 'var(--green)' : 'var(--loss)';
  mountChart(el, {
    labels: pts.map(p => p.t), series: [{ values: pts.map(p => p.c), color: col, label: sym, area: true }],
    xFmt: t => range === '1D' ? fmtTime(t) : range === '1W' ? new Date(t).toLocaleDateString('en-US', { timeZone: ET, weekday: 'short', day: 'numeric' }) : new Date(t).toLocaleDateString('en-US', { timeZone: ET, month: 'short', day: 'numeric', year: range === '5Y' ? '2-digit' : undefined }),
    tipFmt: t => intraday ? new Date(t).toLocaleString('en-US', { timeZone: ET, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : new Date(t).toLocaleDateString('en-US', { timeZone: ET, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }),
    yFmt: (v, full) => full ? usd.format(v) : '$' + (v >= 1000 ? compact.format(v) : v.toFixed(v < 10 ? 2 : v < 100 ? 1 : 0)), height: 230, aria: sym + ' price chart',
  });
}
function orderCheck(sym, side, n) {
  const c = activeContest(); const q = qv(sym); const fail = m => ({ ok: false, msg: m });
  if (!S.user) return fail('Sign in to trade.');
  if (!c) return fail('Pick a contest first.');
  const p = myPortfolio(); if (!p) return fail('Join ' + c.name + ' to trade.');
  const st = status(c);
  if (st === 'upcoming') return fail('Trading in this contest opens ' + fmtLong(c.starts_on) + '.');
  if (st === 'ended') return fail('This contest has ended.');
  if (S.clock && !S.clock.is_open) return fail('The market is closed. Orders open ' + fmtWhen(S.clock.next_open) + '.');
  if (!q) return fail('Waiting for a live price…');
  if (!Number.isInteger(n) || n <= 0) return fail('Enter a whole number of shares.');
  const s = summary(p, S.positions); const fee = +c.fee; const held = +(S.positions.find(x => x.symbol === sym)?.qty || 0); const gross = n * q.price;
  if (side === 'buy') { if (held < 0) return fail('You’re short ' + sym + '. Use Cover to buy it back.'); if (gross + fee > s.bp) return fail('Not enough buying power. You can afford about ' + maxQty(sym, side) + ' shares.'); }
  if (side === 'sell') { if (held <= 0) return fail('You don’t own any ' + sym + '.'); if (n > held) return fail('You own ' + held + ' shares.'); }
  if (side === 'short') { if (!c.allow_shorts) return fail('Short selling is off in this contest.'); if (held > 0) return fail('Sell your ' + sym + ' shares before shorting it.'); if (s.shortLiab + gross > s.equity) return fail('Shorts can’t exceed your account value. Your limit is about ' + maxQty(sym, side) + ' shares.'); }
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
function renderDialog() {
  const sym = S.dlg.sym; if (!sym) return; const q = qv(sym); const c = activeContest(); const p = myPortfolio();
  $('#dlg-badge').textContent = sym.slice(0, 4); $('#dlg-sym').textContent = sym;
  $('#dlg-name').textContent = q?.name || '';
  $('#dlg-last').textContent = q ? pfmt(q.price) : '…';
  $('#dlg-last').className = 'big' + flashCls(sym);
  $('#dlg-chg').replaceChildren(q ? pill(q.chg, fmtSigned(q.chg) + ' (' + fmtPct(q.chgPct) + ')') : '');
  marketStatus($('#dlg-status'));
  $$('#dlg-range button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.range === S.dlg.range)));
  const stat = (k, v) => h('div', null, h('dt', null, k), h('dd', null, v));
  const m = v => v == null ? '–' : pfmt(v);
  $('#dlg-stats').replaceChildren(stat('Last', q ? m(q.price) : '–'), stat('Prev close', m(q?.prev)), stat('Open', m(q?.open)), stat('Day high', m(q?.high)), stat('Day low', m(q?.low)), stat('As of', asOfLabel(q?.time)));
  $$('#side button').forEach(b => { b.setAttribute('aria-pressed', String(b.dataset.side === S.dlg.side)); b.hidden = (b.dataset.side === 'short' || b.dataset.side === 'cover') && c && !c.allow_shorts; });
  const pos = S.positions.find(x => x.symbol === sym); const held = +(pos?.qty || 0);
  $('#pos-line').textContent = !S.user ? 'Sign in to trade.' : !p ? (c ? 'You haven’t joined ' + c.name + ' yet.' : '') : held > 0 ? `You own ${intf.format(held)} shares · avg ${pfmt(pos.avg_price)}` : held < 0 ? `You’re short ${intf.format(-held)} shares · avg ${pfmt(pos.avg_price)}` : `No position · ${usd.format(summary(p, S.positions).bp)} buying power`;
  updateTicket();
}
let submitting = false;
function updateTicket() {
  const sym = S.dlg.sym, side = S.dlg.side, n = Number($('#qty').value);
  const q = qv(sym); const c = activeContest(); const fee = +(c?.fee || 0);
  const gross = q && Number.isFinite(n) && n > 0 ? n * q.price : 0; const inflow = side === 'sell' || side === 'short';
  const line = (k, v, cls) => h('div', { class: cls || null }, h('dt', null, k), h('dd', null, v));
  $('#lines').replaceChildren(line(S.clock?.is_open ? 'Live price' : 'Last close', q ? pfmt(q.price) : '…'), line('Shares × price', usd.format(gross)), line('Fee', fee ? usd.format(fee) : 'None'), line(inflow ? 'Est. you receive' : 'Est. you pay', usd.format(inflow ? Math.max(0, gross - fee) : gross + fee), 'total'));
  const msg = $('#ticket-msg'), btn = $('#ticket-submit');
  const verb = { buy: 'Buy', sell: 'Sell', short: 'Short', cover: 'Cover' }[side];
  if (!S.user) { btn.dataset.mode = 'auth'; btn.textContent = 'Sign in to trade'; btn.disabled = false; msg.className = 'ticket-msg'; msg.textContent = ''; return; }
  if (c && !myPortfolio() && status(c) !== 'ended') { btn.dataset.mode = 'join'; btn.textContent = 'Join ' + c.name; btn.disabled = false; msg.className = 'ticket-msg'; msg.textContent = 'Join this contest to place orders.'; return; }
  const chk = orderCheck(sym, side, n);
  btn.dataset.mode = 'order';
  btn.textContent = submitting ? 'Placing order…' : Number.isInteger(n) && n > 0 ? `${verb} ${intf.format(n)} ${sym}` : verb;
  btn.disabled = !chk.ok || submitting;
  msg.className = 'ticket-msg' + (chk.ok ? '' : ' err');
  if (!submitting) msg.textContent = chk.ok ? 'Fills at the live price when you submit.' : chk.msg;
}
$('#side').addEventListener('click', e => { const b = e.target.closest('button[data-side]'); if (!b) return; S.dlg.side = b.dataset.side; renderDialog(); });
$('#dlg-range').addEventListener('click', e => { const b = e.target.closest('button[data-range]'); if (!b) return; S.dlg.range = b.dataset.range; renderDialog(); loadBars(); });
$('#qty').addEventListener('input', updateTicket);
$('#qty-max').addEventListener('click', () => { $('#qty').value = maxQty(S.dlg.sym, S.dlg.side); updateTicket(); });
$('#dlg-close').addEventListener('click', () => dlg.close());
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
dlg.addEventListener('close', () => { S.dlg.sym = null; });
$('#ticket').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = $('#ticket-submit');
  if (btn.dataset.mode === 'auth') { openAuth('in'); return; }
  if (btn.dataset.mode === 'join') { const c = activeContest(); if (c) await join(c, btn, true); renderDialog(); return; }
  const sym = S.dlg.sym, side = S.dlg.side, n = Number($('#qty').value);
  if (!orderCheck(sym, side, n).ok) { updateTicket(); return; }
  const p = myPortfolio(); submitting = true; updateTicket();
  const msg = $('#ticket-msg');
  try {
    const { data: { session } } = await sb.auth.getSession();
    const r = await fetch(`${FN}/mc-place-order`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CFG.supabaseKey, Authorization: 'Bearer ' + (session?.access_token || '') }, body: JSON.stringify({ portfolio_id: p.id, symbol: sym, side, qty: n }) });
    const body = await r.json().catch(() => ({}));
    submitting = false;
    if (!r.ok) { msg.className = 'ticket-msg err'; msg.textContent = body.error || 'The order didn’t go through. Try again.'; updateTicket(); msg.textContent = body.error || msg.textContent; msg.className = 'ticket-msg err'; return; }
    const f = body.fill; const verbs = { buy: 'Bought', sell: 'Sold', short: 'Shorted', cover: 'Covered' };
    toast(`${verbs[f.side]} ${intf.format(f.qty)} ${f.symbol} at ${usd.format(f.price)}.`);
    await loadActivePortfolio(); loadBoard(); loadContests();
    renderDialog();
  } catch {
    submitting = false; updateTicket(); msg.className = 'ticket-msg err'; msg.textContent = 'Couldn’t reach the order desk. Check your connection, then check your trade history before trying again.';
  }
});

/* ---------- Auth ---------- */
const authDlg = $('#auth-dlg'); let authMode = 'in';
function openAuth(mode) { setAuthMode(mode); $('#auth-msg').textContent = ''; if (!authDlg.open) authDlg.showModal(); setTimeout(() => (mode === 'up' ? $('#auth-name') : $('#auth-email')).focus(), 30); }
function setAuthMode(mode) {
  authMode = mode;
  $$('#auth-tabs button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  $('#auth-name-row').hidden = mode !== 'up';
  $('#auth-title').textContent = mode === 'up' ? 'Create your account' : 'Sign in to play';
  $('#auth-submit').textContent = mode === 'up' ? 'Create account' : 'Sign in';
  $('#auth-pass').autocomplete = mode === 'up' ? 'new-password' : 'current-password';
}
$('#auth-tabs').addEventListener('click', e => { const b = e.target.closest('button[data-mode]'); if (b) setAuthMode(b.dataset.mode); });
$('#auth-close').addEventListener('click', () => authDlg.close());
$('#auth-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (!sb) return;
  const msg = $('#auth-msg'); msg.className = 'form-msg err';
  const email = $('#auth-email').value.trim(), password = $('#auth-pass').value, name = $('#auth-name').value.trim();
  if (!/^\S+@\S+\.\S+$/.test(email)) { msg.textContent = 'Enter a valid email address.'; return; }
  if (password.length < 6) { msg.textContent = 'Passwords need at least 6 characters.'; return; }
  if (authMode === 'up' && !name) { msg.textContent = 'Pick a trader name for the leaderboard.'; return; }
  const btn = $('#auth-submit'); btn.disabled = true;
  const res = authMode === 'up'
    ? await sb.auth.signUp({ email, password, options: { data: { display_name: name.slice(0, 32) }, emailRedirectTo: location.origin + location.pathname } })
    : await sb.auth.signInWithPassword({ email, password });
  btn.disabled = false;
  if (res.error) { msg.textContent = res.error.message === 'Invalid login credentials' ? 'That email and password don’t match an account.' : res.error.message; return; }
  if (authMode === 'up' && !res.data.session) { msg.className = 'form-msg'; msg.textContent = 'Check your email for a confirmation link, then come back and sign in.'; return; }
  authDlg.close(); $('#auth-pass').value = '';
  toast(authMode === 'up' ? 'Welcome to Market Cup!' : 'Signed in.');
});

/* ---------- Routing & render ---------- */
const VIEWS = ['markets', 'portfolio', 'leaderboard', 'contests'];
function go(v) { if (location.hash !== '#' + v) location.hash = v; else show(v); }
function show(v) {
  S.view = VIEWS.includes(v) ? v : 'markets';
  VIEWS.forEach(x => $('#v-' + x).hidden = x !== S.view);
  render(); window.scrollTo({ top: 0 });
  if (S.view === 'leaderboard' && configured) loadBoard();
  if (configured) pollQuotes();
}
window.addEventListener('hashchange', () => show(location.hash.slice(1)));
$$('.nav button').forEach(b => b.addEventListener('click', () => go(b.dataset.view)));
$('#contest-select').addEventListener('change', e => setActive(e.target.value));
$('#pf-trade').addEventListener('click', () => { go('markets'); setTimeout(() => search.focus(), 50); });
let rq = 0;
function render() {
  cancelAnimationFrame(rq);
  rq = requestAnimationFrame(() => {
    renderHeader(); renderTape(); renderNotice();
    if (S.view === 'markets') renderMarkets();
    else if (S.view === 'portfolio') renderPortfolio();
    else if (S.view === 'leaderboard') renderLeaderboard();
    else renderContests();
    if (dlg.open && S.dlg.sym) { renderDialog(); }
    S.flash.clear();
  });
}

/* ---------- Boot ---------- */
(function initForm() {
  const t = etToday(); const d = pDate(t); d.setDate(d.getDate() + 28);
  $('#h-start').value = t;
  $('#h-end').value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();
show(location.hash.slice(1));
if (configured) {
  pollOverview(); loadSparks(); loadContests().then(loadMine);
  market('bars', { symbol: 'SPY', range: '1Y' }).then(r => { S.spyDaily = r.bars || []; render(); }).catch(() => {});
  sb.auth.onAuthStateChange((_event, session) => {
    const changed = (session?.user?.id || null) !== (S.user?.id || null);
    S.user = session?.user || null;
    if (changed) setTimeout(async () => { await loadProfile(); S.loaded.mine = false; await loadMine(); loadBoard(); render(); }, 0);
  });
}
})();
