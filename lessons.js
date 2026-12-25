/* Tradepit Learn: short lessons with quizzes. Passing (70% or better) is saved to your account and earns badges.
   Loads after app.js and uses window.TP. */
(() => {
'use strict';
const T = window.TP; if (!T) return;
const { S, EXT, h, $, sb, toast, fillEl } = T;

const LESSONS = [
  { id: 'stocks-101', title: 'What a stock is', mins: 4, level: 'Start here',
    body: [
      ['p', 'A stock is a small slice of ownership in a company. When you own a share of Apple, you own a tiny piece of Apple’s business: its products, its profits and its debts.'],
      ['p', 'Companies sell shares to raise money. After that, investors trade the shares with each other on an exchange such as the New York Stock Exchange or Nasdaq. The price moves every second as buyers and sellers agree on new prices.'],
      ['h', 'Why prices move'],
      ['ul', ['When more people want to buy than sell, the price rises.', 'News, earnings reports, interest rates and the overall mood of the market all change how much people will pay.', 'Over long periods, stock prices tend to follow the company’s profits.']],
      ['h', 'How you make or lose money'],
      ['ul', ['Price change: buy at $50, sell at $60, and you made $10 a share.', 'Dividends: some companies pay part of their profit to shareholders in cash, usually every quarter.', 'You can lose money too. A stock can fall a lot, and it can even go to zero if the company fails.']],
      ['h', 'Indexes and ETFs'],
      ['p', 'An index tracks a group of stocks, like the S&P 500 (500 of the biggest US companies). An ETF is a fund you can buy like a stock that holds many stocks at once. SPY tracks the S&P 500, so buying SPY is like buying a little of all 500.'],
    ],
    quiz: [
      ['Owning one share of a company means you…', ['Lent the company money', 'Own a small part of the company', 'Work for the company', 'Get a fixed interest payment'], 1, 'A share is part ownership. Lending money is a bond.'],
      ['What usually happens to a price when more people want to buy than sell?', ['It falls', 'It stays the same', 'It rises', 'Trading stops'], 2, 'More demand than supply pushes the price up.'],
      ['What is a dividend?', ['A fee for trading', 'Cash a company pays shareholders out of its profits', 'A type of order', 'A stock split'], 1, 'Dividends are cash payments to shareholders, often quarterly.'],
      ['SPY is an ETF that…', ['Tracks the S&P 500', 'Only holds Apple', 'Tracks the price of gold', 'Is a bank account'], 0, 'SPY holds the 500 stocks in the S&P 500.'],
      ['Can a stock’s price go to zero?', ['No, never', 'Yes, if the company fails', 'Only ETFs can', 'Only on weekends'], 1, 'If a company goes bankrupt its shares can become worthless.'],
    ] },
  { id: 'reading-charts', title: 'Reading a price chart', mins: 5, level: 'Beginner',
    body: [
      ['p', 'A chart shows how a price has moved over time. Time runs left to right, price goes up and down.'],
      ['h', 'Candlesticks'],
      ['p', 'Each candle covers one period (one minute, one day, and so on). The thick body runs from the open price to the close price. The thin wicks show the highest and lowest prices in that period. Green candles closed higher than they opened; red candles closed lower.'],
      ['h', 'Volume'],
      ['p', 'The bars at the bottom show volume: how many shares traded. A big move on high volume is usually more meaningful than one on low volume.'],
      ['h', 'Trends, support and resistance'],
      ['ul', ['An uptrend makes higher highs and higher lows. A downtrend makes lower highs and lower lows.', 'Support is a price where buyers have stepped in before. Resistance is a price where sellers have stepped in before.', 'Draw horizontal lines and trend lines on Tradepit’s chart (the Draw button) to mark these levels.']],
      ['h', 'Moving averages'],
      ['p', 'A moving average smooths the price into one line. A 50-day moving average is the average close of the last 50 days. When the price is above it, the trend is usually up. Add one from Indicators.'],
    ],
    quiz: [
      ['On a green candle, the close was…', ['Below the open', 'Above the open', 'Equal to the low', 'Unknown'], 1, 'Green means the price closed higher than it opened.'],
      ['The thin lines above and below a candle’s body show…', ['The day’s high and low', 'Volume', 'The moving average', 'Dividends'], 0, 'Wicks reach the highest and lowest prices of the period.'],
      ['An uptrend has…', ['Lower highs and lower lows', 'Higher highs and higher lows', 'No volume', 'Only red candles'], 1, 'Rising peaks and rising dips define an uptrend.'],
      ['Resistance is a price where…', ['Buyers have stepped in before', 'Sellers have stepped in before', 'Trading is halted', 'Dividends are paid'], 1, 'Resistance is where selling has stopped rises before.'],
      ['A 50-day moving average is…', ['The highest price in 50 days', 'The average closing price over the last 50 days', 'The price 50 days ago', 'Volume divided by 50'], 1, 'It averages the last 50 closes, updated each day.'],
    ] },
  { id: 'order-types', title: 'Order types', mins: 5, level: 'Beginner',
    body: [
      ['p', 'How you place an order decides the price you get and whether it fills at all.'],
      ['ul', [
        'Market order: buy or sell right now at the current price. Fast, but the price isn’t guaranteed.',
        'Limit order: only at your price or better. A buy limit at $100 fills at $100 or less. It might never fill.',
        'Stop order: becomes a market order once the price reaches your stop. Often used as a stop-loss to sell if a stock falls.',
        'Stop-limit: when the stop price is reached, it becomes a limit order. You control the worst price, but it might not fill in a fast drop.',
        'Trailing stop: a stop that follows the price up by a percent. A 10% trailing stop sells if the stock falls 10% from its highest point since you placed it.',
        'Bracket (take-profit and stop-loss): two exit orders attached to a buy. When one fills, the other is canceled.']],
      ['h', 'Good for'],
      ['p', '“Today only” orders cancel at the close. “Until canceled” orders stay open until they fill or you cancel them.'],
    ],
    quiz: [
      ['You want to buy only if the price drops to $95. Which order?', ['Market buy', 'Buy limit at $95', 'Buy stop at $95', 'Sell stop at $95'], 1, 'A buy limit fills at your price or lower.'],
      ['A stop-loss on a stock you own is usually a…', ['Buy limit above the price', 'Sell stop below the price', 'Market buy', 'Trailing buy'], 1, 'A sell stop below the price limits your loss.'],
      ['A 10% trailing stop on a stock that rose from $100 to $150 triggers at about…', ['$90', '$135', '$140', '$150'], 1, 'It trails the high: 10% below $150 is $135.'],
      ['In a bracket, when the take-profit fills, the stop-loss…', ['Also fills', 'Is canceled', 'Doubles', 'Becomes a market order'], 1, 'The two exits cancel each other (one-cancels-other).'],
      ['The main risk of a limit order is that it…', ['Costs more', 'Might never fill', 'Fills at a worse price', 'Can’t be canceled'], 1, 'If the price never reaches your limit, nothing happens.'],
    ] },
  { id: 'risk-diversification', title: 'Risk and diversification', mins: 4, level: 'Beginner',
    body: [
      ['p', 'Every investment can lose money. Managing risk means deciding how much you can lose and spreading your bets so one bad pick doesn’t sink you.'],
      ['h', 'Diversify'],
      ['ul', ['Own several companies in different sectors (technology, health care, energy…). Your Portfolio page shows your sector mix.', 'ETFs like SPY are instant diversification.', 'Don’t put most of your account in one stock. Some contests cap how much you can hold in one position.']],
      ['h', 'Measuring risk'],
      ['ul', ['Volatility: how much a price swings. Higher volatility means bigger ups and downs.', 'Beta: how much a stock moves compared to the market. A beta of 1.5 tends to move 1.5× as much as the S&P 500.', 'Max drawdown: the biggest drop from a high point to a low point. It shows the worst ride you would have had.', 'Risk-adjusted return (Sharpe ratio): return per unit of risk. Two portfolios with the same return aren’t equal if one swung twice as much.']],
      ['h', 'Position sizing'],
      ['p', 'A common rule is to risk only 1–2% of your account on any single trade. If your stop-loss is 10% below your entry, a 10% position risks 1% of your account.'],
    ],
    quiz: [
      ['Diversification means…', ['Buying one great stock', 'Spreading money across many investments', 'Trading more often', 'Only holding cash'], 1, 'Spreading out reduces the damage any single loss can do.'],
      ['A stock with a beta of 2 tends to…', ['Move half as much as the market', 'Move twice as much as the market', 'Never move', 'Pay a dividend'], 1, 'Beta compares a stock’s swings to the market’s.'],
      ['Max drawdown measures…', ['Your best day', 'The biggest drop from a high to a low', 'Your trading fees', 'Average volume'], 1, 'It’s the worst peak-to-trough decline.'],
      ['Two portfolios both returned 10%. The better risk-adjusted one…', ['Swung around more', 'Swung around less', 'Traded more', 'Owned fewer stocks'], 1, 'Same return with less volatility is a higher Sharpe ratio.'],
      ['Which is most diversified?', ['All your money in one tech stock', 'Three tech stocks', 'Stocks in five different sectors', 'One crypto coin'], 2, 'Different sectors react differently to news.'],
    ] },
  { id: 'earnings-valuation', title: 'Earnings and valuation', mins: 6, level: 'Intermediate',
    body: [
      ['p', 'Over time, stock prices follow profits. Every quarter, US companies report their results in an earnings report.'],
      ['h', 'The key numbers'],
      ['ul', ['Revenue: total sales.', 'Net income: profit after all costs.', 'EPS (earnings per share): net income divided by the number of shares.', 'Expectations: analysts publish an estimate before the report. Beating or missing it often moves the stock more than the number itself.']],
      ['h', 'Is it expensive?'],
      ['ul', ['P/E ratio = price ÷ yearly EPS. A P/E of 20 means investors pay $20 for each $1 of yearly profit.', 'A high P/E can mean investors expect fast growth. A low P/E can mean a bargain or a business in trouble.', 'PEG ratio = P/E ÷ growth rate. It adjusts the P/E for how fast profits are growing; around 1 is often called fair.', 'Market cap = price × shares. It tells you how big the company is.']],
      ['p', 'Look for the E markers on the chart to see how the price reacted to past reports, and use Research → Compare to line up P/E ratios.'],
    ],
    quiz: [
      ['EPS stands for…', ['Earnings per share', 'Equity price score', 'Estimated profit size', 'Exchange price spread'], 0, 'Profit divided by shares.'],
      ['A stock at $100 with yearly EPS of $5 has a P/E of…', ['5', '20', '100', '500'], 1, '100 ÷ 5 = 20.'],
      ['Why can a stock fall after reporting record profits?', ['It can’t', 'The results were below what investors expected', 'Earnings don’t matter', 'Because of the P/E formula'], 1, 'Prices react to results versus expectations.'],
      ['Market cap is…', ['Price × shares outstanding', 'Revenue × 10', 'The highest price ever', 'The number of employees'], 0, 'It’s the total value of all shares.'],
      ['A PEG ratio near 1 suggests the P/E…', ['Is very high', 'Roughly matches the growth rate', 'Is negative', 'Can’t be measured'], 1, 'PEG divides P/E by growth.'],
    ] },
  { id: 'short-selling', title: 'Short selling', mins: 4, level: 'Intermediate',
    body: [
      ['p', 'Shorting lets you profit when a price falls. You borrow shares, sell them now, and buy them back later (cover). If you buy back cheaper, you keep the difference.'],
      ['h', 'Example'],
      ['p', 'Short 10 shares at $50 and you receive $500. If the price falls to $40, covering costs $400, so you made $100. If it rises to $70, covering costs $700, so you lost $200.'],
      ['h', 'The risks'],
      ['ul', ['A price can only fall to zero, but it can rise without limit, so a short’s possible loss has no ceiling.', 'Short sellers pay any dividends to the lender of the shares. Tradepit charges them automatically.', 'A short squeeze happens when a rising price forces many shorts to buy back at once, pushing it even higher.', 'Use a buy stop above your short price to cap your loss.']],
    ],
    quiz: [
      ['You short at $80 and cover at $60. Per share you…', ['Lost $20', 'Made $20', 'Made $140', 'Broke even'], 1, 'Sold high at $80, bought back at $60.'],
      ['The maximum loss on a short is…', ['The amount you sold for', 'Zero', 'Unlimited in theory', '$100'], 2, 'The price can keep rising.'],
      ['To close a short you…', ['Sell', 'Cover (buy back)', 'Wait for expiry', 'Short more'], 1, 'Covering buys the shares back.'],
      ['If a stock you’re short pays a dividend, you…', ['Receive it', 'Pay it', 'Ignore it', 'Get double'], 1, 'Short sellers owe the dividend.'],
      ['A protective order for a short is a…', ['Sell stop below the price', 'Buy stop above the price', 'Market sell', 'Limit sell'], 1, 'A buy stop above caps how much you can lose.'],
    ] },
  { id: 'options-basics', title: 'Options basics', mins: 7, level: 'Advanced',
    body: [
      ['p', 'An option is a contract giving the right, but not the obligation, to buy or sell 100 shares of a stock at a set price (the strike) on or before a date (expiration).'],
      ['ul', ['Call: the right to buy. Calls gain value when the stock rises.', 'Put: the right to sell. Puts gain value when the stock falls.', 'Premium: the price of the option, quoted per share. A $2.50 option costs $250 for one contract (100 shares).']],
      ['h', 'In, at or out of the money'],
      ['p', 'A call is in the money when the stock is above the strike; a put when it’s below. At expiration, an in-the-money option is worth the difference times 100. Out-of-the-money options expire worthless.'],
      ['h', 'Time decay'],
      ['p', 'Options lose value as expiration gets closer, all else equal. Buyers need the stock to move enough, soon enough. The most a buyer can lose is the premium paid.'],
      ['h', 'In Tradepit'],
      ['p', 'Open the Options tab under a stock’s chart, pick an expiration, and click a price to trade that contract. Contracts still open at expiration are settled automatically at their in-the-money value.'],
    ],
    quiz: [
      ['A call option gains value when the stock…', ['Falls', 'Rises', 'Pays a dividend', 'Splits'], 1, 'Calls are the right to buy at the strike.'],
      ['One contract quoted at $1.20 costs…', ['$1.20', '$12', '$120', '$1,200'], 2, '$1.20 × 100 shares.'],
      ['Stock at $110, call strike $100, at expiration the call is worth…', ['$0', '$10 per share', '$100', '$110'], 1, '$110 − $100 = $10 in the money.'],
      ['A put with strike $50 when the stock is $60 at expiration is…', ['Worth $10 per share', 'Worthless', 'Worth $60', 'Worth $50'], 1, 'The right to sell at $50 is useless when the price is $60.'],
      ['The most an option buyer can lose is…', ['Unlimited', 'The premium paid', 'The strike price', '100 shares of stock'], 1, 'If it expires worthless you lose what you paid.'],
    ] },
  { id: 'crypto-etfs', title: 'Crypto and ETFs', mins: 4, level: 'Intermediate',
    body: [
      ['h', 'ETFs'],
      ['p', 'Exchange-traded funds hold a basket of investments and trade like a stock. There are ETFs for the whole market (SPY, VTI), the Nasdaq (QQQ), single sectors (XLK for tech, XLE for energy), bonds, gold and more. They’re a low-cost way to diversify.'],
      ['h', 'Crypto'],
      ['ul', ['Cryptocurrencies like Bitcoin and Ether are digital assets that trade 24 hours a day, every day, with no closing bell.', 'You can buy fractions: 0.01 BTC is fine.', 'Prices can swing far more than stocks. A 10% day is not unusual.', 'Crypto doesn’t produce profits or pay dividends, so its price depends entirely on what others will pay.']],
      ['h', 'In Tradepit'],
      ['p', 'Search for BTC/USD, ETH/USD and others, or see Research → Crypto. Crypto can’t be shorted here, and your contest host can turn crypto trading off.'],
    ],
    quiz: [
      ['QQQ tracks…', ['The Nasdaq-100', 'Bitcoin', 'Gold', 'Bonds only'], 0, 'QQQ holds the 100 largest Nasdaq stocks.'],
      ['When does crypto trade?', ['9:30 to 4:00 weekdays', '24 hours a day, 7 days a week', 'Weekends only', 'Once a day'], 1, 'Crypto markets never close.'],
      ['Can you buy part of a Bitcoin?', ['No, whole coins only', 'Yes, fractions are fine', 'Only 10 at a time', 'Only with options'], 1, 'Crypto is divisible to 8 decimal places.'],
      ['Compared with large stocks, crypto prices are usually…', ['Less volatile', 'More volatile', 'Fixed', 'Set by the government'], 1, 'Big daily swings are common.'],
      ['A sector ETF like XLE holds…', ['One company', 'Many energy companies', 'Only cash', 'Crypto'], 1, 'Sector ETFs hold many companies in one industry.'],
    ] },
];
T.LESSONS = LESSONS;

let progress = null;
async function loadProgress() {
  if (!S.user) { progress = new Map(); return; }
  const { data } = await sb.from('mc_lesson_progress').select('*');
  progress = new Map((data || []).map(r => [r.lesson_id, r]));
  T.render();
}
EXT.onUser.push(u => { progress = null; if (u) loadProgress(); });
const passed = r => r && r.score * 10 >= r.total * 7;

function view(box) {
  if (!progress) { if (progress !== false) { progress = false; loadProgress(); } fillEl(box, T.skeleton(6)); return; }
  const done = LESSONS.filter(l => passed(progress.get(l.id))).length;
  const sig = [...progress.values()].map(r => r.lesson_id + r.score).join() + (box.dataset.n || '');
  if (box.dataset.sig === sig) return; box.dataset.sig = sig;
  fillEl(box,
    h('div', { class: 'page-h' }, h('div', null, h('h1', null, 'Learn'), h('p', { class: 't2' }, 'Short lessons on how the market works. Pass a quiz with 70% or better to earn badges; pass all eight to become a Scholar.')),
      h('div', { class: 'learn-prog' }, h('b', { class: 'num' }, `${done} of ${LESSONS.length}`), h('span', { class: 't3' }, 'passed'), h('i', { class: 'bar' }, h('i', { style: `width:${done / LESSONS.length * 100}%` })))),
    h('div', { class: 'lesson-grid' }, LESSONS.map((l, i) => {
      const r = progress.get(l.id), ok = passed(r);
      return h('button', { type: 'button', class: 'card lesson-card' + (ok ? ' done' : ''), onclick: () => openLesson(l) },
        h('div', { class: 'lc-top' }, h('span', { class: 'lc-n num' }, String(i + 1).padStart(2, '0')), h('span', { class: 'tag' }, l.level), ok ? h('span', { class: 'tag ok' }, '✓ Passed') : r ? h('span', { class: 'tag' }, `${r.score}/${r.total}`) : null),
        h('h2', null, l.title), h('span', { class: 't3' }, `${l.mins} min read · ${l.quiz.length}-question quiz`));
    })),
    h('section', { class: 'card' }, h('div', { class: 'sec-h' }, h('h2', null, 'Keep learning')),
      h('div', { class: 'pad set-rows' },
        h('div', { class: 'set-row' }, h('span', null, h('b', null, 'Market terminology'), h('span', { class: 't2 block' }, 'Plain-English definitions of more than 100 terms.')), h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => T.go('settings/terms') }, 'Open')),
        h('div', { class: 'set-row' }, h('span', null, h('b', null, 'Practice'), h('span', { class: 't2 block' }, 'The best way to learn is to make trades and write down why in your journal.')), h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => T.go('trade') }, 'Trade')))));
}
EXT.views.learn = view;

