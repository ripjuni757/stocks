/* Tradepit competitions: weekly challenge, badges, teams, assignments, live contest chat and the host (teacher) dashboard
   with CSV export. Renders under the leaderboard. Loads after app.js and uses window.TP. */
(() => {
'use strict';
const T = window.TP; if (!T) return;
const { S, EXT, h, $, sb, toast, usd, fillEl } = T;
const pct = v => v == null || !Number.isFinite(v) ? '–' : (v >= 0 ? '+' : '') + (v * 100).toFixed(2) + '%';
const tone = v => v == null ? '' : v > 0 ? 'up' : v < 0 ? 'down' : 'flat';
const isHost = c => S.user && c.host_id === S.user.id;
const isMember = c => S.mine.has(c.id);

/* ---------- Badges ---------- */
const BADGES = [
  ['first_trade', 'First trade', 'Make your first trade.'], ['ten_trades', '10 trades', 'Make 10 trades.'], ['fifty_trades', '50 trades', 'Make 50 trades.'],
  ['journal', 'Journal keeper', 'Write a note explaining a trade.'], ['patient', 'Patient buyer', 'Have a limit order fill at your price.'], ['safety_net', 'Safety net', 'Have a stop order protect a position.'],
  ['first_dividend', 'Dividend collector', 'Get paid a dividend.'], ['first_short', 'Short seller', 'Sell a stock short.'], ['first_option', 'Options trader', 'Trade an option.'], ['first_crypto', 'Crypto curious', 'Trade crypto.'],
  ['first_lesson', 'Student', 'Pass a lesson quiz.'], ['scholar', 'Scholar', 'Pass all eight lesson quizzes.'],
  ['in_the_green', 'In the green', 'Finish a contest with a profit.'], ['podium', 'Podium finish', 'Finish a contest in the top 3.'], ['champion', 'Champion', 'Win a contest.'],
];
let myBadges = null;
async function loadBadges() {
  if (!S.user) { myBadges = []; return; }
  const { data } = await sb.from('mc_badges').select('*').eq('user_id', S.user.id).order('earned_at', { ascending: false });
  myBadges = data || []; dirty.badges = true; T.render();
}
EXT.onUser.push(u => { myBadges = null; cache.clear(); if (u) loadBadges(); });
const medal = (on, txt) => h('span', { class: 'medal' + (on ? ' on' : '') }, txt);
const initials = t => t.split(/\s+/).map(w => /\d/.test(w) ? w : w[0]).join('').slice(0, 3).toUpperCase();

/* ---------- Weekly challenge ---------- */
function isoWeek(d = new Date(T.etToday() + 'T12:00:00Z')) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day); const y = t.getUTCFullYear();
  return { y, w: Math.ceil(((t - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7) };
}
const CHALLENGES = ['Beat the S&P 500 this week', 'Own stocks in 5 sectors', 'Make 5 trades this week', 'Write 3 journal notes'];
function mondayET() { const d = new Date(T.etToday() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); }
function challengeProgress(c) {
  const { y, w } = isoWeek(); const kind = w % 4; const mon = mondayET();
  const since = Date.parse(mon + 'T00:00:00-05:00');
  const badgeId = `weekly-${y}-${String(w).padStart(2, '0')}`;
  const done = (myBadges || []).some(b => b.badge === badgeId);
  const p = T.myPortfolio(); let prog = null, text = '';
  if (p) {
    if (kind === 0) {
      const s = T.summary(p, S.positions);
      const before = S.snaps.filter(x => x.day < mon).pop(); const base = before ? +before.equity : +p.starting_cash;
      const mine = base ? s.equity / base - 1 : null;
      const spy = S.spyDaily?.length ? (() => { const prior = S.spyDaily.filter(b => T.etDay(b.t) < mon).pop(); const now = T.qv('SPY')?.price; return prior && now ? now / prior.c - 1 : null; })() : null;
      text = `You ${pct(mine)} · S&P 500 ${pct(spy)}`; prog = mine != null && spy != null ? (mine > spy ? 1 : 0.5) : 0;
    } else if (kind === 1) {
      const n = sectorsHeld(S.positions.filter(x => +x.qty > 0).map(x => x.symbol));
      text = n == null ? 'Counting…' : `${n} of 5 sectors`; prog = (n || 0) / 5;
    } else if (kind === 2) {
      const n = S.trades.filter(t => Date.parse(t.created_at) >= since).length; text = `${Math.min(n, 5)} of 5 trades`; prog = n / 5;
    } else {
      const n = S.trades.filter(t => Date.parse(t.created_at) >= since && t.note).length; text = `${Math.min(n, 3)} of 3 notes`; prog = n / 3;
    }
  }
  return { title: CHALLENGES[kind], done, prog: Math.min(1, prog || 0), text, week: w };
}
const sectorMap = new Map(); let sectorAsk = '';
function sectorsHeld(syms) {
  syms = syms.filter(s => T.kindOf(s) === 'stock');
  const need = syms.filter(s => !sectorMap.has(s));
  if (need.length && need.join() !== sectorAsk) {
    sectorAsk = need.join();
    sb.from('mc_universe').select('symbol,sector').in('symbol', need).then(({ data }) => { need.forEach(s => sectorMap.set(s, null)); (data || []).forEach(r => sectorMap.set(r.symbol, r.sector)); dirty.top = true; dirty.host = true; dirty.assign = true; T.render(); });
    return null;
  }
  return new Set(syms.map(s => sectorMap.get(s)).filter(Boolean)).size;
}

/* ---------- Per-contest data: teams, assignments, chat, host data ---------- */
const cache = new Map();
const dirty = { top: true, teams: true, assign: true, chat: true, host: true, badges: true };
function data(c) {
  let d = cache.get(c.id);
  if (d) return d;
  d = { teams: null, pft: null, assign: null, msgs: null, names: new Map(), host: null };
  cache.set(c.id, d);
  loadTeams(c, d); loadAssign(c, d);
  if (c.chat_enabled !== false && (isMember(c) || isHost(c))) loadChat(c, d);
  if (isHost(c)) loadHost(c, d);
  return d;
}
async function loadTeams(c, d) {
  if (!c.teams_enabled) { d.teams = []; d.pft = new Map(); return; }
  const [t, p] = await Promise.all([sb.from('mc_teams').select('*').eq('contest_id', c.id).order('created_at'), sb.from('mc_portfolios').select('id,user_id,team_id').eq('contest_id', c.id)]);
  d.teams = t.data || []; d.pft = new Map((p.data || []).map(r => [r.id, r.team_id])); dirty.teams = true; T.render();
}
async function loadAssign(c, d) {
  if (!isMember(c) && !isHost(c)) { d.assign = []; return; }
  const { data: rows } = await sb.from('mc_assignments').select('*').eq('contest_id', c.id).order('due_on', { nullsFirst: false }).order('created_at');
  d.assign = rows || []; dirty.assign = true; dirty.host = true; T.render();
}
async function loadHost(c, d) {
  const ids = (S.boardFor === c.id ? S.board : []).map(r => r.portfolio_id);
  if (!ids.length) { d.host = { trades: [], positions: [], ids: '' }; dirty.host = true; return; }
  const [tr, ps] = await Promise.all([
    sb.from('mc_trades').select('portfolio_id,symbol,side,qty,price,fee,note,created_at').in('portfolio_id', ids).order('created_at', { ascending: false }).limit(5000),
    sb.from('mc_positions').select('portfolio_id,symbol,qty,avg_price').in('portfolio_id', ids)]);
  d.host = { trades: tr.data || [], positions: ps.data || [], ids: ids.join() };
  sectorsHeld([...new Set((ps.data || []).filter(x => +x.qty > 0).map(x => x.symbol))]);
  dirty.host = true; T.render();
}

/* ---------- Chat over Supabase Realtime ---------- */
let chatCh = null, chatFor = '';
async function loadChat(c, d) {
  const { data: rows, error } = await sb.from('mc_messages').select('*').eq('contest_id', c.id).order('created_at', { ascending: false }).limit(100);
  d.msgs = error ? [] : (rows || []).reverse(); d.chatErr = error?.message || '';
  await nameFor(d, d.msgs.map(m => m.user_id));
  dirty.chat = true; T.render();
  if (chatFor !== c.id) {
    if (chatCh) sb.removeChannel(chatCh);
    chatFor = c.id;
    chatCh = sb.channel('chat-' + c.id).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'mc_messages', filter: `contest_id=eq.${c.id}` }, async ({ new: m }) => {
      const dd = cache.get(c.id); if (!dd?.msgs || dd.msgs.some(x => x.id === m.id)) return;
      await nameFor(dd, [m.user_id]); dd.msgs.push(m); if (dd.msgs.length > 200) dd.msgs.shift();
      dirty.chat = true; T.render();
    }).subscribe();
  }
}
async function nameFor(d, ids) {
  for (const r of S.board) d.names.set(r.user_id, r.display_name);
  const need = [...new Set(ids)].filter(id => !d.names.has(id));
  if (!need.length) return;
  const { data: rows } = await sb.from('mc_profiles').select('id,display_name').in('id', need);
  for (const r of rows || []) d.names.set(r.id, r.display_name);
}
setInterval(() => { const c = T.activeContest(); if (S.view === 'leaderboard' && c && !document.hidden) { const d = cache.get(c.id); if (d) { if (d.msgs) loadChat(c, d); if (isHost(c)) loadHost(c, d); loadTeams(c, d); } } }, 60000);

