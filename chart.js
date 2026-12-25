/* Tradepit chart tools: indicators with their own settings, extra panes, legend, compare, earnings/dividend/split markers,
   drawing tools saved to your account, saved layouts, and live streaming prices. Loads after app.js and uses window.TP. */
(() => {
'use strict';
const T = window.TP; if (!T || !T.LWC) return;
const { S, EXT, h, $, $$, sb, store, toast, market, pnum, LWC } = T;
const fillEl = T.fillEl;
const PALETTE = ['#D4A73F', '#7C9DE0', '#C084FC', '#22B07D', '#F0525A', '#38BDF8', '#F59E0B', '#E879F9', '#94A3B8'];
const jparse = (s, d) => { try { return JSON.parse(s) ?? d; } catch { return d; } };

/* ---------- Indicator math (arrays line up with S.bars; null where there isn't enough data yet) ---------- */
function sma(v, n) {
  const out = new Array(v.length).fill(null); let s = 0, c = 0;
  for (let i = 0; i < v.length; i++) {
    if (v[i] == null) { s = 0; c = 0; continue; }
    s += v[i]; c++;
    if (c > n) { s -= v[i - n]; c = n; }
    if (c === n) out[i] = s / n;
  }
  return out;
}
function ema(v, n) {
  const out = new Array(v.length).fill(null); const k = 2 / (n + 1); let prev = null, seed = [], i0 = 0;
  for (let i = 0; i < v.length; i++) {
    if (v[i] == null) continue;
    if (prev == null) { seed.push(v[i]); if (seed.length === n) { prev = seed.reduce((a, b) => a + b, 0) / n; out[i] = prev; } continue; }
    prev = v[i] * k + prev * (1 - k); out[i] = prev; i0 = i;
  }
  return out;
}
function wilder(v, n) {
  const out = new Array(v.length).fill(null); let prev = null, seed = [];
  for (let i = 0; i < v.length; i++) {
    if (v[i] == null) continue;
    if (prev == null) { seed.push(v[i]); if (seed.length === n) { prev = seed.reduce((a, b) => a + b, 0) / n; out[i] = prev; } continue; }
    prev = (prev * (n - 1) + v[i]) / n; out[i] = prev;
  }
  return out;
}
function rsi(c, n) {
  const up = [null], dn = [null];
  for (let i = 1; i < c.length; i++) { const d = c[i] - c[i - 1]; up.push(Math.max(d, 0)); dn.push(Math.max(-d, 0)); }
  const au = wilder(up, n), ad = wilder(dn, n);
  return c.map((_, i) => au[i] == null ? null : ad[i] === 0 ? 100 : 100 - 100 / (1 + au[i] / ad[i]));
}
function stdev(v, n, mid) {
  return v.map((_, i) => { if (mid[i] == null) return null; let s = 0; for (let j = i - n + 1; j <= i; j++) s += (v[j] - mid[i]) ** 2; return Math.sqrt(s / n); });
}
function trueRange(b) { return b.map((x, i) => i ? Math.max(x.high - x.low, Math.abs(x.high - b[i - 1].close), Math.abs(x.low - b[i - 1].close)) : x.high - x.low); }
function stoch(b, n, smooth, d) {
  const raw = b.map((x, i) => {
    if (i < n - 1) return null;
    let hh = -Infinity, ll = Infinity; for (let j = i - n + 1; j <= i; j++) { hh = Math.max(hh, b[j].high); ll = Math.min(ll, b[j].low); }
    return hh === ll ? 50 : (x.close - ll) / (hh - ll) * 100;
  });
  const k = smooth > 1 ? sma(raw, smooth) : raw;
  return { k, d: sma(k, d) };
}
function obv(b) { let v = 0; return b.map((x, i) => { if (i) v += x.close > b[i - 1].close ? x.volume : x.close < b[i - 1].close ? -x.volume : 0; return v; }); }
function vwap(b) {
  let day = null, pv = 0, vv = 0;
  return b.map(x => { const d = Math.floor(x.time / 86400); if (d !== day) { day = d; pv = 0; vv = 0; } const tp = (x.high + x.low + x.close) / 3; pv += tp * x.volume; vv += x.volume; return vv ? pv / vv : tp; });
}
function psar(b, step, max) {
  const out = new Array(b.length).fill(null); if (b.length < 3) return out;
  let up = b[1].close >= b[0].close, af = step, ep = up ? b[0].high : b[0].low, sar = up ? b[0].low : b[0].high;
  for (let i = 1; i < b.length; i++) {
    sar = sar + af * (ep - sar);
    if (up) {
      sar = Math.min(sar, b[i - 1].low, i > 1 ? b[i - 2].low : b[i - 1].low);
      if (b[i].low < sar) { up = false; sar = ep; ep = b[i].low; af = step; }
      else if (b[i].high > ep) { ep = b[i].high; af = Math.min(af + step, max); }
    } else {
      sar = Math.max(sar, b[i - 1].high, i > 1 ? b[i - 2].high : b[i - 1].high);
      if (b[i].high > sar) { up = true; sar = ep; ep = b[i].high; af = step; }
      else if (b[i].low < ep) { ep = b[i].low; af = Math.min(af + step, max); }
    }
    out[i] = sar;
  }
  return out;
}
// Classic floor-trader pivots from the previous period: the prior day on intraday charts, prior week on 1M/3M, prior month on 1Y/5Y.
function pivots(b) {
  const intraday = !!T.INTRADAY[S.range];
  const key = x => {
    if (intraday) return Math.floor(x.time / 86400);
    const d = new Date(x.time + 'T12:00:00Z');
    if (S.range === '1M' || S.range === '3M') { const m = new Date(d); m.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return m.toISOString().slice(0, 10); }
    return x.time.slice(0, 7);
  };
  const groups = []; let cur = null;
  b.forEach((x, i) => { const k = key(x); if (!cur || cur.k !== k) { cur = { k, start: i, h: x.high, l: x.low, c: x.close }; groups.push(cur); } else { cur.h = Math.max(cur.h, x.high); cur.l = Math.min(cur.l, x.low); cur.c = x.close; } });
  const L = { p: [], r1: [], r2: [], s1: [], s2: [] }; Object.values(L).forEach(a => a.length = b.length);
  for (const a of Object.values(L)) a.fill(null);
  groups.forEach((g, gi) => {
    const prev = groups[gi - 1]; if (!prev) return;
    const p = (prev.h + prev.l + prev.c) / 3, rng = prev.h - prev.l;
    const end = groups[gi + 1] ? groups[gi + 1].start : b.length;
    for (let i = g.start + 1; i < end; i++) { L.p[i] = p; L.r1[i] = 2 * p - prev.l; L.s1[i] = 2 * p - prev.h; L.r2[i] = p + rng; L.s2[i] = p - rng; }
  });
  return L;
}

/* ---------- Indicator catalogue ---------- */
const P = (k, label, def, min, max, step = 1) => ({ k, label, def, min, max, step });
const TYPES = {
  sma: { name: 'Simple moving average', short: 'SMA', pane: false, about: 'The average closing price over the last N bars. Smooths out noise so the trend is easier to see.',
    params: [P('period', 'Length', 20, 1, 400)], label: p => `SMA ${p.period}`, calc: (b, p) => [{ key: 'v', data: sma(b.map(x => x.close), p.period) }] },
  ema: { name: 'Exponential moving average', short: 'EMA', pane: false, about: 'A moving average that gives recent prices more weight, so it reacts faster than an SMA.',
    params: [P('period', 'Length', 20, 1, 400)], label: p => `EMA ${p.period}`, calc: (b, p) => [{ key: 'v', data: ema(b.map(x => x.close), p.period) }] },
  bb: { name: 'Bollinger Bands', short: 'BB', pane: false, colors: 1, about: 'A moving average with bands a few standard deviations above and below. Wide bands mean the price is moving a lot.',
    params: [P('period', 'Length', 20, 2, 200), P('mult', 'Std. deviations', 2, 0.5, 5, 0.1)], label: p => `BB ${p.period} ${p.mult}`,
    calc: (b, p) => { const c = b.map(x => x.close), m = sma(c, p.period), sd = stdev(c, p.period, m); return [
      { key: 'upper', data: m.map((v, i) => v == null ? null : v + p.mult * sd[i]) }, { key: 'mid', data: m, style: 2 }, { key: 'lower', data: m.map((v, i) => v == null ? null : v - p.mult * sd[i]) }]; } },
  vwap: { name: 'VWAP', short: 'VWAP', pane: false, intraday: true, about: 'Volume-weighted average price for the day. Big traders often compare their fills to it. Shows on 1D and 5D charts.',
    params: [], label: () => 'VWAP', calc: b => [{ key: 'v', data: vwap(b) }] },
  sar: { name: 'Parabolic SAR', short: 'SAR', pane: false, about: 'Dots that trail the price. Dots below the bars suggest an uptrend; when the price crosses them they flip above.',
    params: [P('step', 'Step', 0.02, 0.005, 0.2, 0.005), P('max', 'Maximum', 0.2, 0.05, 1, 0.01)], label: p => `SAR ${p.step} ${p.max}`, calc: (b, p) => [{ key: 'v', data: psar(b, p.step, p.max), dots: true }] },
  pivots: { name: 'Pivot points', short: 'Pivots', pane: false, about: 'Support (S1, S2) and resistance (R1, R2) levels worked out from the previous period’s high, low and close.',
    params: [], label: () => 'Pivots', calc: b => { const L = pivots(b); return [{ key: 'r2', data: L.r2, style: 2, tag: 'R2' }, { key: 'r1', data: L.r1, style: 2, tag: 'R1' }, { key: 'p', data: L.p, tag: 'P' }, { key: 's1', data: L.s1, style: 2, tag: 'S1' }, { key: 's2', data: L.s2, style: 2, tag: 'S2' }]; } },
  vma: { name: 'Volume moving average', short: 'Vol MA', pane: false, vol: true, about: 'The average volume over the last N bars, drawn over the volume bars. Bars far above it mean unusual interest.',
    params: [P('period', 'Length', 20, 2, 200)], label: p => `Vol MA ${p.period}`, calc: (b, p) => [{ key: 'v', data: sma(b.map(x => x.volume), p.period) }] },
  rsi: { name: 'Relative Strength Index', short: 'RSI', pane: true, about: 'Momentum from 0 to 100. Above 70 is often called overbought, below 30 oversold.', range: [0, 100],
    params: [P('period', 'Length', 14, 2, 100), P('hi', 'Overbought', 70, 50, 95), P('lo', 'Oversold', 30, 5, 50)], label: p => `RSI ${p.period}`,
    calc: (b, p) => [{ key: 'v', data: rsi(b.map(x => x.close), p.period) }], levels: p => [p.hi, p.lo] },
  macd: { name: 'MACD', short: 'MACD', pane: true, colors: 2, about: 'The gap between a fast and a slow EMA, with a signal line. Crossovers and the histogram show momentum shifting.',
    params: [P('fast', 'Fast', 12, 2, 100), P('slow', 'Slow', 26, 3, 200), P('signal', 'Signal', 9, 2, 50)], label: p => `MACD ${p.fast} ${p.slow} ${p.signal}`,
    calc: (b, p) => { const c = b.map(x => x.close), f = ema(c, p.fast), s = ema(c, p.slow); const m = f.map((v, i) => v == null || s[i] == null ? null : v - s[i]); const sig = ema(m, p.signal);
      return [{ key: 'hist', data: m.map((v, i) => v == null || sig[i] == null ? null : v - sig[i]), hist: true }, { key: 'macd', data: m }, { key: 'signal', data: sig, second: true }]; }, levels: () => [0] },
  stoch: { name: 'Stochastic', short: 'Stoch', pane: true, colors: 2, about: 'Where the close sits within the recent high-low range, 0 to 100. Above 80 is strong, below 20 weak.', range: [0, 100],
    params: [P('k', '%K length', 14, 2, 100), P('smooth', '%K smoothing', 3, 1, 10), P('d', '%D length', 3, 1, 20)], label: p => `Stoch ${p.k} ${p.smooth} ${p.d}`,
    calc: (b, p) => { const s = stoch(b, p.k, p.smooth, p.d); return [{ key: 'k', data: s.k }, { key: 'd', data: s.d, second: true }]; }, levels: () => [80, 20] },
  atr: { name: 'Average True Range', short: 'ATR', pane: true, about: 'How much the price typically moves per bar, in dollars. Higher means more volatile. Useful for sizing stop-losses.',
    params: [P('period', 'Length', 14, 2, 100)], label: p => `ATR ${p.period}`, calc: (b, p) => [{ key: 'v', data: wilder(trueRange(b), p.period) }] },
  obv: { name: 'On-Balance Volume', short: 'OBV', pane: true, about: 'Running total of volume, added on up days and subtracted on down days. Rising OBV means buyers are in control.',
    params: [], label: () => 'OBV', calc: b => [{ key: 'v', data: obv(b) }], volFmt: true },
};
const ORDER = { overlay: ['sma', 'ema', 'bb', 'vwap', 'sar', 'pivots', 'vma'], pane: ['rsi', 'macd', 'stoch', 'atr', 'obv'] };

/* ---------- Your indicators (saved on this device and on your account) ---------- */
let seq = Date.now() % 1e6;
const newId = () => 'i' + (seq++).toString(36);
function makeInd(type, over = {}) {
  const t = TYPES[type]; const used = new Set(inds.map(x => x.color));
  const color = over.color || PALETTE.find(c => !used.has(c)) || PALETTE[inds.length % PALETTE.length];
  const p = {}; t.params.forEach(x => p[x.k] = x.def);
  return { id: newId(), type, p: { ...p, ...(over.p || {}) }, color, color2: over.color2 || (type === 'macd' ? '#F0525A' : type === 'stoch' ? '#F59E0B' : '#F0525A'), width: over.width || (type === 'sar' ? 2 : 1.5), label: over.label || '', last: over.last ?? true, on: true };
}
const validInd = x => x && TYPES[x.type] && typeof x.id === 'string';
function loadLocalInds() {
  const saved = jparse(store.get('tp.inds'), null);
  if (Array.isArray(saved)) return saved.filter(validInd);
  // First run after the upgrade: carry over the old on/off indicators.
  const old = (store.get('tp.ind') || '').split(',').filter(Boolean);
  const map = { sma20: ['sma', { period: 20 }], sma50: ['sma', { period: 50 }], ema20: ['ema', { period: 20 }], bb: ['bb', {}], vwap: ['vwap', {}], rsi: ['rsi', {}] };
  inds = [];
  for (const k of old) if (map[k]) inds.push(makeInd(map[k][0], { p: map[k][1] }));
  return inds;
}
let inds = [];
inds = loadLocalInds();
let indSaveT = 0;
function saveInds(remote = true) {
  store.set('tp.inds', JSON.stringify(inds));
  if (remote && S.user && T.savePrefs) { clearTimeout(indSaveT); indSaveT = setTimeout(() => T.savePrefs({ inds }), 800); }
}
const indLabel = x => x.label || TYPES[x.type].label(x.p);

/* ---------- Drawing series ---------- */
let overlay = new Map();   // id -> { series: [], data: [] }
const panes = new Map();   // id -> { el, chart, series: [], data: [], legend }
let cmp = jparse(store.get('tp.cmp'), []).filter(c => c && T.SYM_RE.test(c.sym)).slice(0, 3);
const cmpSeries = new Map(); const cmpBars = new Map();
let cmpLoading = new Set();
const lineData = (bars, arr) => bars.map((b, i) => arr[i] == null || !Number.isFinite(arr[i]) ? { time: b.time } : { time: b.time, value: arr[i] });
const fmtV = (x, v) => v == null ? '–' : TYPES[x.type].volFmt || TYPES[x.type].vol ? T.compact.format(v) : Math.abs(v) >= 1000 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(4);

function clearOverlay() { const c = T.chart; for (const o of overlay.values()) for (const s of o.series) { try { c.removeSeries(s); } catch {} } overlay = new Map(); }
function clearPanes() { for (const p of panes.values()) { try { p.chart.remove(); } catch {} p.el.remove(); } panes.clear(); $('#panes').hidden = true; }
function addSeriesFor(chart, x, line, isPane) {
  const t = TYPES[x.type];
  const color = line.second ? x.color2 : x.color;
  if (line.hist) return chart.addHistogramSeries({ priceLineVisible: false, lastValueVisible: false, priceFormat: { type: 'price', precision: 4, minMove: 0.0001 } });
  return chart.addLineSeries(defined({
    color, lineWidth: x.width, lineStyle: line.style || 0, priceLineVisible: false, crosshairMarkerVisible: !line.dots,
    lastValueVisible: !!x.last && !t.vol, title: x.last && !isPane && !line.tag ? '' : line.tag || '',
    priceScaleId: t.vol ? 'vol' : undefined, lineVisible: !line.dots, pointMarkersVisible: !!line.dots, pointMarkersRadius: line.dots ? Math.max(1.5, x.width) : undefined,
    priceFormat: t.vol || t.volFmt ? { type: 'volume' } : undefined,
    autoscaleInfoProvider: t.range ? () => ({ priceRange: { minValue: t.range[0], maxValue: t.range[1] } }) : undefined,
  }));
}
// Chart options must not carry undefined values (they would replace the defaults).
function defined(o) { for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k]; return o; }
function compute() {
  const bars = S.bars || [];
  const out = new Map();
  for (const x of inds) {
    if (!x.on) continue;
    const t = TYPES[x.type];
    if (t.intraday && !T.INTRADAY[S.range]) continue;
    if (bars.length < 2) { out.set(x.id, []); continue; }
    try { out.set(x.id, t.calc(bars, x.p)); } catch (e) { console.error(e); out.set(x.id, []); }
  }
  return out;
}
let lastCalc = new Map();
function draw() {
  const chart = T.chart; if (!chart) return;
  const bars = S.bars || [];
  clearOverlay();
  lastCalc = compute();
  const wantPanes = new Set();
  for (const x of inds) {
    if (!lastCalc.has(x.id)) continue;
    const lines = lastCalc.get(x.id), t = TYPES[x.type];
    if (!t.pane) {
      const series = lines.map(l => { const s = addSeriesFor(chart, x, l, false); s.setData(lineData(bars, l.data)); return s; });
      overlay.set(x.id, { series, lines });
      continue;
    }
    wantPanes.add(x.id);
    let p = panes.get(x.id);
    if (p && p.sig !== JSON.stringify([x.type, x.color, x.color2, x.width, x.last])) { try { p.chart.remove(); } catch {} p.el.remove(); panes.delete(x.id); p = null; }
    if (!p) p = makePane(x);
    p.lines = lines;
    p.series.forEach((s, i) => {
      const l = lines[i]; if (!l) return;
      if (l.hist) s.setData(bars.map((b, j) => l.data[j] == null ? { time: b.time } : { time: b.time, value: l.data[j], color: l.data[j] >= 0 ? T.cssv('--up-vol') : T.cssv('--down-vol') }));
      else s.setData(lineData(bars, l.data));
    });
    (p.levels || []).forEach(pl => { try { p.levelHost.removePriceLine(pl); } catch {} });
    const lv = t.levels ? t.levels(x.p) : [];
    p.levelHost = p.series.find((s, i) => !lines[i]?.hist) || p.series[0];
    p.levels = lv.map(v => p.levelHost.createPriceLine({ price: v, color: T.cssv('--line-2'), lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '' }));
  }
  for (const [id, p] of panes) if (!wantPanes.has(id)) { try { p.chart.remove(); } catch {} p.el.remove(); panes.delete(id); }
  // Panes follow the order of your indicator list.
  const box = $('#panes'); box.hidden = !panes.size;
  for (const x of inds) { const p = panes.get(x.id); if (p) box.appendChild(p.el); }
  syncPanes();
  drawCompare();
  drawEvents();
  legend();
  paintSoon();
}
function makePane(x) {
  const t = TYPES[x.type];
  const el = h('div', { class: 'pane' }, h('div', { class: 'pane-legend' }), h('div', { class: 'pane-chart' }));
  $('#panes').appendChild(el);
  const b = T.chartBase();
  const chart = LWC.createChart(el.querySelector('.pane-chart'), { ...b, timeScale: { ...b.timeScale, visible: false }, rightPriceScale: { ...b.rightPriceScale, minimumWidth: 72, scaleMargins: { top: 0.12, bottom: 0.08 } },
    handleScroll: false, handleScale: false, crosshair: { mode: LWC.CrosshairMode.Normal, ...b.crosshair, vertLine: { ...b.crosshair.vertLine, labelVisible: false } }, localization: { priceFormatter: v => t.volFmt ? T.compact.format(v) : Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(2) } });
  const lines = t.calc(S.bars && S.bars.length > 1 ? S.bars : [{ time: 0, open: 0, high: 0, low: 0, close: 0, volume: 0 }, { time: 1, open: 0, high: 0, low: 0, close: 0, volume: 0 }], x.p);
  const series = lines.map(l => addSeriesFor(chart, x, l, true));
  chart.subscribeCrosshairMove(prm => { if (prm.logical != null && !syncing) legendAt(Math.round(prm.logical)); });
  const p = { el, chart, series, lines, sig: JSON.stringify([x.type, x.color, x.color2, x.width, x.last]) };
  panes.set(x.id, p);
  return p;
}
let syncing = false;
function syncPanes() {
  const main = T.chart; if (!main) return;
  const r = main.timeScale().getVisibleLogicalRange();
  if (r) for (const p of panes.values()) p.chart.timeScale().setVisibleLogicalRange(r);
}
function live() {
  if (!T.chart || !S.bars?.length) return;
  lastCalc = compute();
  const bars = S.bars, i = bars.length - 1, b = bars[i];
  for (const [id, o] of overlay) { const ls = lastCalc.get(id) || []; o.lines = ls; o.series.forEach((s, j) => { const v = ls[j]?.data[i]; if (v != null) try { s.update({ time: b.time, value: v }); } catch {} }); }
  for (const [id, p] of panes) { const ls = lastCalc.get(id) || []; p.lines = ls; p.series.forEach((s, j) => { const l = ls[j]; const v = l?.data[i]; if (v != null) try { s.update(l.hist ? { time: b.time, value: v, color: v >= 0 ? T.cssv('--up-vol') : T.cssv('--down-vol') } : { time: b.time, value: v }); } catch {} }); }
  if (hoverIdx == null) legendAt(null);
}

/* ---------- Legend ---------- */
let hoverIdx = null;
const eye = on => h('svg', { width: 14, height: 14, viewBox: '0 0 24 24', 'aria-hidden': 'true' }, on
  ? [h('path', { d: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8 }), h('circle', { cx: 12, cy: 12, r: 3, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8 })]
  : [h('path', { d: 'M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6C3.9 8.4 2 12 2 12s3.6 7 10 7c1.6 0 3-.4 4.3-1', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round' })]);
function legendRow(x, idx) {
  const ls = lastCalc.get(x.id) || []; const t = TYPES[x.type];
  const i = idx ?? (S.bars?.length ?? 0) - 1;
  const vals = ls.filter(l => !l.hist || x.type === 'macd').map(l => h('b', { style: `color:${l.second ? x.color2 : l.hist ? 'var(--text-2)' : x.color}` }, (l.tag ? l.tag + ' ' : '') + fmtV(x, l.data[i])));
  const skipped = t.intraday && !T.INTRADAY[S.range];
  return h('div', { class: 'lg-row' + (x.on ? '' : ' off') },
    h('i', { class: 'lg-dot', style: `background:${x.color}` }),
    h('span', { class: 'lg-name' }, indLabel(x)),
    x.on && !skipped ? h('span', { class: 'lg-vals num' }, vals) : h('span', { class: 't3' }, skipped ? 'on 1D/5D only' : 'hidden'),
    h('span', { class: 'lg-acts' },
      h('button', { type: 'button', title: x.on ? 'Hide' : 'Show', 'aria-label': (x.on ? 'Hide ' : 'Show ') + indLabel(x), onclick: () => { x.on = !x.on; saveInds(); draw(); } }, eye(x.on)),
      h('button', { type: 'button', title: 'Settings', 'aria-label': 'Settings for ' + indLabel(x), onclick: () => openIndicators(x.id) }, h('svg', { width: 14, height: 14, viewBox: '0 0 24 24', 'aria-hidden': 'true' }, h('circle', { cx: 12, cy: 12, r: 3, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8 }), h('path', { d: 'M12 3v2.5M12 18.5V21M21 12h-2.5M5.5 12H3M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8M18.4 18.4l-1.8-1.8M7.4 7.4 5.6 5.6', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round' }))),
      h('button', { type: 'button', title: 'Remove', 'aria-label': 'Remove ' + indLabel(x), onclick: () => { inds = inds.filter(y => y.id !== x.id); saveInds(); draw(); T.renderToolbar(); } }, '×')));
}
function legend() { legendAt(hoverIdx); }
function legendAt(idx) {
  hoverIdx = idx;
  const box = $('#legend'); if (!box) return;
  const rows = [];
  const bars = S.bars || [];
  const i = idx ?? bars.length - 1;
  if (cmp.length && bars.length) {
    const first = bars.find(b => b);
    const base = firstVisibleClose();
    rows.push(h('div', { class: 'lg-row' }, h('i', { class: 'lg-dot', style: 'background:var(--gold)' }), h('span', { class: 'lg-name sym' }, T.symLabel(S.sym)), h('span', { class: 'lg-vals num' }, pctText(bars[i]?.close, base))));
    for (const c of cmp) {
      const cb = cmpBars.get(c.sym + S.range); const m = cb?.map; const tb = bars[i];
      const v = m && tb ? m.get(tb.time) : null; const b0 = cb && base ? cmpBase(cb) : null;
      rows.push(h('div', { class: 'lg-row' }, h('i', { class: 'lg-dot', style: `background:${c.color}` }), h('span', { class: 'lg-name sym' }, T.symLabel(c.sym)),
        h('span', { class: 'lg-vals num' }, cmpLoading.has(c.sym + S.range) ? 'Loading…' : cb && !cb.map.size ? 'no data' : pctText(v, b0)),
        h('span', { class: 'lg-acts' }, h('button', { type: 'button', title: 'Remove', 'aria-label': 'Stop comparing ' + c.sym, onclick: () => { cmp = cmp.filter(y => y.sym !== c.sym); saveCmp(); draw(); T.renderToolbar(); } }, '×'))));
    }
  }
  for (const x of inds) if (!TYPES[x.type].pane) rows.push(legendRow(x, idx));
  const ev = idx != null ? eventAt(bars[idx]) : [];
  if (ev.length) rows.push(...ev.map(e => h('div', { class: 'lg-row lg-ev' }, h('i', { class: 'lg-tag ' + e.k }, e.k.toUpperCase()), h('span', null, e.text))));
  fillEl(box, ...rows);
  for (const x of inds) { const p = panes.get(x.id); if (p) fillEl(p.el.querySelector('.pane-legend'), legendRow(x, idx)); }
}
const pctText = (v, base) => v == null || !base ? '–' : ((v / base - 1) * 100 >= 0 ? '+' : '') + ((v / base - 1) * 100).toFixed(2) + '%';
function firstVisibleIdx() { const r = T.chart?.timeScale().getVisibleLogicalRange(); return r ? Math.max(0, Math.ceil(r.from)) : 0; }
function firstVisibleClose() { const b = S.bars || []; return b[Math.min(b.length - 1, firstVisibleIdx())]?.close; }
function cmpBase(cb) { const b = S.bars || []; for (let i = firstVisibleIdx(); i < b.length; i++) { const v = cb.map.get(b[i].time); if (v != null) return v; } return null; }

/* ---------- Compare ---------- */
function saveCmp() { store.set('tp.cmp', JSON.stringify(cmp)); }
async function drawCompare() {
  const chart = T.chart; if (!chart) return;
  for (const s of cmpSeries.values()) { try { chart.removeSeries(s); } catch {} }
  cmpSeries.clear();
  chart.priceScale('right').applyOptions({ mode: cmp.length ? LWC.PriceScaleMode.Percentage : LWC.PriceScaleMode.Normal });
  const bars = S.bars || []; if (!bars.length) return;
  const times = new Set(bars.map(b => b.time));
  for (const c of cmp) {
    const key = c.sym + S.range;
    let cb = cmpBars.get(key);
    if (!cb) {
      if (cmpLoading.has(key)) continue;
      cmpLoading.add(key);
      market('bars', { symbol: c.sym, range: S.range }).then(r => {
        const map = new Map(); for (const b of r.bars || []) map.set(T.toTime(b.t), b.c);
        cmpBars.set(key, { map });
      }).catch(() => cmpBars.set(key, { map: new Map() })).finally(() => { cmpLoading.delete(key); if (S.range + S.sym && (S.bars || []).length) { drawCompare(); legend(); } });
      continue;
    }
    // Only times the main chart has, so the panes below stay lined up.
    const data = bars.map(b => cb.map.has(b.time) ? { time: b.time, value: cb.map.get(b.time) } : { time: b.time });
    const s = chart.addLineSeries({ color: c.color, lineWidth: 2, priceLineVisible: false, lastValueVisible: true, title: c.sym, crosshairMarkerRadius: 3 });
    s.setData(data); cmpSeries.set(c.sym, s);
    void times;
  }
}
function openCompare() {
  const dlg = $('#compare-dlg'); const body = $('#cmp-body');
  const add = sym => {
    sym = String(sym || '').trim().toUpperCase();
    if (!T.SYM_RE.test(sym)) { toast('Enter a symbol like SPY, AAPL or BTC/USD.'); return; }
    if (sym === S.sym) { toast(sym + ' is already on the chart.'); return; }
    if (cmp.some(c => c.sym === sym)) return;
    if (cmp.length >= 3) { toast('You can compare up to 3 symbols at once.'); return; }
    const used = new Set(cmp.map(c => c.color)); const color = ['#7C9DE0', '#C084FC', '#38BDF8', '#F59E0B'].find(c => !used.has(c));
    cmp.push({ sym, color }); saveCmp(); draw(); T.renderToolbar(); render();
  };
  const input = h('input', { id: 'cmp-in', placeholder: 'Symbol, like QQQ or MSFT', autocomplete: 'off', maxlength: 24 });
  const render = () => fillEl(body,
    h('p', { class: 't2' }, 'Shows each symbol’s percent change from the left edge of the chart, so you can see which did better.'),
    h('form', { class: 'cmp-form', onsubmit: e => { e.preventDefault(); add(input.value); input.value = ''; } }, input, h('button', { class: 'btn btn-gold', type: 'submit' }, 'Add')),
    h('div', { class: 'chips' }, ['SPY', 'QQQ', 'DIA', 'IWM', 'BTC/USD'].filter(s => s !== S.sym).map(s => h('button', { type: 'button', class: 'chip' + (cmp.some(c => c.sym === s) ? ' on' : ''), onclick: () => cmp.some(c => c.sym === s) ? (cmp = cmp.filter(c => c.sym !== s), saveCmp(), draw(), T.renderToolbar(), render()) : add(s) }, s))),
    cmp.length ? h('div', { class: 'dlg-list' }, cmp.map(c => h('div', { class: 'dlg-row' }, h('span', null, h('i', { class: 'lg-dot', style: `background:${c.color}` }), ' ', h('b', { class: 'sym' }, c.sym)),
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { cmp = cmp.filter(y => y.sym !== c.sym); saveCmp(); draw(); T.renderToolbar(); render(); } }, 'Remove'))),
      h('div', { class: 'dlg-row' }, h('span', { class: 't3' }, ''), h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { cmp = []; saveCmp(); draw(); T.renderToolbar(); render(); } }, 'Remove all'))) : null);
  render();
  if (!dlg.open) dlg.showModal();
  setTimeout(() => input.focus(), 30);
}

/* ---------- Earnings (E), dividend (D) and split (S) markers ---------- */
const events = new Map();
let marksOn = store.get('tp.marks') !== 'off';
function loadEvents(sym) {
  if (T.kindOf(sym) !== 'stock' || events.has(sym)) return;
  events.set(sym, null);
  market('events', { symbol: sym }).then(r => { events.set(sym, r); if (S.sym === sym) drawEvents(); }).catch(() => events.delete(sym));
}
let markIndex = new Map();
function drawEvents() {
  markIndex = new Map();
  const cs = T.cSeries, ls = T.lSeries; if (!cs) return;
  const ev = events.get(S.sym); const bars = S.bars || [];
  if (!marksOn || !ev || !bars.length || T.kindOf(S.sym) !== 'stock') { cs.setMarkers([]); ls.setMarkers([]); return; }
  const intraday = !!T.INTRADAY[S.range];
  const first = bars[0].time, last = bars[bars.length - 1].time;
  const barFor = date => {
    if (intraday) { const [y, m, d] = date.split('-').map(Number); const t0 = Date.UTC(y, m - 1, d) / 1000; if (t0 + 86400 <= first || t0 > last) return null; const b = bars.find(x => x.time >= t0); return b && b.time < t0 + 86400 ? b.time : null; }
    if (date < first || date > last) return null;
    return bars.find(x => x.time >= date)?.time ?? null;
  };
  const out = [];
  const push = (date, k, text, m) => { const t = barFor(date); if (t == null) return; out.push({ time: t, ...m }); const l = markIndex.get(t) || []; l.push({ k, text }); markIndex.set(t, l); };
  const blue = T.cssv('--blue'), gold = T.cssv('--gold'), silver = T.cssv('--silver');
  for (const e of ev.earnings || []) {
    const beat = e.eps != null && e.estimate != null ? (e.eps >= e.estimate ? 'beat' : 'missed') : null;
    push(e.date, 'e', `Earnings ${T.fmtDate(e.date)}${e.eps != null ? ` · EPS ${e.eps.toFixed(2)}` : ''}${e.estimate != null ? ` vs ${e.estimate.toFixed(2)} expected` : ''}${beat ? ` (${beat}${e.surprise_pct != null ? ' by ' + Math.abs(e.surprise_pct).toFixed(1) + '%' : ''})` : ''}`, { position: 'belowBar', shape: 'circle', color: blue, text: 'E' });
  }
  for (const d of ev.dividends || []) push(d.date, 'd', `${d.special ? 'Special dividend' : 'Dividend'} ${d.rate != null ? '$' + d.rate.toFixed(d.rate < 0.1 ? 4 : 2) + ' a share' : ''} · ex-date ${T.fmtDate(d.date)}`, { position: 'belowBar', shape: 'circle', color: gold, text: 'D' });
  for (const s of ev.splits || []) {
    const ratio = s.new_rate && s.old_rate ? (s.new_rate >= s.old_rate ? `${+s.new_rate.toFixed(3)}-for-${+s.old_rate.toFixed(3)}` : `${+s.new_rate.toFixed(3)}-for-${+s.old_rate.toFixed(3)} reverse`) : '';
    push(s.date, 's', `${s.stock_dividend ? 'Stock dividend' : 'Stock split'} ${ratio} · ${T.fmtDate(s.date)}`, { position: 'aboveBar', shape: 'square', color: silver, text: 'S' });
  }
  out.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  cs.setMarkers(out); ls.setMarkers(out);
}
const eventAt = b => (b && markIndex.get(b.time)) || [];

/* ---------- Drawing tools ---------- */
const TOOLS = {
  trend: { name: 'Trend line', pts: 2, hint: 'Click where the line starts, then where it ends.' },
  hline: { name: 'Horizontal line', pts: 1, hint: 'Click a price level.' },
  fib: { name: 'Fibonacci retracement', pts: 2, hint: 'Click a swing low, then a swing high (or the other way round).' },
  rect: { name: 'Rectangle', pts: 2, hint: 'Click one corner, then the opposite corner.' },
  text: { name: 'Text note', pts: 1, hint: 'Click where the note goes.' },
};
const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
const D = { sym: null, list: [], tool: null, pts: [], hover: null, sel: -1, drag: null, color: store.get('tp.dcolor') || '#7C9DE0' };
async function loadDrawings(sym) {
  D.sym = sym; D.list = []; D.sel = -1; paint();
  const local = jparse(store.get('tp.lines'), null);
  if (!S.user) return;
  const { data } = await sb.from('mc_drawings').select('data').eq('symbol', sym).maybeSingle();
  if (D.sym !== sym) return;
  D.list = Array.isArray(data?.data) ? data.data.filter(x => x && TOOLS[x.t]) : [];
  // Horizontal lines from the old version of the chart move to your account.
  if (local && Array.isArray(local[sym]) && local[sym].length) {
    for (const p of local[sym]) if (+p > 0) D.list.push({ t: 'hline', a: { ts: Date.now(), p: +p }, c: '#7C9DE0' });
    delete local[sym]; store.set('tp.lines', JSON.stringify(local)); saveDrawings();
  }
  paint(); T.renderToolbar();
}
let dSaveT = 0;
function saveDrawings() {
  if (!S.user || !D.sym) return;
  const sym = D.sym, list = D.list.slice(0, 200);
  clearTimeout(dSaveT);
  dSaveT = setTimeout(async () => {
    const { error } = list.length
      ? await sb.from('mc_drawings').upsert({ user_id: S.user.id, symbol: sym, data: list, updated_at: new Date().toISOString() })
      : await sb.from('mc_drawings').delete().eq('user_id', S.user.id).eq('symbol', sym);
    if (error) toast('Couldn’t save your drawing: ' + error.message);
  }, 500);
}
// Bar index (with fractions) <-> real time, so drawings stay put across ranges.
function tsToLogical(ts) {
  const b = S.bars; if (!b?.length) return null;
  const n = b.length;
  if (n === 1) return 0;
  if (ts <= b[0].ts) return (ts - b[0].ts) / ((b[1].ts - b[0].ts) || 1);
  if (ts >= b[n - 1].ts) { const k = Math.min(5, n - 1); const step = (b[n - 1].ts - b[n - 1 - k].ts) / k || 1; return n - 1 + (ts - b[n - 1].ts) / step; }
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (b[m].ts <= ts) lo = m; else hi = m; }
  return lo + (ts - b[lo].ts) / ((b[hi].ts - b[lo].ts) || 1);
}
function logicalToTs(L) {
  const b = S.bars; if (!b?.length) return Date.now();
  const n = b.length; if (n === 1) return b[0].ts;
  if (L <= 0) return b[0].ts + L * (b[1].ts - b[0].ts);
  if (L >= n - 1) { const k = Math.min(5, n - 1); const step = (b[n - 1].ts - b[n - 1 - k].ts) / k; return b[n - 1].ts + (L - (n - 1)) * step; }
  const i = Math.floor(L); return b[i].ts + (L - i) * (b[i + 1].ts - b[i].ts);
}
const priceSeries = () => S.ctype === 'line' ? T.lSeries : T.cSeries;
function toXY(pt) {
  const c = T.chart; if (!c || !pt) return null;
  const L = tsToLogical(pt.ts); if (L == null) return null;
  const x = c.timeScale().logicalToCoordinate(L), y = priceSeries().priceToCoordinate(pt.p);
  return x == null || y == null ? null : { x, y };
}
function fromXY(x, y) {
  const c = T.chart; const L = c.timeScale().coordinateToLogical(x); const p = priceSeries().coordinateToPrice(y);
  return L == null || p == null ? null : { ts: Math.round(logicalToTs(L)), p: +(+p).toPrecision(8) };
}
const NS = 'http://www.w3.org/2000/svg';
const sv = (tag, attrs, ...kids) => { const el = document.createElementNS(NS, tag); for (const k in attrs) if (attrs[k] != null) el.setAttribute(k, attrs[k]); kids.forEach(k => k != null && el.append(k)); return el; };
let paintQ = 0;
function paintSoon() { cancelAnimationFrame(paintQ); paintQ = requestAnimationFrame(paint); }
function paint() {
  const svg = $('#draw-layer'); const c = T.chart; if (!svg) return;
  while (svg.firstChild) svg.firstChild.remove();
  if (!c || !S.bars?.length) return;
  const W = c.timeScale().width(), H = svg.clientHeight - 28;
  svg.setAttribute('viewBox', `0 0 ${svg.clientWidth} ${svg.clientHeight}`);
  const clip = sv('clipPath', { id: 'dl-clip' }, sv('rect', { x: 0, y: 0, width: W, height: Math.max(0, H) }));
  svg.append(sv('defs', {}, clip));
  const g = sv('g', { 'clip-path': 'url(#dl-clip)' }); svg.append(g);
  const shapes = D.list.map((d, i) => ({ d, i }));
  if (D.tool && D.pts.length && D.hover) shapes.push({ d: { t: D.tool, a: D.pts[0], b: D.hover, c: D.color }, i: -2 });
  for (const { d, i } of shapes) {
    const sel = i === D.sel, col = d.c || D.color;
    const a = toXY(d.a), b = d.b ? toXY(d.b) : null;
    const grp = sv('g', { class: 'shape' + (sel ? ' sel' : ''), 'data-i': i });
    const hit = el => { const x = el.cloneNode(); x.setAttribute('class', 'hit'); x.setAttribute('stroke-width', 12); x.setAttribute('stroke', 'transparent'); x.setAttribute('fill', el.getAttribute('fill') === 'none' || !el.getAttribute('fill') ? 'none' : 'transparent'); return x; };
    if (d.t === 'hline' && a) {
      const ln = sv('line', { x1: 0, y1: a.y, x2: W, y2: a.y, stroke: col, 'stroke-width': 1.5 });
      grp.append(ln, hit(ln), sv('text', { x: W - 110, y: a.y - 4, fill: col, class: 'dl-label', 'text-anchor': 'end' }, pnum(d.a.p)));
    } else if (d.t === 'trend' && a && b) {
      const ln = sv('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: col, 'stroke-width': 1.8 });
      const ch = d.b.p / d.a.p - 1;
      grp.append(ln, hit(ln));
      if (sel || i === -2) grp.append(sv('text', { x: b.x + 6, y: b.y - 6, fill: col, class: 'dl-label' }, (ch >= 0 ? '+' : '') + (ch * 100).toFixed(2) + '%'));
    } else if (d.t === 'rect' && a && b) {
      const r = sv('rect', { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y), stroke: col, 'stroke-width': 1.5, fill: col, 'fill-opacity': 0.1 });
      grp.append(r, hit(r));
    } else if (d.t === 'fib' && a && b) {
      const x1 = Math.min(a.x, b.x), x2 = W;
      FIB.forEach((f, k) => {
        const p = d.b.p + (d.a.p - d.b.p) * f; const y = priceSeries().priceToCoordinate(p); if (y == null) return;
        const next = FIB[k + 1] != null ? priceSeries().priceToCoordinate(d.b.p + (d.a.p - d.b.p) * FIB[k + 1]) : null;
        if (next != null) grp.append(sv('rect', { x: x1, y: Math.min(y, next), width: x2 - x1, height: Math.abs(next - y), fill: col, 'fill-opacity': 0.04 + (k % 2) * 0.04 }));
        const ln = sv('line', { x1, y1: y, x2, y2: y, stroke: col, 'stroke-width': f === 0 || f === 1 ? 1.5 : 1, 'stroke-dasharray': f === 0 || f === 1 ? null : '4 3' });
        grp.append(ln, hit(ln), sv('text', { x: x1 + 4, y: y - 3, fill: col, class: 'dl-label' }, `${(f * 100).toFixed(1)}%  ${pnum(p)}`));
      });
      grp.append(sv('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: col, 'stroke-width': 1, 'stroke-dasharray': '2 3', opacity: 0.7 }));
    } else if (d.t === 'text' && a) {
      const t = sv('text', { x: a.x, y: a.y, fill: col, class: 'dl-text' }, d.text || '');
      grp.append(t);
      grp.append(sv('rect', { class: 'hit', x: a.x - 4, y: a.y - 16, width: Math.max(20, (d.text || '').length * 7.4 + 8), height: 22, fill: 'transparent' }));
    }
    if (sel) for (const [k, pt] of [['a', a], ['b', b]]) if (pt && (k === 'a' || d.b)) grp.append(sv('circle', { class: 'handle', cx: pt.x, cy: pt.y, r: 5, fill: 'var(--panel)', stroke: col, 'stroke-width': 2, 'data-h': k }));
    g.append(grp);
  }
  svg.classList.toggle('active', !!D.tool);
  placePop();
}
function placePop() {
  let pop = $('#draw-pop');
  if (D.sel < 0 || !D.list[D.sel]) { if (pop) pop.hidden = true; return; }
  const d = D.list[D.sel]; const a = toXY(d.a); if (!a) { if (pop) pop.hidden = true; return; }
  if (!pop) { pop = h('div', { class: 'draw-pop', id: 'draw-pop' }); $('#chart-box').appendChild(pop); }
  fillEl(pop, ...PALETTE.slice(0, 7).map(c => h('button', { type: 'button', class: 'sw' + (d.c === c ? ' on' : ''), style: `background:${c}`, 'aria-label': 'Color ' + c, onclick: () => { d.c = c; D.color = c; store.set('tp.dcolor', c); saveDrawings(); paint(); } })),
    d.t === 'text' ? h('button', { type: 'button', class: 'tb-btn', onclick: () => askText(t => { d.text = t; saveDrawings(); paint(); }, d.text) }, 'Edit') : null,
    h('button', { type: 'button', class: 'tb-btn danger', onclick: () => { D.list.splice(D.sel, 1); D.sel = -1; saveDrawings(); paint(); T.renderToolbar(); } }, 'Delete'));
  pop.hidden = false;
  const box = $('#chart-box').getBoundingClientRect();
  pop.style.left = Math.max(4, Math.min(box.width - 260, a.x - 20)) + 'px';
  pop.style.top = Math.max(4, a.y - 46) + 'px';
}
function setTool(t) {
  D.tool = t; D.pts = []; D.hover = null; D.sel = -1;
  const hint = $('#draw-hint'); hint.hidden = !t; if (t) hint.textContent = TOOLS[t].hint + ' Esc to cancel.';
  $('#chart').classList.toggle('drawing', !!t);
  paint(); T.renderToolbar();
}
function askText(cb, cur = '') {
  const dlg = $('#text-dlg'), inp = $('#text-in'); inp.value = cur;
  $('#text-form').onsubmit = e => { e.preventDefault(); const v = inp.value.trim(); dlg.close(); if (v) cb(v); };
  dlg.showModal(); setTimeout(() => inp.focus(), 30);
}
function layerXY(e) { const r = $('#draw-layer').getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
function bindLayer() {
  const svg = $('#draw-layer'); if (!svg || svg.dataset.bound) return; svg.dataset.bound = '1';
  svg.addEventListener('pointermove', e => {
    const { x, y } = layerXY(e);
    if (D.drag) { const pt = fromXY(x, y); if (pt) { D.list[D.drag.i][D.drag.k] = pt; paint(); } return; }
    if (D.tool && D.pts.length) { D.hover = fromXY(x, y); paint(); }
  });
  svg.addEventListener('pointerdown', e => {
    const handle = e.target.closest('.handle');
    if (handle && D.sel >= 0) { D.drag = { i: D.sel, k: handle.dataset.h }; svg.classList.add('dragging'); try { svg.setPointerCapture(e.pointerId); } catch {} e.preventDefault(); return; }
    if (!D.tool) {
      const shape = e.target.closest('.shape');
      if (shape && +shape.dataset.i >= 0) { D.sel = +shape.dataset.i; paint(); e.preventDefault(); e.stopPropagation(); }
      return;
    }
    e.preventDefault();
    const { x, y } = layerXY(e); const pt = fromXY(x, y); if (!pt) return;
    const tool = TOOLS[D.tool];
    D.pts.push(pt);
    if (D.pts.length >= tool.pts) {
      const shape = { t: D.tool, a: D.pts[0], c: D.color };
      if (tool.pts === 2) shape.b = D.pts[1];
      const t = D.tool;
      const finish = () => { D.list.push(shape); saveDrawings(); setTool(null); D.sel = D.list.length - 1; paint(); };
      if (t === 'text') { setTool(null); askText(txt => { shape.text = txt; finish(); }); }
      else finish();
    } else { D.hover = pt; paint(); }
  });
  svg.addEventListener('pointerup', () => { if (D.drag) { D.drag = null; svg.classList.remove('dragging'); saveDrawings(); } });
  // Clicking empty chart space clears the selection.
  $('#chart').addEventListener('pointerdown', () => { if (D.sel >= 0 && !D.tool) { D.sel = -1; paint(); } });
  new ResizeObserver(paintSoon).observe($('#chart-box'));
  $('#chart-box').addEventListener('wheel', paintSoon, { passive: true });
}
document.addEventListener('keydown', e => {
  const el = e.target; if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && D.sel >= 0 && S.view === 'trade') { e.preventDefault(); D.list.splice(D.sel, 1); D.sel = -1; saveDrawings(); paint(); T.renderToolbar(); }
});

/* ---------- Toolbar: indicators, drawing, compare, layouts, markers ---------- */
const menu = (id, btn, items) => {
  const m = h('div', { class: 'dd-menu pop-menu', id, hidden: true, onclick: e => e.stopPropagation() }, items);
  return h('div', { class: 'dd' }, btn, m);
};
function toggleMenu(id) { const m = $('#' + id); const open = m.hidden; $$('.pop-menu').forEach(x => x.hidden = true); m.hidden = !open; if (open) m.dispatchEvent(new Event('open')); }
document.addEventListener('click', () => $$('.pop-menu').forEach(x => x.hidden = true));
const ICON = {
  trend: 'M4 19 20 5', hline: 'M3 12h18', rect: 'M5 6h14v12H5z', text: 'M6 6h12M12 6v13',
  fib: 'M3 5h18M3 9.5h18M3 13h18M3 19h18',
};
const ico = d => h('svg', { width: 15, height: 15, viewBox: '0 0 24 24', 'aria-hidden': 'true' }, h('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round' }));
function buildTools() {
  const box = $('#tools'); if (!box || box.dataset.built) return; box.dataset.built = '1';
  const indBtn = h('button', { type: 'button', class: 'tb-btn', id: 'ind-btn', title: 'Indicators (I)', onclick: e => { e.stopPropagation(); openIndicators(); } }, 'Indicators');
  const drawBtn = h('button', { type: 'button', class: 'tb-btn', id: 'draw-btn', title: 'Drawing tools (D)', 'aria-haspopup': 'true', onclick: e => { e.stopPropagation(); toggleMenu('draw-menu'); } }, 'Draw');
  const drawMenu = menu('draw-menu', drawBtn, [
    ...Object.entries(TOOLS).map(([k, t]) => h('button', { type: 'button', class: 'mi', 'data-tool': k, onclick: () => { $('#draw-menu').hidden = true; setTool(D.tool === k ? null : k); } }, ico(ICON[k]), t.name)),
    h('div', { class: 'mi-sep' }),
    h('div', { class: 'mi-colors' }, PALETTE.slice(0, 7).map(c => h('button', { type: 'button', class: 'sw', style: `background:${c}`, 'aria-label': 'Drawing color', onclick: () => { D.color = c; store.set('tp.dcolor', c); T.renderToolbar(); } }))),
    h('button', { type: 'button', class: 'mi danger', id: 'draw-clear', onclick: () => { $('#draw-menu').hidden = true; if (!D.list.length) return; if (confirm(`Remove all ${D.list.length} drawings on ${D.sym}?`)) { D.list = []; D.sel = -1; saveDrawings(); paint(); T.renderToolbar(); } } }, 'Remove all drawings'),
  ]);
  const cmpBtn = h('button', { type: 'button', class: 'tb-btn', id: 'cmp-btn', title: 'Compare with another symbol (X)', onclick: e => { e.stopPropagation(); openCompare(); } }, 'Compare');
  const layBtn = h('button', { type: 'button', class: 'tb-btn', id: 'lay-btn', title: 'Saved layouts', 'aria-haspopup': 'true', onclick: e => { e.stopPropagation(); toggleMenu('lay-menu'); } }, 'Layouts');
  const layMenu = menu('lay-menu', layBtn, []);
  layMenu.querySelector('.pop-menu').addEventListener('open', renderLayouts);
  const evBtn = h('button', { type: 'button', class: 'tb-btn', id: 'ev-btn', title: 'Earnings (E), dividend (D) and split (S) markers', onclick: () => { marksOn = !marksOn; store.set('tp.marks', marksOn ? 'on' : 'off'); drawEvents(); T.renderToolbar(); } }, 'E·D·S');
  fillEl(box, indBtn, drawMenu, cmpBtn, layMenu, evBtn);
}
function renderLayouts() {
  const m = $('#lay-menu'); const list = (T.prefs?.().layouts || []).filter(l => l && Array.isArray(l.inds));
  const name = h('input', { placeholder: 'Name this layout', maxlength: 30 });
  fillEl(m,
    h('div', { class: 'mi-h' }, 'Saved layouts'),
    list.length ? list.map((l, i) => h('div', { class: 'mi-row' },
      h('button', { type: 'button', class: 'mi', onclick: () => { applyLayout(l); m.hidden = true; } }, h('span', null, l.name), h('span', { class: 't3' }, l.inds.length + ' indicator' + (l.inds.length === 1 ? '' : 's'))),
      h('button', { type: 'button', class: 'x', 'aria-label': 'Delete layout ' + l.name, onclick: () => { const ls = list.slice(); ls.splice(i, 1); T.savePrefs({ layouts: ls }); renderLayouts(); } }, '×'))) : h('div', { class: 'mi t3' }, 'None yet. Set up your indicators, then save them here.'),
    h('div', { class: 'mi-sep' }),
    S.user ? h('form', { class: 'mi-form', onsubmit: e => {
      e.preventDefault(); const n = name.value.trim(); if (!n) { name.focus(); return; }
      const ls = list.filter(l => l.name !== n); ls.unshift({ name: n, inds: inds.map(x => ({ ...x })), ctype: S.ctype, cmp: cmp.map(c => c.sym) });
      T.savePrefs({ layouts: ls.slice(0, 12) }); toast(`Saved the “${n}” layout.`); renderLayouts();
    } }, name, h('button', { type: 'submit', class: 'btn btn-gold btn-sm' }, 'Save')) : null,
    h('button', { type: 'button', class: 'mi', onclick: () => { inds = []; cmp = []; saveInds(); saveCmp(); draw(); T.renderToolbar(); m.hidden = true; } }, 'Clear all indicators'));
}
function applyLayout(l) {
  inds = l.inds.filter(validInd).map(x => ({ ...x, id: newId() }));
  if (Array.isArray(l.cmp)) { const cols = ['#7C9DE0', '#C084FC', '#38BDF8']; cmp = l.cmp.filter(s => T.SYM_RE.test(s) && s !== S.sym).slice(0, 3).map((sym, i) => ({ sym, color: cols[i] })); saveCmp(); }
  saveInds(); if (l.ctype && l.ctype !== S.ctype) T.setCtype(l.ctype); else draw();
  T.renderToolbar(); toast(`Applied the “${l.name}” layout.`);
}
function toolbar() {
  buildTools();
  const n = inds.length; const ib = $('#ind-btn'); if (ib) ib.textContent = n ? `Indicators · ${n}` : 'Indicators';
  const db = $('#draw-btn'); if (db) { db.textContent = D.tool ? TOOLS[D.tool].name : D.list.length ? `Draw · ${D.list.length}` : 'Draw'; db.setAttribute('aria-pressed', String(!!D.tool)); }
  $$('#draw-menu [data-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tool === D.tool)));
  $$('#draw-menu .mi-colors .sw').forEach(b => b.classList.toggle('on', b.style.background && sameColor(b.style.background, D.color)));
  const dc = $('#draw-clear'); if (dc) dc.hidden = !D.list.length;
  const cb = $('#cmp-btn'); if (cb) { cb.textContent = cmp.length ? `Compare · ${cmp.length}` : 'Compare'; cb.setAttribute('aria-pressed', String(!!cmp.length)); }
  const eb = $('#ev-btn'); if (eb) { eb.setAttribute('aria-pressed', String(marksOn)); eb.hidden = T.kindOf(S.sym) !== 'stock'; }
}
const sameColor = (css, hex) => { const m = css.match(/\d+/g); if (!m) return false; return '#' + m.slice(0, 3).map(v => (+v).toString(16).padStart(2, '0')).join('').toUpperCase() === hex.toUpperCase(); };

/* ---------- Indicator settings dialog ---------- */
function openIndicators(focusId) {
  const dlg = $('#ind-dlg');
  renderIndDlg(focusId);
  if (!dlg.open) dlg.showModal();
}
function renderIndDlg(focusId) {
  const body = $('#ind-body');
  const addRow = k => { const t = TYPES[k]; return h('div', { class: 'ind-add' },
    h('div', null, h('b', null, t.name), t.intraday ? h('span', { class: 'tag' }, '1D/5D') : null, h('div', { class: 't3' }, t.about)),
    h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { const x = makeInd(k); inds.push(x); saveInds(); draw(); T.renderToolbar(); renderIndDlg(x.id); } }, 'Add')); };
  const num = (x, prm) => h('label', { class: 'field' }, h('span', null, prm.label), h('input', { type: 'number', value: x.p[prm.k], min: prm.min, max: prm.max, step: prm.step, inputmode: 'decimal',
    onchange: e => { let v = Number(e.target.value); if (!Number.isFinite(v)) v = prm.def; v = Math.max(prm.min, Math.min(prm.max, v)); if (prm.step >= 1) v = Math.round(v); x.p[prm.k] = v; e.target.value = v; saveInds(); draw(); renderLabels(); } }));
  const card = x => {
    const t = TYPES[x.type];
    return h('div', { class: 'ind-card' + (x.id === focusId ? ' focus' : ''), id: 'ic-' + x.id },
      h('div', { class: 'ind-card-h' },
        h('i', { class: 'lg-dot', style: `background:${x.color}` }), h('b', { class: 'ic-name' }, indLabel(x)), h('span', { class: 't3' }, t.pane ? 'below the chart' : 'on the chart'),
        h('span', { class: 'actions' },
          h('label', { class: 'mini-switch', title: 'Show on the chart' }, h('input', { type: 'checkbox', checked: x.on, onchange: e => { x.on = e.target.checked; saveInds(); draw(); } }), 'Visible'),
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { const c = { ...x, p: { ...x.p }, id: newId() }; c.color = PALETTE.find(p => !inds.some(y => y.color === p)) || c.color; inds.splice(inds.indexOf(x) + 1, 0, c); saveInds(); draw(); T.renderToolbar(); renderIndDlg(c.id); } }, 'Duplicate'),
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { inds = inds.filter(y => y.id !== x.id); saveInds(); draw(); T.renderToolbar(); renderIndDlg(); } }, 'Remove'))),
      h('div', { class: 'ind-fields' },
        ...t.params.map(prm => num(x, prm)),
        h('label', { class: 'field' }, h('span', null, t.colors === 2 ? 'Main color' : 'Color'), h('input', { type: 'color', value: x.color, oninput: e => { x.color = e.target.value.toUpperCase(); saveInds(false); draw(); }, onchange: () => { saveInds(); renderIndDlg(x.id); } })),
        t.colors === 2 ? h('label', { class: 'field' }, h('span', null, x.type === 'macd' ? 'Signal color' : '%D color'), h('input', { type: 'color', value: x.color2, oninput: e => { x.color2 = e.target.value.toUpperCase(); saveInds(false); draw(); }, onchange: () => saveInds() })) : null,
        h('label', { class: 'field' }, h('span', null, 'Line width'), h('select', { onchange: e => { x.width = +e.target.value; saveInds(); draw(); } }, [1, 1.5, 2, 3, 4].map(w => h('option', { value: w, selected: x.width === w }, w + ' px')))),
        h('label', { class: 'field ic-label' }, h('span', null, 'Label'), h('input', { value: x.label, maxlength: 24, placeholder: t.label(x.p), oninput: e => { x.label = e.target.value; saveInds(false); legend(); renderLabels(); }, onchange: () => saveInds() })),
        t.vol ? null : h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: x.last, onchange: e => { x.last = e.target.checked; saveInds(); draw(); } }), 'Show the latest value on the price scale')));
  };
  const renderLabels = () => inds.forEach(x => { const el = $('#ic-' + x.id + ' .ic-name'); if (el) el.textContent = indLabel(x); });
  fillEl(body, h('div', { class: 'ind-dlg' },
    h('div', { class: 'ind-col' },
      h('div', { class: 'sec-h' }, h('h2', null, 'On your chart'), h('span', { class: 't3' }, inds.length ? `${inds.length} indicator${inds.length === 1 ? '' : 's'}` : '')),
      inds.length ? h('div', { class: 'ind-cards' }, inds.map(card)) : h('div', { class: 'empty-row' }, 'No indicators yet. Add one from the list. You can add the same one more than once, for example a 50-day and a 200-day moving average.')),
    h('div', { class: 'ind-col ind-lib' },
      h('div', { class: 'sec-h' }, h('h2', null, 'On the price chart')), ...ORDER.overlay.map(addRow),
      h('div', { class: 'sec-h' }, h('h2', null, 'Below the chart')), ...ORDER.pane.map(addRow))));
  if (focusId) requestAnimationFrame(() => $('#ic-' + focusId)?.scrollIntoView({ block: 'nearest' }));
}

