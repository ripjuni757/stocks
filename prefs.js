/* Tradepit: theme, first-run walkthrough, keyboard shortcuts, Appearance and Shortcuts settings,
   phone/desktop push notifications and the installable app. Loads after app.js and uses window.TP. */
(() => {
'use strict';
const T = window.TP; if (!T) return;
const { S, EXT, h, $, $$, sb, store, toast, render, go } = T;

/* ---------- Saved preferences (on the account, so they follow you between devices) ---------- */
let saveTimer = 0, pending = {};
function savePrefs(patch) {
  if (!S.profile) return;
  S.profile.prefs = { ...(S.profile.prefs || {}), ...patch };
  pending = { ...pending, ...patch };
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    pending = {};
    const { error } = await sb.from('mc_profiles').update({ prefs: S.profile.prefs }).eq('id', S.user.id);
    if (error) console.warn('Couldn’t save preferences', error.message);
  }, 600);
}
const prefs = () => S.profile?.prefs || {};
T.savePrefs = savePrefs; T.prefs = prefs;

/* ---------- Theme ---------- */
const THEMES = { dark: 'Dark', light: 'Light', system: 'Match my device' };
const media = matchMedia('(prefers-color-scheme: light)');
const themeChoice = () => THEMES[store.get('tp.theme')] ? store.get('tp.theme') : 'dark';
const resolved = t => t === 'system' ? (media.matches ? 'light' : 'dark') : t;
function applyTheme(choice, save = true) {
  if (!THEMES[choice]) choice = 'dark';
  store.set('tp.theme', choice);
  const t = resolved(choice), was = document.documentElement.dataset.theme;
  document.documentElement.dataset.theme = t;
  const meta = document.querySelector('meta[name=theme-color]'); if (meta) meta.content = t === 'light' ? '#FFFFFF' : '#0B111C';
  if (was !== t) T.applyChartTheme();
  if (save && S.user) savePrefs({ theme: choice });
  render();
}
media.addEventListener?.('change', () => { if (themeChoice() === 'system') applyTheme('system', false); });
function toggleTheme() {
  const next = resolved(themeChoice()) === 'dark' ? 'light' : 'dark';
  applyTheme(next); toast(next === 'light' ? 'Light theme on. Press T to switch back.' : 'Dark theme on. Press T to switch back.');
}
T.applyTheme = applyTheme; T.toggleTheme = toggleTheme;

function themePicker(onPick) {
  const cur = themeChoice();
  const card = (id, label, sub) => h('button', { type: 'button', class: 'theme-card', 'aria-pressed': String(cur === id), onclick: () => { applyTheme(id); onPick?.(id); } },
    h('span', { class: 'theme-prev ' + id, 'aria-hidden': 'true' },
      h('span', { class: 'tp-bar' }), h('span', { class: 'tp-candles' }, ...[14, 22, 18, 30, 24, 34].map((v, i) => h('i', { class: i % 3 === 1 ? 'dn' : '', style: `height:${v}px` })))),
    h('b', null, label), h('span', { class: 't3' }, sub));
  return h('div', { class: 'theme-cards' },
    card('dark', 'Dark', 'Navy with gold, easy on the eyes'),
    card('light', 'Light', 'Bright silver, good in daylight'),
    card('system', 'Match my device', 'Follows your phone or computer setting'));
}