/* ---------- Assignment status ---------- */
const KINDS = { free: 'Open task', min_sectors: 'Own stocks in at least N sectors', min_trades: 'Make at least N trades', beat_spy: 'Beat the S&P 500 since the contest started', journal: 'Write at least N journal notes', hold_symbol: 'Hold a specific stock', min_positions: 'Hold at least N different positions' };
function statusFor(a, who) {
  const t = +a.target || 0;
  switch (a.kind) {
    case 'min_sectors': { const n = sectorsHeld(who.positions.filter(x => +x.qty > 0).map(x => x.symbol)); return n == null ? null : { ok: n >= t, text: `${n} of ${t} sectors` }; }
    case 'min_trades': return { ok: who.trades.length >= t, text: `${who.trades.length} of ${t} trades` };
    case 'journal': { const n = who.trades.filter(x => x.note).length; return { ok: n >= t, text: `${n} of ${t} notes` }; }
    case 'min_positions': { const n = who.positions.filter(x => +x.qty !== 0).length; return { ok: n >= t, text: `${n} of ${t} positions` }; }
    case 'hold_symbol': { const own = who.positions.some(x => x.symbol === a.symbol && +x.qty > 0); return { ok: own, text: own ? 'Holding ' + a.symbol : 'Not holding ' + a.symbol }; }
    case 'beat_spy': {
      const c = T.activeContest(); const spy0 = S.spyDaily?.filter(b => T.etDay(b.t) < c.starts_on).pop()?.c; const spy = T.qv('SPY')?.price;
      const sr = spy0 && spy ? spy / spy0 - 1 : null; const mine = who.ret;
      return sr == null || mine == null ? null : { ok: mine > sr, text: `${pct(mine)} vs ${pct(sr)}` };
    }
    default: return null;
  }
}
const meWho = () => ({ positions: S.positions, trades: S.trades, ret: (() => { const p = T.myPortfolio(); if (!p) return null; const s = T.summary(p, S.positions); return s.equity / +p.starting_cash - 1; })() });

