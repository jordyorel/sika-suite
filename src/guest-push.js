// The guest's order in the phone's notifications: one notification per order, rewritten at each
// step (being prepared, ready, on the way, close, delivered) and, while the rider shares their
// position, silently as they come nearer. Web Push again (src/push.js), but for a guest without an
// account: the subscription belongs to one order and is erased when that order ends.
import { sha256 } from './security.js';
import { roadKm } from './online.js';
import { deliver, validSubscription, vapidKeys } from './push.js';

const SUBS = 'guest_push';
const NEAR_KM = 0.3;
const QUIET_MS = 60e3; // at most one silent update a minute
const ENDED = ['delivered', 'served', 'cancelled'];
// Apple rings for every web notification: an iPhone or a Mac only gets the steps.
const silentWorks = (endpoint) => new URL(endpoint).hostname !== 'web.push.apple.com';

/** Without the rider's position: how much of the way time alone makes likely (never quite there). */
export const likelyPart = (gone, trip) => { const k = trip ? Math.max(0, gone / trip) : 0.5; return k <= 0.8 ? k : 0.95 - 0.15 * Math.exp((0.8 - k) / 0.15); };

/** How far the run is: the same sums as the guest's page (public/js/views/ride.js). */
export function tripOf(d, origin, now = Date.now()) {
  const total = origin && d.location ? roadKm(origin, d.location) : d.distanceKm;
  const trip = d.minutes || (total ? Math.max(5, Math.round(total * 4)) : 0);
  const left = d.riderAt && d.location ? roadKm(d.riderAt, d.location) : null;
  const gone = d.onTheWayAt ? Math.max(0, (now - Date.parse(d.onTheWayAt)) / 60e3) : 0;
  const mins = left !== null ? Math.max(1, Math.ceil(total && trip ? trip * Math.min(1, left / total) : left * 4)) : trip ? Math.max(1, Math.ceil(trip - gone)) : null;
  const live = left !== null && !!total;
  return { left, mins, total: total || null, live, part: live ? Math.max(0, Math.min(1, 1 - left / total)) : likelyPart(gone, trip) };
}

/** What the notification says now: { step, title, body } in both languages, or null (nothing yet). */
export function guestNews(o, origin, now) {
  const step = o.awaitingPayment ? null : o.status;
  const say = (key, fr, en, body = ['', '']) => ({ step: key, title: { fr, en }, body: { fr: body[0], en: body[1] } });
  if (step === 'cancelled') return say('cancelled', 'Commande annulée', 'Order cancelled', [o.number, o.number]);
  if (step === 'preparing') return say('preparing', 'Votre commande est en préparation', 'Your order is being prepared', [o.number, o.number]);
  if (step === 'ready') {
    return o.mode === 'delivery' ? say('ready', 'Votre commande est prête', 'Your order is ready', ['Elle attend son livreur.', 'It is waiting for its rider.'])
      : say('ready', 'Votre commande est prête', 'Your order is ready', o.mode === 'takeaway' ? [`Venez la retirer · ${o.number}`, `Come and pick it up · ${o.number}`] : [o.number, o.number]);
  }
  if (step === 'delivered' || step === 'served') return say('ended', o.mode === 'delivery' ? 'Commande livrée' : 'Bon appétit !', o.mode === 'delivery' ? 'Order delivered' : 'Enjoy your meal!', o.mode === 'delivery' ? ['Bon appétit !', 'Enjoy your meal!'] : undefined);
  if (step !== 'on_the_way') return null;
  const { left, mins, part, total, live } = tripOf(o.delivery, origin, now);
  const ride = { part: Math.round(part * 1000) / 1000, left, total, mins, live };
  const who = o.delivery.rider;
  if (left !== null && left <= NEAR_KM) return { ...say('near', `${who || 'Votre livreur'} est tout près`, `${who || 'Your rider'} is very close`, ['Gardez votre téléphone à portée de main.', 'Keep your phone at hand.']), ride };
  const bar = `${'▰'.repeat(Math.round(part * 8))}${'▱'.repeat(8 - Math.round(part * 8))}`;
  const km = left === null ? null : `${left}`;
  return { ...say('on_the_way', mins ? `Arrivée dans ~${mins} min` : 'Votre commande est en route', mins ? `Arrives in ~${mins} min` : 'Your order is on the way',
    [[bar, km ? `${who || 'Livreur'} à ~${km.replace('.', ',')} km` : who ? `${who} est en route` : ''].filter(Boolean).join('  '),
      [bar, km ? `${who || 'Rider'} ~${km} km away` : who ? `${who} is on the way` : ''].filter(Boolean).join('  ')]), mins, ride };
}

/** Follows one order on this phone. `path`: the page the notification opens. */
export function followOrder(store, { companyId, module, orderId, batchId, view }, body) {
  const sub = validSubscription(body);
  const path = String(body?.path || '');
  if (!sub || !/^\/(?!\/)[\w\-/#%.~]{0,300}$/.test(path)) return null;
  const id = sha256(`${orderId}:${batchId}:${sub.endpoint}`).slice(0, 40);
  // What the page already shows is not announced again.
  return store.save(SUBS, { id, companyId, module, orderId, batchId, ...sub, path, step: guestNews(view)?.step || '', at: new Date().toISOString() });
}

export function unfollowOrder(store, { companyId, orderId, batchId }, endpoint) {
  store.remove(SUBS, companyId, sha256(`${orderId}:${batchId}:${endpoint}`).slice(0, 40));
}

/** The orders of this venue followed on a phone: [{ module, orderId }], each once. */
export const followedOrders = (store, companyId) => [...new Map(store.list(SUBS, companyId).map((s) => [`${s.module}:${s.orderId}`, { module: s.module, orderId: s.orderId }])).values()];

/**
 * An order changed: tells the phones following it. `viewOf(batchId)` is what the guest may see.
 * `leaving`: the guest puts this page away; the phone that follows it shows the order now.
 */
export function tellGuests(store, { company, module, orderId, origin, viewOf, leaving = '' }) {
  const subs = store.list(SUBS, company.id, (s) => s.orderId === orderId && s.module === module && (!leaving || s.batchId === leaving));
  for (const s of subs) {
    const view = viewOf(s.batchId);
    if (!view) { store.remove(SUBS, company.id, s.id); continue; }
    const news = guestNews(view, origin);
    if (!news) continue;
    const quiet = news.step === s.step;
    if (quiet && !(leaving && silentWorks(s.endpoint)) && !(news.step === 'on_the_way' && news.mins !== s.mins && silentWorks(s.endpoint) && Date.now() - Date.parse(s.at) >= QUIET_MS)) continue;
    const ended = ENDED.includes(view.status);
    if (ended) store.remove(SUBS, company.id, s.id);
    else store.save(SUBS, { ...s, step: news.step, mins: news.mins ?? null, at: new Date().toISOString() });
    const L = s.lang;
    deliver(s, JSON.stringify({ title: news.title[L], body: [news.body[L], company.name].filter(Boolean).join('\n'), url: s.path, tag: `order-${s.orderId}`, guest: true, quiet, lang: L, ...(news.ride ? { ride: news.ride } : {}), urgent: ['near', 'on_the_way'].includes(news.step) && !quiet }), vapidKeys(store))
      .then((status) => { if (status === 404 || status === 410) store.remove(SUBS, company.id, s.id); }).catch(() => {});
  }
}