/* ---------- Keyboard shortcuts ---------- */
const SHORTCUTS = [
  ['Anywhere', [
    [['/'], 'Search for a stock, ETF or crypto'],
    [['?'], 'Show this list of shortcuts'],
    [['T'], 'Switch between light and dark theme'],
    [['G', 'M'], 'Go to Markets'], [['G', 'T'], 'Go to Trade'], [['G', 'P'], 'Go to Portfolio'], [['G', 'L'], 'Go to Leaderboard'],
    [['G', 'R'], 'Go to Research'], [['G', 'C'], 'Go to Contests'], [['G', 'E'], 'Go to Learn'], [['G', 'S'], 'Go to Settings'],
    [['N'], 'Open notifications'],
    [['Esc'], 'Close a menu or dialog, or stop drawing'],
  ]],
  ['On the Trade page', [
    [['B'], 'Buy the current symbol'], [['S'], 'Sell the current symbol'],
    [['1'], '1-day chart'], [['2'], '5-day chart'], [['3'], '1-month chart'], [['4'], '3-month chart'], [['5'], '1-year chart'], [['6'], '5-year chart'],
    [['['], 'Shorter chart range'], [[']'], 'Longer chart range'],
    [['C'], 'Switch between candles and line'],
    [['I'], 'Add or edit indicators'],
    [['D'], 'Drawing tools'],
    [['X'], 'Compare with another symbol'],
    [['W'], 'Add to or remove from your watchlist'],
    [['A'], 'Set a price alert'],
    [['O'], 'Options chain for this stock'],
  ]],
];
const kbd = keys => h('span', { class: 'keys' }, keys.flatMap((k, i) => [i ? h('span', { class: 't3' }, ' then ') : null, h('kbd', null, k)]));
function shortcutTable() {
  return h('div', { class: 'sc-wrap' }, SHORTCUTS.map(([grp, list]) => h('div', { class: 'sc-grp' }, h('h3', null, grp),
    h('dl', { class: 'sc-list' }, list.map(([k, d]) => h('div', null, h('dt', null, kbd(k)), h('dd', null, d)))))));
}
const shortcutsOn = () => store.get('tp.keys') !== 'off';
function openShortcuts() {
  const dlg = $('#keys-dlg');
  T.fillEl($('#keys-body'), shortcutsOn() ? null : h('p', { class: 'warn' }, 'Shortcuts are turned off. Turn them on in Settings → Shortcuts.'), shortcutTable());
  if (!dlg.open) dlg.showModal();
}
const RANGES = ['1D', '5D', '1M', '3M', '1Y', '5Y'];
let gWait = 0;
function onKey(e) {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
  const el = e.target, typing = el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  if (e.key === 'Escape') {
    T.EXT.chart?.escape?.();
    $$('.dd-menu, .pop-menu').forEach(m => m.hidden = true);
    $('#notif').hidden = true;
    if (typing && el.id === 'search') el.blur();
    return;
  }
  if (typing || !S.user || !shortcutsOn() || $('#login') && !$('#login').hidden) return;
  if (document.querySelector('dialog[open]') && e.key !== '?') return;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const now = Date.now();
  if (gWait && now - gWait < 1500) {
    gWait = 0;
    const v = { m: 'markets', t: 'trade', p: 'portfolio', l: 'leaderboard', r: 'research', c: 'contests', e: 'learn', s: 'settings' }[k];
    if (v) { e.preventDefault(); go(v); }
    return;
  }
  const trade = S.view === 'trade';
  const act = {
    '/': () => { const i = $('#search'); i.focus(); i.select(); },
    '?': openShortcuts,
    g: () => { gWait = now; },
    t: toggleTheme,
    n: () => $('#bell').click(),
    b: () => { if (!trade) go('trade'); T.S.side = T.S.positions.find(x => x.symbol === S.sym && +x.qty < 0) ? 'cover' : 'buy'; T.renderTicket(); setTimeout(() => $('#qty').focus(), 50); },
    s: () => { if (!trade) go('trade'); T.S.side = 'sell'; T.renderTicket(); setTimeout(() => $('#qty').focus(), 50); },
  }[k] || (trade && {
    '[': () => T.setRange(RANGES[Math.max(0, RANGES.indexOf(S.range) - 1)]),
    ']': () => T.setRange(RANGES[Math.min(RANGES.length - 1, RANGES.indexOf(S.range) + 1)]),
    c: () => T.setCtype(S.ctype === 'line' ? 'candles' : 'line'),
    i: () => T.EXT.chart?.openIndicators?.(),
    d: () => T.EXT.chart?.openDraw?.(),
    x: () => T.EXT.chart?.openCompare?.(),
    w: () => $('#s-star').click(),
    a: () => T.openAlerts(),
    o: () => { T.setDock('options'); $('#dock').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); },
  }[k]) || (trade && /^[1-6]$/.test(k) && (() => T.setRange(RANGES[+k - 1])));
  if (act) { e.preventDefault(); act(); }
}
document.addEventListener('keydown', onKey);