/* ---------- Rendering under the standings ---------- */
let shownFor = '';
function ensureSlots() {
  const box = $('#lb-more'); if (!box || box.dataset.built) return box;
  box.dataset.built = '1';
  fillEl(box, h('div', { id: 'cm-top', class: 'cm-top' }), h('div', { id: 'cm-teams' }), h('div', { id: 'cm-assign' }), h('div', { id: 'cm-chat' }), h('div', { id: 'cm-host' }));
  return box;
}
let sigs = {};
function slot(id, sig, build) {
  const el = $('#' + id); if (!el) return;
  if (sigs[id] === sig && !dirty[id.slice(3)]) return;
  sigs[id] = sig; dirty[id.slice(3)] = false;
  const node = build(); fillEl(el, node);
}
EXT.onRender.push(view => {
  if (view !== 'leaderboard') return;
  const box = ensureSlots(); const c = T.activeContest();
  if (!c || !S.user) { box.hidden = true; return; }
  box.hidden = false;
  if (shownFor !== c.id) { shownFor = c.id; sigs = {}; Object.keys(dirty).forEach(k => dirty[k] = true); }
  if (myBadges == null) { myBadges = []; loadBadges(); }
  const d = data(c);
  const st = T.status(c);
  slot('cm-top', [c.id, S.trades.length, S.positions.length, (myBadges || []).length, Math.round((T.qv('SPY')?.price || 0) * 10), st].join('|'), () => topCards(c));
  slot('cm-teams', [c.id, d.teams?.length, JSON.stringify([...(d.pft || [])]), S.board.map(r => Math.round(r.equity)).join()].join('|'), () => teamsCard(c, d));
  slot('cm-assign', [c.id, d.assign?.length, S.trades.length, S.positions.map(p => p.symbol + p.qty).join(), sectorMap.size].join('|'), () => assignCard(c, d));
  renderChat(c, d);
  if (isHost(c)) {
    if (d.host && d.host.ids !== S.board.map(r => r.portfolio_id).join() && S.boardFor === c.id) loadHost(c, d);
    slot('cm-host', [c.id, d.host?.trades.length, d.host?.positions.length, S.board.map(r => Math.round(r.equity)).join(), d.assign?.length, sectorMap.size].join('|'), () => hostDash(c, d));
  } else fillEl($('#cm-host'));
});

