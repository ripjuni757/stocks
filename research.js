/* Tradepit research: stock screener, sector heatmap, side-by-side compare, crypto list,
   and the Company, Insiders and Options tabs under the chart. Loads after app.js and uses window.TP. */
(() => {
'use strict';
const T = window.TP; if (!T) return;
const { S, EXT, h, $, $$, sb, store, toast, market, pnum, usd, fillEl } = T;
const big = v => v == null ? '–' : '$' + T.compact.format(v);
const pct = v => v == null ? '–' : (v >= 0 ? '+' : '') + (v * 100).toFixed(2) + '%';
const pctTone = v => v == null ? '' : v > 0 ? 'up' : v < 0 ? 'down' : 'flat';
const SECTORS = ['Technology', 'Health Care', 'Financials', 'Consumer Discretionary', 'Communication Services', 'Industrials', 'Consumer Staples', 'Energy', 'Utilities', 'Real Estate', 'Materials', 'Other'];

/* ================= Research page ================= */
const TABS = [['screener', 'Screener'], ['heatmap', 'Heatmap'], ['compare', 'Compare'], ['crypto', 'Crypto']];
let built = false;
function view(box) {
  const tab = TABS.some(t => t[0] === S.sub) ? S.sub : 'screener';
  if (!built) {
    built = true;
    fillEl(box,
      h('div', { class: 'page-h' }, h('div', null, h('h1', null, 'Research'), h('p', { class: 't2' }, 'Find stocks that match what you’re looking for, see the whole market at a glance, and line companies up side by side.'))),
      h('div', { class: 'tabs rs-tabs', id: 'rs-tabs' }, TABS.map(([k, l]) => h('button', { type: 'button', 'data-k': k, onclick: () => T.go('research/' + k) }, l))),
      h('div', { id: 'rs-body' }));
  }
  $$('#rs-tabs button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.k === tab)));
  const body = $('#rs-body');
  if (body.dataset.tab !== tab) { body.dataset.tab = tab; fillEl(body); disposeCmp(); }
  ({ screener, heatmap, compare, crypto })[tab](body);
}
EXT.views.research = view;

/* ---------- Screener ---------- */
const PRESETS = [
  ['Biggest companies', { kind: 'stock', sort: 'market_cap', dir: 'desc' }],
  ['Top gainers today', { kind: 'stock', capMin: 2e9, sort: 'change_pct', dir: 'desc' }],
  ['Top losers today', { kind: 'stock', capMin: 2e9, sort: 'change_pct', dir: 'asc' }],
  ['Most active', { kind: 'all', sort: 'volume', dir: 'desc' }],
  ['Low P/E giants', { kind: 'stock', capMin: 50e9, peMax: 18, sort: 'pe', dir: 'asc' }],
  ['Profitable small caps', { kind: 'stock', capMin: 300e6, capMax: 2e9, peMax: 25, sort: 'market_cap', dir: 'desc' }],
  ['Big ETFs', { kind: 'etf', sort: 'volume', dir: 'desc' }],
];
const DEF = { kind: 'stock', sector: '', capMin: null, capMax: null, peMin: null, peMax: null, pxMin: null, pxMax: null, chgMin: null, chgMax: null, volMin: null, q: '', sort: 'market_cap', dir: 'desc', page: 0 };
let F = { ...DEF, ...(JSON.parse(store.get('tp.screen') || 'null') || {}), page: 0 };
let scr = { key: '', rows: null, count: null, err: '' };
const CAPS = [['', 'Any size'], ['200e9', 'Mega (over $200B)'], ['10e9', 'Large (over $10B)'], ['2e9', 'Mid and up (over $2B)'], ['300e6', 'Small and up (over $300M)'], ['micro', 'Micro (under $300M)']];
async function runScreen() {
  const key = JSON.stringify(F);
  if (scr.key === key) return;
  scr = { key, rows: null, count: null, err: '' };
  let q = sb.from('mc_universe').select('symbol,name,kind,sector,industry,price,change_pct,market_cap,pe,volume,eps_ttm', { count: 'estimated' }).not('price', 'is', null);
  if (F.kind !== 'all') q = q.eq('kind', F.kind);
  if (F.sector) q = q.eq('sector', F.sector);
  if (F.capMin != null) q = q.gte('market_cap', F.capMin);
  if (F.capMax != null) q = q.lt('market_cap', F.capMax);
  if (F.peMin != null) q = q.gte('pe', F.peMin);
  if (F.peMax != null) q = q.lte('pe', F.peMax).gt('pe', 0);
  if (F.pxMin != null) q = q.gte('price', F.pxMin);
  if (F.pxMax != null) q = q.lte('price', F.pxMax);
  if (F.chgMin != null) q = q.gte('change_pct', F.chgMin / 100);
  if (F.chgMax != null) q = q.lte('change_pct', F.chgMax / 100);
  if (F.volMin != null) q = q.gte('volume', F.volMin);
  if (F.q) { const s = F.q.replace(/[%,()]/g, ''); q = q.or(`symbol.ilike.${s}%,name.ilike.%${s}%`); }
  if (F.sort === 'pe' || F.sort === 'market_cap' || F.sort === 'change_pct') q = q.not(F.sort, 'is', null);
  q = q.order(F.sort, { ascending: F.dir === 'asc', nullsFirst: false }).range(F.page * 50, F.page * 50 + 49);
  const { data, error, count } = await q;
  if (scr.key !== key) return;
  scr.rows = data || []; scr.count = count; scr.err = error ? error.message : '';
  T.render();
}
function setF(patch, run = true) { F = { ...F, ...patch, page: patch.page ?? 0 }; store.set('tp.screen', JSON.stringify({ ...F, page: 0 })); if (run) { scr.key = ''; T.render(); } }
function numIn(k, ph, scale = 1) {
  return h('input', { type: 'number', inputmode: 'decimal', placeholder: ph, value: F[k] == null ? '' : F[k] / scale, onchange: e => setF({ [k]: e.target.value === '' ? null : Number(e.target.value) * scale }) });
}
function screener(body) {
  runScreen();
  if (!body.firstChild) {
    fillEl(body,
      h('section', { class: 'card' },
        h('div', { class: 'sec-h' }, h('h2', null, 'Stock screener'), h('span', { class: 't3', id: 'sc-count' })),
        h('div', { class: 'pad sc-presets chips' }, PRESETS.map(([n, p]) => h('button', { type: 'button', class: 'chip', onclick: () => { F = { ...DEF, ...p }; store.set('tp.screen', JSON.stringify(F)); body.firstChild && fillEl(body); scr.key = ''; T.render(); } }, n))),
        h('div', { class: 'pad sc-filters', id: 'sc-filters' }),
        h('div', { id: 'sc-table' })));
    buildFilters();
  }
  const n = scr.count; $('#sc-count').textContent = n == null ? '' : `${T.intf.format(n)} match${n === 1 ? '' : 'es'}`;
  const sortTh = (k, label, cls = 'r') => h('th', { class: cls + ' sortable' + (F.sort === k ? ' on' : ''), onclick: () => setF({ sort: k, dir: F.sort === k && F.dir === 'desc' ? 'asc' : 'desc' }) }, label, F.sort === k ? (F.dir === 'desc' ? ' ↓' : ' ↑') : '');
  const tbl = scr.err ? h('div', { class: 'empty-row' }, 'Couldn’t load: ' + scr.err)
    : !scr.rows ? T.skeleton(6)
    : !scr.rows.length ? h('div', { class: 'empty-row' }, 'Nothing matches all of those filters. Try loosening one.')
    : h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' },
      h('thead', null, h('tr', null, sortTh('symbol', 'Symbol', ''), sortTh('price', 'Price'), sortTh('change_pct', 'Today'), sortTh('market_cap', 'Market cap'), sortTh('pe', 'P/E', 'r hide-sm'), sortTh('volume', 'Volume', 'r hide-sm'), h('th', { class: 'hide-sm' }, 'Sector'))),
      h('tbody', null, scr.rows.map(r => h('tr', { class: 'link', onclick: () => T.selectSymbol(r.symbol) },
        h('td', null, h('span', { class: 'sym' }, r.symbol), r.kind === 'etf' ? h('span', { class: 'tag' }, 'ETF') : null, h('span', { class: 'co' }, r.name || '')),
        h('td', { class: 'r num' }, pnum(r.price)), h('td', { class: 'r num ' + pctTone(r.change_pct) }, pct(r.change_pct)),
        h('td', { class: 'r num' }, big(r.market_cap)), h('td', { class: 'r num hide-sm' }, r.pe ? (+r.pe).toFixed(1) : '–'),
        h('td', { class: 'r num hide-sm' }, r.volume ? T.compact.format(r.volume) : '–'), h('td', { class: 'hide-sm t2' }, r.sector || '–'))))));
  const pager = scr.rows && (F.page > 0 || scr.rows.length === 50) ? h('div', { class: 'pad actions pager' },
    h('button', { type: 'button', class: 'btn btn-ghost btn-sm', disabled: F.page === 0, onclick: () => setF({ page: F.page - 1 }) }, 'Previous'),
    h('span', { class: 't3' }, `${F.page * 50 + 1}–${F.page * 50 + scr.rows.length}`),
    h('button', { type: 'button', class: 'btn btn-ghost btn-sm', disabled: scr.rows.length < 50, onclick: () => setF({ page: F.page + 1 }) }, 'Next')) : null;
  fillEl($('#sc-table'), tbl, pager, h('p', { class: 'pad t3 small' }, 'Market cap and P/E use the latest SEC filings and today’s price. Prices update every 15 minutes during the day.'));
}
function buildFilters() {
  const capVal = F.capMax === 300e6 && F.capMin == null ? 'micro' : F.capMin != null ? String(F.capMin).replace('000000000', 'e9').replace('000000', 'e6') : '';
  const field = (label, el) => h('label', { class: 'field' }, h('span', null, label), el);
  const pair = (label, a, b) => h('div', { class: 'field' }, h('span', null, label), h('div', { class: 'pair' }, a, h('span', { class: 't3' }, 'to'), b));
  fillEl($('#sc-filters'),
    field('Search', h('input', { type: 'search', placeholder: 'Symbol or name', value: F.q, oninput: e => { clearTimeout(buildFilters.t); buildFilters.t = setTimeout(() => setF({ q: e.target.value.trim() }), 350); } })),
    field('Type', h('select', { onchange: e => setF({ kind: e.target.value }) }, [['stock', 'Stocks'], ['etf', 'ETFs'], ['all', 'Everything']].map(([v, l]) => h('option', { value: v, selected: F.kind === v }, l)))),
    field('Sector', h('select', { onchange: e => setF({ sector: e.target.value }) }, h('option', { value: '' }, 'Any sector'), SECTORS.map(s => h('option', { value: s, selected: F.sector === s }, s)))),
    field('Company size', h('select', { onchange: e => { const v = e.target.value; setF(v === 'micro' ? { capMin: null, capMax: 300e6 } : { capMin: v ? Number(v) : null, capMax: null }); } }, CAPS.map(([v, l]) => h('option', { value: v, selected: capVal === v || (v && Number(v) === F.capMin && F.capMax == null) }, l)))),
    pair('P/E', numIn('peMin', 'Min'), numIn('peMax', 'Max')),
    pair('Price ($)', numIn('pxMin', 'Min'), numIn('pxMax', 'Max')),
    pair('Today (%)', numIn('chgMin', 'Min'), numIn('chgMax', 'Max')),
    field('Volume at least', numIn('volMin', 'e.g. 1000000')),
    h('div', { class: 'field sc-reset' }, h('span', null, '\u00a0'), h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => { F = { ...DEF }; store.set('tp.screen', JSON.stringify(F)); buildFilters(); scr.key = ''; T.render(); } }, 'Reset')));
}

