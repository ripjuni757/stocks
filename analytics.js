/* Tradepit portfolio analytics: trade stats, drawdown, risk-adjusted return, volatility vs the S&P 500,
   sector breakdown and the trade journal. Loads after app.js and uses window.TP. */
(() => {
'use strict';
const T = window.TP; if (!T) return;
const { S, EXT, h, $, sb, toast, usd, pnum, fillEl } = T;
const pct = (v, d = 2) => v == null || !Number.isFinite(v) ? '–' : (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%';
const tone = v => v == null ? '' : v > 0 ? 'up' : v < 0 ? 'down' : 'flat';
const money = v => v == null ? '–' : (v < 0 ? '−' : '+') + usd.format(Math.abs(v));

/* ---------- Closed-trade results (average-cost method, splits applied) ---------- */
function closedTrades() {
  const ev = [...S.trades.map(t => ({ k: 't', at: t.created_at, x: t })), ...S.adjs.map(a => ({ k: 'a', at: a.created_at, x: a }))].sort((a, b) => a.at.localeCompare(b.at) || (a.x.id - b.x.id));
  const pos = new Map(); const out = [];
  const get = s => pos.get(s) || { qty: 0, avg: 0 };
  for (const e of ev) {
    const x = e.x;
    if (e.k === 'a') {
      const p = get(x.symbol);
      if (x.kind === 'split' && x.qty_before && x.qty_after && p.qty) { const r = +x.qty_after / +x.qty_before; p.qty *= r; p.avg /= r; pos.set(x.symbol, p); }
      else if (['settled', 'worthless', 'cash_merger'].includes(x.kind) && p.qty) {
        // Long: cash received minus what you paid. Short: what you received when shorting plus the (negative) cash paid now.
        const q = Math.abs(p.qty), cash = +x.cash_change || 0, cost = p.avg * q;
        const pnl = p.qty > 0 ? cash - cost : cost + cash;
        out.push({ id: 'a' + x.id, symbol: x.symbol, at: x.created_at, qty: q, pnl, ret: cost ? pnl / cost : null, how: x.kind });
        pos.delete(x.symbol);
      }
      continue;
    }
    const q = +x.qty, px = +x.price, fee = +x.fee || 0; const p = get(x.symbol);
    if (x.side === 'buy') { const n = p.qty + q; p.avg = n ? (p.avg * p.qty + px * q) / n : 0; p.qty = n; }
    else if (x.side === 'short') { const n = Math.abs(p.qty) + q; p.avg = n ? (p.avg * Math.abs(p.qty) + px * q) / n : 0; p.qty = -n; }
    else if (x.side === 'sell' || x.side === 'cover') {
      const held = Math.abs(p.qty); const cq = Math.min(q, held || q); const avg = held ? p.avg : px;
      const pnl = (x.side === 'sell' ? (px - avg) : (avg - px)) * cq - fee;
      out.push({ id: x.id, symbol: x.symbol, at: x.created_at, qty: cq, side: x.side, entry: avg, exit: px, pnl, ret: avg ? pnl / (avg * cq) : null, note: x.note });
      const left = held - cq; p.qty = x.side === 'sell' ? left : -left; if (!left) p.avg = 0;
    }
    pos.set(x.symbol, p);
  }
  return out;
}
/* ---------- Equity-curve statistics ---------- */
function curveStats(hist, start) {
  if (!hist || hist.labels.length < 2) return null;
  const eq = hist.you.map(r => start * (1 + r));
  let peak = eq[0], mdd = 0, peakDay = hist.labels[0], troughDay = null, ddFrom = null;
  eq.forEach((v, i) => { if (v > peak) { peak = v; peakDay = hist.labels[i]; } const dd = v / peak - 1; if (dd < mdd) { mdd = dd; troughDay = hist.labels[i]; ddFrom = peakDay; } });
  const rets = eq.slice(1).map((v, i) => v / eq[i] - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, rets.length - 1));
  let bench = null, beta = null;
  if (hist.bench) {
    const bv = hist.bench.map(r => 1 + r);
    const br = bv.slice(1).map((v, i) => v / bv[i] - 1);
    const bm = br.reduce((a, b) => a + b, 0) / br.length;
    const bsd = Math.sqrt(br.reduce((a, b) => a + (b - bm) ** 2, 0) / Math.max(1, br.length - 1));
    const cov = rets.reduce((a, r, i) => a + (r - mean) * (br[i] - bm), 0) / Math.max(1, rets.length - 1);
    beta = bsd ? cov / (bsd * bsd) : null;
    bench = { ret: hist.bench[hist.bench.length - 1], vol: bsd * Math.sqrt(252) };
  }
  return { n: rets.length, mdd, ddFrom, troughDay, vol: sd * Math.sqrt(252), sharpe: sd ? mean / sd * Math.sqrt(252) : null, ret: hist.you[hist.you.length - 1], bench, beta };
}

/* ---------- Sector breakdown ---------- */
const sectorOf = new Map(); let sectorWant = '';
function loadSectors(syms) {
  const need = [...new Set(syms)].filter(s => !sectorOf.has(s));
  const key = need.sort().join(','); if (!need.length || key === sectorWant) return;
  sectorWant = key;
  sb.from('mc_universe').select('symbol,sector,kind').in('symbol', need).then(({ data }) => {
    for (const s of need) sectorOf.set(s, null);
    for (const r of data || []) sectorOf.set(r.symbol, r.kind === 'etf' ? 'Funds (ETFs)' : r.sector || 'Other');
    T.render();
  });
}
const SECTOR_COLORS = { Technology: '#7C9DE0', 'Health Care': '#22B07D', Financials: '#D4A73F', 'Consumer Discretionary': '#C084FC', 'Communication Services': '#38BDF8', Industrials: '#94A3B8', 'Consumer Staples': '#F59E0B',
  Energy: '#F0525A', Utilities: '#2DD4BF', 'Real Estate': '#E879F9', Materials: '#A3E635', Other: '#64748B', 'Funds (ETFs)': '#B8C2D1', Crypto: '#FB923C', Options: '#FDE047', Cash: '#3A4A63' };
function allocation(s) {
  const rows = T.holdingRows();
  const und = r => T.optParts(r.sym)?.und || r.sym;
  loadSectors(rows.filter(r => T.kindOf(r.sym) !== 'crypto').map(und));
  const groups = new Map();
  for (const r of rows) {
    const k = T.kindOf(r.sym);
    const sec = k === 'crypto' ? 'Crypto' : k === 'option' ? 'Options' : sectorOf.get(und(r)) || (sectorOf.has(und(r)) ? 'Other' : '…');
    const v = Math.abs(r.mv);
    const g = groups.get(sec) || { v: 0, syms: [] }; g.v += v; g.syms.push(r.sym); groups.set(sec, g);
  }
  if (s.cash > 0) groups.set('Cash', { v: s.cash, syms: [] });
  const total = [...groups.values()].reduce((a, b) => a + b.v, 0);
  return { total, list: [...groups].map(([k, g]) => ({ k, ...g, w: total ? g.v / total : 0 })).sort((a, b) => (a.k === 'Cash') - (b.k === 'Cash') || b.v - a.v) };
}
function donut(list) {
  const R = 62, r = 40, C = 80; let a0 = -Math.PI / 2;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', '0 0 160 160'); svg.setAttribute('class', 'donut'); svg.setAttribute('aria-hidden', 'true');
  for (const g of list) {
    if (g.w <= 0) continue;
    const a1 = a0 + g.w * Math.PI * 2 - (g.w >= 0.9999 ? 0.0001 : 0);
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const p = (rad, a) => `${C + rad * Math.cos(a)} ${C + rad * Math.sin(a)}`;
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', `M ${p(R, a0)} A ${R} ${R} 0 ${large} 1 ${p(R, a1)} L ${p(r, a1)} A ${r} ${r} 0 ${large} 0 ${p(r, a0)} Z`);
    path.setAttribute('fill', SECTOR_COLORS[g.k] || '#64748B');
    const t = document.createElementNS(NS, 'title'); t.textContent = `${g.k}: ${(g.w * 100).toFixed(1)}%`; path.append(t);
    svg.append(path); a0 = a1;
  }
  return svg;
}

/* ---------- Journal ---------- */
let journalOnly = false, editing = null;
async function saveNote(t, text) {
  const { error } = await sb.rpc('mc_set_trade_note', { p_trade: t.id, p_note: text });
  if (error) { toast('Couldn’t save the note: ' + error.message); return; }
  t.note = text || null; editing = null; toast(text ? 'Note saved.' : 'Note removed.'); T.render();
}
function journal(closedById) {
  const list = S.trades.filter(t => !journalOnly || t.note);
  const row = t => {
    const c = closedById.get(t.id);
    const ed = editing === t.id;
    const input = ed ? h('textarea', { class: 'j-in', maxlength: 500, rows: 2, placeholder: 'Why did you make this trade? What did you learn?' }, t.note || '') : null;
    return h('div', { class: 'j-row' },
      h('div', { class: 'j-head' },
        h('span', { class: (t.side === 'buy' || t.side === 'cover') ? 'up' : 'down' }, T.verbs[t.side]), ' ', h('button', { type: 'button', class: 'link-btn sym', onclick: () => T.selectSymbol(t.symbol) }, T.symLabel(t.symbol)),
        h('span', { class: 't2' }, ` · ${T.qtyText(t.symbol, +t.qty)} at ${pnum(+t.price)}`),
        c ? h('span', { class: 'j-pnl num ' + tone(c.pnl) }, money(c.pnl) + ' (' + pct(c.ret, 1) + ')') : null,
        h('span', { class: 't3 j-when' }, T.fmtDT(t.created_at))),
      ed ? h('form', { class: 'j-form', onsubmit: e => { e.preventDefault(); saveNote(t, input.value.trim()); } }, input,
        h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'btn btn-gold btn-sm' }, 'Save'), h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { editing = null; T.render(); } }, 'Cancel')))
        : t.note ? h('p', { class: 'j-note' }, t.note, ' ', h('button', { type: 'button', class: 'link-btn t3', onclick: () => { editing = t.id; T.render(); } }, 'Edit'))
        : h('button', { type: 'button', class: 'link-btn t3 j-add', onclick: () => { editing = t.id; T.render(); } }, '+ Add a note'));
  };
  if (editing) requestAnimationFrame(() => { const el = document.querySelector('.j-in'); if (el && document.activeElement !== el) { el.focus(); el.selectionStart = el.value.length; } });
  return h('section', { class: 'card' },
    h('div', { class: 'sec-h' }, h('h2', null, 'Trade journal'), h('label', { class: 'check t2' }, h('input', { type: 'checkbox', checked: journalOnly, onchange: e => { journalOnly = e.target.checked; T.render(); } }), 'Only trades with notes')),
    h('p', { class: 'pad t2 small' }, 'Writing down why you bought or sold is the best way to learn from your trades. Add a note when you place an order, or here afterwards.'),
    list.length ? h('div', { class: 'j-list' }, list.slice(0, 60).map(row)) : h('div', { class: 'empty-row' }, journalOnly ? 'No notes yet.' : 'Your trades will show up here.'));
}