function topCards(c) {
  const ch = challengeProgress(c);
  const earned = new Map((myBadges || []).map(b => [b.badge, b]));
  const weekly = (myBadges || []).filter(b => b.badge.startsWith('weekly-')).length;
  const owned = BADGES.filter(([id]) => earned.has(id)).length;
  return h('div', { class: 'cm-grid' },
    h('section', { class: 'card challenge' + (ch.done ? ' done' : '') },
      h('div', { class: 'sec-h' }, h('h2', null, 'Weekly challenge'), h('span', { class: 't3' }, 'Week ' + ch.week)),
      h('div', { class: 'pad' }, h('div', { class: 'ch-title' }, ch.title),
        T.myPortfolio() ? [h('div', { class: 'bar' }, h('i', { style: `width:${(ch.done ? 1 : ch.prog) * 100}%` })), h('div', { class: 't2 small' }, ch.done ? 'Done! You earned this week’s badge.' : ch.text + ' · checked at Friday’s close')] : h('div', { class: 't3 small' }, 'Join a contest to take part.'))),
    h('section', { class: 'card badges' },
      h('div', { class: 'sec-h' }, h('h2', null, 'Your badges'), h('span', { class: 't3' }, `${owned} of ${BADGES.length}` + (weekly ? ` · ${weekly} weekly` : ''))),
      h('div', { class: 'pad badge-row' }, BADGES.map(([id, title, how]) => { const b = earned.get(id); return h('span', { class: 'badge-it' + (b ? ' on' : ''), title: b ? `${title}: ${b.detail || how} (${T.fmtShort(b.earned_at)})` : `${title}: ${how}` }, medal(!!b, initials(title)), h('span', { class: 'b-name' }, title)); }))));
}