/* ---------- Heatmap ---------- */
let heat = { n: +(store.get('tp.heatN') || 200), rows: null, at: 0, loading: false };
async function loadHeat() {
  if (heat.loading || (heat.rows && Date.now() - heat.at < 120000 && heat.rows.n === heat.n)) return;
  heat.loading = true;
  const { data } = await sb.from('mc_universe').select('symbol,name,sector,market_cap,change_pct,price,cik').eq('kind', 'stock').not('market_cap', 'is', null).not('change_pct', 'is', null).order('market_cap', { ascending: false }).limit(heat.n * 1.15 | 0);
  heat.loading = false;
  // One tile per company (GOOGL and GOOG are the same business).
  const seen = new Set(); const rows = [];
  for (const r of data || []) { const k = r.cik || r.symbol; if (seen.has(k)) continue; seen.add(k); rows.push(r); if (rows.length >= heat.n) break; }
  rows.n = heat.n; heat.rows = rows; heat.at = Date.now(); T.render();
}
// Squarified treemap: lays out rectangles with areas proportional to values, keeping them close to square.
function squarify(items, x, y, w, h0) {
  const out = []; const total = items.reduce((a, b) => a + b.v, 0); if (!total || w <= 0 || h0 <= 0) return out;
  const scale = (w * h0) / total; let rest = items.map(i => ({ ...i, a: i.v * scale }));
  let X = x, Y = y, W = w, H = h0;
  const worst = (row, side) => { const s = row.reduce((a, b) => a + b.a, 0); let mx = 0, mn = Infinity; for (const r of row) { mx = Math.max(mx, r.a); mn = Math.min(mn, r.a); } return Math.max(side * side * mx / (s * s), (s * s) / (side * side * mn)); };
  while (rest.length) {
    const side = Math.min(W, H); let row = [rest[0]], i = 1;
    while (i < rest.length && worst([...row, rest[i]], side) <= worst(row, side)) { row.push(rest[i]); i++; }
    rest = rest.slice(i);
    const s = row.reduce((a, b) => a + b.a, 0);
    if (W >= H) { const cw = s / H; let cy = Y; for (const r of row) { const ch = r.a / cw; out.push({ ...r, x: X, y: cy, w: cw, h: ch }); cy += ch; } X += cw; W -= cw; }
    else { const ch = s / W; let cx = X; for (const r of row) { const cw = r.a / ch; out.push({ ...r, x: cx, y: Y, w: cw, h: ch }); cx += cw; } Y += ch; H -= ch; }
  }
  return out;
}
function heatColor(c) {
  const v = Math.max(-0.03, Math.min(0.03, c || 0)) / 0.03; const light = document.documentElement.dataset.theme === 'light';
  const base = light ? [226, 231, 238] : [32, 41, 56];
  const tgt = v >= 0 ? (light ? [14, 150, 100] : [24, 150, 104]) : (light ? [214, 60, 70] : [200, 58, 66]);
  const k = Math.abs(v) ** 0.8;
  return `rgb(${base.map((b, i) => Math.round(b + (tgt[i] - b) * k)).join(',')})`;
}
function heatmap(body) {
  loadHeat();
  if (!body.firstChild) fillEl(body, h('section', { class: 'card' },
    h('div', { class: 'sec-h' }, h('h2', null, 'Market heatmap'), h('div', { class: 'actions' }, h('span', { class: 't3 hide-sm' }, 'Size: market cap · color: today’s change'),
      h('select', { 'aria-label': 'How many companies', onchange: e => { heat.n = +e.target.value; store.set('tp.heatN', heat.n); heat.rows = null; T.render(); } }, [100, 200, 500].map(n => h('option', { value: n, selected: heat.n === n }, 'Top ' + n))))),
    h('div', { class: 'heat', id: 'heat' }),
    h('div', { class: 'pad heat-key t3' }, h('span', null, '−3%'), h('i', { class: 'heat-scale' }), h('span', null, '+3%'), h('span', { class: 'hide-sm' }, ' · Hover a tile for details, click it to open the chart.'))));
  const el = $('#heat'); if (!heat.rows) { fillEl(el, T.skeleton(8)); return; }
  const W = el.clientWidth || 900, H = Math.max(420, Math.min(720, Math.round(W * 0.58)));
  const sig = W + '|' + heat.at + '|' + document.documentElement.dataset.theme; if (el.dataset.sig === sig) return; el.dataset.sig = sig;
  el.style.height = H + 'px';
  const groups = new Map(); for (const r of heat.rows) { const s = r.sector || 'Other'; if (!groups.has(s)) groups.set(s, []); groups.get(s).push(r); }
  const secs = [...groups].map(([s, rs]) => ({ s, rs, v: rs.reduce((a, b) => a + +b.market_cap, 0) })).sort((a, b) => b.v - a.v);
  const tiles = [];
  for (const sec of squarify(secs, 0, 0, W, H)) {
    const head = sec.h > 40 && sec.w > 60 ? 16 : 0;
    tiles.push(h('div', { class: 'heat-sec', style: `left:${sec.x}px;top:${sec.y}px;width:${sec.w}px;height:${sec.h}px` }, head ? h('span', { class: 'heat-sec-l' }, sec.s) : null));
    for (const t of squarify(sec.rs.map(r => ({ r, v: +r.market_cap })), sec.x + 1, sec.y + head + 1, sec.w - 2, sec.h - head - 2)) {
      const r = t.r, fs = Math.max(9, Math.min(22, Math.sqrt(t.w * t.h) / 5));
      tiles.push(h('button', { type: 'button', class: 'heat-t', title: `${r.symbol} · ${r.name}\n${pnum(r.price)} · ${pct(r.change_pct)} today\nMarket cap ${big(r.market_cap)}`,
        style: `left:${t.x}px;top:${t.y}px;width:${Math.max(0, t.w - 1)}px;height:${Math.max(0, t.h - 1)}px;background:${heatColor(r.change_pct)};font-size:${fs}px`, onclick: () => T.selectSymbol(r.symbol) },
        t.w > 28 && t.h > 18 ? h('b', null, r.symbol) : null, t.w > 44 && t.h > 34 ? h('span', null, pct(r.change_pct)) : null));
    }
  }
  fillEl(el, ...tiles);
}
window.addEventListener('resize', () => { if (S.view === 'research' && S.sub === 'heatmap') { const el = $('#heat'); if (el) el.dataset.sig = ''; T.render(); } });