/* ---------- Portfolio page sections ---------- */
EXT.pfExtra = (p, s, hist) => {
  const closed = closedTrades();
  const wins = closed.filter(c => c.pnl > 0), losses = closed.filter(c => c.pnl < 0);
  const gw = wins.reduce((a, c) => a + c.pnl, 0), gl = -losses.reduce((a, c) => a + c.pnl, 0);
  const best = closed.reduce((m, c) => !m || c.pnl > m.pnl ? c : m, null), worst = closed.reduce((m, c) => !m || c.pnl < m.pnl ? c : m, null);
  const cs = curveStats(hist, +p.starting_cash);
  const stat = (k, v, sub, term, cls = '') => h('div', { class: 'st ' + cls }, h('div', { class: 'k' }, k, term && T.GLX.has(term) ? h('button', { type: 'button', class: 'qmark', 'aria-label': 'What is ' + k + '?', onclick: e => { e.stopPropagation(); T.showTerm(term, e.currentTarget); } }, '?') : null), h('div', { class: 'v num' }, v), sub ? h('div', { class: 's t3' }, sub) : null);
  const tradeLbl = c => c ? h('span', null, h('span', { class: tone(c.pnl) }, money(c.pnl)), ' ', h('span', { class: 't3' }, T.symLabel(c.symbol))) : '–';
  const needs = () => h('span', { class: 't3 small' }, 'After 5 days');
  const stats = h('section', { class: 'card' },
    h('div', { class: 'sec-h' }, h('h2', null, 'Stats'), h('span', { class: 't3' }, closed.length ? `${closed.length} closed trade${closed.length === 1 ? '' : 's'}` : 'Sell or cover a position to see trade stats')),
    h('div', { class: 'stats-grid' },
      stat('Win rate', closed.length ? Math.round(wins.length / closed.length * 100) + '%' : '–', closed.length ? `${wins.length} won · ${losses.length} lost` : null, 'win-rate'),
      stat('Average win', wins.length ? h('span', { class: 'up' }, money(gw / wins.length)) : '–', wins.length ? pct(wins.reduce((a, c) => a + (c.ret || 0), 0) / wins.length, 1) + ' average' : null),
      stat('Average loss', losses.length ? h('span', { class: 'down' }, money(-gl / losses.length)) : '–', losses.length ? pct(losses.reduce((a, c) => a + (c.ret || 0), 0) / losses.length, 1) + ' average' : null),
      stat('Best trade', tradeLbl(best && best.pnl > 0 ? best : null)),
      stat('Worst trade', tradeLbl(worst && worst.pnl < 0 ? worst : null)),
      stat('Profit factor', gl ? (gw / gl).toFixed(2) : gw ? '∞' : '–', 'Money won ÷ money lost', 'profit-factor'),
      stat('Max drawdown', cs ? h('span', { class: cs.mdd < 0 ? 'down' : 'flat' }, pct(cs.mdd, 1)) : needs, cs && cs.mdd < 0 ? `${T.fmtShort(cs.ddFrom)} to ${T.fmtShort(cs.troughDay)}` : cs ? 'No drop from a high yet' : null, 'max-drawdown'),
      stat('Risk-adjusted return', cs && cs.n >= 5 && cs.sharpe != null ? cs.sharpe.toFixed(2) : needs(), cs && cs.n >= 5 ? 'Sharpe ratio, yearly · above 1 is good' : null, 'sharpe-ratio'),
      stat('Volatility', cs && cs.n >= 5 ? (cs.vol * 100).toFixed(1) + '%' : needs(), cs?.bench && cs.n >= 5 ? `S&P 500: ${(cs.bench.vol * 100).toFixed(1)}% · yearly` : null, 'volatility'),
      stat('Beta vs S&P 500', cs && cs.n >= 5 && cs.beta != null ? cs.beta.toFixed(2) : needs(), cs && cs.n >= 5 && cs.beta != null ? (cs.beta > 1.1 ? 'Swings more than the market' : cs.beta < 0.9 ? 'Swings less than the market' : 'Moves with the market') : null, 'beta'),
      stat('You vs S&P 500', cs?.bench ? h('span', { class: tone(cs.ret - cs.bench.ret) }, pct(cs.ret - cs.bench.ret)) : needs, cs?.bench ? `You ${pct(cs.ret)} · SPY ${pct(cs.bench.ret)}` : null, 'benchmark')),
    S.trades.length >= 200 ? h('p', { class: 'pad t3 small' }, 'Trade stats use your latest 200 trades.') : null);
  const al = allocation(s);
  const alloc = al.total > 0 ? h('section', { class: 'card' },
    h('div', { class: 'sec-h' }, h('h2', null, 'Where your money is'), h('span', { class: 't3' }, 'By sector, including cash')),
    h('div', { class: 'alloc' }, donut(al.list),
      h('div', { class: 'alloc-list' }, al.list.map(g => h('div', { class: 'alloc-row' }, h('i', { style: `background:${SECTOR_COLORS[g.k] || '#64748B'}` }), h('span', { class: 'a-k' }, g.k, g.syms.length ? h('span', { class: 't3' }, ' ' + g.syms.slice(0, 4).map(x => T.optParts(x)?.und || x.replace('/USD', '')).join(', ') + (g.syms.length > 4 ? ' +' + (g.syms.length - 4) : '')) : null),
        h('span', { class: 'num' }, (g.w * 100).toFixed(1) + '%'), h('span', { class: 'num t3 hide-sm' }, usd.format(g.v)))),
        al.list.filter(g => g.k !== 'Cash').length >= 5 ? h('p', { class: 't3 small' }, 'Nicely diversified: 5 or more sectors.') : al.list.length > 1 ? h('p', { class: 't3 small' }, 'Owning stocks in more sectors spreads out your risk. ', h('button', { type: 'button', class: 'term-link', onclick: () => T.go('settings/terms/diversification') }, 'Why?')) : null))) : null;
  const byId = new Map(closed.filter(c => typeof c.id === 'number').map(c => [c.id, c]));
  return { afterPerf: stats, afterHold: alloc, end: journal(byId) };
};
})();