function teamsCard(c, d) {
  if (!c.teams_enabled) return null;
  if (!d.teams) return h('section', { class: 'card' }, T.skeleton(3));
  const myPf = T.myPortfolio(); const myTeam = myPf ? d.pft.get(myPf.id) : null;
  const rows = S.boardFor === c.id ? S.board : [];
  const stand = d.teams.map(t => {
    const mem = rows.filter(r => d.pft.get(r.portfolio_id) === t.id);
    const ret = mem.length ? mem.reduce((a, r) => a + (+r.equity / +r.starting_cash - 1), 0) / mem.length : null;
    return { t, mem, ret };
  }).sort((a, b) => (b.ret ?? -9) - (a.ret ?? -9));
  const solo = rows.filter(r => !d.pft.get(r.portfolio_id));
  const act = async (fn, args, ok) => { const { error } = await sb.rpc(fn, args); if (error) { toast(error.message); return; } toast(ok); cache.delete(c.id); dirty.teams = true; T.render(); };
  const name = h('input', { maxlength: 40, placeholder: 'Team name' });
  return h('section', { class: 'card' },
    h('div', { class: 'sec-h' }, h('h2', null, 'Team standings'), h('span', { class: 't3' }, 'Average return of each team’s players')),
    stand.length ? h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' },
      h('thead', null, h('tr', null, h('th', { style: 'width:56px' }, '#'), h('th', null, 'Team'), h('th', { class: 'r' }, 'Players'), h('th', { class: 'r' }, 'Avg. return'), h('th', { class: 'r' }, ''))),
      h('tbody', null, stand.map((x, i) => h('tr', { class: x.t.id === myTeam ? 'mine' : '' },
        h('td', null, h('span', { class: 'rank' + (i < 3 ? ' r' + (i + 1) : '') }, i + 1)),
        h('td', { style: 'white-space:normal' }, h('b', null, x.t.name), x.t.id === myTeam ? h('span', { class: 'tag you' }, 'Your team') : null, h('span', { class: 'co' }, x.mem.map(m => m.display_name).join(', ') || 'No players yet')),
        h('td', { class: 'r num' }, x.mem.length), h('td', { class: 'r num ' + tone(x.ret) }, pct(x.ret)),
        h('td', { class: 'r' }, h('div', { class: 'actions nowrap' },
          myPf && x.t.id !== myTeam && T.status(c) !== 'ended' ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => act('mc_join_team', { p_team: x.t.id }, `You joined ${x.t.name}.`) }, 'Join') : null,
          x.t.id === myTeam ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => act('mc_leave_team', { p_contest: c.id }, `You left ${x.t.name}.`) }, 'Leave') : null,
          isHost(c) || (x.t.created_by === S.user?.id && x.mem.every(m => m.user_id === S.user.id)) ? T.confirmBtn('Delete', 'Confirm', () => act('mc_delete_team', { p_team: x.t.id }, `Deleted ${x.t.name}.`)) : null))))))) : h('div', { class: 'empty-row' }, 'No teams yet. Start one below.'),
    solo.length && stand.length ? h('p', { class: 'pad t3 small' }, 'Not on a team: ' + solo.map(r => r.display_name).join(', ')) : null,
    myPf && T.status(c) !== 'ended' ? h('form', { class: 'pad cmp-form', onsubmit: e => { e.preventDefault(); const n = name.value.trim(); if (!n) { name.focus(); return; } act('mc_create_team', { p_contest: c.id, p_name: n }, `Created ${n}. You’re on it.`); } }, name, h('button', { type: 'submit', class: 'btn btn-gold btn-sm' }, myTeam ? 'Start a new team' : 'Start a team')) : null);
}