/* ---------- Side-by-side compare ---------- */
let cmpSyms = (store.get('tp.rsCmp') || 'AAPL,MSFT').split(',').filter(s => T.SYM_RE.test(s)).slice(0, 4);
const cmpData = new Map(); let cmpChart = null;
function disposeCmp() { if (cmpChart) { cmpChart.remove(); cmpChart = null; } }
function loadCmp(sym) {
  if (cmpData.has(sym)) return;
  cmpData.set(sym, { loading: true });
  Promise.all([market('profile', { symbol: sym }).catch(() => null), market('bars', { symbol: sym, range: '1Y' }).catch(() => null), market('quotes', { symbols: sym }).catch(() => null),
    sb.from('mc_universe').select('sector,industry,market_cap,pe,name').eq('symbol', sym).maybeSingle().then(r => r.data).catch(() => null)])
    .then(([p, b, q, u]) => { (q?.quotes || []).forEach(T.setQuote); cmpData.set(sym, { p, bars: b?.bars || [], u }); T.render(); });
}
function compare(body) {
  cmpSyms.forEach(loadCmp);
  const input = h('input', { placeholder: 'Add a symbol', maxlength: 24, autocomplete: 'off' });
  const add = () => { const s = input.value.trim().toUpperCase(); if (!T.SYM_RE.test(s)) { toast('Enter a symbol like AAPL or SPY.'); return; } if (cmpSyms.includes(s)) return; if (cmpSyms.length >= 4) { toast('Compare up to 4 at a time.'); return; } cmpSyms.push(s); store.set('tp.rsCmp', cmpSyms.join(',')); fillEl(body); disposeCmp(); T.render(); };
  const sig = cmpSyms.join(',') + '|' + cmpSyms.map(s => cmpData.get(s)?.loading ? 0 : 1).join('') + document.documentElement.dataset.theme;
  if (body.dataset.sig === sig && body.firstChild) return;
  body.dataset.sig = sig; disposeCmp();
  const COLORS = ['#D4A73F', '#7C9DE0', '#C084FC', '#22B07D'];
  const col = (sym, i) => { const d = cmpData.get(sym) || {}; return { sym, i, p: d.p, u: d.u, q: T.qv(sym), loading: d.loading }; };
  const cols = cmpSyms.map(col);
  const rowsDef = [
    ['Price', c => c.q ? pnum(c.q.price) : '–'],
    ['Today', c => c.q ? h('span', { class: pctTone(c.q.chgPct) }, pct(c.q.chgPct)) : '–'],
    ['1 month', c => h('span', { class: pctTone(c.p?.ret_1m) }, pct(c.p?.ret_1m))],
    ['3 months', c => h('span', { class: pctTone(c.p?.ret_3m) }, pct(c.p?.ret_3m))],
    ['Year to date', c => h('span', { class: pctTone(c.p?.ret_ytd) }, pct(c.p?.ret_ytd))],
    ['1 year', c => h('span', { class: pctTone(c.p?.ret_1y) }, pct(c.p?.ret_1y))],
    ['Market cap', c => big(c.p?.market_cap ?? c.u?.market_cap)],
    ['P/E ratio', c => c.p?.pe ? (+c.p.pe).toFixed(1) : c.u?.pe ? (+c.u.pe).toFixed(1) : '–', 'pe-ratio'],
    ['EPS (last 12 months)', c => c.p?.eps_ttm != null ? '$' + (+c.p.eps_ttm).toFixed(2) : '–', 'eps'],
    ['Revenue (12 months)', c => big(c.p?.revenue_ttm), 'revenue'],
    ['Profit (12 months)', c => big(c.p?.net_income_ttm), 'net-income'],
    ['Profit margin', c => c.p?.revenue_ttm && c.p?.net_income_ttm != null ? (c.p.net_income_ttm / c.p.revenue_ttm * 100).toFixed(1) + '%' : '–', 'profit-margin'],
    ['Dividend yield', c => c.p?.dividend_ttm && c.q?.price ? (c.p.dividend_ttm / c.q.price * 100).toFixed(2) + '%' : '–', 'dividend-yield'],
    ['Beta', c => c.p?.beta != null ? (+c.p.beta).toFixed(2) : '–', 'beta'],
    ['52-week range', c => c.p?.low52 ? pnum(c.p.low52) + ' – ' + pnum(c.p.high52) : '–', '52-week'],
    ['Avg. volume', c => c.p?.avg_volume ? T.compact.format(c.p.avg_volume) : '–', 'volume'],
    ['Sector', c => c.u?.sector || '–'],
    ['Industry', c => c.u?.industry || '–'],
  ];
  const chartEl = h('div', { class: 'pchart' });
  fillEl(body,
    h('section', { class: 'card' },
      h('div', { class: 'sec-h' }, h('h2', null, 'Compare side by side'), h('form', { class: 'cmp-form', onsubmit: e => { e.preventDefault(); add(); } }, input, h('button', { type: 'submit', class: 'btn btn-gold btn-sm' }, 'Add'))),
      cols.length ? h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl cmp-tbl' },
        h('thead', null, h('tr', null, h('th', null, ''), cols.map(c => h('th', { class: 'r' }, h('span', { class: 'cmp-h' }, h('i', { class: 'lg-dot', style: `background:${COLORS[c.i]}` }), h('button', { type: 'button', class: 'link-btn sym', onclick: () => T.selectSymbol(c.sym) }, c.sym),
          h('button', { type: 'button', class: 'x', 'aria-label': 'Remove ' + c.sym, onclick: () => { cmpSyms = cmpSyms.filter(s => s !== c.sym); store.set('tp.rsCmp', cmpSyms.join(',')); fillEl(body); T.render(); } }, '×')), h('span', { class: 'co' }, c.p?.name || c.u?.name || ''))))),
        h('tbody', null, rowsDef.map(([label, f, term]) => h('tr', null, h('td', { class: 't2' }, term ? h('button', { type: 'button', class: 'term-link', onclick: () => T.go('settings/terms/' + term) }, label) : label), cols.map(c => h('td', { class: 'r num' }, c.loading ? '…' : f(c)))))))) : h('div', { class: 'empty-row' }, 'Add two or more symbols to compare them.')),
    h('section', { class: 'card' }, h('div', { class: 'sec-h' }, h('h2', null, 'One-year performance'), h('span', { class: 't3' }, 'Percent change from a year ago')), chartEl));
  if (cols.some(c => cmpData.get(c.sym)?.bars?.length)) {
    cmpChart = T.panelChart(chartEl, { handleScroll: true, handleScale: true });
    cols.forEach(c => {
      const bars = cmpData.get(c.sym)?.bars || []; if (!bars.length) return;
      const base = bars[0].c; const seen = new Set();
      const s = cmpChart.addLineSeries({ color: COLORS[c.i], lineWidth: 2, priceLineVisible: false, title: c.sym });
      s.setData(bars.map(b => ({ time: T.etDay(b.t), value: (b.c / base - 1) * 100 })).filter(p => !seen.has(p.time) && seen.add(p.time)));
    });
    cmpChart.timeScale().fitContent();
  }
}

