// What the guest reads in the notification of their order (src/guest-push.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { followedOrders, followOrder, guestNews, tellGuests, tripOf } from '../src/guest-push.js';

const origin = { lat: -4.2634, lng: 15.2429 };
const home = { lat: -4.2634, lng: 15.2829 };
const now = Date.parse('2026-12-23T20:00:00Z');
const order = (status, delivery = {}, more = {}) => ({ number: 'CMD-000004', mode: 'delivery', status, delivery: { rider: 'Serge', minutes: 20, location: home, onTheWayAt: '2026-12-23T19:55:00Z', riderAt: null, ...delivery }, ...more });

test('nothing before the kitchen starts, nor while the payment is awaited', () => {
  assert.equal(guestNews(order('received'), origin, now), null);
  assert.equal(guestNews(order('preparing', {}, { awaitingPayment: true }), origin, now), null);
  assert.equal(guestNews(order('preparing'), origin, now).title.fr, 'Votre commande est en préparation');
});

test('on the way: time left, distance and progress from the real position', () => {
  const far = guestNews(order('on_the_way', { riderAt: { lat: -4.2634, lng: 15.2629 } }), origin, now);
  assert.deepEqual([far.step, far.title.fr, far.body.fr], ['on_the_way', 'Arrivée dans ~10 min', '▰▰▰▰▱▱▱▱  Serge à ~2,9 km']);
  assert.equal(guestNews(order('on_the_way', { riderAt: { lat: -4.2634, lng: 15.2819 } }), origin, now).step, 'near');
  // Without a position: the time since they left, and no invented distance.
  const blind = guestNews(order('on_the_way'), origin, now);
  assert.deepEqual([blind.title.fr, blind.body.fr], ['Arrivée dans ~15 min', '▰▰▱▱▱▱▱▱  Serge est en route']);
  assert.deepEqual([blind.ride.live, blind.ride.part, blind.ride.left], [false, 0.25, null]);
  // Late: still coming, never shown as arrived.
  const late = tripOf(order('on_the_way', { onTheWayAt: '2026-12-23T18:00:00Z' }).delivery, origin, now);
  assert.ok(late.part > 0.9 && late.part < 0.96 && !late.live);
});

test('the end: delivered, picked up or cancelled', () => {
  assert.equal(guestNews(order('delivered'), origin, now).title.fr, 'Commande livrée');
  assert.equal(guestNews({ ...order('ready'), mode: 'takeaway' }, origin, now).body.fr, 'Venez la retirer · CMD-000004');
  assert.equal(guestNews(order('cancelled'), origin, now).step, 'cancelled');
});

test('put away, the order shows at once; an unchanged one stays silent otherwise', async () => {
  const kept = new Map(); // the few store calls it needs
  const store = {
    save: (coll, r) => { kept.set(`${coll}:${r.id}`, r); return r; }, remove: (coll, _c, id) => kept.delete(`${coll}:${id}`),
    list: (coll, _c, ok = () => true) => [...kept].filter(([k]) => k.startsWith(`${coll}:`)).map(([, v]) => v).filter(ok), find: (coll, _c, id) => kept.get(`${coll}:${id}`) || null,
  };
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const sub = (host) => ({ endpoint: `https://${host}/send/abc`, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') }, path: '/r/chez-nous/suivi/k', lang: 'fr' });
  const view = order('on_the_way', { onTheWayAt: new Date(Date.now() - 5 * 60e3).toISOString() });
  for (const host of ['fcm.googleapis.com', 'web.push.apple.com']) assert.ok(followOrder(store, { companyId: 'c', module: 'restaurant', orderId: 'o', batchId: 'b', view }, sub(host)));
  assert.deepEqual(followedOrders(store, 'c'), [{ module: 'restaurant', orderId: 'o' }]);
  const sent = []; const real = globalThis.fetch;
  globalThis.fetch = async (url) => { sent.push(new URL(url).hostname); return { status: 201 }; };
  const tell = async (more) => { sent.length = 0; tellGuests(store, { company: { id: 'c', name: 'Chez nous' }, module: 'restaurant', orderId: 'o', origin, viewOf: () => view, ...more }); await new Promise((r) => setTimeout(r, 30)); return [...sent]; };
  try {
    assert.deepEqual(await tell({}), []);
    assert.deepEqual(await tell({ leaving: 'b' }), ['fcm.googleapis.com']); // an iPhone or a Mac would ring
    assert.deepEqual(await tell({ leaving: 'other' }), []);
  } finally { globalThis.fetch = real; }
});
