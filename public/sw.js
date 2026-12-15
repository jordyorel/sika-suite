// Service worker: shows the push notifications sent by the server (src/push.js), even when the app
// is closed or the phone locked, and opens the right screen when one is tapped.
// No offline cache: the app always loads fresh from the server.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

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