/* ---------- First-run walkthrough ---------- */
let step = 0;
const STEPS = [
  { t: 'Welcome to Tradepit', b: () => [
    h('p', null, 'Trade real US stocks, ETFs, options and crypto with practice money, using live prices. Compete in contests with your class, club or friends.'),
    h('ul', { class: 'tour-list' },
      h('li', null, h('b', null, 'Markets'), ' · what the market is doing today, earnings and news'),
      h('li', null, h('b', null, 'Trade'), ' · charts with indicators and drawing tools, plus the order ticket'),
      h('li', null, h('b', null, 'Portfolio'), ' · your positions, performance, stats and trade journal'),
      h('li', null, h('b', null, 'Research'), ' · stock screener, sector heatmap and side-by-side compare'),
      h('li', null, h('b', null, 'Contests'), ' · join with a code or host your own'),
      h('li', null, h('b', null, 'Learn'), ' · short lessons with quizzes that earn badges'))] },
  { t: 'Choose your look', b: () => [h('p', null, 'Pick a theme. You can change it any time in Settings → Appearance, or by pressing T.'), themePicker(() => renderTour())] },
  { t: 'Charts your way', b: () => [
    h('ul', { class: 'tour-list' },
      h('li', null, h('b', null, 'Indicators'), ' · moving averages, Bollinger Bands, VWAP, RSI, MACD, Stochastic, ATR, OBV and more. Add the same one twice with different settings, and pick each one’s color, width and label.'),
      h('li', null, h('b', null, 'Drawing tools'), ' · trend lines, horizontal lines, Fibonacci levels, boxes and text notes. They’re saved to your account.'),
      h('li', null, h('b', null, 'Compare'), ' · overlay SPY or any other symbol to see who’s winning.'),
      h('li', null, h('b', null, 'Layouts'), ' · save your favorite set of indicators and apply it to any chart.'),
      h('li', null, h('b', null, 'Markers'), ' · E, D and S flags show earnings, dividends and splits.'))] },
  { t: 'Keyboard shortcuts', b: () => [h('p', null, 'Move around without the mouse. Press ? any time to see this list again.'), shortcutTable()] },
  { t: 'You’re ready', b: () => [
    h('p', null, 'Join a contest to get your practice balance, then search for any stock to place your first trade. New to investing? Start with the first lesson.'),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn btn-gold', onclick: () => { endTour(); go('contests'); } }, 'Find a contest'),
      h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => { endTour(); go('learn'); } }, 'Start learning'),
      h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => { endTour(); go('trade'); } }, 'Go to the chart'))] },
];
function renderTour() {
  const s = STEPS[step];
  T.fillEl($('#tour-body'),
    h('div', { class: 'tour-dots', 'aria-hidden': 'true' }, STEPS.map((_, i) => h('i', { class: i === step ? 'on' : i < step ? 'done' : '' }))),
    h('h2', { id: 'tour-title' }, s.t), h('div', { class: 'tour-main' }, s.b()),
    h('div', { class: 'tour-foot' },
      h('button', { type: 'button', class: 'link-btn', onclick: endTour }, step === STEPS.length - 1 ? '' : 'Skip the tour'),
      h('span', { class: 't3' }, `${step + 1} of ${STEPS.length}`),
      h('div', { class: 'actions' },
        step ? h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => { step--; renderTour(); } }, 'Back') : null,
        step < STEPS.length - 1 ? h('button', { type: 'button', class: 'btn btn-gold', onclick: () => { step++; renderTour(); } }, step ? 'Next' : 'Show me around') : h('button', { type: 'button', class: 'btn btn-gold', onclick: endTour }, 'Done'))));
}
function startTour() { step = 0; renderTour(); const d = $('#tour-dlg'); if (!d.open) d.showModal(); }
function endTour() { $('#tour-dlg').close(); }
$('#tour-dlg').addEventListener('close', () => { store.set('tp.tour', '1'); if (S.user && !prefs().tour_done) savePrefs({ tour_done: true }); });
T.startTour = startTour;

