/* Tradepit service worker: keeps the app shell available offline and shows push notifications. */
const CACHE = 'tradepit-v1';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'prefs.js', 'chart.js', 'research.js', 'analytics.js', 'lessons.js', 'compete.js', 'glossary.js', 'config.js',
  'lib/lightweight-charts.standalone.production.js', 'manifest.webmanifest', 'icons/icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
// Network first for the site's own files, so updates show up right away; the cache is only a fallback when offline.
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Tradepit', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Tradepit', { body: d.body || '', icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', tag: d.kind ? d.kind + ':' + (d.symbol || '') : undefined, data: { symbol: d.symbol || null, kind: d.kind || null } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const { symbol, kind } = e.notification.data || {};
  const hash = kind === 'final' ? '#leaderboard' : symbol ? '#trade/' + encodeURIComponent(symbol) : '#markets';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const c = list.find(w => w.url.startsWith(self.registration.scope));
    if (c) { c.focus(); if (symbol) c.postMessage({ type: 'open', symbol }); else c.navigate?.(self.registration.scope + hash); return; }
    return self.clients.openWindow(self.registration.scope + hash);
  }));
});