let cur = null, answers = [], stage = 'read';
function openLesson(l) { cur = l; answers = []; stage = 'read'; renderLesson(); const d = $('#lesson-dlg'); if (!d.open) d.showModal(); $('#lesson-body').scrollTop = 0; }
function renderLesson() {
  const l = cur; if (!l) return;
  const idx = LESSONS.indexOf(l), next = LESSONS[idx + 1];
  const head = h('div', { class: 'dlg-h' }, h('h2', { id: 'lesson-title' }, l.title), h('button', { class: 'x', type: 'button', 'aria-label': 'Close', onclick: () => $('#lesson-dlg').close() }, '×'));
  if (stage === 'read') {
    const body = l.body.map(([k, v]) => k === 'p' ? h('p', null, v) : k === 'h' ? h('h3', null, v) : h('ul', null, v.map(x => h('li', null, x))));
    fillEl($('#lesson-body'), head, h('div', { class: 'lesson pad' }, ...body), h('div', { class: 'pad actions lesson-foot' }, h('span', { class: 't3' }, `${l.quiz.length} questions · 70% to pass`), h('button', { type: 'button', class: 'btn btn-gold', onclick: () => { stage = 'quiz'; renderLesson(); $('#lesson-body').scrollTop = 0; } }, 'Take the quiz')));
    return;
  }
  const qs = l.quiz;
  if (stage === 'quiz') {
    const all = answers.filter(a => a != null).length === qs.length;
    fillEl($('#lesson-body'), head, h('form', { class: 'quiz pad', onsubmit: e => { e.preventDefault(); if (answers.filter(x => x != null).length === qs.length) finish(); } },
      qs.map(([q, opts], i) => h('fieldset', { class: 'q' }, h('legend', null, `${i + 1}. ${q}`),
        opts.map((o, j) => h('label', { class: 'q-opt' + (answers[i] === j ? ' on' : '') }, h('input', { type: 'radio', name: 'q' + i, checked: answers[i] === j, onchange: e => {
          answers[i] = j;
          e.target.closest('fieldset').querySelectorAll('.q-opt').forEach((l, k) => l.classList.toggle('on', k === j));
          const n = answers.filter(x => x != null).length, btn = $('#quiz-go');
          btn.disabled = n < qs.length; btn.textContent = n < qs.length ? `Answer all ${qs.length} (${n} done)` : 'Check my answers';
        } }), o)))),
      h('div', { class: 'actions lesson-foot' }, h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => { stage = 'read'; renderLesson(); } }, 'Back to the lesson'), h('button', { type: 'submit', id: 'quiz-go', class: 'btn btn-gold', disabled: !all }, all ? 'Check my answers' : `Answer all ${qs.length}`))));
    return;
  }
  const score = qs.reduce((a, q, i) => a + (answers[i] === q[2] ? 1 : 0), 0); const ok = score * 10 >= qs.length * 7;
  fillEl($('#lesson-body'), head, h('div', { class: 'pad quiz-result' + (ok ? ' ok' : '') },
    h('div', { class: 'qr-score num' }, `${score} / ${qs.length}`), h('p', null, ok ? 'Passed! Nice work.' : 'Not quite. Read the explanations and try again; 70% passes.'),
    S.user ? null : h('p', { class: 't3' }, 'Log in to save your progress.')),
    h('div', { class: 'quiz pad' }, qs.map(([q, opts, right, why], i) => h('div', { class: 'q review ' + (answers[i] === right ? 'right' : 'wrong') },
      h('b', null, `${i + 1}. ${q}`), h('div', null, answers[i] === right ? '✓ ' : '✗ ', opts[answers[i]]), answers[i] === right ? null : h('div', { class: 't2' }, 'Answer: ', opts[right]), h('div', { class: 't3' }, why)))),
    h('div', { class: 'pad actions lesson-foot' },
      h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => { answers = []; stage = 'quiz'; renderLesson(); $('#lesson-body').scrollTop = 0; } }, 'Retake'),
      next ? h('button', { type: 'button', class: 'btn btn-gold', onclick: () => openLesson(next) }, 'Next: ' + next.title) : h('button', { type: 'button', class: 'btn btn-gold', onclick: () => $('#lesson-dlg').close() }, 'Done')));
}
async function finish() {
  const l = cur; const total = l.quiz.length; const score = l.quiz.reduce((a, q, i) => a + (answers[i] === q[2] ? 1 : 0), 0);
  stage = 'result'; renderLesson(); $('#lesson-body').scrollTop = 0;
  if (!S.user) return;
  const prev = progress?.get(l.id);
  if (prev && prev.score / prev.total >= score / total) return;
  const row = { user_id: S.user.id, lesson_id: l.id, score, total, completed_at: new Date().toISOString() };
  const { error } = await sb.from('mc_lesson_progress').upsert(row);
  if (error) { toast('Couldn’t save your score: ' + error.message); return; }
  progress.set(l.id, row);
  if (score * 10 >= total * 7 && !passed(prev)) toast(`Passed “${l.title}”.`);
  const box = $('#v-learn'); if (box) box.dataset.sig = '';
  T.render();
}
})();