/* ---------- Live prices streamed from the exchange (Supabase Realtime) ---------- */
let streamCh = null, lastTick = 0, tickRender = 0;
function startStream() {
  if (streamCh || !sb || !S.user) return;
  streamCh = sb.channel('ticks').on('broadcast', { event: 't' }, ({ payload }) => {
    const ticks = payload?.ticks; if (!Array.isArray(ticks)) return;
    lastTick = Date.now();
    let mine = false;
    for (const t of ticks) {
      const q = S.quotes.get(t.s); if (!q || !(+t.p > 0)) continue;
      if (q.time && t.t && Date.parse(t.t) < Date.parse(q.time)) continue;
      if (q.price !== +t.p) S.flash.set(t.s, +t.p > q.price ? 'up' : 'down');
      q.price = +t.p; q.time = t.t || new Date().toISOString();
      if (q.high != null && q.price > q.high) q.high = q.price;
      if (q.low != null && q.price < q.low) q.low = q.price;
      if (t.s === S.sym) mine = true;
    }
    if (mine && S.view === 'trade') T.liveCandle(false);
    if (!tickRender) tickRender = setTimeout(() => { tickRender = 0; T.render(); }, 300);
  }).subscribe();
}
function stopStream() { if (streamCh) { sb.removeChannel(streamCh); streamCh = null; } }
T.streaming = () => Date.now() - lastTick < 15000;
EXT.onRender.push(view => {
  const el = $('#s-asof'); if (!el || view !== 'trade') return;
  el.classList.toggle('streaming', T.streaming() && T.kindOf(S.sym) === 'stock');
  el.title = T.streaming() ? 'Prices are streaming live from IEX' : '';
});