EXT.onUser.push(user => {
  if (!user) return;
  const p = prefs();
  if (p.theme && THEMES[p.theme] && p.theme !== themeChoice()) applyTheme(p.theme, false);
  else if (!p.theme && store.get('tp.theme')) savePrefs({ theme: themeChoice() });
  if (!p.tour_done && store.get('tp.tour') !== '1') setTimeout(startTour, 400);
  else if (!p.tour_done) savePrefs({ tour_done: true });
  syncPush();
});

/* ---------- Installable app and push notifications ---------- */
let installEvt = null, swReg = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (S.view === 'settings') render(); });
window.addEventListener('appinstalled', () => { installEvt = null; toast('Tradepit is installed. Open it from your home screen or apps.'); });
if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') {
  navigator.serviceWorker?.register('sw.js').then(r => { swReg = r; if (S.view === 'settings') render(); }).catch(() => {});
  navigator.serviceWorker?.addEventListener('message', e => { if (e.data?.type === 'open' && e.data.symbol) T.selectSymbol(e.data.symbol); });
}
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent);
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const VAPID = window.MC_CONFIG?.vapidPublicKey || 'BGw_6HhrhTFKgvYHPZe418gJwpPmnCsxeTJlEdWj2nLGAaDDPGUcOehVYNdWnK4K4v7szmJRVxs4zap07U3nSKE';
const b64u = s => { const p = '='.repeat((4 - s.length % 4) % 4); const b = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, c => c.charCodeAt(0)); };
const u8b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
let pushState = 'unknown';
async function currentSub() { if (!pushSupported()) return null; const r = swReg || await navigator.serviceWorker.getRegistration(); return r ? r.pushManager.getSubscription() : null; }
async function syncPush() {
  if (!pushSupported()) { pushState = 'unsupported'; return; }
  const sub = await currentSub().catch(() => null);
  pushState = sub && Notification.permission === 'granted' ? 'on' : Notification.permission === 'denied' ? 'blocked' : 'off';
  if (sub && S.user) await saveSub(sub);
}
async function saveSub(sub) {
  const j = sub.toJSON();
  const { error } = await sb.from('mc_push_subs').upsert({ user_id: S.user.id, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }, { onConflict: 'endpoint' });
  return error;
}
async function enablePush() {
  if (!pushSupported()) { toast(isIOS && !standalone() ? 'On iPhone and iPad, add Tradepit to your Home Screen first (Share → Add to Home Screen), then turn this on from the installed app.' : 'This browser doesn’t support push notifications.'); return; }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { pushState = perm === 'denied' ? 'blocked' : 'off'; toast(perm === 'denied' ? 'Notifications are blocked for this site. Allow them in your browser’s site settings.' : 'Notifications weren’t turned on.'); render(); return; }
  try {
    const reg = swReg || await navigator.serviceWorker.register('sw.js'); swReg = reg;
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(VAPID) });
    const error = await saveSub(sub);
    if (error) { toast('Couldn’t save this device: ' + error.message); return; }
    pushState = 'on'; toast('Push notifications are on for this device.');
  } catch (e) { toast('Couldn’t turn on notifications: ' + (e.message || e)); }
  render();
}
async function disablePush() {
  const sub = await currentSub().catch(() => null);
  if (sub) { await sb.from('mc_push_subs').delete().eq('endpoint', sub.endpoint); await sub.unsubscribe().catch(() => {}); }
  pushState = 'off'; toast('Push notifications are off for this device.'); render();
}
EXT.setTabs._notifications = box => {
  if (!box) return;
  const on = pushState === 'on';
  const note = pushState === 'unsupported' ? (isIOS && !standalone() ? 'On iPhone and iPad: tap Share, then Add to Home Screen, and turn this on from the installed app.' : 'This browser doesn’t support push notifications.')
    : pushState === 'blocked' ? 'Notifications are blocked for this site. Allow them in your browser’s site settings, then try again.'
    : 'Fills, price alerts, earnings, dividends and results pop up on this device, even when Tradepit is closed.';
  T.fillEl(box, h('label', { class: 'set-row switch-row' }, h('span', null, h('b', null, 'Push notifications on this device'), h('span', { class: 't2 block' }, note)),
    h('input', { type: 'checkbox', class: 'switch', checked: on, disabled: pushState === 'unsupported' && !isIOS, onchange: e => (e.target.checked ? enablePush() : disablePush()) })));
};