function assignCard(c, d) {
  if (!d.assign) return null;
  const host = isHost(c);
  if (!d.assign.length && !host) return null;
  const me = meWho();
  const list = d.assign.map(a => {
    const stt = isMember(c) ? statusFor(a, me) : null;
    const due = a.due_on ? (a.due_on < T.etToday() ? 'was due ' : 'due ') + T.fmtDate(a.due_on) : '';
    return h('div', { class: 'as-row' + (stt?.ok ? ' ok' : '') },
      h('span', { class: 'as-check', 'aria-hidden': 'true' }, stt?.ok ? '✓' : ''),
      h('div', { class: 'as-main' }, h('b', null, a.title), a.details ? h('div', { class: 't2' }, a.details) : null,
        h('div', { class: 't3 small' }, [KINDS[a.kind] ? KINDS[a.kind].replace('N', a.target ?? 'N') .replace('a specific stock', a.symbol || 'a stock') : '', due].filter(Boolean).join(' · '))),
      stt ? h('span', { class: 'as-st ' + (stt.ok ? 'up' : 't2') }, stt.text) : null,
      host ? T.confirmBtn('Remove', 'Confirm', async () => { const { error } = await sb.from('mc_assignments').delete().eq('id', a.id); if (error) toast(error.message); else { d.assign = d.assign.filter(x => x.id !== a.id); dirty.assign = true; dirty.host = true; T.render(); } }, 'btn btn-ghost btn-sm') : null);
  });
  let form = null;
  if (host) {
    const f = { title: h('input', { maxlength: 80, placeholder: 'Diversify your portfolio' }), details: h('input', { maxlength: 500, placeholder: 'Optional details for players' }),
      kind: h('select', null, Object.entries(KINDS).map(([k, l]) => h('option', { value: k }, l))), target: h('input', { type: 'number', min: 1, max: 100, value: 5 }), symbol: h('input', { maxlength: 24, placeholder: 'AAPL' }), due: h('input', { type: 'date' }) };
    const sync = () => { const k = f.kind.value; f.target.closest('label').hidden = !['min_sectors', 'min_trades', 'journal', 'min_positions'].includes(k); f.symbol.closest('label').hidden = k !== 'hold_symbol'; };
    f.kind.addEventListener('change', sync);
    form = h('details', { class: 'pad as-new' }, h('summary', null, 'Add an assignment'),
      h('form', { class: 'form', onsubmit: async e => {
        e.preventDefault();
        const title = f.title.value.trim(); if (!title) { f.title.focus(); return; }
        const kind = f.kind.value; const sym = f.symbol.value.trim().toUpperCase();
        if (kind === 'hold_symbol' && !T.SYM_RE.test(sym)) { toast('Enter the symbol players must hold.'); return; }
        const row = { contest_id: c.id, title, details: f.details.value.trim(), kind, target: ['min_sectors', 'min_trades', 'journal', 'min_positions'].includes(kind) ? Math.max(1, +f.target.value || 1) : null, symbol: kind === 'hold_symbol' ? sym : null, due_on: f.due.value || null };
        const { data: r, error } = await sb.from('mc_assignments').insert(row).select().single();
        if (error) { toast(error.message); return; }
        d.assign.push(r); dirty.assign = true; dirty.host = true; toast('Assignment added. Players see it under the standings.'); T.render();
      } },
        h('label', { class: 'field' }, h('span', null, 'Title'), f.title), h('label', { class: 'field' }, h('span', null, 'Details'), f.details),
        h('div', { class: 'row-2' }, h('label', { class: 'field' }, h('span', null, 'Checked automatically'), f.kind), h('label', { class: 'field' }, h('span', null, 'Due'), f.due)),
        h('div', { class: 'row-2' }, h('label', { class: 'field' }, h('span', null, 'Number (N)'), f.target), h('label', { class: 'field' }, h('span', null, 'Symbol'), f.symbol)),
        h('div', null, h('button', { type: 'submit', class: 'btn btn-gold btn-sm' }, 'Add assignment'))));
    requestAnimationFrame(sync);
  }
  return h('section', { class: 'card' }, h('div', { class: 'sec-h' }, h('h2', null, 'Assignments'), h('span', { class: 't3' }, host ? 'You set these as host' : 'From your host')),
    list.length ? h('div', { class: 'as-list' }, list) : h('div', { class: 'empty-row' }, 'No assignments yet.'), form);
}

