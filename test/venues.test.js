// Kinds of venue: restaurant, lounge bar (bar + kitchen), nightclub (the door, VIP, bottles, no kitchen).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { approve, testStore } from './pg.js';
import { createApp, themeOf } from '../src/app.js';
import { buildDemo } from '../src/demo.js';
import { buildNightDemo } from '../src/demo-night.js';
import { hashPassword, sha256 } from '../src/security.js';
import { nightOf, stationFor } from '../src/venue.js';

const demoImg = new URL('../scripts/demo-img', import.meta.url).pathname;
let server;
let base;
let store;
/** Someone with one of the floor roles, as in the demo: these can no longer be created in the app. */
const hire = async (token, { password, ...who }) => {
  const u = store.insertUser({ ...who, companyId: store.getUser(store.getSession(sha256(token)).userId).companyId, passwordHash: hashPassword(password), active: true });
  return { status: 201, body: u };
};
const call = async (method, path, { token, body, ip } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(ip ? { 'x-forwarded-for': ip } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
let n = 0;
async function venue(type) {
  n += 1;
  const reg = await call('POST', '/api/auth/register', { body: { companyName: `${type} ${n}`, name: 'Patron', email: `${type}${n}@test.io`, password: 'Password123', establishmentType: type } });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  approve(store, reg.body.company.id);
  const owner = reg.body.token;
  const member = async (role) => {
    const email = `${role}${n}@test.io`;
    assert.equal((await hire(owner, { name: role, email, role, password: 'Password123' })).status, 201);
    return (await call('POST', '/api/auth/login', { body: { email, password: 'Password123' } })).body.token;
  };
  return { owner, member, company: reg.body.company };
}

before(async () => {
  store = testStore();
  const app = createApp({ store, publicDir: new URL('../public', import.meta.url).pathname,
    demo: { ensure: (kind = 'restaurant') => (kind === 'restaurant' ? buildDemo(store, { imgDir: demoImg }) : buildNightDemo(store, { imgDir: demoImg, kind })) } });
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((r) => server.close(r));
  store.close();
});

test('stations: drinks go to the bar, dishes to the kitchen, unless the product says otherwise', () => {
  const resto = { establishmentType: 'restaurant' };
  assert.equal(stationFor(resto, { kind: 'food' }), 'kitchen');
  assert.equal(stationFor(resto, { kind: 'cocktail' }), 'bar');
  assert.equal(stationFor(resto, { kind: 'dessert', station: 'bar' }), 'bar');
  assert.equal(stationFor({ establishmentType: 'nightclub' }, { kind: 'food' }), 'bar', 'no kitchen in a club');
  assert.equal(stationFor({ establishmentType: 'lounge', kitchen: false }, { kind: 'food' }), 'bar');
  assert.equal(stationFor({ establishmentType: 'lounge' }, { kind: 'food' }), 'kitchen');
  // A night runs until 6 a.m. (UTC+1 here: 4 a.m. UTC is 5 a.m. in Brazzaville).
  assert.equal(nightOf('2026-12-19T04:00:00.000Z'), '2026-12-18');
  assert.equal(nightOf('2026-12-19T22:00:00.000Z'), '2026-12-19');
});

test('lounge bar: the cook gets the dishes, the barman the drinks; the kitchen can be switched off', async () => {
  const { owner, member, company } = await venue('lounge');
  assert.equal(company.profile.kitchen, true);
  const cook = await member('kitchen');
  const barman = await member('barman');
  const waiter = await member('waiter');
  const cat = (await call('POST', '/api/m/bar/categories', { token: owner, body: { name: 'Carte' } })).body.id;
  const grill = (await call('POST', '/api/m/bar/products', { token: owner, body: { name: 'Brochettes', categoryId: cat, price: 4000, kind: 'food', available: true } })).body.id;
  const mojito = (await call('POST', '/api/m/bar/products', { token: owner, body: { name: 'Mojito', categoryId: cat, price: 4500, kind: 'cocktail', available: true } })).body.id;
  const tb = (await call('POST', '/api/m/bar/tables', { token: owner, body: { name: 'L1', zone: 'Lounge', seats: 4 } })).body.id;
  const o = await call('POST', '/api/m/bar/orders', { token: waiter, body: { tableId: tb, items: [{ productId: grill, qty: 1 }, { productId: mojito, qty: 2 }] } });
  assert.equal(o.status, 201);
  const kit = await call('GET', '/api/m/bar/kitchen?station=kitchen', { token: cook });
  assert.equal(kit.status, 200, 'the cook works in a lounge');
  assert.deepEqual(kit.body.map((i) => i.name), ['Brochettes']);
  const bar = await call('GET', '/api/m/bar/kitchen?station=bar', { token: barman });
  assert.deepEqual(bar.body.map((i) => i.name), ['Mojito']);
  assert.equal((await call('GET', '/api/m/bar/kitchen?station=bar', { token: cook })).status, 403);
  const dish = o.body.items.find((i) => i.name === 'Brochettes');
  const drink = o.body.items.find((i) => i.name === 'Mojito');
  assert.equal((await call('PATCH', `/api/m/bar/orders/${o.body.id}/items/${drink.id}`, { token: cook, body: { status: 'preparing' } })).status, 403);
  assert.equal((await call('PATCH', `/api/m/bar/orders/${o.body.id}/items/${dish.id}`, { token: cook, body: { status: 'preparing' } })).status, 200);
  assert.equal((await call('PATCH', `/api/m/bar/orders/${o.body.id}/items/${drink.id}`, { token: barman, body: { status: 'preparing' } })).status, 200);
  const cookAlerts = (await call('GET', '/api/m/bar/alerts', { token: cook })).body;
  assert.equal(cookAlerts.cooking, 1);
  assert.deepEqual(cookAlerts.stations, { kitchen: 1, bar: 0 });
  // The owner sees both screens: each one keeps its own badge.
  const ownAlerts = (await call('GET', '/api/m/bar/alerts', { token: owner })).body;
  assert.deepEqual(ownAlerts.stations, { kitchen: 1, bar: 2 }, 'counted by quantity: 2 × Mojito');
  // The badge is what each screen's header shows: the same items, by quantity.
  for (const station of ['kitchen', 'bar']) {
    const screen = (await call('GET', `/api/m/bar/kitchen?station=${station}`, { token: owner })).body;
    assert.equal(ownAlerts.stations[station], screen.reduce((n, i) => n + i.qty, 0), station);
  }
  assert.equal((await call('GET', '/api/m/bar/alerts', { token: barman })).body.stations.bar, 2);
  // Reservations and events exist in a bar too.
  const ev = await call('POST', '/api/m/bar/events', { token: owner, body: { name: 'Samedi DJ', date: '2026-12-19', status: 'planned' } });
  assert.equal(ev.status, 201);
  const res = await call('POST', '/api/m/bar/reservations', { token: owner, body: { name: 'Awa', date: '2026-12-19', time: '21:00', people: 6, tableId: tb, eventId: ev.body.id, status: 'confirmed' } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  // No kitchen: everything goes to the bar.
  assert.equal((await call('PUT', '/api/company', { token: owner, body: { kitchen: false } })).status, 200);
  const me = (await call('GET', '/api/auth/me', { token: owner })).body;
  assert.equal(me.company.profile.kitchen, false);
  const o2 = await call('POST', '/api/m/bar/orders', { token: waiter, body: { items: [{ productId: grill, qty: 1 }] } });
  assert.equal(o2.body.items[0].station, 'bar');
  assert.ok((await call('GET', '/api/m/bar/kitchen?station=bar', { token: barman })).body.some((i) => i.orderId === o2.body.id));
});

test('nightclub: no kitchen, no delivery, no online orders; VIP tables and bottles, paid like any table', async () => {
  const { owner, member, company } = await venue('nightclub');
  assert.deepEqual([company.profile.kitchen, company.profile.delivery, company.profile.online], [false, false, false]);
  assert.equal(company.profile.door, undefined, 'no door screen');
  const cashier = await member('cashier');
  const barman = await member('barman');
  const cat = (await call('POST', '/api/m/bar/categories', { token: owner, body: { name: 'Bouteilles' } })).body.id;
  const moet = (await call('POST', '/api/m/bar/products', { token: owner, body: { name: 'Moët', categoryId: cat, price: 120000, kind: 'bottle', available: true } })).body.id;
  const deliv = await call('POST', '/api/m/bar/orders', { token: owner, body: { type: 'delivery', items: [{ productId: moet, qty: 1 }], delivery: { phone: '+242061112233', address: 'Moungali' } } });
  assert.equal(deliv.status, 400);
  assert.equal(deliv.body.error.code, 'no_delivery');
  const online = await call('PUT', '/api/company', { token: owner, body: { online: { enabled: true, slug: `club-${n}`, takeaway: true } } });
  assert.equal(online.status, 400);
  assert.equal((await call('GET', '/api/m/bar/door', { token: owner })).status, 404, 'the door screen is gone');
  // A VIP table is a table marked VIP: bottles counted, paid like any other, no minimum.
  const box = (await call('POST', '/api/m/bar/tables', { token: owner, body: { name: 'Carré Or', zone: 'VIP', seats: 10, vip: true } })).body.id;
  const o = (await call('POST', '/api/m/bar/orders', { token: barman, body: { tableId: box, items: [{ productId: moet, qty: 2 }] } })).body;
  assert.equal(o.items[0].station, 'bar');
  const plan = (await call('GET', '/api/m/bar/plan', { token: owner })).body.find((x) => x.id === box);
  assert.deepEqual([plan.vip, plan.bottles, plan.total, plan.minSpend], [true, 2, 240000, undefined]);
  const paid = await call('POST', `/api/m/bar/orders/${o.id}/pay`, { token: cashier, body: { payments: [{ method: 'cash', amount: 240000 }] } });
  assert.equal(paid.status, 200);
  const after = (await call('GET', `/api/m/bar/orders/${o.id}`, { token: owner })).body;
  assert.deepEqual([after.status, after.total, after.items.length], ['paid', 240000, 1]);
  const kpis = (await call('GET', '/api/m/bar/summary', { token: owner })).body.kpis;
  assert.ok(!kpis.some((k) => k.key === 'door' || k.key === 'doorRevenue'));
  const closing = (await call('GET', '/api/m/bar/closing', { token: cashier })).body;
  assert.equal(closing.total, 240000);
  assert.equal(closing.door, undefined);
});

test('demo: three choices, each its own fictional venue and private copy', async () => {
  const start = (kind, token, ip) => call('POST', '/api/demo/start', { body: { kind }, token, ip });
  const club = await start('nightclub', null, '10.1.0.1');
  assert.equal(club.status, 200, JSON.stringify(club.body));
  assert.equal(club.body.company.name, 'Club Mosaïque');
  assert.equal(club.body.company.profile.kitchen, false);
  assert.equal(club.body.company.online.enabled, false);
  const status = (await call('GET', '/api/demo/status', { token: club.body.token })).body;
  assert.equal(status.kind, 'nightclub');
  assert.ok(status.roles.some((r) => r.role === 'barman'));
  assert.ok(!status.roles.some((r) => r.role === 'kitchen' || r.role === 'driver' || r.role === 'door'), 'no cook, rider or door in a club');
  const plan = (await call('GET', '/api/m/bar/plan', { token: club.body.token })).body;
  assert.ok(plan.some((tb) => tb.vip && tb.bottles > 0), 'VIP tables with bottles in service');
  const db = store.query("SELECT collection FROM docs WHERE company_id = $1 AND collection IN ('bar_door', 'bar_guests')", [club.body.company.id]);
  assert.equal(db.length, 0, 'no door entries or guest lists in the demo');
  const reports = await call('GET', '/api/m/bar/reports?from=2026-01-01&to=2099-01-01', { token: club.body.token });
  assert.equal(reports.status, 200);

  const lounge = await start('lounge', club.body.token, '10.1.0.1');
  assert.equal(lounge.body.company.name, 'Le Kintélé Lounge', 'another choice: another copy');
  assert.equal(lounge.body.company.profile.kitchen, true);
  const roles = (await call('GET', '/api/demo/status', { token: lounge.body.token })).body.roles.map((r) => r.role);
  assert.ok(roles.includes('kitchen') && roles.includes('barman'));
  const cook = (await call('POST', '/api/demo/role', { token: lounge.body.token, body: { role: 'kitchen' } })).body.token;
  assert.equal((await call('GET', '/api/m/bar/kitchen?station=kitchen', { token: cook })).status, 200);
  const again = await start('lounge', lounge.body.token, '10.1.0.1');
  assert.equal(again.body.company.id, lounge.body.company.id, 'same choice: same copy');
  const resto = await start('restaurant', null, '10.1.0.2');
  assert.equal(resto.body.company.name, 'La Terrasse du Fleuve');
  assert.equal(resto.body.company.online.enabled, true);
});

test('guest page look: "Sika épuré" by default, "Nuit" for nightclubs, the manager\'s choice always wins', () => {
  const plain = themeOf({ establishmentType: 'lounge' });
  assert.equal(plain.preset, 'epure');
  assert.equal(plain.primary, '#171717');
  assert.equal(plain.background, '#F4F4F1');
  const club = themeOf({ establishmentType: 'nightclub' });
  assert.equal(club.preset, 'nuit');
  assert.equal(club.background, '#24262D');
  // A colour chosen in "Apparence" (or the older main colour) is kept as it was.
  const chosen = themeOf({ establishmentType: 'nightclub', theme: { preset: 'tropical', primary: '#0f9d58', background: '#f3fbf6', font: 'poppins' } });
  assert.deepEqual([chosen.preset, chosen.primary, chosen.background, chosen.font], ['tropical', '#0f9d58', '#f3fbf6', 'poppins']);
  const accent = themeOf({ accentColor: '#B45309' });
  assert.deepEqual([accent.preset, accent.primary, accent.background], ['custom', '#B45309', '#f6f5f9']);
});

test('Sika app directory: only real venues that sell online (no demo, no internal, no blocked)', async () => {
  const { listedVenues } = await import('../src/directory.js');
  const companies = [
    { id: 'a', name: 'En ligne', online: { enabled: true, slug: 'en-ligne' } },
    { id: 'b', name: 'Pas en ligne', online: { enabled: false, slug: 'pas-en-ligne' } },
    { id: 'c', name: 'Démo', demo: true, online: { enabled: true, slug: 'demo' } },
    { id: 'd', name: 'Interne', internal: true, online: { enabled: true, slug: 'interne' } },
    { id: 'e', name: 'Suspendu', online: { enabled: true, slug: 'suspendu' } },
    { id: 'f', name: 'Sans adresse web', online: { enabled: true } },
  ];
  const store = { listCompanies: () => companies };
  const listed = listedVenues(store, { enabledModules: () => [{ id: 'restaurant' }], blocked: (c) => c.id === 'e' });
  assert.deepEqual(listed.map((c) => c.id), ['a']);
});

test('guest page: the nights to come, not the past, finished or cancelled ones', async () => {
  const { owner, company } = await venue('lounge');
  const day = (d) => nightOf(new Date(Date.now() + d * 864e5).toISOString());
  const add = async (body) => {
    const r = await call('POST', '/api/m/bar/events', { token: owner, body: { status: 'planned', ...body } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body;
  };
  const poster = { name: 'a.png', type: 'image/png', data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' };
  await add({ name: 'Plus tard', date: day(9), ticketPrice: 5000, vipOnly: true });
  await add({ name: 'Ce soir', date: day(0), time: '22:00', ticketPrice: 0, description: 'DJ', photo: poster });
  await add({ name: 'Hier', date: day(-1) });
  await add({ name: 'Annulée', date: day(3), status: 'cancelled' });
  await add({ name: 'Finie', date: day(0), status: 'finished' });
  const bad = await call('POST', '/api/m/bar/events', { token: owner, body: { name: 'X', date: day(1), time: '25:00', status: 'planned' } });
  assert.equal(bad.body.error.details.fields.time, 'time');
  const { nights } = (await call('GET', `/api/public/bar/${company.id}/menu`)).body;
  assert.deepEqual(nights.map((x) => x.name), ['Ce soir', 'Plus tard']);
  assert.deepEqual([nights[0].tonight, nights[0].time, nights[0].price, nights[1].price, nights[1].vipOnly], [true, '22:00', 0, 5000, true]);
  assert.equal(nights[1].photo, null);
  const img = await fetch(base + nights[0].photo);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  // A restaurant has no nights.
  const resto = await venue('restaurant');
  assert.deepEqual((await call('GET', `/api/public/restaurant/${resto.company.id}/menu`)).body.nights, []);
});
