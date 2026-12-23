// Service worker: offline mode, and the push notifications sent by the server (src/push.js).
//
// Offline: every page file (HTML, JS, CSS, icons) and every screen's data (GET /api/...) is kept
// on the phone each time it loads. The network always comes first; without network the app opens
// from this copy and shows the latest data seen, marked "X-Sika-Offline" so the app can say so.
// Orders taken offline are not handled here: the app keeps them and sends them back (offline.js).
const SHELL = 'sika-shell-v19';
const DATA = 'sika-api-v1';
const NETWORK_WAIT = 6000; // a very slow network counts as none for the page files

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/', '/css/app.css', '/js/app.js', '/manifest.webmanifest', '/icons/icon-192.png']).catch(() => {})));
  self.skipWaiting();
});
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key !== SHELL && key !== DATA) await caches.delete(key);
  await self.clients.claim();
})()));

// The app asks to forget the data copy when someone signs out (it belongs to that account).
self.addEventListener('message', (event) => {
  if (event.data?.type === 'forget-data') event.waitUntil(caches.delete(DATA));
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // The help pages are a site of their own: always straight from the server.
  if (/^\/docs(\/|$)/.test(url.pathname)) return;
  if (url.pathname.startsWith('/api/')) {
    // Live streams, sign-in and guest (QR) pages always go to the server.
    if (url.pathname.endsWith('/events') || url.pathname.startsWith('/api/auth/') || url.pathname.startsWith('/api/public/') || url.pathname.startsWith('/api/push')
      || /\/accounting\/(export$|expenses\/.+\/proof$)/.test(url.pathname)) return;
    event.respondWith(dataFirstFromNetwork(req));
    return;
  }
  event.respondWith(fileFirstFromNetwork(req));
});

async function dataFirstFromNetwork(req) {
  const cache = await caches.open(DATA);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, stamp(res.clone(), false)).catch(() => {});
    return res;
  } catch {
    const copy = await cache.match(req);
    if (copy) return stamp(copy, true);
    return new Response(JSON.stringify({ error: { code: 'offline', message: 'Hors ligne : cet écran n’a pas encore été ouvert avec du réseau. / Offline: this screen was never opened online.' } }),
      { status: 503, headers: { 'Content-Type': 'application/json', 'X-Sika-Offline': '1' } });
  }
}

/** Saved copies carry the time they were saved; a copy served offline says so. */
function stamp(res, offline) {
  const headers = new Headers(res.headers);
  if (offline) headers.set('X-Sika-Offline', '1');
  else headers.set('X-Sika-Saved-At', new Date().toISOString());
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

async function fileFirstFromNetwork(req) {
  const cache = await caches.open(SHELL);
  // The app is one page: any address of it opens the saved home page (the React guest journey has its own).
  const guest = /^\/app(\/|$)/.test(new URL(req.url).pathname);
  const key = req.mode === 'navigate' ? (guest ? '/app/' : '/') : req;
  try {
    const res = await Promise.race([fetch(req), new Promise((_, no) => setTimeout(() => no(new Error('slow')), NETWORK_WAIT))]);
    if (res.ok && res.type === 'basic') cache.put(key, res.clone()).catch(() => {});
    return res;
  } catch {
    const copy = await cache.match(key, { ignoreSearch: req.mode === 'navigate' });
    return copy || new Response('Hors ligne / Offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
}

// ---- push notifications ---------------------------------------------------------------
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: 'SIKA', body: event.data?.text() || '' }; }
  event.waitUntil(self.registration.showNotification(data.title || 'SIKA', {
    body: data.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: data.tag || undefined,
    renotify: !!data.tag,
    requireInteraction: !!data.urgent,
    vibrate: data.urgent ? [180, 90, 180] : [120],
    data: { url: data.url || '/#/app' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/#/app', self.location.origin).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find((w) => new URL(w.url).origin === self.location.origin);
    if (win) {
      await win.focus();
      return win.navigate ? win.navigate(target).catch(() => win.postMessage({ goto: target })) : win.postMessage({ goto: target });
    }
    return self.clients.openWindow(target);
  })());
});