/* ---------- Settings: Appearance and Shortcuts ---------- */
EXT.setTabs.appearance = box => {
  const ch = store.get('tp.ctype') === 'line' ? 'line' : 'candles';
  const installRow = standalone() ? h('div', { class: 'set-row' }, h('span', { class: 't2' }, 'Tradepit app'), h('b', null, 'Installed'))
    : installEvt ? h('div', { class: 'set-row' }, h('span', null, h('b', null, 'Install Tradepit'), h('span', { class: 't2 block' }, 'Opens in its own window, like an app, with an icon on your home screen or dock.')),
      h('button', { type: 'button', class: 'btn btn-gold btn-sm', onclick: async () => { installEvt.prompt(); await installEvt.userChoice.catch(() => {}); installEvt = null; render(); } }, 'Install'))
    : h('div', { class: 'set-row' }, h('span', null, h('b', null, 'Install Tradepit'), h('span', { class: 't2 block' }, isIOS ? 'On iPhone or iPad: tap the Share button in Safari, then Add to Home Screen.' : 'In Chrome or Edge, use the install icon in the address bar, or the browser menu → Install Tradepit.')));
  T.fillEl(box,
    h('section', { class: 'card' }, h('div', { class: 'sec-h' }, h('h2', null, 'Theme'), h('span', { class: 't3' }, 'Shortcut: T')), h('div', { class: 'pad' }, themePicker())),
    h('section', { class: 'card' }, h('div', { class: 'sec-h' }, h('h2', null, 'Charts')), h('div', { class: 'pad set-rows' },
      h('div', { class: 'set-row' }, h('span', { class: 't2' }, 'Default chart style'), h('div', { class: 'seg' },
        ['candles', 'line'].map(t => h('button', { type: 'button', 'aria-pressed': String(ch === t), onclick: () => { T.setCtype(t); render(); } }, t === 'candles' ? 'Candles' : 'Line')))),
      h('div', { class: 'set-row' }, h('span', null, h('b', null, 'Indicators, drawings and layouts'), h('span', { class: 't2 block' }, 'Edit them from the toolbar above any chart. Saved layouts follow your account.')), h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => go('trade') }, 'Open chart')))),
    h('section', { class: 'card' }, h('div', { class: 'sec-h' }, h('h2', null, 'App')), h('div', { class: 'pad set-rows' }, installRow,
      h('div', { class: 'set-row' }, h('span', null, h('b', null, 'Walkthrough'), h('span', { class: 't2 block' }, 'The quick tour you saw when you joined.')), h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: startTour }, 'Show it again')))));
};
EXT.setTabs.shortcuts = box => {
  T.fillEl(box, h('section', { class: 'card' },
    h('div', { class: 'sec-h' }, h('h2', null, 'Keyboard shortcuts'), h('span', { class: 't3' }, 'Press ? anywhere to see these')),
    h('div', { class: 'pad set-rows' }, h('label', { class: 'set-row switch-row' }, h('span', null, h('b', null, 'Use keyboard shortcuts'), h('span', { class: 't2 block' }, 'Single-key shortcuts never fire while you’re typing in a box.')),
      h('input', { type: 'checkbox', class: 'switch', checked: shortcutsOn(), onchange: e => { store.set('tp.keys', e.target.checked ? 'on' : 'off'); render(); } }))),
    h('div', { class: 'pad' }, shortcutTable())));
};

/* ---------- Header buttons ---------- */
const themeBtn = $('#theme-btn');
if (themeBtn) themeBtn.addEventListener('click', toggleTheme);
$('#keys-btn')?.addEventListener('click', openShortcuts);
EXT.onRender.push(() => { if (themeBtn) { const t = resolved(themeChoice()); themeBtn.title = t === 'dark' ? 'Switch to light theme (T)' : 'Switch to dark theme (T)'; themeBtn.dataset.mode = t; } });
applyTheme(themeChoice(), false);
})();
