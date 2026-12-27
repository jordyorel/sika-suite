// The Sika app for guests: the directory of venues, and the tables asked for from the app.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { approve, testStore } from './pg.js';
import { createApp } from '../src/app.js';
import { nightOf } from '../src/venue.js';
import { pushesInFlight } from '../src/push.js';

let server;
let base;
let store;
let app;
const call = async (method, path, { token, body, ip, code } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(ip ? { 'x-forwarded-for': ip } : {}), ...(code ? { 'x-sika-test': code } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
let n = 0;
async function venue(type) {
  n += 1;
  const reg = await call('POST', '/api/auth/register', { ip: `10.0.0.${n}`, body: { companyName: `${type} ${n}`, name: 'Patron', email: `${type}${n}@test.io`, password: 'Password123', establishmentType: type } });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  approve(store, reg.body.company.id);
  const owner = reg.body.token;
  return { owner, company: reg.body.company };
}

before(async () => {
  store = testStore();
  app = createApp({ store, testCode: 'ESSAI-1234-ABCD', publicDir: new URL('../public', import.meta.url).pathname });
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((r) => server.close(r));
  store.close();
});

test('Sika app: the directory lists the three kinds of venue, with their nights, unless they hide', async () => {
  const resto = await venue('restaurant');
  const lounge = await venue('lounge');
  const club = await venue('nightclub');
  const ids = async (query = '') => (await call('GET', `/api/public/directory${query}`)).body;
  const online = { enabled: true, takeaway: true, payOnPickup: true, schedule: Array.from({ length: 7 }, () => ({ open: '00:00', close: '00:00' })) };
  // Before they sell online, a restaurant and a lounge are not in the app; a nightclub is.
  let found = (await ids()).venues.map((v) => v.companyId);
  assert.deepEqual([found.includes(resto.company.id), found.includes(lounge.company.id), found.includes(club.company.id)], [false, false, true]);
  for (const v of [resto, lounge]) assert.equal((await call('PUT', '/api/company', { token: v.owner, body: { online } })).status, 200);
  const day = nightOf(new Date(Date.now() + 2 * 864e5).toISOString());
  const night = await call('POST', '/api/m/bar/events', { token: club.owner, body: { name: 'Nuit blanche', date: day, time: '23:00', ticketPrice: 5000, status: 'planned' } });
  await call('POST', '/api/m/bar/events', { token: club.owner, body: { name: 'Passée', date: day, status: 'finished' } });
  const all = await ids();
  const byId = new Map(all.venues.map((v) => [v.companyId, v]));
  assert.deepEqual([resto, lounge, club].map((v) => byId.get(v.company.id)?.type), ['restaurant', 'lounge', 'nightclub']);
  assert.deepEqual([byId.get(resto.company.id).open, byId.get(resto.company.id).takeaway, byId.get(resto.company.id).bookings], [true, true, true]);
  assert.deepEqual([byId.get(club.company.id).open, byId.get(club.company.id).takeaway, byId.get(club.company.id).delivery], [null, false, null]);
  assert.deepEqual(all.nights.filter((x) => x.venue.companyId === club.company.id).map((x) => [x.id, x.name, x.time, x.price]), [[night.body.id, 'Nuit blanche', '23:00', 5000]]);
  // The venue leaves the app from its own settings.
  assert.equal((await call('PUT', '/api/company', { token: club.owner, body: { appVisible: false } })).status, 200);
  found = await ids();
  assert.equal(found.venues.some((v) => v.companyId === club.company.id) || found.nights.some((x) => x.venue.companyId === club.company.id), false);
});

test('Sika app: a hidden test venue shows only with the test code of the server', async () => {
  const [club, other, hotel] = [await venue('nightclub'), await venue('nightclub'), await venue('hotel')];
  for (const v of [club, other, hotel]) await call('PUT', '/api/company', { token: v.owner, body: { appVisible: false } });
  for (const v of [club, hotel]) store.saveCompany({ ...store.getCompany(v.company.id), testVenue: true });
  const sees = async (code) => {
    const { venues } = (await call('GET', '/api/public/directory', { code })).body;
    return [club, other].map((v) => venues.some((x) => x.companyId === v.company.id));
  };
  assert.deepEqual(await sees(), [false, false]);
  assert.deepEqual(await sees('ESSAI-0000-ABCD'), [false, false]);
  assert.deepEqual(await sees('essai 1234 abcd'), [true, false], 'a venue hidden by its owner stays hidden');
  await call('PUT', '/api/company', { token: hotel.owner, body: { mobileMoney: { mtn: { enabled: true, merchant: '06 555 12 34', name: 'H' } } } });
  const bookings = async (code) => (await call('GET', `/api/public/hotel/${hotel.company.id}/rooms`, { code })).body.bookings;
  assert.deepEqual([await bookings(), await bookings('ESSAI-1234-ABCD')], [false, true]);
  assert.deepEqual([(await call('GET', '/api/public/test-access')).status, (await call('GET', '/api/public/test-access', { code: 'ESSAI1234ABCD' })).status], [403, 200]);
});

test('Sika app: a table is asked for, confirmed by the venue, and cancelled by the guest', async () => {
  const { owner, company } = await venue('lounge');
  const pub = `/api/public/bar/${company.id}`;
  const day = nightOf(new Date(Date.now() + 2 * 864e5).toISOString());
  const ask = (over = {}) => ({ clientKey: `reservation-${Math.random().toString(36).slice(2)}-0001`, customer: { name: 'Merveille', phone: '+242 06 444 22 11' }, date: day, time: '20:00', people: 4, notes: 'Anniversaire', ...over });
  const first = ask();
  const made = await call('POST', `${pub}/book`, { body: first });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.deepEqual([made.body.status, made.body.people, made.body.time], ['pending', 4, '20:00']);
  // The same request sent again (bad network) books once.
  assert.equal((await call('POST', `${pub}/book`, { body: first })).status, 200);
  const list = () => call('GET', '/api/m/bar/reservations', { token: owner });
  let rows = (await list()).body;
  assert.deepEqual(rows.map((r) => [r.name, r.phone, r.status, r.notes]), [['Merveille', '+242064442211', 'pending', 'Anniversaire']]);
  // The venue confirms and gives a table: the guest sees it.
  const table = (await call('POST', '/api/m/bar/tables', { token: owner, body: { name: 'VIP 1', seats: 6 } })).body;
  assert.equal((await call('PUT', `/api/m/bar/reservations/${rows[0].id}`, { token: owner, body: { status: 'confirmed', tableId: table.id } })).status, 200);
  const seen = (await call('GET', `${pub}/book/${first.clientKey}`)).body;
  assert.deepEqual([seen.status, seen.tableName, 'phone' in seen], ['confirmed', 'VIP 1', false]);
  assert.equal((await call('GET', `${pub}/book/une-autre-cle-inconnue`)).status, 404);
  assert.deepEqual([(await call('POST', `${pub}/book/${first.clientKey}/cancel`)).body.status, (await list()).body[0].status], ['cancelled', 'cancelled']);
  // Refused: no name, a time gone by, too many people, an unknown night.
  assert.equal((await call('POST', `${pub}/book`, { body: ask({ customer: { name: '', phone: '' } }) })).status, 400);
  assert.equal((await call('POST', `${pub}/book`, { body: ask({ date: '2020-01-01' }) })).body.error.code, 'past');
  assert.equal((await call('POST', `${pub}/book`, { body: ask({ people: 500 }) })).status, 400);
  assert.equal((await call('POST', `${pub}/book`, { body: ask({ eventId: 'nope' }) })).body.error.code, 'night_not_found');
  // A night: its own date is used, and three unanswered requests are the most one phone can leave.
  const night = (await call('POST', '/api/m/bar/events', { token: owner, body: { name: 'Afro', date: day, time: '22:00', status: 'planned' } })).body;
  const forNight = await call('POST', `${pub}/book`, { body: ask({ eventId: night.id, date: '', time: '00:30' }) });
  assert.deepEqual([forNight.status, forNight.body.date, forNight.body.event], [201, day, 'Afro']);
  await call('POST', `${pub}/book`, { body: ask() });
  await call('POST', `${pub}/book`, { body: ask() });
  assert.equal((await call('POST', `${pub}/book`, { body: ask() })).body.error.code, 'too_many_bookings');
});

test('Sika app: no table is booked while the restaurant is closed', async () => {
  const { owner, company } = await venue('restaurant');
  await call('PUT', '/api/company', { token: owner, body: { online: { enabled: true, takeaway: true, payOnPickup: true, schedule: Array.from({ length: 7 }, () => ({ open: '11:00', close: '23:00' })) } } });
  const date = nightOf(new Date(Date.now() + 2 * 864e5).toISOString());
  const at = (time, i) => call('POST', `/api/public/restaurant/${company.id}/book`, { body: { clientKey: `cle-de-reservation-${i}`, customer: { name: 'Paul', phone: '064442211' }, date, time, people: 2 } });
  assert.equal((await at('04:00', 1)).body.error.code, 'venue_closed');
  assert.equal((await at('12:30', 2)).status, 201);
});

test('Sika app: a nightclub keeps its prices for the guests at its tables', async () => {
  const club = await venue('nightclub');
  const lounge = await venue('lounge');
  const price = 25000;
  for (const v of [club, lounge]) {
    const category = (await call('POST', '/api/m/bar/categories', { token: v.owner, body: { name: 'Bouteilles' } })).body;
    const made = await call('POST', '/api/m/bar/products', { token: v.owner, body: { name: 'Bouteille Sika', price, kind: 'bottle', categoryId: category.id, available: true } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
  }
  const online = { enabled: true, takeaway: true, payOnPickup: true, schedule: Array.from({ length: 7 }, () => ({ open: '00:00', close: '00:00' })) };
  assert.equal((await call('PUT', '/api/company', { token: lounge.owner, body: { online } })).status, 200);
  const table = (await call('POST', '/api/m/bar/tables', { token: club.owner, body: { name: 'VIP 1', seats: 6 } })).body;
  const { key } = (await call('GET', '/api/m/bar/qr-codes', { token: club.owner })).body.find((x) => x.id === table.id);
  const pub = (v) => `/api/public/bar/${v.company.id}`;
  const { pass } = (await call('GET', `${pub(club)}/visit?table=${key}`)).body;
  const seen = async (v) => {
    const { venues } = (await call('GET', '/api/public/directory')).body;
    const { dishes } = (await call('GET', '/api/public/directory?q=bouteille')).body;
    const far = await fetch(`${base}${pub(v)}/menu`).then((r) => r.json());
    return [venues.find((x) => x.companyId === v.company.id).top.price, dishes.find((x) => x.venue.companyId === v.company.id).price, far.products[0].price];
  };
  const atTable = async (headers) => (await (await fetch(`${base}${pub(club)}/menu?table=${key}`, { headers })).json()).products[0].price;
  assert.deepEqual(await seen(club), [price, price, price]); // shown unless the venue says otherwise
  for (const v of [club, lounge]) assert.equal((await call('PUT', '/api/company', { token: v.owner, body: { remotePrices: false } })).body.remotePrices, false);
  assert.deepEqual(await seen(club), [null, null, null]);
  // The table's link without a scan is still from afar; at the table, guests order and see them.
  assert.deepEqual([await atTable({}), await atTable({ 'x-sika-visit': pass })], [null, price]);
  // Only nightclubs: the others sell from afar.
  assert.deepEqual(await seen(lounge), [price, price, price]);
});

test('Sika app: while the venue is closed, an order is taken for later, at a time of the next service', async () => {
  const { owner, company } = await venue('restaurant');
  const api = (method, path, body) => call(method, path, { token: owner, body });
  const cat = await api('POST', '/api/m/restaurant/categories', { name: 'Plats' });
  const dish = await api('POST', '/api/m/restaurant/products', { name: 'Poulet', price: 3000, available: true, categoryId: cat.body.id });
  assert.equal(dish.status, 201, JSON.stringify(dish.body));
  // Opens in three hours, for four hours (the venue's clock is one hour ahead of UTC).
  const clock = (ms) => new Date(Date.now() + 3600e3 + ms).toISOString().slice(11, 16);
  const online = { enabled: true, takeaway: true, payOnPickup: true, prepMinutes: 30, schedule: Array.from({ length: 7 }, () => ({ open: clock(3 * 3600e3), close: clock(7 * 3600e3) })) };
  const set = await api('PUT', '/api/company', { online, mobileMoney: { mtn: { enabled: true, merchant: '123456', name: 'Resto' } } });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  const pub = `/api/public/restaurant/${company.id}`;
  const info = (await call('GET', `${pub}/menu`)).body.online;
  assert.equal(info.open, false);
  const opens = Date.parse(info.next.opens);
  assert.ok(Math.abs(opens - Date.now() - 3 * 3600e3) < 120e3, info.next.opens);
  assert.equal(Date.parse(info.next.closes) - opens, 4 * 3600e3);
  const send = (over) => call('POST', `${pub}/order`, { body: { clientKey: `programmee-${Math.random().toString(36).slice(2)}-000001`, mode: 'takeaway', items: [{ productId: dish.body.id, qty: 1 }], payment: 'counter', customer: { name: 'Merveille', phone: '+242 06 444 22 11' }, ...over } });
  const at = (minutes) => new Date(opens + minutes * 60e3).toISOString();
  // Now, before the kitchen can be ready, or after closing: refused.
  assert.equal((await send({})).body.error.code, 'venue_closed');
  for (const wrong of [at(5), at(5 * 60), 'demain']) assert.equal((await send({ scheduledFor: wrong })).body.error.code, 'time_unavailable', wrong);
  const made = await send({ scheduledFor: at(60) });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.deepEqual(made.body.batch.scheduled, { for: at(60), opens: info.next.opens });
  // The kitchen sees it with its time, and nothing rings before it is time to begin.
  const seen = (await api('GET', '/api/m/restaurant/kitchen')).body;
  assert.deepEqual([seen.length, seen[0].scheduled.for, seen[0].scheduled.start], [1, at(60), at(30)]);
  assert.equal((await api('GET', '/api/m/restaurant/alerts')).body.toCook.length, 0);
  // Paid in advance: nobody can check the money while the venue is closed, so it does not expire that night.
  const paid = await send({ scheduledFor: at(90), payment: 'mtn' });
  assert.equal(paid.status, 201, JSON.stringify(paid.body));
  const orders = store.list('restaurant_orders', company.id);
  const held = orders.find((o) => o.id === paid.body.id);
  store.save('restaurant_orders', { ...held, openedAt: new Date(Date.now() - 5 * 3600e3).toISOString() });
  const open = async () => { await api('GET', '/api/m/restaurant/alerts'); return (await api('GET', '/api/m/restaurant/orders?status=open')).body.map((o) => o.id); };
  assert.ok((await open()).includes(held.id));
  // Time to begin was an hour ago and the money never came: cancelled.
  const old = (h) => new Date(Date.now() - h * 3600e3).toISOString();
  store.save('restaurant_orders', { ...held, openedAt: old(9), scheduled: { for: old(0), start: old(1), opens: old(3) } });
  assert.ok(!(await open()).includes(held.id));
});

test('Sika app: a delivery for later is worked out backwards; the venue calls its riders, or the clock when it is set to', async (t) => {
  t.after(() => { delete process.env.SIKA_AUTO_RIDERS; });
  const { owner, company } = await venue('restaurant');
  const api = (method, path, body, token = owner) => call(method, path, { token, body });
  const cat = await api('POST', '/api/m/restaurant/categories', { name: 'Plats' });
  const dish = await api('POST', '/api/m/restaurant/products', { name: 'Poulet', price: 3000, available: true, categoryId: cat.body.id });
  const clock = (ms) => new Date(Date.now() + 3600e3 + ms).toISOString().slice(11, 16);
  const spot = { lat: -4.2634, lng: 15.2429 };
  const online = { enabled: true, delivery: true, prepMinutes: 20, pricing: 'distance', origin: spot, tiers: [{ km: 6, fee: 1000, minutes: 15 }], schedule: Array.from({ length: 7 }, () => ({ open: clock(3 * 3600e3), close: clock(7 * 3600e3) })) };
  assert.equal((await api('PUT', '/api/company', { online, mobileMoney: { mtn: { enabled: true, merchant: '123456', name: 'Resto' } } })).status, 200);
  const rider = async (name, phone) => {
    const made = await api('POST', '/api/members', { name, phone, role: 'driver', password: 'Password123' });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return (await call('POST', '/api/auth/login', { ip: '10.9.9.9', body: { phone, email: phone, password: 'Password123' } })).body.token;
  };
  const near = await rider('Junior', '+242 06 810 00 01');
  const far = await rider('Serge', '+242 06 810 00 02');
  await api('POST', '/api/m/restaurant/rider/position', { lat: spot.lat - 0.004, lng: spot.lng }, near);
  await api('POST', '/api/m/restaurant/rider/position', { lat: spot.lat - 0.03, lng: spot.lng }, far);
  const pub = `/api/public/restaurant/${company.id}`;
  const opens = Date.parse((await call('GET', `${pub}/menu`)).body.online.next.opens);
  const make = async () => {
    const made = await call('POST', `${pub}/order`, { body: { clientKey: `livraison-${Math.random().toString(36).slice(2)}-000001`, mode: 'delivery', payment: 'mtn', scheduledFor: new Date(opens + 60 * 60e3).toISOString(), items: [{ productId: dish.body.id, qty: 1 }], customer: { name: 'Ana', phone: '06 444 22 11' }, delivery: { address: '', location: { lat: spot.lat - 0.01, lng: spot.lng }, label: 'Avenue de la Paix, Moungali' } } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const o = (await api('GET', `/api/m/restaurant/orders/${made.body.id}`)).body;
    await api('POST', `/api/m/restaurant/orders/${o.id}/batches/${o.batches[0].id}/mobile-money`, { action: 'confirm' });
    return o.id;
  };
  const read = async (oid) => (await api('GET', `/api/m/restaurant/orders/${oid}`)).body;
  const list = async (token) => (await api('GET', '/api/m/restaurant/deliveries', undefined, token)).body.map((o) => o.id);
  // The clock moved on by as many minutes, for this order.
  const later = async (oid, minutes) => {
    const o = await read(oid);
    store.save('restaurant_orders', { ...o, scheduled: Object.fromEntries(Object.entries(o.scheduled).map(([k, v]) => [k, new Date(Date.parse(v) - minutes * 60e3).toISOString()])) });
  };
  const oid = await make();
  const { scheduled } = await read(oid);
  const before = (iso) => (Date.parse(scheduled.for) - Date.parse(iso)) / 60e3;
  // 15 minutes of road and 5 of margin; the rider 10 minutes before leaving, the kitchen 20.
  assert.deepEqual([before(scheduled.leave), before(scheduled.call), before(scheduled.start)], [20, 30, 40]);
  // Too early: only the team sees it, even when the dishes are ready.
  const ready = async (id) => { const { items } = await read(id); for (const status of ['preparing', 'ready']) await api('PATCH', `/api/m/restaurant/orders/${id}/items/${items[0].id}`, { status }); };
  await ready(oid);
  app.watch();
  assert.deepEqual([(await list(owner)).length, (await list(near)).length, (await read(oid)).delivery.offer], [1, 0, undefined]);
  assert.equal((await api('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { take: true }, near)).body.error.code, 'run_too_early');
  // The venue decides: whatever the hour, riders hear of it once it is offered, or given to one of them.
  const raw = await make();
  const toCall = (Date.parse(scheduled.call) - Date.now()) / 60e3 + 0.5;
  await later(oid, toCall + 9);
  app.watch();
  assert.deepEqual([await list(near), (await read(oid)).delivery.offer], [[], undefined]);
  assert.equal((await api('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { offer: true }, near)).body.error.code, 'not_your_run');
  assert.equal((await api('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { offer: true })).body.delivery.offer.name, 'Junior');
  assert.deepEqual([await list(near), await list(far)], [[oid], []]);
  const serge = (await api('GET', '/api/m/restaurant/riders')).body.find((x) => x.name === 'Serge');
  await api('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { driverId: serge.id });
  assert.deepEqual([await list(near), await list(far)], [[], [oid]]);
  assert.deepEqual((await api('GET', '/api/m/restaurant/alerts', undefined, far)).body.called.map((o) => o.id), [oid]);
  assert.equal((await api('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { offer: true })).body.error.code, 'run_closed');
  // Called by the clock (off by default): the nearest rider first, though it is not cooked yet.
  process.env.SIKA_AUTO_RIDERS = 'on';
  await later(raw, toCall);
  app.watch();
  assert.equal((await read(raw)).delivery.offer.name, 'Junior');
  assert.deepEqual([await list(near), await list(far)], [[raw], [oid]]); // Serge keeps his own
  assert.deepEqual((await api('GET', '/api/m/restaurant/alerts', undefined, near)).body.called.map((o) => o.id), [raw]);
  assert.deepEqual((await api('GET', '/api/m/restaurant/alerts')).body.called, []);
  // Nobody takes it and it must leave in five minutes: the team is told, until someone has it.
  await later(raw, 5);
  app.watch();
  assert.ok((await read(raw)).delivery.noRiderAt);
  assert.deepEqual((await api('GET', '/api/m/restaurant/alerts')).body.called.map((o) => [o.id, o.alone]), [[raw, true]]);
  assert.equal((await api('PATCH', `/api/m/restaurant/orders/${raw}/delivery`, { take: true }, near)).body.delivery.driver, 'Junior');
  assert.deepEqual((await api('GET', '/api/m/restaurant/alerts')).body.called, []);
});

test('Sika app: whatever the venue, a booking rings in Suite and on the phones, and so does a guest giving it up', async () => {
  const day = (d) => nightOf(new Date(Date.now() + d * 864e5).toISOString());
  const realFetch = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, opts) => { if (!String(url).startsWith('https://fcm.googleapis.com/')) return realFetch(url, opts); sent.push([String(url), opts.headers.TTL]); return new Response(null, { status: 201 }); };
  try {
    for (const type of ['restaurant', 'bar', 'lounge', 'nightclub', 'hotel']) {
      const { owner, company } = await venue(type);
      const mod = type === 'restaurant' ? 'restaurant' : type === 'hotel' ? 'hotel' : 'bar';
      const pub = `/api/public/${mod}/${company.id}`;
      const alerts = async () => (await call('GET', `/api/m/${mod}/alerts`, { token: owner })).body;
      const ecdh = crypto.createECDH('prime256v1');
      ecdh.generateKeys();
      const endpoint = `https://fcm.googleapis.com/fcm/send/${type}`;
      assert.equal((await call('POST', '/api/push/subscribe', { token: owner, body: { endpoint, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } } })).status, 200);
      const pushed = async () => { await pushesInFlight(); return sent.filter(([url]) => url === endpoint); };
      const clientKey = `cle-de-notification-${type}`;
      const customer = { name: 'Merveille', phone: '+242 06 555 44 33' };
      let what = { date: day(2), time: '20:00', people: 4 };
      if (type === 'hotel') {
        const rooms = (await call('POST', '/api/m/hotel/roomtypes', { token: owner, body: { name: 'Standard', price: 30000, capacity: 2, onApp: true } })).body;
        for (const name of ['101', '102']) assert.equal((await call('POST', '/api/m/hotel/rooms', { token: owner, body: { name, typeId: rooms.id } })).status, 201);
        assert.equal((await call('PUT', '/api/company', { token: owner, body: { mobileMoney: { mtn: { enabled: true, merchant: '000111' } } } })).status, 200);
        what = { checkin: day(2), checkout: day(3), typeId: rooms.id, adults: 1, pay: 'mtn' };
      }
      const list = type === 'hotel' ? 'requests' : 'bookings';
      assert.deepEqual([(await alerts())[list], (await alerts()).bookingsOff], [[], []], type);
      assert.equal((await call('POST', `${pub}/book`, { body: { clientKey, customer, ...what } })).status, 201, type);
      // A room is not booked until its guest says it is paid for.
      if (type === 'hotel') {
        assert.deepEqual([(await alerts()).requests, (await pushed()).length], [[], 0]);
        assert.equal((await call('POST', `${pub}/book/${clientKey}/paid`, { body: {} })).status, 200);
      }
      const waiting = await alerts();
      assert.deepEqual([waiting[list].map((x) => x.name), waiting.bookingsOff], [['Merveille'], []], type);
      assert.deepEqual((await pushed()).map(([, ttl]) => ttl), ['86400'], `${type}: the phone, even turned on later`);
      if (type === 'hotel') await call('POST', `${pub}/book/${clientKey}/paid`, { body: { sent: false } });
      assert.equal((await call('POST', `${pub}/book/${clientKey}/cancel`, { body: {} })).status, 200);
      const after = await alerts();
      assert.deepEqual([after[list], after.bookingsOff.map((x) => x.name)], [[], ['Merveille']], type);
      assert.equal((await pushed()).length, 2, type);
    }
  } finally { globalThis.fetch = realFetch; }
});