// The chat card is built once per contest; only the message list is redrawn, so typing isn't interrupted.
let chatSig = '';
function renderChat(c, d) {
  const host = $('#cm-chat'); if (!host) return;
  if (c.chat_enabled === false || !(isMember(c) || isHost(c))) { fillEl(host); chatSig = ''; return; }
  const me = S.user?.id;
  if (host.dataset.c !== c.id || !$('#chat-form')) {
    host.dataset.c = c.id; chatSig = '';
    const input = h('input', { id: 'chat-in', maxlength: 500, placeholder: 'Message ' + c.name + ' · type $AAPL to link a stock', autocomplete: 'off' });
    const form = h('form', { class: 'chat-form', id: 'chat-form', onsubmit: async e => {
      e.preventDefault(); const body = input.value.trim(); if (!body) return;
      input.disabled = true;
      const { data: m, error } = await sb.from('mc_messages').insert({ contest_id: c.id, user_id: me, body }).select().single();
      input.disabled = false; input.focus();
      if (error) { toast(error.message); return; }
      input.value = '';
      if (!d.msgs.some(x => x.id === m.id)) { d.names.set(me, S.profile?.display_name || 'You'); d.msgs.push(m); renderChat(c, d); }
    } }, input, h('button', { type: 'submit', class: 'btn btn-gold btn-sm' }, 'Send'));
    fillEl(host, h('section', { class: 'card chat' }, h('div', { class: 'sec-h' }, h('h2', null, 'Contest chat'), h('span', { class: 't3' }, 'Live · be kind; the host can delete messages')),
      h('p', { class: 'warn', id: 'chat-err', hidden: true }), h('div', { class: 'chat-list', id: 'chat-list' }), form));
  }
  const sig = [d.msgs?.length, d.msgs?.[d.msgs.length - 1]?.id, d.chatErr, Math.floor(Date.now() / 60000)].join('|');
  if (sig === chatSig) return; chatSig = sig;
  const err = $('#chat-err'); err.hidden = !d.chatErr; err.textContent = d.chatErr || '';
  const list = $('#chat-list'); const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  fillEl(list, ...(d.msgs == null ? [T.skeleton(3)] : d.msgs.length ? d.msgs.map(m => h('div', { class: 'chat-m' + (m.user_id === me ? ' me' : '') },
    h('div', { class: 'chat-h' }, h('b', null, d.names.get(m.user_id) || 'Player'), m.user_id === c.host_id ? h('span', { class: 'tag' }, 'Host') : null, h('span', { class: 't3' }, T.ago(m.created_at)),
      m.user_id === me || isHost(c) ? h('button', { type: 'button', class: 'link-btn t3 chat-del', onclick: async () => { const { error } = await sb.from('mc_messages').delete().eq('id', m.id); if (error) toast(error.message); else { d.msgs = d.msgs.filter(x => x.id !== m.id); renderChat(c, d); } } }, 'Delete') : null),
    h('div', { class: 'chat-b' }, linkSyms(m.body)))) : [h('div', { class: 'empty-row' }, 'No messages yet. Say hi, or share what you’re buying and why.')]));
  if (atEnd || !list.dataset.seen) { list.scrollTop = list.scrollHeight; list.dataset.seen = '1'; }
}
function linkSyms(text) {
  const out = []; let last = 0; const re = /\$([A-Z]{1,5}(?:\.[A-Z])?)\b/g; let m;
  while ((m = re.exec(text))) { out.push(text.slice(last, m.index), h('button', { type: 'button', class: 'link-btn sym', onclick: () => T.selectSymbol(m[1]) }, '$' + m[1])); last = re.lastIndex; }
  out.push(text.slice(last)); return out;
}