/* ---------- Crypto ---------- */
let cryptoList = null;
async function loadCrypto() {
  if (cryptoList) return;
  cryptoList = [];
  const { data } = await sb.from('mc_symbols').select('symbol,name').eq('exchange', 'CRYPTO').order('symbol');
  cryptoList = data || [];
  const syms = cryptoList.map(r => r.symbol);
  for (let i = 0; i < syms.length; i += 40) market('quotes', { symbols: syms.slice(i, i + 40).join(',') }).then(r => { (r.quotes || []).forEach(T.setQuote); T.render(); }).catch(() => {});
  T.render();
}
const POP = ['BTC/USD', 'ETH/USD', 'SOL/USD', 'XRP/USD', 'DOGE/USD', 'LTC/USD', 'AVAX/USD', 'LINK/USD'];
function crypto(body) {
  loadCrypto();
  const rows = (cryptoList || []).slice().sort((a, b) => (POP.indexOf(a.symbol) + 1 || 99) - (POP.indexOf(b.symbol) + 1 || 99) || a.symbol.localeCompare(b.symbol));
  const c = T.activeContest();
  fillEl(body, h('section', { class: 'card' },
    h('div', { class: 'sec-h' }, h('h2', null, 'Crypto'), h('span', { class: 't3' }, 'Trades 24 hours a day, 7 days a week · prices from Alpaca')),
    c && !c.allow_crypto ? h('p', { class: 'warn' }, `Crypto trading is turned off in ${c.name}. You can still follow prices.`) : null,
    !cryptoList?.length ? T.skeleton(6) : h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' },
      h('thead', null, h('tr', null, h('th', null, 'Coin'), h('th', { class: 'r' }, 'Price'), h('th', { class: 'r' }, 'Since midnight UTC'), h('th', { class: 'r hide-sm' }, 'Day range'))),
      h('tbody', null, rows.map(r => { const q = T.qv(r.symbol); return h('tr', { class: 'link', onclick: () => T.selectSymbol(r.symbol) },
        h('td', null, h('span', { class: 'sym' }, r.symbol.replace('/USD', '')), h('span', { class: 'co' }, r.name || r.symbol)),
        h('td', { class: 'r num' }, q ? pnum(q.price) : '–'), h('td', { class: 'r num ' + (q ? pctTone(q.chgPct) : '') }, q ? pct(q.chgPct) : '–'),
        h('td', { class: 'r num hide-sm t2' }, q?.low != null ? pnum(q.low) + ' – ' + pnum(q.high) : '–')); }))))));
}

