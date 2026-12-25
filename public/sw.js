// Service worker: offline mode, and the push notifications sent by the server (src/push.js).
//
// Offline: every page file (HTML, JS, CSS, icons) and every screen's data (GET /api/...) is kept
// on the phone each time it loads. The network always comes first; without network the app opens
// from this copy and shows the latest data seen, marked "X-Sika-Offline" so the app can say so.
// Orders taken offline are not handled here: the app keeps them and sends them back (offline.js).
const SHELL = 'sika-shell-v39';
const DATA = 'sika-api-v1';
const NETWORK_WAIT = 6000; // a very slow network counts as none for the page files

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/', '/css/app.css', '/js/app.js', '/manifest.webmanifest', '/icons/icon-192.png'].map((p) => new Request(p, { cache: 'no-cache' }))).catch(() => {})));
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
  // Pages and code are always checked with the server: the browser's own copy may be from before an update.
  const fresh = /^\/(img|icons|vendor)\//.test(new URL(req.url).pathname) ? {} : { cache: 'no-cache' };
  try {
    const res = await Promise.race([fetch(req, fresh), new Promise((_, no) => setTimeout(() => no(new Error('slow')), NETWORK_WAIT))]);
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
  event.waitUntil(show(data));
});
async function show(data) {
  // The guest is looking at the order: the page itself moves.
  if (data.guest) {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (wins.some((w) => w.visibilityState === 'visible' && w.url.split('?')[0] === new URL(data.url, self.location.origin).href)) return;
  }
  const image = data.ride ? await rideCard(data.ride, data.lang).catch(() => null) : null;
  await self.registration.showNotification(data.title || 'SIKA', {
    body: data.body || '',
    ...(image ? { image } : {}),
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: data.tag || undefined,
    requireInteraction: !!data.urgent || !!data.quiet,
    // Same notification rewritten without a sound (the rider is a little nearer).
    ...(data.quiet ? { silent: true } : { renotify: !!data.tag, vibrate: data.urgent ? [180, 90, 180] : [120] }),
    data: { url: data.url || '/#/app' },
  });
}

/**
 * The black card of a run, seen when the notification is pulled open (Android, computers): the
 * motorbike on a straight line from the venue to the guest, with the kilometres.
 * `r`: { part (0 to 1), left, total (km), mins, live }. Drawn here: nothing to download.
 */
async function rideCard(r, lang) {
  if (typeof OffscreenCanvas === 'undefined') return null;
  const W = 1024; const H = 512; const x0 = 96; const x1 = W - 96; const y = 330;
  const c = new OffscreenCanvas(W, H);
  const g = c.getContext('2d');
  const fr = lang !== 'en';
  const km = (n) => `${fr ? String(n).replace('.', ',') : n} km`;
  const text = (s, x, at, size, color, align = 'left', weight = 600) => { g.font = `${weight} ${size}px Inter, Roboto, system-ui, sans-serif`; g.fillStyle = color; g.textAlign = align; g.fillText(s, x, at); };
  const dot = (x, at, radius, color) => { g.beginPath(); g.arc(x, at, radius, 0, 7); g.fillStyle = color; g.fill(); };
  g.fillStyle = '#121016'; g.fillRect(0, 0, W, H);
  text(r.mins ? `~${r.mins} min` : (fr ? 'En route' : 'On the way'), x0 - 32, 128, 84, '#fff');
  const left = r.total ? Math.round(r.total * (1 - r.part) * 10) / 10 : null;
  if (left !== null) {
    text(`${r.live ? '' : '~'}${km(r.left ?? left)}`, x1 + 32, 112, 52, '#c9b3ff', 'right');
    text(r.live ? (fr ? 'restants' : 'to go') : (fr ? 'estimé' : 'estimated'), x1 + 32, 154, 30, '#9b94a8', 'right', 400);
  }
  // The way: done in violet, to go in grey, a dot at each kilometre.
  const at = x0 + (x1 - x0) * Math.max(0.03, Math.min(0.97, r.part));
  g.lineCap = 'round'; g.lineWidth = 14;
  const line = (a, b, color) => { g.strokeStyle = color; g.beginPath(); g.moveTo(a, y); g.lineTo(b, y); g.stroke(); };
  line(x0, x1, '#37323f'); line(x0, at, '#8a5cf0');
  if (r.total) {
    const step = [0.1, 0.2, 0.5, 1, 2, 5, 10].find((s) => r.total / s <= 6) || 20;
    for (let k = step; k < r.total - step * 0.3; k += step) {
      const x = x0 + ((x1 - x0) * k) / r.total;
      dot(x, y, 5, x < at ? '#fff' : '#8d8699');
      text(km(Math.round(k * 10) / 10), x, y + 66, 28, '#9b94a8', 'center', 400);
    }
  }
  dot(x0, y, 17, '#8a5cf0'); dot(x0, y, 7, '#121016');
  dot(x1, y, 24, '#2fbf7f'); dot(x1, y, 9, '#121016');
  text(fr ? 'Départ' : 'Start', x0 - 32, y + 122, 30, '#9b94a8', 'left', 400);
  text(fr ? 'Chez vous' : 'Your place', x1 + 32, y + 122, 30, '#9b94a8', 'right', 400);
  // The motorbike of the app (public/js/ui.js, "scooter"), riding to the right.
  g.save(); g.translate(at - 58, y - 121); g.scale(4.8, 4.8);
  g.strokeStyle = g.fillStyle = '#fff'; g.lineJoin = 'round';
  const wheel = (x) => { g.beginPath(); g.arc(x, 18.6, 2.9, 0, 7); g.fillStyle = '#121016'; g.fill(); g.lineWidth = 1.7; g.stroke(); g.fillStyle = '#fff'; };
  MOTO.fill.forEach((p) => g.fill(new Path2D(p), 'evenodd'));
  g.lineWidth = 1.7; g.stroke(new Path2D(MOTO.thin)); g.lineWidth = 2.1; g.stroke(new Path2D(MOTO.thick));
  wheel(4.7); wheel(19.3);
  g.restore();
  const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return `data:image/png;base64,${btoa(s)}`;
}
const MOTO = {
  thin: 'M15.6 9.6l3.7 9M14.2 9.4l2.6-.5',
  thick: 'M11.6 8.1l3.4 1.7M9.6 12.6l3.5.9-.7 4',
  fill: ['M12.4 1.4a2.5 2.5 0 1 1 0 5a2.5 2.5 0 1 1 0-5zM13 3.3v1.1h1.8a2.5 2.5 0 0 0-.1-1.1z', 'M9.9 6.5c1.2-.4 2.6.2 2.8 1.5.1.6 0 1.1-.2 1.6l-1.3 3.6H7.9z', 'M3.7 4.2h3.4a1.3 1.3 0 0 1 1.3 1.3v4.2A1.3 1.3 0 0 1 7.1 11H3.7a1.3 1.3 0 0 1-1.3-1.3V5.5a1.3 1.3 0 0 1 1.3-1.3zM3.5 6.3v.8h3.8v-.8z', 'M2.6 13.6c0-.6.5-1 1-1h8.2c1 0 1.4.7 2.2.7.9 0 1.4-.6 2.4-.9l1.2 3c-1.6.9-2.3 2-2.6 3.8H8.7c-.2-2.4-1.9-4-4.2-4-.8 0-1.9-.5-1.9-1.6z'],
};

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