/* ---------- Host / teacher dashboard ---------- */
function hostDash(c, d) {
  if (!d.host) return h('section', { class: 'card' }, h('div', { class: 'sec-h' }, h('h2', null, 'Teacher dashboard')), T.skeleton(4));
  const rows = S.boardFor === c.id ? S.board : [];
  const byPf = new Map(rows.map(r => [r.portfolio_id, { r, trades: [], positions: [] }]));
  for (const t of d.host.trades) byPf.get(t.portfolio_id)?.trades.push(t);
  for (const p of d.host.positions) byPf.get(p.portfolio_id)?.positions.push(p);
  const assigns = (d.assign || []).filter(a => a.kind !== 'free');
  const week = Date.now() - 7 * 864e5;
  const players = [...byPf.values()].map(x => ({ ...x, ret: +x.r.equity / +x.r.starting_cash - 1, last: x.trades[0]?.created_at || null, week: x.trades.filter(t => Date.parse(t.created_at) >= week).length, notes: x.trades.filter(t => t.note).length,
    st: assigns.map(a => statusFor(a, { positions: x.positions, trades: x.trades, ret: +x.r.equity / +x.r.starting_cash - 1 })) }));
  const idle = players.filter(p => !p.last || Date.parse(p.last) < week);
  const csv = (name, head, lines) => {
    const esc = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const blob = new Blob([[head, ...lines].map(r => r.map(esc).join(',')).join('\n')], { type: 'text/csv' });
    const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  };
  const slug = c.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 40);
  const exportPlayers = () => csv(`${slug}-players.csv`, ['Rank', 'Player', 'Account value', 'Return %', 'Trades', 'Trades last 7 days', 'Journal notes', 'Open positions', 'Last trade', ...assigns.map(a => a.title)],
    players.map((p, i) => [i + 1, p.r.display_name, (+p.r.equity).toFixed(2), (p.ret * 100).toFixed(2), p.trades.length, p.week, p.notes, p.positions.length, p.last || '', ...p.st.map(s => s ? (s.ok ? 'Done' : 'Not yet') + ' (' + s.text + ')' : '')]));
  const exportTrades = () => { const nm = new Map(rows.map(r => [r.portfolio_id, r.display_name])); csv(`${slug}-trades.csv`, ['Time', 'Player', 'Side', 'Symbol', 'Quantity', 'Price', 'Fee', 'Note'], d.host.trades.map(t => [t.created_at, nm.get(t.portfolio_id) || '', t.side, t.symbol, +t.qty, +t.price, +t.fee || 0, t.note || ''])); };
  const totalTrades = d.host.trades.length;
  return h('section', { class: 'card' },
    h('div', { class: 'sec-h' }, h('h2', null, 'Teacher dashboard'), h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: exportPlayers }, 'Export players (CSV)'), h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: exportTrades }, 'Export trades (CSV)'))),
    h('div', { class: 'stats-grid pad' },
      h('div', { class: 'st' }, h('div', { class: 'k' }, 'Players'), h('div', { class: 'v num' }, players.length)),
      h('div', { class: 'st' }, h('div', { class: 'k' }, 'Trades'), h('div', { class: 'v num' }, T.intf.format(totalTrades) + (totalTrades >= 5000 ? '+' : ''))),
      h('div', { class: 'st' }, h('div', { class: 'k' }, 'Active this week'), h('div', { class: 'v num' }, players.length - idle.length)),
      h('div', { class: 'st' }, h('div', { class: 'k' }, 'Average return'), h('div', { class: 'v num ' + tone(players.reduce((a, p) => a + p.ret, 0) / (players.length || 1)) }, players.length ? pct(players.reduce((a, p) => a + p.ret, 0) / players.length) : '–'))),
    idle.length ? h('p', { class: 'pad t2 small' }, h('b', null, 'No trades in the last 7 days: '), idle.map(p => p.r.display_name).join(', ')) : null,
    players.length ? h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' },
      h('thead', null, h('tr', null, h('th', null, 'Player'), h('th', { class: 'r' }, 'Return'), h('th', { class: 'r' }, 'Trades'), h('th', { class: 'r hide-sm' }, 'This week'), h('th', { class: 'r hide-sm' }, 'Notes'), h('th', { class: 'r hide-sm' }, 'Last trade'), ...assigns.map(a => h('th', { class: 'r', title: a.title }, a.title.length > 14 ? a.title.slice(0, 13) + '…' : a.title)))),
      h('tbody', null, players.map(p => h('tr', null,
        h('td', null, h('b', null, p.r.display_name)), h('td', { class: 'r num ' + tone(p.ret) }, pct(p.ret)), h('td', { class: 'r num' }, p.trades.length), h('td', { class: 'r num hide-sm' }, p.week), h('td', { class: 'r num hide-sm' }, p.notes),
        h('td', { class: 'r t2 hide-sm' }, p.last ? T.ago(p.last) : 'Never'),
        ...p.st.map(s => h('td', { class: 'r ' + (s?.ok ? 'up' : 't3'), title: s?.text || '' }, s ? (s.ok ? '✓' : '–') : '…'))))))) : h('div', { class: 'empty-row' }, 'No players yet. Share the join code from Host tools.'),
    h('p', { class: 'pad t3 small' }, 'Click a player in the standings above to see every trade they made. Only you, the host, see this dashboard.'));
}
})();