/* ================= Tabs under the chart ================= */
const comp = new Map();
function loadCompany(sym) {
  if (comp.has(sym)) return comp.get(sym);
  comp.set(sym, null);
  market('company', { symbol: sym }).then(r => { comp.set(sym, r); T.renderDock(); }).catch(e => { comp.set(sym, { error: e.message }); T.renderDock(); });
  return null;
}
const stockOnly = (box, what) => { fillEl(box, h('div', { class: 'empty-row' }, `${what} is available for US stocks. ${T.symLabel(S.sym)} is ${T.kindOf(S.sym) === 'crypto' ? 'a cryptocurrency' : 'an option contract'}.`)); };
EXT.dock.company = { render(box) {
  if (T.kindOf(S.sym) !== 'stock') return stockOnly(box, 'Company information');
  const c = loadCompany(S.sym);
  if (!c) return fillEl(box, T.skeleton(4));
  if (c.error) return fillEl(box, h('div', { class: 'empty-row' }, 'Couldn’t load company details: ' + c.error));
  const fact = (k, v) => v ? h('div', null, h('dt', null, k), h('dd', null, v)) : null;
  const site = c.website ? (/^https?:/.test(c.website) ? c.website : 'https://' + c.website) : null;
  const fye = c.fiscal_year_end && /^\d{4}$/.test(c.fiscal_year_end) ? new Date(Date.UTC(2001, +c.fiscal_year_end.slice(0, 2) - 1, +c.fiscal_year_end.slice(2))).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' }) : null;
  fillEl(box, h('div', { class: 'co-grid' },
    h('dl', { class: 'facts co-facts' },
      fact('Name', c.name), fact('Sector', c.sector), fact('Industry', c.industry), fact('Headquarters', [c.city, c.state].filter(Boolean).join(', ')),
      fact('Website', site ? h('a', { href: site, target: '_blank', rel: 'noopener' }, c.website.replace(/^https?:\/\//, '')) : null),
      fact('Exchange', c.exchange), fact('Fiscal year ends', fye),
      fact('Formerly', c.former_names?.length ? c.former_names.map(f => f.name).join('; ') : null),
      c.cik ? fact('SEC filings', h('a', { href: `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${c.cik}`, target: '_blank', rel: 'noopener' }, 'All filings on EDGAR')) : null),
    h('div', null, h('div', { class: 'sec-h' }, h('h2', null, 'Recent filings'), h('button', { type: 'button', class: 'term-link t3', onclick: () => T.go('settings/terms/sec-filings') }, 'What are these?')),
      c.filings?.length ? h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' }, h('tbody', null, c.filings.map(f => h('tr', null,
        h('td', { class: 'num t2' }, T.fmtDate(f.date)), h('td', null, h('b', null, f.form)), h('td', { class: 'hide-sm t2', style: 'white-space:normal' }, FORM_ABOUT[f.form] || f.description || ''),
        h('td', { class: 'r' }, h('a', { href: f.url, target: '_blank', rel: 'noopener' }, 'Open'))))))) : h('div', { class: 'empty-row' }, 'No recent filings found.'))));
} };
const FORM_ABOUT = { '10-K': 'Annual report', '10-Q': 'Quarterly report', '8-K': 'Major news or event', 'DEF 14A': 'Proxy statement for the shareholder meeting', 'S-1': 'Registration to sell new shares', '20-F': 'Annual report (foreign company)', '6-K': 'Report (foreign company)' };
EXT.dock.insiders = { render(box) {
  if (T.kindOf(S.sym) !== 'stock') return stockOnly(box, 'Insider trading');
  const c = loadCompany(S.sym);
  if (!c) return fillEl(box, T.skeleton(4));
  const list = c.insiders || [];
  if (!list.length) return fillEl(box, h('div', { class: 'empty-row' }, c.error ? 'Couldn’t load insider trades: ' + c.error : `No insider trades in ${S.sym}’s recent SEC Form 4 filings.`));
  const open = list.filter(x => x.code === 'P' || x.code === 'S');
  const bought = open.filter(x => x.code === 'P').reduce((a, x) => a + (x.shares || 0) * (x.price || 0), 0), sold = open.filter(x => x.code === 'S').reduce((a, x) => a + (x.shares || 0) * (x.price || 0), 0);
  fillEl(box,
    h('p', { class: 'pad t2 small' }, 'Executives, directors and big shareholders must report their trades to the SEC within two business days (Form 4). ',
      open.length ? h('span', null, 'In these filings insiders bought ', h('b', { class: 'up' }, big(bought)), ' and sold ', h('b', { class: 'down' }, big(sold)), ' on the open market.') : 'None of these were open-market buys or sells; they are awards, option exercises or tax withholding.',
      ' ', h('button', { type: 'button', class: 'term-link', onclick: () => T.go('settings/terms/insider-trading') }, 'Learn more')),
    h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' },
      h('thead', null, h('tr', null, h('th', null, 'Date'), h('th', null, 'Insider'), h('th', null, 'Transaction'), h('th', { class: 'r' }, 'Shares'), h('th', { class: 'r hide-sm' }, 'Price'), h('th', { class: 'r hide-sm' }, 'Value'), h('th', { class: 'r hide-sm' }, 'Owns after'), h('th', { class: 'r' }, ''))),
      h('tbody', null, list.map(x => h('tr', null,
        h('td', { class: 'num t2' }, T.fmtDate(x.date)), h('td', { style: 'white-space:normal' }, h('b', null, x.who || '–'), x.title ? h('span', { class: 'co' }, x.title) : null),
        h('td', null, h('span', { class: x.code === 'P' ? 'up' : x.code === 'S' ? 'down' : 't2' }, x.action || x.code)),
        h('td', { class: 'r num' }, x.shares != null ? (x.direction === 'out' ? '−' : '+') + T.intf.format(x.shares) : '–'),
        h('td', { class: 'r num hide-sm' }, x.price ? pnum(x.price) : '–'), h('td', { class: 'r num hide-sm' }, x.price && x.shares ? big(x.price * x.shares) : '–'),
        h('td', { class: 'r num hide-sm t2' }, x.owned_after ? T.intf.format(x.owned_after) : '–'),
        h('td', { class: 'r' }, h('a', { href: x.url, target: '_blank', rel: 'noopener' }, 'Filing'))))))));
} };