/* ---------- Hooks called by app.js ---------- */
EXT.chart = {
  init(chart) {
    bindLayer(); buildTools();
    chart.timeScale().subscribeVisibleLogicalRangeChange(r => { if (r) for (const p of panes.values()) p.chart.timeScale().setVisibleLogicalRange(r); paintSoon(); if (cmp.length && hoverIdx == null) legend(); });
    chart.timeScale().subscribeSizeChange(paintSoon);
    loadEvents(S.sym); loadDrawings(S.sym);
  },
  draw,
  live,
  crosshair(p) {
    const idx = p?.logical != null && p.time != null ? Math.round(p.logical) : null;
    legendAt(idx);
    syncing = true;
    for (const [id, pn] of panes) {
      try {
        const l = pn.lines?.findIndex(x => !x.hist); const v = idx != null ? pn.lines?.[l]?.data[idx] : null;
        if (idx != null && v != null && p.time != null) pn.chart.setCrosshairPosition(v, p.time, pn.series[l]); else pn.chart.clearCrosshairPosition();
      } catch {}
    }
    syncing = false;
    if (D.sel >= 0 || D.list.length) paintSoon();
  },
  toolbar,
  symbol(sym) {
    if (D.tool) setTool(null);
    cmp = cmp.filter(c => c.sym !== sym);
    loadEvents(sym); loadDrawings(sym);
  },
  marks() { paintSoon(); },
  cancel() { if (D.tool) setTool(null); D.sel = -1; $$('.pop-menu').forEach(x => x.hidden = true); },
  escape() { if (D.tool) setTool(null); else if (D.sel >= 0) { D.sel = -1; paint(); } },
  openIndicators, openCompare,
  openDraw() { if (S.view === 'trade') toggleMenu('draw-menu'); },
};
EXT.onTheme.push(() => { clearPanes(); if (T.chart && S.bars) draw(); });
EXT.onUser.push(user => {
  if (!user) { stopStream(); return; }
  const remote = T.prefs?.().inds;
  if (Array.isArray(remote)) { inds = remote.filter(validInd); saveInds(false); if (T.chart) draw(); }
  else if (inds.length) saveInds();
  startStream();
  if (T.chart) loadDrawings(S.sym);
  T.renderToolbar();
});
})();