/* ---------- Options chain ---------- */
const chains = new Map(); let chainExp = {}; let chainAll = false; let chainSide = store.get('tp.chainSide') || 'both';
function loadChain(und, exp) {
  const key = und + '|' + (exp || '');
  const hit = chains.get(key); if (hit && (hit.loading || Date.now() - hit.at < 60000)) return hit;
  chains.set(key, { loading: true, at: Date.now(), data: hit?.data });
  market('options', exp ? { symbol: und, expiration: exp } : { symbol: und }).then(r => { chains.set(key, { at: Date.now(), data: r }); if (!exp && r.expiration) chainExp[und] = chainExp[und] || r.expiration; T.renderDock(); })
    .catch(e => { chains.set(key, { at: Date.now(), error: e.message }); T.renderDock(); });
  return chains.get(key);
}
EXT.dock.options = { render(box) {
  const k = T.kindOf(S.sym);
  if (k === 'crypto') return fillEl(box, h('div', { class: 'empty-row' }, 'Options aren’t available for crypto.'));
  const op = T.optParts(S.sym); const und = op ? op.und : S.sym;
  const c = T.activeContest();
  const exp = op?.exp || chainExp[und] || null;
  const st = loadChain(und, exp);
  const d = st?.data;
  if (!d) return fillEl(box, st?.error ? h('div', { class: 'empty-row' }, 'Couldn’t load the options chain: ' + st.error) : T.skeleton(6));
  if (!d.expirations?.length) return fillEl(box, h('div', { class: 'empty-row' }, `${und} has no listed options.`));
  const uq = T.qv(und); const px = uq?.price;
  const strikes = [...new Set(d.contracts.map(x => x.strike))].sort((a, b) => a - b);
  let shown = strikes;
  if (!chainAll && px && strikes.length > 24) { let i = strikes.findIndex(s => s >= px); if (i < 0) i = strikes.length; shown = strikes.slice(Math.max(0, i - 10), i + 10); }
  const by = new Map(d.contracts.map(x => [x.type + x.strike, x]));
  const cell = x => x ? h('td', { class: 'r num opt-c' + (x.symbol === S.sym ? ' sel' : ''), onclick: () => T.selectSymbol(x.symbol), title: 'Trade ' + T.symLabel(x.symbol) }, x.mid != null ? x.mid.toFixed(2) : x.last != null ? x.last.toFixed(2) : '–') : h('td', { class: 'r t3' }, '–');
  const sub = x => x ? h('td', { class: 'r num t3 hide-sm' }, x.bid != null ? x.bid.toFixed(2) + ' / ' + (x.ask != null ? x.ask.toFixed(2) : '–') : '–') : h('td', { class: 'hide-sm' });
  const vol = x => h('td', { class: 'r num t3 hide-sm' }, x?.volume ? T.intf.format(x.volume) : '');
  const both = chainSide === 'both', calls = chainSide !== 'put', puts = chainSide !== 'call';
  const days = Math.round((Date.parse(d.expiration + 'T16:00:00-05:00') - Date.now()) / 864e5);
  fillEl(box,
    h('div', { class: 'opt-bar pad' },
      h('label', { class: 'field opt-exp' }, h('span', null, 'Expires'), h('select', { onchange: e => { chainExp[und] = e.target.value; if (op) T.selectSymbol(und); else T.renderDock(); } }, d.expirations.map(x => h('option', { value: x, selected: x === d.expiration }, T.fmtDate(x, { month: 'short', day: 'numeric', year: 'numeric' }))))),
      h('div', { class: 'seg' }, [['both', 'Calls & puts'], ['call', 'Calls'], ['put', 'Puts']].map(([v, l]) => h('button', { type: 'button', 'aria-pressed': String(chainSide === v), onclick: () => { chainSide = v; store.set('tp.chainSide', v); T.renderDock(); } }, l))),
      strikes.length > 24 ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: chainAll, onchange: e => { chainAll = e.target.checked; T.renderDock(); } }), `All ${strikes.length} strikes`) : null,
      h('span', { class: 't3' }, `${und} ${px ? pnum(px) : ''} · ${days <= 0 ? 'expires today' : days + ' day' + (days === 1 ? '' : 's') + ' left'}`)),
    c && !c.allow_options ? h('p', { class: 'warn' }, `Options trading is turned off in ${c.name}. You can still look at prices.`) : null,
    h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl opt-tbl' },
      h('thead', null, h('tr', null,
        calls ? [h('th', { class: 'r hide-sm' }, 'Vol'), h('th', { class: 'r hide-sm' }, 'Bid / Ask'), h('th', { class: 'r' }, both ? 'Call' : 'Price')] : null,
        h('th', { class: 'c' }, 'Strike'),
        puts ? [h('th', { class: 'r' }, both ? 'Put' : 'Price'), h('th', { class: 'r hide-sm' }, 'Bid / Ask'), h('th', { class: 'r hide-sm' }, 'Vol')] : null)),
      h('tbody', null, shown.map((s, i) => {
        const C = by.get('call' + s), Pt = by.get('put' + s);
        const atm = px && (i === 0 ? s >= px : shown[i - 1] < px && s >= px);
        return h('tr', { class: atm ? 'atm' : '' },
          calls ? [vol(C), sub(C), cell(C)] : null,
          h('td', { class: 'c num strike' + (px && s < px ? ' itm-c' : px ? ' itm-p' : '') }, '$' + (+s.toFixed(2))),
          puts ? [cell(Pt), sub(Pt), vol(Pt)] : null);
      })))),
    h('p', { class: 'pad t3 small' }, 'Prices are per share; one contract covers 100 shares, so a $2.50 option costs $250. Click a price to trade that contract. ',
      h('button', { type: 'button', class: 'term-link', onclick: () => T.go('settings/terms/option') }, 'How options work'), ' · ', d.note || ''));
} };

/* ---------- Crypto on the Markets page ---------- */
EXT.onRender.push(v => {
  if (v !== 'markets') return;
  const host = $('#ov-crypto');
  if (!host) {
    const stack = $('#v-markets .stack'); if (!stack) return;
    stack.appendChild(h('section', { class: 'card', id: 'ov-crypto-card' }, h('div', { class: 'sec-h' }, h('h2', null, 'Crypto'), h('button', { type: 'button', class: 'link-btn t3', onclick: () => T.go('research/crypto') }, 'See all')), h('div', { class: 'wl', id: 'ov-crypto' })));
    market('quotes', { symbols: POP.join(',') }).then(r => { (r.quotes || []).forEach(T.setQuote); T.render(); }).catch(() => {});
    return;
  }
  fillEl(host, ...POP.slice(0, 5).map(s => T.wlRow(s, T.qv(s)?.name || s.replace('/USD', ''), () => T.selectSymbol(s))));
});
setInterval(() => { if (S.view === 'markets' || (S.view === 'research' && S.sub === 'crypto')) market('quotes', { symbols: POP.join(',') }).then(r => { (r.quotes || []).forEach(T.setQuote); T.render(); }).catch(() => {}); }, 60000);
})();
