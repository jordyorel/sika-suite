// End-to-end tests of the API against an in-memory database.
import { FEATURES, PLANS } from '../src/plans.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { approve, testStore } from './pg.js';
import { createApp } from '../src/app.js';
import { buildDemo } from '../src/demo.js';
import { buildNightDemo } from '../src/demo-night.js';
const demoImg = new URL('../scripts/demo-img', import.meta.url).pathname;
import { hashPassword, sha256 } from '../src/security.js';
import { createGeo, osmLabel } from '../src/geo.js';

// Map providers are never called by the tests: this stands for OpenStreetMap (Nominatim + Photon).
const geoCalls = [];
const fakeOsm = async (url) => {
  geoCalls.push(String(url));
  const u = new URL(url);
  const json = (body) => ({ ok: true, json: async () => body });
  if (u.hostname === 'nominatim.openstreetmap.org') {
    if (u.searchParams.get('lat') === '-4.2') return json({ name: 'Pharmacie Mavré', address: { suburb: 'Poto-Poto', city: 'Brazzaville (commune)' } });
    return json({ name: '', address: { road: 'Avenue de la Paix', suburb: 'Moungali', city_district: 'Moungali (arrondissement 4)', city: 'Brazzaville (commune)', country_code: 'cg' } });
  }
  if (u.hostname === 'photon.komoot.io' && u.pathname === '/reverse') {
    return json({ features: [
      { properties: { osm_type: 'N', osm_id: 7, name: 'Boulangerie de Diata', street: 'Avenue de la Patte d’Oie', district: 'Moukoundzi-Ngouaka', city: 'Brazzaville', countrycode: 'CG' }, geometry: { coordinates: [15.2479, -4.2691] } },
      { properties: { osm_type: 'W', osm_id: 8, name: 'Avenue de la Patte d’Oie', district: 'Moukoundzi-Ngouaka', city: 'Brazzaville', countrycode: 'CG' }, geometry: { coordinates: [15.2472, -4.2695] } },
      { properties: { osm_type: 'N', osm_id: 9, name: 'Trop loin', city: 'Brazzaville', countrycode: 'CG' }, geometry: { coordinates: [15.30, -4.2694] } },
    ] });
  }
  if (u.hostname === 'photon.komoot.io') {
    if (u.searchParams.get('q') === 'panne') return { ok: false, status: 503, json: async () => ({}) };
    return json({ features: [
      { properties: { osm_type: 'W', osm_id: 1, name: 'Avenue de la Paix', district: 'Moungali', city: 'Brazzaville', countrycode: 'CG' }, geometry: { coordinates: [15.2738, -4.2543] } },
      { properties: { osm_type: 'W', osm_id: 2, name: 'Avenue de la Paix', city: 'Kinshasa', countrycode: 'CD' }, geometry: { coordinates: [15.25, -4.33] } },
    ] });
  }
  throw new Error(`unexpected ${url}`);
};

let server;
let base;
let store;

// A guest at a table has scanned its QR: the pass is asked first, as the page does. Tests about
// links opened from elsewhere send `visit` themselves.
const visitOf = async (api, table) => (await (await fetch(`${base}${api}/visit?table=${encodeURIComponent(table)}`)).json()).pass || '';
// A guest order carries who orders, as the page requires it; `bare` sends the body as it is.
/** Someone with one of the floor roles, as in the demo: these can no longer be created in the app. */
const hire = async (token, { password, ...who }) => {
  const u = store.insertUser({ ...who, companyId: store.getUser(store.getSession(sha256(token)).userId).companyId, passwordHash: hashPassword(password), active: true });
  return { status: 201, body: u };
};
const call = async (method, path, { token, body, visit, bare } = {}) => {
  if (!bare && method === 'POST' && body && /^\/api\/public\/[^/]+\/[^/]+\/order$/.test(path)) {
    body = { customer: { name: body.customerName || 'Client', phone: '06 000 00 00' }, ...body };
  }
  const guest = /^(\/api\/public\/[^/]+\/[^/]+)\/(?:order$|menu\?table=(.+)$)/.exec(path);
  const table = guest && (guest[2] || body?.tableId);
  const pass = table ? visit ?? await visitOf(guest[1], table) : '';
  if (body?.tableId && guest) body = { ...body, visit: pass };
  const res = await fetch(base + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(pass ? { 'x-sika-visit': pass } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

let owner;
let waiter;
let kitchen;
let cashier;
let barman;
let other; // owner of another company (tenant isolation)
const ids = {};

before(async () => {
  store = testStore();
  const app = createApp({ store, publicDir: new URL('../public', import.meta.url).pathname, geo: createGeo({ env: {}, fetchImpl: fakeOsm, minGapMs: 0 }),
    demo: { ensure: (kind = 'restaurant') => (kind === 'restaurant' ? buildDemo(store, { imgDir: demoImg }) : buildNightDemo(store, { imgDir: demoImg, kind })) } });
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;

  const reg = await call('POST', '/api/auth/register', {
    body: { companyName: 'Test Resto', name: 'Owner One', email: 'owner@test.io', password: 'Password123', establishmentType: 'restaurant' },
  });
  assert.equal(reg.status, 201);
  owner = reg.body.token;
  ids.companyId = reg.body.company.id;
  approve(store, ids.companyId);

  const reg2 = await call('POST', '/api/auth/register', {
    body: { companyName: 'Other Bar', name: 'Other', email: 'other@test.io', password: 'Password123', establishmentType: 'nightclub' },
  });
  other = reg2.body.token;

  // Staff accounts created by the owner
  const w = await hire(owner, { name: 'Waiter Joe', email: 'waiter@test.io', role: 'waiter', password: 'Password123' });
  assert.equal(w.status, 201);
  const k = await hire(owner, { name: 'Chef Ken', email: 'chef@test.io', role: 'kitchen', password: 'Password123' });
  assert.equal(k.status, 201);
  waiter = (await call('POST', '/api/auth/login', { body: { email: 'waiter@test.io', password: 'Password123' } })).body.token;
  kitchen = (await call('POST', '/api/auth/login', { body: { email: 'chef@test.io', password: 'Password123' } })).body.token;
  const cs = await hire(owner, { name: 'Cash Cam', email: 'cash@test.io', role: 'cashier', password: 'Password123' });
  assert.equal(cs.status, 201);
  cashier = (await call('POST', '/api/auth/login', { body: { email: 'cash@test.io', password: 'Password123' } })).body.token;
  // The drinks are made at the bar.
  assert.equal((await hire(owner, { name: 'Bar Bob', email: 'bar@test.io', role: 'barman', password: 'Password123' })).status, 201);
  barman = (await call('POST', '/api/auth/login', { body: { email: 'bar@test.io', password: 'Password123' } })).body.token;

  // Catalogue
  const cat = await call('POST', '/api/m/restaurant/categories', { token: owner, body: { name: 'Plats' } });
  ids.cat = cat.body.id;
  const stock = await call('POST', '/api/m/restaurant/stock', { token: owner, body: { name: 'Poulet', unit: 'kg', qty: 3, minQty: 1 } });
  ids.stock = stock.body.id;
  const prod = await call('POST', '/api/m/restaurant/products', {
    token: owner, body: { name: 'Poulet braisé', categoryId: ids.cat, price: 5000, kind: 'food', stockItemId: ids.stock, qtyPerUnit: 1, available: true },
  });
  ids.prod = prod.body.id;
  const prod2 = await call('POST', '/api/m/restaurant/products', {
    token: owner, body: { name: 'Eau', categoryId: ids.cat, price: 500, kind: 'drink', available: true },
  });
  ids.prod2 = prod2.body.id;
  const table = await call('POST', '/api/m/restaurant/tables', { token: owner, body: { name: 'T1', zone: 'Salle', seats: 4 } });
  ids.table = table.body.id;
});

after(async () => {
  await new Promise((r) => server.close(r));
  store.close();
});

test('register validates input and rejects duplicate emails', async () => {
  const bad = await call('POST', '/api/auth/register', { body: { companyName: 'x', name: 'y', email: 'nope', password: 'short' } });
  assert.equal(bad.status, 400);
  assert.ok(bad.body.error.details.fields.email);
  assert.ok(bad.body.error.details.fields.establishmentType, 'the establishment type is required');
  const dup = await call('POST', '/api/auth/register', { body: { companyName: 'Dup Co', name: 'Dup', email: 'owner@test.io', password: 'Password123', establishmentType: 'bar' } });
  assert.equal(dup.status, 409);
});

test('login is required and wrong passwords are refused', async () => {
  assert.equal((await call('GET', '/api/meta')).status, 401);
  const res = await call('POST', '/api/auth/login', { body: { email: 'owner@test.io', password: 'wrong-password' } });
  assert.equal(res.status, 401);
  assert.equal(res.body.error.code, 'invalid_credentials');
});

test('role based access: waiter can order but cannot manage the menu', async () => {
  const denied = await call('POST', '/api/m/restaurant/products', { token: waiter, body: { name: 'X', categoryId: ids.cat, price: 1 } });
  assert.equal(denied.status, 403);
  const read = await call('GET', '/api/m/restaurant/products', { token: waiter });
  assert.equal(read.status, 200);
  const members = await call('GET', '/api/members', { token: waiter });
  assert.equal(members.status, 403);
});

test('tenant isolation: another company cannot see or touch our records', async () => {
  const list = await call('GET', '/api/m/restaurant/products', { token: other });
  assert.equal(list.status, 404, 'restaurant module is not enabled for the other company');
  const bar = await call('GET', '/api/m/bar/products', { token: other });
  assert.equal(bar.status, 200);
  assert.equal(bar.body.length, 0);
  const crossPut = await call('PUT', `/api/m/bar/products/${ids.prod}`, { token: other, body: { price: 1 } });
  assert.equal(crossPut.status, 404);
});

test('orders decrement stock and refuse overselling', async () => {
  const order = await call('POST', '/api/m/restaurant/orders', {
    token: waiter, body: { tableId: ids.table, items: [{ productId: ids.prod, qty: 2 }, { productId: ids.prod2, qty: 1 }] },
  });
  assert.equal(order.status, 201);
  assert.equal(order.body.total, 10500); // 2*5000 + 500, no tax on items yet
  ids.order = order.body.id;

  const s = await call('GET', `/api/m/restaurant/stock/${ids.stock}`, { token: owner });
  assert.equal(s.body.qty, 1);

  const tooMuch = await call('POST', '/api/m/restaurant/orders', {
    token: waiter, body: { items: [{ productId: ids.prod, qty: 5 }] },
  });
  assert.equal(tooMuch.status, 409);
  assert.equal(tooMuch.body.error.code, 'insufficient_stock');
});

test('the guest menu says what is sold out or almost, and stays silent when there is plenty', async () => {
  const cid = (await call('GET', '/api/auth/me', { token: owner })).body.company.id;
  const seen = async () => (await call('GET', `/api/public/restaurant/${cid}/menu`)).body.products;
  const of = async (id) => (await seen()).find((p) => p.id === id);
  const setQty = async (qty) => {
    const cur = (await call('GET', `/api/m/restaurant/stock/${ids.stock}`, { token: owner })).body;
    const r = await call('PUT', `/api/m/restaurant/stock/${ids.stock}`, { token: owner, body: { ...cur, qty } });
    assert.equal(r.status, 200);
  };
  assert.equal((await of(ids.prod)).left, 1);
  assert.equal((await of(ids.prod)).soldOut, undefined);
  await setQty(0);
  assert.equal((await of(ids.prod)).soldOut, true); // still on the menu, marked
  assert.equal((await of(ids.prod2)).soldOut, undefined); // no stock linked: never sold out by itself
  const suggest = (await call('GET', `/api/public/restaurant/${cid}/suggest?items=${ids.prod2}`)).body;
  assert.ok(!suggest.ids.includes(ids.prod));
  await setQty(50);
  assert.deepEqual([(await of(ids.prod)).soldOut, (await of(ids.prod)).left], [undefined, undefined]); // the stock itself is not told
  await setQty(1);
});

test('following the stock from the product: created, linked, updated, and shown to the team', async () => {
  const P = '/api/m/restaurant/products';
  const list = async (path, token = owner) => (await call('GET', path, { token })).body;
  const made = await call('POST', P, { token: owner, body: { name: 'Vin de palme', categoryId: ids.cat, price: 2000, kind: 'wine', cost: 700, available: true, stockQty: 8 } });
  assert.equal(made.status, 201);
  assert.equal(made.body.stockQty, undefined); // kept on the stock item only
  const stockOf = async () => (await list('/api/m/restaurant/stock')).find((s) => s.id === made.body.stockItemId);
  const row = async (token) => (await list(P, token)).find((p) => p.id === made.body.id);
  assert.deepEqual([(await stockOf()).name, (await stockOf()).qty, (await stockOf()).unit, (await stockOf()).unitCost, (await stockOf()).usedBy], ['Vin de palme', 8, 'bottle', 700, ['Vin de palme']]);
  const sold = await call('POST', '/api/m/restaurant/orders', { token: waiter, body: { items: [{ productId: made.body.id, qty: 4 }] } });
  assert.equal(sold.status, 201);
  assert.equal((await row(waiter)).stockLeft, 4); // the waiter sees it too
  // Renaming the product changes nothing to the stock; typing a quantity does, on the same item.
  await call('PUT', `${P}/${made.body.id}`, { token: owner, body: { name: 'Vin de palme frais' } });
  assert.equal((await stockOf()).qty, 4);
  await call('PUT', `${P}/${made.body.id}`, { token: owner, body: { stockQty: 20 } });
  assert.equal((await stockOf()).fullQty, 20); // the gauge starts again from the last refill
  assert.equal((await stockOf()).qty, 20);
  // Cancelled: the bottles come back.
  assert.equal((await call('POST', `/api/m/restaurant/orders/${sold.body.id}/cancel`, { token: owner, body: { reason: 'mistake' } })).status, 200);
  assert.equal((await stockOf()).qty, 24);
  // The stock item is deleted: the product stays on sale, no longer followed.
  assert.equal((await call('DELETE', `/api/m/restaurant/stock/${made.body.stockItemId}`, { token: owner })).status, 200);
  assert.equal((await row()).stockLeft, null);
  await call('DELETE', `${P}/${made.body.id}`, { token: owner });
});

test('kitchen workflow: new -> preparing -> ready -> served, with invalid jumps refused', async () => {
  const detail = (await call('GET', `/api/m/restaurant/orders/${ids.order}`, { token: owner })).body;
  const item = detail.items[0];
  const jump = await call('PATCH', `/api/m/restaurant/orders/${ids.order}/items/${item.id}`, { token: kitchen, body: { status: 'ready' } });
  assert.equal(jump.status, 409);
  const kitchenView = await call('GET', '/api/m/restaurant/kitchen', { token: kitchen });
  assert.equal(kitchenView.status, 200);
  // The cook sees the dishes; the drinks go to the bar screen.
  assert.ok(kitchenView.body.some((i) => i.name === 'Poulet braisé' && i.station === 'kitchen'));
  assert.ok(!kitchenView.body.some((i) => i.name === 'Eau'));
  const barView = await call('GET', '/api/m/restaurant/kitchen?station=bar', { token: owner });
  assert.ok(barView.body.some((i) => i.name === 'Eau' && i.station === 'bar'));
  // Each role keeps to its lane: the cook has no bar screen, the waiter no preparation screen.
  assert.equal((await call('GET', '/api/m/restaurant/kitchen?station=bar', { token: kitchen })).status, 403);
  assert.equal((await call('GET', '/api/m/restaurant/kitchen?station=bar', { token: waiter })).status, 403);
  // Nor can the waiter start or finish a dish: that is the kitchen's job.
  assert.equal((await call('PATCH', `/api/m/restaurant/orders/${ids.order}/items/${item.id}`, { token: waiter, body: { status: 'preparing' } })).status, 403);
  let r = await call('PATCH', `/api/m/restaurant/orders/${ids.order}/items/${item.id}`, { token: kitchen, body: { status: 'preparing' } });
  assert.equal(r.status, 200);
  r = await call('PATCH', `/api/m/restaurant/orders/${ids.order}/items/${item.id}`, { token: kitchen, body: { status: 'ready' } });
  assert.equal(r.status, 200);
  const served = await call('PATCH', `/api/m/restaurant/orders/${ids.order}/items/${item.id}`, { token: kitchen, body: { status: 'served' } });
  assert.equal(served.status, 403, 'only front-of-house may mark served');
});

test('dashboard: an order fully served but not paid counts as "to collect", not "in progress"', async () => {
  const kpi = async (key) => (await call('GET', '/api/m/restaurant/summary', { token: owner })).body.kpis.find((k) => k.key === key).value;
  const o = await call('POST', '/api/m/restaurant/orders', { token: waiter, body: { items: [{ productId: ids.prod2, qty: 1 }] } });
  const inProgress = await kpi('openOrders');
  const toCollect = await kpi('toCollect');
  // A drink: prepared by the bartender (not the cook, and not the waiter while there is a bartender).
  assert.equal((await call('PATCH', `/api/m/restaurant/orders/${o.body.id}/items/${o.body.items[0].id}`, { token: kitchen, body: { status: 'preparing' } })).status, 403, 'not the cook’s');
  assert.equal((await call('PATCH', `/api/m/restaurant/orders/${o.body.id}/items/${o.body.items[0].id}`, { token: waiter, body: { status: 'preparing' } })).status, 403, 'not the waiter’s');
  for (const st of ['preparing', 'ready']) await call('PATCH', `/api/m/restaurant/orders/${o.body.id}/items/${o.body.items[0].id}`, { token: barman, body: { status: st } });
  const served = await call('PATCH', `/api/m/restaurant/orders/${o.body.id}/items/${o.body.items[0].id}`, { token: waiter, body: { status: 'served' } });
  assert.equal(served.status, 200);
  assert.equal(await kpi('openOrders'), inProgress - 1);
  assert.equal(await kpi('toCollect'), toCollect + 1);
  const paid = await call('POST', `/api/m/restaurant/orders/${o.body.id}/pay`, { token: cashier, body: { payments: [{ method: 'cash', amount: o.body.total }] } });
  assert.equal(paid.status, 200);
  assert.equal(await kpi('toCollect'), toCollect);
});

test('offline orders: sent again with the same key, they are kept once', async () => {
  const clientKey = 'k'.repeat(10) + Date.now().toString(36) + 'abcdef';
  const body = { items: [{ productId: ids.prod2, qty: 2 }], clientKey, takenAt: new Date(Date.now() - 60000).toISOString() };
  const first = await call('POST', '/api/m/restaurant/orders', { token: waiter, body });
  assert.equal(first.status, 201);
  assert.ok(first.body.offlineAt, 'the time it was taken offline is kept');
  const again = await call('POST', '/api/m/restaurant/orders', { token: waiter, body });
  assert.equal(again.status, 200);
  assert.equal(again.body.id, first.body.id);
  assert.equal(again.body.items.length, first.body.items.length, 'no dish added twice');
  const sameNumber = (await call('GET', '/api/m/restaurant/orders?status=open', { token: owner })).body.filter((o) => o.id === first.body.id);
  assert.equal(sameNumber.length, 1);
  await call('POST', `/api/m/restaurant/orders/${first.body.id}/cancel`, { token: cashier, body: { reason: 'mistake' } });
});

test('table shows as occupied while the order is open', async () => {
  const plan = await call('GET', '/api/m/restaurant/plan', { token: waiter });
  const t = plan.body.find((x) => x.id === ids.table);
  assert.equal(t.status, 'occupied');
  const busy = await call('DELETE', `/api/m/restaurant/tables/${ids.table}`, { token: owner });
  assert.equal(busy.status, 409);
});

test('partial then full payment issues a numbered invoice and frees the table', async () => {
  const notTheTill = await call('POST', `/api/m/restaurant/orders/${ids.order}/pay`, {
    token: waiter, body: { payments: [{ method: 'cash', amount: 1000 }] },
  });
  assert.equal(notTheTill.status, 403, 'a waiter cannot take payments');
  const partial = await call('POST', `/api/m/restaurant/orders/${ids.order}/pay`, {
    token: cashier, body: { payments: [{ method: 'card', amount: 5000 }] },
  });
  assert.equal(partial.status, 200);
  assert.equal(partial.body.order.status, 'open');
  assert.equal(partial.body.remaining > 0, true);

  const full = await call('POST', `/api/m/restaurant/orders/${ids.order}/pay`, {
    token: cashier, body: { payments: [{ method: 'cash', amount: 20000 }], customer: { name: 'Client Test' } },
  });
  assert.equal(full.status, 200);
  assert.equal(full.body.order.status, 'paid');
  assert.equal(full.body.change, 20000 - (full.body.order.total - 5000));
  assert.match(full.body.invoice.number, /^[A-Z0-9]{2,6}-\d{4}-\d{6}$/);
  assert.equal(full.body.invoice.total, full.body.order.total);

  const plan = await call('GET', '/api/m/restaurant/plan', { token: waiter });
  const paidTable = plan.body.find((x) => x.id === ids.table);
  assert.equal(paidTable.orderId, null); // nothing left to pay; what is not served yet stays to do
  assert.equal(paidTable.status, paidTable.paidOrderIds.length ? 'occupied' : 'free');

  const invoices = await call('GET', '/api/m/restaurant/invoices', { token: owner });
  assert.equal(invoices.status, 200);
  assert.ok(invoices.body.length >= 1);
  const writeInvoice = await call('POST', '/api/m/restaurant/invoices', { token: owner, body: { number: 'x' } });
  assert.equal(writeInvoice.status, 405);

  const closing = await call('GET', `/api/m/restaurant/closing?date=${new Date().toISOString().slice(0, 10)}`, { token: owner });
  assert.ok(closing.body.total >= full.body.order.total);
});

test('a payment taken offline is recorded once, on the day it was taken', async () => {
  // The till took the order and the cash during a network cut; both are sent when it comes back.
  const orderKey = 'offlineorder' + Date.now().toString(36) + 'xyz';
  const takenAt = new Date(Date.now() - 2 * 3600e3).toISOString();
  const order = await call('POST', '/api/m/restaurant/orders', { token: cashier, body: { items: [{ productId: ids.prod2, qty: 1 }], clientKey: orderKey, takenAt } });
  assert.equal(order.status, 201);
  const payKey = 'offlinepay' + Date.now().toString(36) + 'xyzw';
  const body = { payments: [{ method: 'cash', amount: order.body.total + 500 }], clientKey: payKey, takenAt };
  const first = await call('POST', `/api/m/restaurant/orders/${order.body.id}/pay`, { token: cashier, body });
  assert.equal(first.status, 200);
  assert.equal(first.body.order.status, 'paid');
  assert.equal(first.body.change, 500);
  assert.equal(first.body.invoice.issuedAt, takenAt, 'the invoice carries the time the money was taken');
  // Sent again (answer lost on a weak network): same invoice, no second payment.
  const again = await call('POST', `/api/m/restaurant/orders/${order.body.id}/pay`, { token: cashier, body });
  assert.equal(again.status, 200);
  assert.equal(again.body.invoice.id, first.body.invoice.id);
  assert.equal(again.body.order.paid.length, 1);
  assert.equal(again.body.change, 500);
  // Without the key, a closed order still refuses a payment.
  const other = await call('POST', `/api/m/restaurant/orders/${order.body.id}/pay`, { token: cashier, body: { payments: [{ method: 'cash', amount: 100 }] } });
  assert.equal(other.status, 409);
  // A time in the future is not believed.
  const o2 = await call('POST', '/api/m/restaurant/orders', { token: cashier, body: { items: [{ productId: ids.prod2, qty: 1 }] } });
  const future = await call('POST', `/api/m/restaurant/orders/${o2.body.id}/pay`, { token: cashier, body: { payments: [{ method: 'card', amount: o2.body.total }], clientKey: 'futurepay' + 'F'.repeat(12), takenAt: new Date(Date.now() + 864e5).toISOString() } });
  assert.equal(future.status, 200);
  assert.ok(Date.parse(future.body.invoice.issuedAt) <= Date.now());
});

test('printer settings: kitchen ticket and cash drawer switches are kept', async () => {
  const res = await call('PUT', '/api/company', { token: owner, body: { receipt: { width: '80', kitchen: true, drawer: false } } });
  assert.equal(res.status, 200);
  const me = await call('GET', '/api/auth/me', { token: owner });
  const receipt = (me.body.company || me.body).receipt;
  assert.equal(receipt.kitchen, true);
  assert.equal(receipt.drawer, false);
  await call('PUT', '/api/company', { token: owner, body: { receipt: { kitchen: false, drawer: true } } });
});

test('reports aggregate paid sales', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const res = await call('GET', `/api/m/restaurant/reports?from=${today}&to=${today}`, { token: owner });
  assert.equal(res.status, 200);
  assert.ok(res.body.orders >= 1);
  assert.ok(res.body.revenue > 0);
  const denied = await call('GET', '/api/m/restaurant/reports', { token: waiter });
  assert.equal(denied.status, 403);
});

test('public QR ordering: menu and order without an account', async () => {
  const codes = await call('GET', '/api/m/restaurant/qr-codes', { token: owner });
  assert.equal(codes.status, 200);
  ids.qrKey = codes.body.find((x) => x.id === ids.table).key;
  assert.ok(ids.qrKey && ids.qrKey !== ids.table, 'each table gets its own QR key');
  const menu = await call('GET', `/api/public/restaurant/${(await call('GET', '/api/company', { token: owner })).body.id}/menu?table=${ids.qrKey}`);
  assert.equal(menu.status, 200);
  assert.equal(menu.body.table.name, 'T1');
  assert.ok(menu.body.products.length >= 2);
  const cid = menu.body.company && (await call('GET', '/api/company', { token: owner })).body.id;
  const order = await call('POST', `/api/public/restaurant/${cid}/order`, {
    body: { tableId: ids.qrKey, customerName: 'Visiteur', items: [{ productId: ids.prod2, qty: 2, note: 'Bien frais' }] },
  });
  assert.equal(order.status, 201);
  assert.equal(order.body.status, 'open');
  const barView = await call('GET', '/api/m/restaurant/kitchen?station=bar', { token: owner });
  assert.ok(barView.body.some((i) => i.name === 'Eau' && i.source === 'qr'));
  // What to offer next to it: other products of the menu, never the one already ordered.
  const ideas = await call('GET', `/api/public/restaurant/${cid}/suggest?items=${ids.prod2}`);
  assert.equal(ideas.status, 200);
  assert.ok(ideas.body.ids.length && !ideas.body.ids.includes(ids.prod2));
  assert.ok(ideas.body.ids.every((id) => menu.body.products.some((p) => p.id === id)));
});

test('venue position: placed in the settings, given to the guest page for directions, even without delivery', async () => {
  const cid = (await call('GET', '/api/company', { token: owner })).body.id;
  const url = `/api/public/restaurant/${cid}/menu?table=${ids.qrKey}`;
  assert.equal((await call('GET', url)).body.company.location, null, 'not placed yet: no directions');
  const bad = await call('PUT', '/api/company', { token: owner, body: { online: { origin: { lat: 'x', lng: 15 } } } });
  assert.equal(bad.status, 400);
  const ok = await call('PUT', '/api/company', { token: owner, body: { online: { origin: { lat: -4.2661234, lng: 15.2832109 } } } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.online.delivery, false, 'delivery stays off');
  assert.deepEqual((await call('GET', url)).body.company.location, { lat: -4.266123, lng: 15.283211 });
  assert.equal((await call('PUT', '/api/company', { token: waiter, body: { online: { origin: { lat: 1, lng: 1 } } } })).status, 403);
  await call('PUT', '/api/company', { token: owner, body: { online: { origin: null } } });
  assert.equal((await call('GET', url)).body.company.location, null);
});

test('guest journey: branding, tracking key, idempotent submit and live status', async () => {
  const cid = ids.companyId;
  // Ordering from the table is on by default.
  const settings = await call('GET', '/api/company', { token: owner });
  assert.equal(settings.body.qrOrdering, true);

  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const upd = await call('PUT', '/api/company', { token: owner, body: { accentColor: '#C2410C', description: 'Cuisine du Gabon', hours: '11h – 23h', logo: png } });
  assert.equal(upd.status, 200);
  assert.equal(upd.body.hasLogo, true);
  const badColor = await call('PUT', '/api/company', { token: owner, body: { accentColor: 'red;}' } });
  assert.equal(badColor.status, 400);
  const badLogo = await call('PUT', '/api/company', { token: owner, body: { logo: 'data:image/svg+xml;base64,PHN2Zy8+' } });
  assert.equal(badLogo.status, 400);

  const menu = await call('GET', `/api/public/restaurant/${cid}/menu?table=${ids.qrKey}`);
  assert.equal(menu.body.ordering, true);
  assert.equal(menu.body.company.accentColor, '#C2410C');
  assert.ok(menu.body.company.logo);
  const logo = await fetch(base + menu.body.company.logo);
  assert.equal(logo.status, 200);
  assert.equal(logo.headers.get('content-type'), 'image/png');

  const clientKey = 'k'.repeat(10) + 'ABCDEFGH1234';
  const body = { tableId: ids.qrKey, customerName: 'Awa', clientKey, items: [{ productId: ids.prod2, qty: 1 }] };
  const first = await call('POST', `/api/public/restaurant/${cid}/order`, { body });
  assert.equal(first.status, 201);
  assert.equal(first.body.trackingKey, clientKey);
  assert.equal(first.body.batch.status, 'received');
  // Water only: the guest's tracking says it is made at the bar, not in the kitchen.
  assert.equal(first.body.batch.prep, 'bar');
  assert.equal(first.body.batch.items.length, 1);
  assert.equal(first.body.batch.payment.method, 'counter');
  // Same key again (network retry): no duplicate.
  const again = await call('POST', `/api/public/restaurant/${cid}/order`, { body });
  assert.equal(again.status, 200);
  const order = (await call('GET', `/api/m/restaurant/orders/${first.body.id}`, { token: owner })).body;
  assert.equal(order.items.filter((i) => i.customerName === 'Awa').length, 1);
  assert.ok(!JSON.stringify(order).includes(clientKey), 'the tracking key is never stored in clear');

  const item = order.items.find((i) => i.customerName === 'Awa');
  await call('PATCH', `/api/m/restaurant/orders/${order.id}/items/${item.id}`, { token: barman, body: { status: 'preparing' } });
  let track = await call('GET', `/api/public/restaurant/${cid}/track/${clientKey}`);
  assert.equal(track.status, 200);
  assert.equal(track.body.status, 'preparing');
  await call('PATCH', `/api/m/restaurant/orders/${order.id}/items/${item.id}`, { token: barman, body: { status: 'ready' } });
  track = await call('GET', `/api/public/restaurant/${cid}/track/${clientKey}`);
  assert.equal(track.body.status, 'ready');
  const unknown = await call('GET', `/api/public/restaurant/${cid}/track/${'x'.repeat(30)}`);
  assert.equal(unknown.status, 404);

  // Owner can turn ordering off: menu stays visible, orders are refused.
  await call('PUT', '/api/company', { token: owner, body: { qrOrdering: false } });
  const closedMenu = await call('GET', `/api/public/restaurant/${cid}/menu?table=${ids.qrKey}`);
  assert.equal(closedMenu.body.ordering, false);
  const refused = await call('POST', `/api/public/restaurant/${cid}/order`, { body: { ...body, clientKey: 'z'.repeat(20) } });
  assert.equal(refused.status, 403);
  await call('PUT', '/api/company', { token: owner, body: { qrOrdering: true } });
});

test('live tracking stream pushes the order status (SSE)', async () => {
  const cid = ids.companyId;
  const clientKey = 'sse' + 'S'.repeat(20);
  const first = await call('POST', `/api/public/restaurant/${cid}/order`, { body: { tableId: ids.qrKey, customerName: 'Live', clientKey, items: [{ productId: ids.prod2, qty: 1 }] } });
  assert.equal(first.status, 201);
  const ctrl = new AbortController();
  const res = await fetch(`${base}/api/public/restaurant/${cid}/track/${clientKey}/events`, { signal: ctrl.signal });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/event-stream/);
  const reader = res.body.getReader();
  let text = '';
  while (!text.includes('event: order')) text += new TextDecoder().decode((await reader.read()).value);
  assert.match(text, /"status":"received"/);
  // The kitchen starts the dish: the phone gets it pushed right away.
  const order = (await call('GET', `/api/m/restaurant/orders/${first.body.id}`, { token: owner })).body;
  const item = order.items.find((i) => i.customerName === 'Live');
  const t0 = Date.now();
  await call('PATCH', `/api/m/restaurant/orders/${order.id}/items/${item.id}`, { token: barman, body: { status: 'preparing' } });
  text = '';
  while (!text.includes('"status":"preparing"')) text += new TextDecoder().decode((await reader.read()).value);
  assert.ok(Date.now() - t0 < 1000, 'pushed, not polled');
  ctrl.abort();
  const missing = await fetch(`${base}/api/public/restaurant/${cid}/track/${'q'.repeat(30)}/events`);
  assert.equal(missing.status, 404);
  await missing.text();
});

test('QR codes can be revoked and regenerated, and styled', async () => {
  const cid = ids.companyId;
  const denied = await call('POST', `/api/m/restaurant/tables/${ids.table}/qr/regenerate`, { token: kitchen });
  assert.equal(denied.status, 403);
  const regen = await call('POST', `/api/m/restaurant/tables/${ids.table}/qr/regenerate`, { token: owner });
  assert.equal(regen.status, 200);
  assert.ok(regen.body.key && regen.body.key !== ids.qrKey);
  const old = await call('GET', `/api/public/restaurant/${cid}/menu?table=${ids.qrKey}`);
  assert.equal(old.status, 410);
  const oldOrder = await call('POST', `/api/public/restaurant/${cid}/order`, { body: { tableId: ids.qrKey, items: [{ productId: ids.prod2, qty: 1 }] } });
  assert.equal(oldOrder.status, 410);
  const byId = await call('GET', `/api/public/restaurant/${cid}/menu?table=${ids.table}`);
  assert.equal(byId.status, 410, 'a raw table id cannot bypass the QR key');
  const fresh = await call('GET', `/api/public/restaurant/${cid}/menu?table=${regen.body.key}`);
  assert.equal(fresh.status, 200);
  assert.equal(fresh.body.table.name, 'T1');
  ids.qrKey = regen.body.key;

  const style = await call('PUT', '/api/company', { token: owner, body: { qrStyle: { color: '#112233', frame: '#C2410C', text: 'Commandez ici', logo: false } } });
  assert.equal(style.status, 200);
  assert.deepEqual(style.body.qrStyle, { color: '#112233', frame: '#C2410C', text: 'Commandez ici', logo: false,
    dots: 'rounded', corners: 'rounded', gradient: false, color2: '#6d28d9', template: 'card' });
  const bad = await call('PUT', '/api/company', { token: owner, body: { qrStyle: { color: 'blue' } } });
  assert.equal(bad.status, 400);
  // Richer QR look: dot style, corner shape, gradient and print template; a partial update keeps the rest.
  const qr2 = await call('PUT', '/api/company', { token: owner, body: { qrStyle: { dots: 'dots', corners: 'circle', gradient: true, color2: '#0F9D58', template: 'tent' } } });
  assert.equal(qr2.status, 200);
  assert.equal(qr2.body.qrStyle.color, '#112233');
  assert.equal(qr2.body.qrStyle.template, 'tent');
  assert.equal(qr2.body.qrStyle.gradient, true);
  assert.equal((await call('PUT', '/api/company', { token: owner, body: { qrStyle: { template: 'poster' } } })).status, 400);

  // Guest page theme: colours, font, corners, pattern; it is served with the public menu.
  const th = await call('PUT', '/api/company', { token: owner, body: { theme: { preset: 'tropical', primary: '#0F9D58', secondary: '#FF8A00', background: '#F3FBF6', font: 'poppins', radius: 'round', pattern: 'dots' } } });
  assert.equal(th.status, 200);
  assert.equal(th.body.theme.font, 'poppins');
  assert.equal(th.body.accentColor, '#0F9D58', 'the main colour is also the accent colour');
  const pubMenu = await call('GET', `/api/public/restaurant/${cid}/menu?table=${ids.qrKey}`);
  assert.equal(pubMenu.body.company.theme.pattern, 'dots');
  assert.equal(pubMenu.body.company.theme.background, '#F3FBF6');
  assert.equal((await call('PUT', '/api/company', { token: owner, body: { theme: { primary: 'green' } } })).status, 400);
  assert.equal((await call('PUT', '/api/company', { token: owner, body: { theme: { font: 'comic' } } })).status, 400);

  // Till receipts: 80 mm and automatic printing by default; the venue can switch to 58 mm.
  assert.deepEqual(style.body.receipt, { width: '80', auto: true, footer: 'Merci de votre visite !', kitchen: false, drawer: true });
  const rec = await call('PUT', '/api/company', { token: owner, body: { receipt: { width: '58', auto: false, footer: 'À bientôt' } } });
  assert.equal(rec.status, 200);
  assert.deepEqual(rec.body.receipt, { width: '58', auto: false, footer: 'À bientôt', kitchen: false, drawer: true });
  const badWidth = await call('PUT', '/api/company', { token: owner, body: { receipt: { width: '72' } } });
  assert.equal(badWidth.status, 400);
  await call('PUT', '/api/company', { token: owner, body: { receipt: { width: '80', auto: true } } });
});

test('bar module: glassware, events and VIP tables are generic collections', async () => {
  const owner = other; // the nightclub runs on the bar engine
  const glass = await call('POST', '/api/m/bar/glasses', { token: owner, body: { name: 'Flûtes', type: 'flute', qty: 24, broken: 0 } });
  assert.equal(glass.status, 201);
  const ev = await call('POST', '/api/m/bar/events', { token: owner, body: { name: 'Jazz night', date: '2026-12-31', status: 'planned' } });
  assert.equal(ev.status, 201);
  const badDate = await call('POST', '/api/m/bar/events', { token: owner, body: { name: 'Bad', date: '31/12/2026', status: 'planned' } });
  assert.equal(badDate.status, 400);
  assert.equal(badDate.body.error.details.fields.date, 'date');
});

test('establishment types: one engine per type, no business module', async () => {
  const meta = await call('GET', '/api/meta', { token: other });
  assert.equal(meta.body.company.establishmentType, 'nightclub');
  assert.deepEqual(meta.body.modules.map((m) => m.id), ['bar']);
  assert.equal(meta.body.modules[0].name.fr, 'Boîte de nuit');
  assert.equal((await call('GET', '/api/m/enterprise/clients', { token: owner })).status, 404);
  assert.ok(!meta.body.roles.some((r) => r.id === 'hr'));
  // A nightclub only serves on site: no takeaway, no delivery, even through the API.
  const away = await call('POST', `/api/public/bar/${meta.body.company.id}/order`, { body: { mode: 'takeaway', items: [] } });
  assert.equal(away.body.error.code, 'on_site_only');
  const bad = await call('PUT', '/api/company', { token: other, body: { establishmentType: 'enterprise' } });
  assert.equal(bad.status, 400);
  const lounge = await call('PUT', '/api/company', { token: other, body: { establishmentType: 'lounge' } });
  assert.equal(lounge.body.establishmentType, 'lounge');
  assert.deepEqual(lounge.body.modules, ['bar']);
});

test('supervision: figures, team and latest moves are visible to managers only', async () => {
  const sup = await call('GET', '/api/supervision', { token: owner });
  assert.equal(sup.status, 200);
  assert.equal(sup.body.modules.length, 1);
  assert.ok(sup.body.moves.length > 0);
  assert.ok(sup.body.team.some((m) => m.name === 'Waiter Joe'));
  const denied = await call('GET', '/api/supervision', { token: waiter });
  assert.equal(denied.status, 403);
});

test('a table is occupied while a guest at the table is on the page, even without an order', async () => {
  const cid = (await call('GET', '/api/auth/me', { token: owner })).body.company.id;
  const made = (await call('POST', '/api/m/restaurant/tables', { token: owner, body: { name: 'Présence 1', seats: 2 } })).body;
  const key = made.qrToken;
  const seen = async () => (await call('GET', '/api/m/restaurant/plan', { token: waiter })).body.find((x) => x.id === made.id);
  assert.equal((await seen()).status, 'free');
  // The table's link opened from elsewhere says nothing about the table.
  assert.equal((await fetch(`${base}/api/public/restaurant/${cid}/menu?table=${key}`)).status, 200);
  assert.equal((await call('POST', `/api/public/restaurant/${cid}/here`, { body: { tableId: key, visit: 'faux' } })).status, 403);
  assert.equal((await seen()).status, 'free');
  const visit = await visitOf(`/api/public/restaurant/${cid}`, key);
  assert.equal((await call('POST', `/api/public/restaurant/${cid}/here`, { body: { tableId: key, visit } })).status, 200);
  assert.deepEqual([(await seen()).status, (await seen()).guest, (await seen()).orderId], ['occupied', true, null]);
  const sup = (await call('GET', '/api/supervision', { token: owner })).body;
  const company = (await call('GET', '/api/auth/me', { token: owner })).body.company;
  assert.equal(sup.modules[0].name, company.name); // the venue's own name
  assert.equal(sup.modules[0].type.fr, 'Restaurant');
  assert.ok(sup.modules[0].occupiedTables.some((x) => x.name === 'Présence 1' && x.total === null));
  await call('DELETE', `/api/m/restaurant/tables/${made.id}`, { token: owner });
});

test('one phone counts at one table only: the one it scanned last, until its page is closed', async () => {
  const cid = (await call('GET', '/api/auth/me', { token: owner })).body.company.id;
  const api = `/api/public/restaurant/${cid}`;
  const [a, b] = [(await call('POST', '/api/m/restaurant/tables', { token: owner, body: { name: 'Tel A', seats: 2 } })).body,
    (await call('POST', '/api/m/restaurant/tables', { token: owner, body: { name: 'Tel B', seats: 2 } })).body];
  const states = async () => { const p = (await call('GET', '/api/m/restaurant/plan', { token: waiter })).body; return [a, b].map((x) => p.find((y) => y.id === x.id).status); };
  const here = (tb, visit, more) => call('POST', `${api}/here`, { body: { tableId: tb.qrToken, visit, phone: 'phone-aaaaaaaaaaaa', page: 'p1', ...more } });
  const va = await visitOf(api, a.qrToken);
  await here(a, va);
  assert.deepEqual(await states(), ['occupied', 'free']);
  await new Promise((r) => setTimeout(r, 5));
  const vb = await visitOf(api, b.qrToken);
  await here(b, vb, { page: 'p2' });
  assert.deepEqual(await states(), ['free', 'occupied']);
  await here(a, va); // the older tab, still open
  assert.deepEqual(await states(), ['free', 'occupied']);
  await here(b, vb, { page: 'p1', left: true }); // the older tab is closed
  assert.deepEqual(await states(), ['free', 'occupied']);
  await here(b, vb, { page: 'p2', left: true });
  assert.deepEqual(await states(), ['free', 'free']);
  // From the camera's viewer to the browser: the address of the page gives a pass; an invented one does not.
  const { link } = await (await fetch(`${base}${api}/visit?table=${b.qrToken}`)).json();
  const swap = (l, tb = b) => fetch(`${base}${api}/visit?table=${tb.qrToken}&link=${encodeURIComponent(l)}`);
  assert.equal((await swap(link)).status, 200);
  assert.equal((await swap(link, a)).status, 403);
  assert.equal((await swap(vb)).status, 403);
  for (const x of [a, b]) await call('DELETE', `/api/m/restaurant/tables/${x.id}`, { token: owner });
});

test('taking the money does not serve the dishes: kitchen, table and guest still follow them', async () => {
  const cid = (await call('GET', '/api/auth/me', { token: owner })).body.company.id;
  const api = `/api/public/restaurant/${cid}`;
  const tb = (await call('POST', '/api/m/restaurant/tables', { token: owner, body: { name: 'Payée avant', seats: 2 } })).body;
  const dish = (await call('GET', '/api/m/restaurant/products', { token: owner })).body.find((p) => p.available && !p.stockItemId);
  const sent = (await call('POST', `${api}/order`, { body: { tableId: tb.qrToken, items: [{ productId: dish.id, qty: 2 }] } })).body;
  const row = async () => (await call('GET', '/api/m/restaurant/plan', { token: waiter })).body.find((x) => x.id === tb.id);
  const guest = async () => (await call('GET', `${api}/track/${sent.trackingKey}`)).body;
  const order = await row();
  assert.deepEqual(order.todo, { new: 2, preparing: 0, ready: 0 });
  const paid = await call('POST', `/api/m/restaurant/orders/${order.orderId}/pay`, { token: cashier, body: { payments: [{ method: 'cash', amount: order.total }] } });
  assert.ok(paid.body.invoice, 'receipt at once');
  const inKitchen = async () => (await call('GET', '/api/m/restaurant/kitchen', { token: owner })).body.filter((i) => i.orderId === order.orderId);
  assert.equal((await inKitchen()).length, 1);
  assert.deepEqual([(await guest()).status, (await guest()).payment.paid], ['received', true]);
  assert.deepEqual([(await row()).status, (await row()).orderId, (await row()).paidOrderIds], ['occupied', null, [order.orderId]]);
  const item = (await inKitchen())[0];
  const step = (status) => call('PATCH', `/api/m/restaurant/orders/${order.orderId}/items/${item.id}`, { token: owner, body: { status } });
  assert.equal((await step('cancelled')).status, 409, 'paid: not cancelled this way');
  for (const [status, seen] of [['preparing', 'preparing'], ['ready', 'ready'], ['served', 'served']]) {
    assert.equal((await step(status)).status, 200);
    assert.equal((await guest()).status, seen);
  }
  assert.equal((await inKitchen()).length, 0);
  assert.deepEqual((await row()).paidOrderIds, []);
  // "Tout est servi" settles another one in one tap.
  const two = (await call('POST', '/api/m/restaurant/orders', { token: owner, body: { tableId: tb.id, items: [{ productId: dish.id, qty: 1 }] } })).body;
  await call('POST', `/api/m/restaurant/orders/${two.id}/pay`, { token: cashier, body: { payments: [{ method: 'cash', amount: two.total }] } });
  assert.equal((await call('POST', `/api/m/restaurant/orders/${two.id}/served`, { token: waiter, body: {} })).status, 403);
  assert.equal((await call('POST', `/api/m/restaurant/orders/${two.id}/served`, { token: cashier, body: {} })).status, 200);
  assert.deepEqual((await row()).paidOrderIds, []);
  assert.equal((await call('DELETE', `/api/m/restaurant/tables/${tb.id}`, { token: owner })).status, 200);
});

test('each role only gets the screens and actions of its job', async () => {
  const meta = async (tok) => (await call('GET', '/api/meta', { token: tok })).body;
  const st = async (tok, m, p, b) => (await call(m, p, { token: tok, body: b })).status;
  // Cook: kitchen screen only.
  assert.equal(await st(kitchen, 'GET', '/api/m/restaurant/kitchen'), 200);
  for (const p of ['/api/m/restaurant/summary', '/api/m/restaurant/plan', '/api/m/restaurant/staff', '/api/m/restaurant/stock', '/api/m/restaurant/products', '/api/m/restaurant/qr-codes', '/api/m/restaurant/invoices']) {
    assert.equal(await st(kitchen, 'GET', p), 403, `cook cannot read ${p}`);
  }
  const cookColls = (await meta(kitchen)).modules[0].collections;
  assert.ok(Object.values(cookColls).every((c) => !c.canRead));
  // Waiter: plan and menu for order taking; no kitchen or bar screen, staff, stock, invoices, closing.
  for (const p of ['/api/m/restaurant/plan', '/api/m/restaurant/products']) assert.equal(await st(waiter, 'GET', p), 200, p);
  for (const p of ['/api/m/restaurant/kitchen', '/api/m/restaurant/kitchen?station=bar', '/api/m/restaurant/staff', '/api/m/restaurant/stock', '/api/m/restaurant/invoices', '/api/m/restaurant/closing', '/api/m/restaurant/summary']) assert.equal(await st(waiter, 'GET', p), 403, p);
  // Cashier: plan, payments, invoices, closing; no staff or stock, no kitchen board.
  for (const p of ['/api/m/restaurant/plan', '/api/m/restaurant/invoices', '/api/m/restaurant/closing']) assert.equal(await st(cashier, 'GET', p), 200, p);
  for (const p of ['/api/m/restaurant/staff', '/api/m/restaurant/stock', '/api/m/restaurant/kitchen']) assert.equal(await st(cashier, 'GET', p), 403, p);
  // Only the till cancels a whole order.
  const o = await call('POST', '/api/m/restaurant/orders', { token: waiter, body: { items: [{ productId: ids.prod2, qty: 1 }] } });
  assert.equal(o.status, 201);
  assert.equal(await st(waiter, 'POST', `/api/m/restaurant/orders/${o.body.id}/cancel`, { reason: 'mistake' }), 403);
  assert.equal(await st(cashier, 'POST', `/api/m/restaurant/orders/${o.body.id}/cancel`, { reason: 'mistake' }), 200);
});

test('live alerts: each role only gets the events of its job', async () => {
  const own = await call('GET', '/api/m/restaurant/alerts', { token: owner });
  assert.equal(own.status, 200);
  // The QR order of the previous test is there for the floor, with its table and guest name.
  assert.ok(own.body.qr.some((b) => b.place === 'T1' && b.name === 'Visiteur' && b.count === 2));
  assert.ok(Array.isArray(own.body.lowStock) && Array.isArray(own.body.reviews) && Array.isArray(own.body.momo));
  const cook = await call('GET', '/api/m/restaurant/alerts', { token: kitchen });
  assert.ok(!cook.body.toCook.some((i) => i.name === 'Eau'), 'drinks ring at the bar, not in the kitchen');
  const bar = await call('GET', '/api/m/restaurant/alerts', { token: barman });
  assert.ok(bar.body.toCook.some((i) => i.name === 'Eau' && i.place === 'T1'));
  assert.ok(bar.body.cooking >= 1);
  for (const k of ['qr', 'momo', 'lowStock', 'reviews', 'ready']) assert.equal(cook.body[k], undefined, `the cook does not get ${k}`);
  const serve = await call('GET', '/api/m/restaurant/alerts', { token: waiter });
  assert.ok(Array.isArray(serve.body.ready) && Array.isArray(serve.body.qr));
  for (const k of ['toCook', 'momo', 'lowStock', 'reviews']) assert.equal(serve.body[k], undefined, `the waiter does not get ${k}`);
  const till = await call('GET', '/api/m/restaurant/alerts', { token: cashier });
  assert.ok(Array.isArray(till.body.momo));
  assert.equal(till.body.toCook, undefined);
  assert.equal((await call('GET', '/api/m/restaurant/alerts')).status, 401);
});

test('push notifications: encrypted, signed, sent to the right roles, refused for foreign addresses', async () => {
  const crypto = await import('node:crypto');
  const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
  // A fake phone: its own keys, as a browser would create them.
  const phone = (name) => {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    const auth = crypto.randomBytes(16);
    return { ecdh, auth, endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
      sub: { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } } };
  };
  const open = (p, body) => { // RFC 8291 decryption, as the phone does it
    const salt = body.subarray(0, 16); const idlen = body[20]; const asPub = body.subarray(21, 21 + idlen); const ct = body.subarray(21 + idlen);
    const ikm = hmac(hmac(p.auth, p.ecdh.computeSecret(asPub)), Buffer.concat([Buffer.from('WebPush: info\0'), p.ecdh.getPublicKey(), asPub, Buffer.from([1])]));
    const prk = hmac(salt, ikm);
    const d = crypto.createDecipheriv('aes-128-gcm', hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01', 'binary')).subarray(0, 16), hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01', 'binary')).subarray(0, 12));
    d.setAuthTag(ct.subarray(-16));
    const plain = Buffer.concat([d.update(ct.subarray(0, -16)), d.final()]);
    return JSON.parse(plain.subarray(0, -1).toString());
  };
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (!String(url).startsWith('https://fcm.googleapis.com/')) return realFetch(url, opts);
    sent.push({ url: String(url), headers: opts.headers, body: Buffer.from(opts.body) });
    return new Response(null, { status: String(url).endsWith('/gone') ? 410 : 201 });
  };
  try {
    const { publicKey } = (await call('GET', '/api/push', { token: owner })).body;
    assert.equal(Buffer.from(publicKey, 'base64url').length, 65);
    for (const endpoint of ['http://127.0.0.1:3000/x', 'https://evil.example.com/push', 'https://fcm.googleapis.com.evil.io/x']) {
      const bad = await call('POST', '/api/push/subscribe', { token: owner, body: { endpoint, keys: phone('x').sub.keys } });
      assert.equal(bad.status, 400, `refused: ${endpoint}`);
    }
    const cookPhone = phone('cook');
    const barPhone = phone('bar');
    assert.equal((await call('POST', '/api/push/subscribe', { token: barman, body: barPhone.sub })).status, 200);
    const ownerPhone = phone('owner');
    const gonePhone = phone('gone');
    assert.equal((await call('POST', '/api/push/subscribe', { token: kitchen, body: cookPhone.sub })).status, 200);
    assert.equal((await call('POST', '/api/push/subscribe', { token: owner, body: ownerPhone.sub })).status, 200);
    assert.equal((await call('POST', '/api/push/subscribe', { token: cashier, body: gonePhone.sub })).status, 200);

    await call('POST', `/api/public/restaurant/${ids.companyId}/order`, { body: { tableId: ids.qrKey, customerName: 'Awa', items: [{ productId: ids.prod2, qty: 3 }] } });
    await new Promise((r) => setTimeout(r, 100));
    const got = (p) => sent.filter((s) => s.url === p.endpoint).map((s) => open(p, s.body));
    // Drinks only: they ring at the bar; the cook hears nothing (nor the QR notice).
    assert.deepEqual(got(cookPhone), []);
    assert.ok(got(barPhone).some((n) => n.title === 'À préparer · T1' && /3 × Eau/.test(n.body) && n.url === '/#/app/restaurant/bar'));
    assert.deepEqual(got(ownerPhone).map((n) => n.title), ['Nouvelle commande QR · T1']);
    assert.match(got(ownerPhone)[0].body, /3 article\(s\) · Awa/);
    // Signed by the server's key, for the push service's origin.
    const auth = sent[0].headers.Authorization;
    const [, jwt, k] = auth.match(/^vapid t=([^,]+), k=(.+)$/);
    assert.equal(k, publicKey);
    const [hd, cl, sig] = jwt.split('.');
    assert.equal(JSON.parse(Buffer.from(cl, 'base64url')).aud, 'https://fcm.googleapis.com');
    const pub = Buffer.from(publicKey, 'base64url');
    const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') }, format: 'jwk' });
    assert.ok(crypto.verify('sha256', Buffer.from(`${hd}.${cl}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
    // The phone that answered 410 (app uninstalled) is forgotten.
    assert.ok(sent.some((s) => s.url === gonePhone.endpoint));
    assert.equal((await call('GET', '/api/push', { token: cashier })).body.devices, 0);
    // Test notification, and sign-out unsubscribes the phone.
    sent.length = 0;
    assert.equal((await call('POST', '/api/push/test', { token: owner })).status, 200);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(got(ownerPhone).map((n) => n.title), ['Notifications activées ✅']);
    assert.equal((await call('POST', '/api/push/unsubscribe', { token: kitchen, body: { endpoint: cookPhone.endpoint } })).status, 200);
    assert.equal((await call('GET', '/api/push', { token: kitchen })).body.devices, 0);
    assert.equal((await call('POST', '/api/push/unsubscribe', { token: owner, body: { endpoint: ownerPhone.endpoint } })).status, 200);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('mobile money (pilot): guest pays the venue directly, the cashier confirms', async () => {
  const cid = ids.companyId;
  // Not offered until the venue enters its merchant number.
  let menu = await call('GET', `/api/public/restaurant/${cid}/menu?table=${ids.qrKey}`);
  assert.deepEqual(menu.body.payments, {});
  const refused = await call('POST', `/api/public/restaurant/${cid}/order`, { body: { tableId: ids.qrKey, payment: 'mtn', items: [{ productId: ids.prod2, qty: 1 }] } });
  assert.equal(refused.status, 400);
  const bad = await call('PUT', '/api/company', { token: owner, body: { mobileMoney: { mtn: { enabled: true, merchant: '' } } } });
  assert.equal(bad.status, 400);
  const badUssd = await call('PUT', '/api/company', { token: owner, body: { mobileMoney: { mtn: { enabled: true, merchant: '06 123 45 67', ussd: 'rm -rf' } } } });
  assert.equal(badUssd.status, 400);
  const set = await call('PUT', '/api/company', { token: owner, body: { mobileMoney: { mtn: { enabled: true, merchant: '06 123 45 67', name: 'LE TEST SARL' } } } });
  assert.equal(set.status, 200);
  assert.equal(set.body.mobileMoney.mtn.enabled, true);
  assert.equal(set.body.mobileMoney.mtn.ussd, '*105#');
  assert.equal(set.body.mobileMoney.airtel.enabled, false);
  menu = await call('GET', `/api/public/restaurant/${cid}/menu?table=${ids.qrKey}`);
  assert.deepEqual(Object.keys(menu.body.payments), ['mtn']);
  assert.equal(menu.body.payments.mtn.merchant, '06 123 45 67');

  const clientKey = 'momo' + 'M'.repeat(20);
  const sent = await call('POST', `/api/public/restaurant/${cid}/order`, { body: { tableId: ids.qrKey, customerName: 'Momo', payment: 'mtn', clientKey, items: [{ productId: ids.prod2, qty: 2 }] } });
  assert.equal(sent.status, 201);
  const p = sent.body.batch.payment;
  assert.equal(p.method, 'mtn');
  assert.equal(p.status, 'pending');
  assert.equal(p.paid, false);
  assert.equal(p.merchant, '06 123 45 67');
  assert.ok(p.amount > 0 && p.reference);

  // Only the till confirms.
  const order = (await call('GET', `/api/m/restaurant/orders/${sent.body.id}`, { token: owner })).body;
  const batch = order.batches.find((b) => b.momo?.reference === p.reference);
  const url = `/api/m/restaurant/orders/${order.id}/batches/${batch.id}/mobile-money`;
  assert.equal((await call('POST', url, { token: waiter, body: { action: 'confirm' } })).status, 403);
  const no = await call('POST', url, { token: cashier, body: { action: 'reject' } });
  assert.equal(no.status, 200);
  let track = await call('GET', `/api/public/restaurant/${cid}/track/${clientKey}`);
  assert.equal(track.body.payment.status, 'rejected');
  const yes = await call('POST', url, { token: cashier, body: { action: 'confirm' } });
  assert.equal(yes.status, 200);
  assert.ok(yes.body.paid.some((x) => x.method === 'mobile' && x.provider === 'mtn' && x.reference === p.reference && x.amount === p.amount));
  track = await call('GET', `/api/public/restaurant/${cid}/track/${clientKey}`);
  assert.equal(track.body.payment.status, 'confirmed');
  assert.equal(track.body.payment.paid, true);
  assert.equal(yes.body.status, 'open', 'paying in advance does not close the table');
  assert.ok(yes.body.items.some((i) => i.customerName === 'Momo' && i.status === 'new'), 'dishes are not marked served by the payment');
  assert.equal((await call('POST', url, { token: cashier, body: { action: 'confirm' } })).status, 409, 'never recorded twice');
});

test('the guest can change payment method until it is confirmed', async () => {
  const cid = ids.companyId;
  await call('PUT', '/api/company', { token: owner, body: { mobileMoney: { airtel: { enabled: true, merchant: '05 000 11 22' } } } });
  const key = 'swap' + 'W'.repeat(20);
  const sent = await call('POST', `/api/public/restaurant/${cid}/order`, { body: { tableId: ids.qrKey, payment: 'mtn', clientKey: key, items: [{ productId: ids.prod2, qty: 1 }] } });
  assert.equal(sent.body.batch.payment.provider, 'mtn');
  const url = `/api/public/restaurant/${cid}/track/${key}/payment`;
  let r = await call('POST', url, { body: { payment: 'airtel' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.payment.provider, 'airtel');
  assert.equal(r.body.payment.merchant, '05 000 11 22');
  assert.equal(r.body.payment.reference, sent.body.batch.payment.reference, 'same reference');
  r = await call('POST', url, { body: { payment: 'counter' } });
  assert.equal(r.body.payment.method, 'counter');
  assert.equal(r.body.payment.provider, undefined);
  assert.equal((await call('POST', url, { body: { payment: 'bitcoin' } })).status, 400);
  r = await call('POST', url, { body: { payment: 'mtn' } });
  // Once the till confirms, it can no longer change.
  const order = (await call('GET', `/api/m/restaurant/orders/${sent.body.id}`, { token: owner })).body;
  const b = order.batches.find((x) => x.momo?.reference === r.body.payment.reference && x.momo.status === 'pending' && x.payment === 'mtn');
  await call('POST', `/api/m/restaurant/orders/${order.id}/batches/${b.id}/mobile-money`, { token: cashier, body: { action: 'confirm' } });
  assert.equal((await call('POST', url, { body: { payment: 'counter' } })).status, 409);
});

test('a guest part paid at the till shows as paid, even if the table ticket stays open', async () => {
  const cid = ids.companyId;
  const tb = await call('POST', '/api/m/restaurant/tables', { token: owner, body: { name: 'T7', zone: 'Salle', seats: 4 } });
  const key = (await call('GET', '/api/m/restaurant/qr-codes', { token: owner })).body.find((x) => x.id === tb.body.id).key;
  const a = await call('POST', `/api/public/restaurant/${cid}/order`, { body: { tableId: key, clientKey: 'gstA' + 'A'.repeat(20), items: [{ productId: ids.prod2, qty: 1 }] } });
  const b = await call('POST', `/api/public/restaurant/${cid}/order`, { body: { tableId: key, clientKey: 'gstB' + 'B'.repeat(20), items: [{ productId: ids.prod2, qty: 2 }] } });
  assert.equal(a.body.id, b.body.id, 'same table ticket');
  // The till takes the first guest's share only.
  await call('POST', `/api/m/restaurant/orders/${a.body.id}/pay`, { token: cashier, body: { payments: [{ method: 'cash', amount: a.body.batch.total }] } });
  const ta = await call('GET', `/api/public/restaurant/${cid}/track/${'gstA' + 'A'.repeat(20)}`);
  const tbb = await call('GET', `/api/public/restaurant/${cid}/track/${'gstB' + 'B'.repeat(20)}`);
  assert.equal(ta.body.payment.paid, true);
  assert.equal(tbb.body.payment.paid, false);
  assert.equal((await call('POST', `/api/public/restaurant/${cid}/track/${'gstA' + 'A'.repeat(20)}/payment`, { body: { payment: 'mtn' } })).status, 409, 'paid: no more change');
  // Served (not paid yet): no more change either, the guest settles with the staff.
  const order = (await call('GET', `/api/m/restaurant/orders/${b.body.id}`, { token: owner })).body;
  for (const it of order.items.filter((i) => i.batchId === order.batches[1].id)) {
    for (const status of ['preparing', 'ready', 'served']) await call('PATCH', `/api/m/restaurant/orders/${order.id}/items/${it.id}`, { token: status === 'served' ? waiter : barman, body: { status } });
  }
  const late = await call('POST', `/api/public/restaurant/${cid}/track/${'gstB' + 'B'.repeat(20)}/payment`, { body: { payment: 'mtn' } });
  assert.equal(late.status, 409);
  assert.equal(late.body.error.code, 'already_served');
});

test('the guest can cancel only while the kitchen has not started, and never once paying', async () => {
  const cid = ids.companyId;
  const tb = await call('POST', '/api/m/restaurant/tables', { token: owner, body: { name: 'T11', zone: 'Salle', seats: 2 } });
  const key = (await call('GET', '/api/m/restaurant/qr-codes', { token: owner })).body.find((x) => x.id === tb.body.id).key;
  const ka = 'cnA' + 'C'.repeat(21), kb = 'cnB' + 'D'.repeat(21), kc = 'cnC' + 'E'.repeat(21);
  const a = await call('POST', `/api/public/restaurant/${cid}/order`, { body: { tableId: key, clientKey: ka, items: [{ productId: ids.prod2, qty: 1 }] } });
  assert.equal(a.body.batch.cancellable, true);
  const b = await call('POST', `/api/public/restaurant/${cid}/order`, { body: { tableId: key, clientKey: kb, items: [{ productId: ids.prod2, qty: 1 }] } });
  const c = await call('POST', `/api/public/restaurant/${cid}/order`, { body: { tableId: key, payment: 'mtn', clientKey: kc, items: [{ productId: ids.prod2, qty: 1 }] } });
  assert.equal(c.body.batch.cancellable, false, 'mobile money under way');
  assert.equal((await call('POST', `/api/public/restaurant/${cid}/track/${kc}/cancel`)).body.error.code, 'payment_started');
  // B: the kitchen starts it, too late for the guest.
  let order = (await call('GET', `/api/m/restaurant/orders/${a.body.id}`, { token: owner })).body;
  const itB = order.items.find((i) => i.batchId === order.batches[1].id);
  await call('PATCH', `/api/m/restaurant/orders/${order.id}/items/${itB.id}`, { token: barman, body: { status: 'preparing' } });
  const late = await call('POST', `/api/public/restaurant/${cid}/track/${kb}/cancel`);
  assert.equal(late.status, 409);
  assert.equal(late.body.error.code, 'in_preparation');
  // A: still "received", cancelled by the guest; the ticket stays open for the others.
  const r = await call('POST', `/api/public/restaurant/${cid}/track/${ka}/cancel`);
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'cancelled');
  assert.equal(r.body.cancelledByGuest, true);
  assert.equal((await call('POST', `/api/public/restaurant/${cid}/track/${ka}/cancel`)).status, 409, 'only once');
  order = (await call('GET', `/api/m/restaurant/orders/${a.body.id}`, { token: owner })).body;
  assert.equal(order.status, 'open');
  assert.equal(order.total, b.body.batch.total + c.body.batch.total);
  // A table whose only order is cancelled by the guest is free again.
  const tb2 = await call('POST', '/api/m/restaurant/tables', { token: owner, body: { name: 'T12', zone: 'Salle', seats: 2 } });
  const key2 = (await call('GET', '/api/m/restaurant/qr-codes', { token: owner })).body.find((x) => x.id === tb2.body.id).key;
  const kd = 'cnD' + 'F'.repeat(21);
  const d = await call('POST', `/api/public/restaurant/${cid}/order`, { body: { tableId: key2, clientKey: kd, items: [{ productId: ids.prod2, qty: 1 }] } });
  await call('POST', `/api/public/restaurant/${cid}/track/${kd}/cancel`);
  assert.equal((await call('GET', `/api/m/restaurant/orders/${d.body.id}`, { token: owner })).body.status, 'cancelled');
  const plan = await call('GET', '/api/m/restaurant/plan', { token: waiter });
  assert.equal(plan.body.find((x) => x.id === tb2.body.id).orderId, null); // no order left (the guest may still be there)
});

test('guests review a served order once; the venue answers and hides abuse', async () => {
  const cid = ids.companyId;
  const tb = await call('POST', '/api/m/restaurant/tables', { token: owner, body: { name: 'T14', zone: 'Salle', seats: 2 } });
  const key = (await call('GET', '/api/m/restaurant/qr-codes', { token: owner })).body.find((x) => x.id === tb.body.id).key;
  const ka = 'rvA' + 'R'.repeat(21), kb = 'rvB' + 'S'.repeat(21);
  const a = await call('POST', `/api/public/restaurant/${cid}/order`, { body: { tableId: key, clientKey: ka, customerName: 'Grâce', items: [{ productId: ids.prod2, qty: 1 }] } });
  await call('POST', `/api/public/restaurant/${cid}/order`, { body: { tableId: key, clientKey: kb, items: [{ productId: ids.prod2, qty: 1 }] } });
  assert.equal(a.body.batch.canReview, false, 'not served yet');
  const early = await call('POST', `/api/public/restaurant/${cid}/track/${ka}/review`, { body: { rating: 5 } });
  assert.equal(early.status, 409);
  assert.equal(early.body.error.code, 'not_served');
  // Paid in advance is not enough: the review opens once the order is served.
  await call('POST', `/api/m/restaurant/orders/${a.body.id}/pay`, { token: cashier, body: { payments: [{ method: 'cash', amount: a.body.batch.total }] } });
  assert.equal((await call('GET', `/api/public/restaurant/${cid}/track/${ka}`)).body.canReview, false);
  const items = (await call('GET', `/api/m/restaurant/orders/${a.body.id}`, { token: owner })).body.items.filter((i, _, all) => i.batchId === all[0].batchId);
  assert.ok(items.length);
  for (const i of items) for (const status of ['preparing', 'ready', 'served']) assert.equal((await call('PATCH', `/api/m/restaurant/orders/${a.body.id}/items/${i.id}`, { token: owner, body: { status } })).status, 200);
  assert.equal((await call('GET', `/api/public/restaurant/${cid}/track/${ka}`)).body.canReview, true);
  assert.equal((await call('POST', `/api/public/restaurant/${cid}/track/${ka}/review`, { body: { rating: 9 } })).status, 400);
  const ok = await call('POST', `/api/public/restaurant/${cid}/track/${ka}/review`, { body: { rating: 4, comment: 'Très bon poulet, service rapide.' } });
  assert.equal(ok.status, 201);
  assert.deepEqual(ok.body.review, { rating: 4, comment: 'Très bon poulet, service rapide.' });
  assert.equal(ok.body.canReview, false);
  assert.equal((await call('POST', `/api/public/restaurant/${cid}/track/${ka}/review`, { body: { rating: 1 } })).body.error.code, 'already_reviewed');
  // Shown on the venue page with the guest's first name.
  let pub = (await call('GET', `/api/public/restaurant/${cid}/reviews`)).body;
  assert.equal(pub.count, 1);
  assert.equal(pub.average, 4);
  assert.equal(pub.items[0].name, 'Grâce');
  assert.equal((await call('GET', `/api/public/restaurant/${cid}/menu?table=${key}`)).body.rating.count, 1);
  // Staff: list, answer, hide. Floor staff cannot answer.
  const list = (await call('GET', '/api/m/restaurant/reviews', { token: owner })).body;
  const rid = list.items[0].id;
  assert.equal((await call('POST', `/api/m/restaurant/reviews/${rid}/reply`, { token: waiter, body: { text: 'Merci' } })).status, 403);
  await call('POST', `/api/m/restaurant/reviews/${rid}/reply`, { token: owner, body: { text: 'Merci Grâce, à bientôt !' } });
  pub = (await call('GET', `/api/public/restaurant/${cid}/reviews`)).body;
  assert.equal(pub.items[0].reply.text, 'Merci Grâce, à bientôt !');
  await call('POST', `/api/m/restaurant/reviews/${rid}/visibility`, { token: owner, body: { hidden: true } });
  pub = (await call('GET', `/api/public/restaurant/${cid}/reviews`)).body;
  assert.equal(pub.count, 0);
  assert.equal(pub.items.length, 0);
  assert.equal((await call('GET', '/api/m/restaurant/reviews', { token: owner })).body.items[0].hidden, true, 'still listed for the venue');
});

test('a ticket fully paid by mobile money closes once everything is served', async () => {
  const cid = ids.companyId;
  const tb = await call('POST', '/api/m/restaurant/tables', { token: owner, body: { name: 'T9', zone: 'Salle', seats: 2 } });
  const key = (await call('GET', '/api/m/restaurant/qr-codes', { token: owner })).body.find((x) => x.id === tb.body.id).key;
  const sent = await call('POST', `/api/public/restaurant/${cid}/order`, { body: { tableId: key, payment: 'mtn', clientKey: 'pre' + 'P'.repeat(20), items: [{ productId: ids.prod2, qty: 1 }] } });
  const order = (await call('GET', `/api/m/restaurant/orders/${sent.body.id}`, { token: owner })).body;
  const b = order.batches[0];
  const paid = (await call('POST', `/api/m/restaurant/orders/${order.id}/batches/${b.id}/mobile-money`, { token: cashier, body: { action: 'confirm' } })).body;
  assert.equal(paid.status, 'open');
  assert.equal(paid.paidAmount, paid.total);
  const item = paid.items[0];
  for (const status of ['preparing', 'ready']) await call('PATCH', `/api/m/restaurant/orders/${order.id}/items/${item.id}`, { token: barman, body: { status } });
  const done = await call('PATCH', `/api/m/restaurant/orders/${order.id}/items/${item.id}`, { token: waiter, body: { status: 'served' } });
  assert.equal(done.body.status, 'paid');
  assert.ok(done.body.invoiceId);
  const plan = await call('GET', '/api/m/restaurant/plan', { token: waiter });
  assert.equal(plan.body.find((x) => x.id === tb.body.id).orderId, null); // no order left (the guest may still be there)
});

test('margins per dish: cost from linked stock or typed on the product, kept on each sale', async () => {
  await call('PUT', `/api/m/restaurant/stock/${ids.stock}`, { token: owner, body: { unitCost: 2000 } });
  await call('PUT', `/api/m/restaurant/products/${ids.prod2}`, { token: owner, body: { cost: 100 } });
  const tb = await call('POST', '/api/m/restaurant/tables', { token: owner, body: { name: 'M1', zone: 'Salle', seats: 2 } });
  const o = await call('POST', '/api/m/restaurant/orders', { token: waiter, body: { tableId: tb.body.id, items: [{ productId: ids.prod, qty: 1 }, { productId: ids.prod2, qty: 2 }] } });
  assert.equal(o.body.items[0].unitCost, 2000);
  await call('POST', `/api/m/restaurant/orders/${o.body.id}/pay`, { token: cashier, body: { payments: [{ method: 'cash', amount: o.body.total }] } });
  // Stock price rises after the sale: the sale keeps its cost.
  await call('PUT', `/api/m/restaurant/stock/${ids.stock}`, { token: owner, body: { unitCost: 2500 } });
  const m = await call('GET', '/api/m/restaurant/margins', { token: owner });
  assert.equal(m.status, 200);
  const poulet = m.body.products.find((x) => x.id === ids.prod);
  assert.equal(poulet.unitCost, 2500, 'today’s cost');
  assert.equal(poulet.marginPct, 50);
  const eau = m.body.products.find((x) => x.id === ids.prod2);
  assert.equal(eau.unitMargin, 400);
  assert.ok(poulet.cost <= poulet.qty * 2500);
  assert.equal((await call('GET', '/api/m/restaurant/margins', { token: waiter })).status, 403);
});

test('deliveries: phone and address required, fee on the bill, rider and status follow-up', async () => {
  const bad = await call('POST', '/api/m/restaurant/orders', { token: waiter, body: { type: 'delivery', items: [{ productId: ids.prod2, qty: 1 }], delivery: { phone: '12' } } });
  assert.equal(bad.status, 400);
  const o = await call('POST', '/api/m/restaurant/orders', { token: waiter, body: {
    type: 'delivery', items: [{ productId: ids.prod2, qty: 2 }],
    delivery: { name: 'Mme Okemba', phone: '+242 06 444 22 11', address: 'Bacongo, près du marché', fee: 1000 },
  } });
  assert.equal(o.status, 201);
  assert.equal(o.body.type, 'delivery');
  assert.equal(o.body.tableId, null);
  assert.equal(o.body.total, 2000);
  assert.equal(o.body.delivery.phone, '+242064442211');
  const list = await call('GET', '/api/m/restaurant/deliveries', { token: waiter });
  assert.ok(list.body.some((x) => x.id === o.body.id));
  const kds = await call('GET', '/api/m/restaurant/kitchen', { token: owner });
  assert.match(kds.body.find((x) => x.orderId === o.body.id).tableName, /Livraison/);
  // A ticket closed as paid before the food left: a rider can still be chosen, and the run moved along.
  const early = await call('POST', '/api/m/restaurant/orders', { token: waiter, body: {
    type: 'delivery', items: [{ productId: ids.prod2, qty: 1 }], delivery: { name: 'Ana', phone: '+242 06 444 22 11', address: 'Moungali', fee: 1000 } } });
  const closed = store.find('restaurant_orders', early.body.companyId, early.body.id);
  store.save('restaurant_orders', { ...closed, status: 'paid', paidAmount: closed.total });
  const run = (body) => call('PATCH', `/api/m/restaurant/orders/${early.body.id}/delivery`, { token: waiter, body });
  const someone = store.listUsers(early.body.companyId)[0];
  assert.equal((await run({ driverId: someone.id })).body.delivery.driver, someone.name);
  // A rider only written in the team (no account) is in the list too, and can be given the run.
  const serge = (await call('POST', '/api/m/restaurant/staff', { token: owner, body: { name: 'Serge', role: 'driver', active: true } })).body;
  const cook = (await call('POST', '/api/m/restaurant/staff', { token: owner, body: { name: 'Mado', role: 'cook', active: true } })).body;
  assert.deepEqual((await call('GET', '/api/m/restaurant/riders', { token: waiter })).body.filter((x) => ['Serge', 'Mado'].includes(x.name)).map((x) => x.id), [serge.id]);
  const given = (await run({ driverId: serge.id })).body.delivery;
  assert.deepEqual([given.driverId, given.driver], [serge.id, 'Serge']);
  assert.equal((await run({ driverId: cook.id })).status, 400);
  assert.equal((await run({ status: 'on_the_way' })).body.delivery.status, 'on_the_way');
  const handed = (await run({ status: 'delivered' })).body;
  assert.deepEqual([handed.status, handed.delivery.status, handed.paidAmount], ['paid', 'delivered', closed.total]);
  assert.equal((await run({ driverId: '' })).body.error.code, 'order_closed');
  let d = await call('PATCH', `/api/m/restaurant/orders/${o.body.id}/delivery`, { token: waiter, body: { driver: 'Junior', status: 'on_the_way' } });
  assert.equal(d.body.delivery.status, 'on_the_way');
  d = await call('PATCH', `/api/m/restaurant/orders/${o.body.id}/delivery`, { token: waiter, body: { status: 'delivered' } });
  assert.ok(d.body.items.every((i) => i.status === 'served'));
  const paid = await call('POST', `/api/m/restaurant/orders/${o.body.id}/pay`, { token: cashier, body: { payments: [{ method: 'cash', amount: 2000 }] } });
  assert.equal(paid.body.order.status, 'paid');
  const inv = await call('GET', `/api/m/restaurant/invoices/${paid.body.order.invoiceId}`, { token: owner });
  assert.ok(inv.body.lines.some((l) => /livraison/i.test(l.name) && l.total === 1000));
});

test('customers from QR scans (with consent) and SMS promotions waiting for a provider', async () => {
  const cid = ids.companyId;
  const menu = await call('GET', `/api/public/restaurant/${cid}/menu?table=${ids.qrKey}`);
  assert.equal(menu.body.collectCustomers, true);
  const send = (key, customer) => call('POST', `/api/public/restaurant/${cid}/order`, { body: { tableId: ids.qrKey, clientKey: key, customerName: 'Grâce', customer, items: [{ productId: ids.prod2, qty: 1 }] } });
  await send('cus1' + 'K'.repeat(20), { phone: '06 111 22 33', smsConsent: true });
  await send('cus2' + 'K'.repeat(20), { phone: '06 111 22 33', smsConsent: true }); // same day: one visit
  await send('cus3' + 'K'.repeat(20), { phone: '05 999 88 77', smsConsent: false });
  const list = (await call('GET', '/api/m/restaurant/customers', { token: owner })).body;
  const grace = list.find((c) => c.phone === '061112233');
  assert.equal(grace.name, 'Grâce');
  assert.equal(grace.visits, 1);
  assert.equal(grace.smsConsent, true);
  const camp = await call('GET', '/api/m/restaurant/campaigns', { token: owner });
  assert.equal(camp.body.targets.all, 1, 'only consenting customers');
  assert.equal(camp.body.provider.configured, false);
  const sent = await call('POST', '/api/m/restaurant/campaigns', { token: owner, body: { message: '-20 % sur les grillades jeudi', target: 'all' } });
  assert.equal(sent.status, 201);
  assert.equal(sent.body.recipients, 1);
  assert.equal(sent.body.status, 'not_configured');
  assert.match(sent.body.text, /STOP/);
  assert.equal((await call('POST', '/api/m/restaurant/campaigns', { token: waiter, body: { message: 'Hello world', target: 'all' } })).status, 403);
  // Restaurants also get bookings.
  const res = await call('POST', '/api/m/restaurant/reservations', { token: waiter, body: { name: 'M. Nzaba', date: '2026-12-31', time: '20:30', people: 6, status: 'confirmed' } });
  assert.equal(res.status, 201);
});

test('a guest order needs a first name and a phone', async () => {
  const path = `/api/public/restaurant/${ids.companyId}/order`;
  const good = { tableId: ids.qrKey, customer: { name: 'Nadia', phone: '06 777 11 22' }, items: [{ productId: ids.prod2, qty: 1 }] };
  const fields = async (patch) => {
    const r = await call('POST', path, { bare: true, body: { ...good, ...patch } });
    assert.equal(r.status, 400);
    return Object.keys(r.body.error.details.fields);
  };
  assert.deepEqual(await fields({ customer: undefined }), ['name', 'phone']);
  assert.deepEqual(await fields({ customer: { name: 'Nadia' } }), ['phone']);
  assert.deepEqual(await fields({ customer: { phone: '06 777 11 22' } }), ['name']);
  assert.deepEqual(await fields({ mode: 'takeaway', payment: 'counter', customer: { name: 'Nadia' } }), ['phone'], 'takeaway from the table too');
  assert.equal((await call('POST', path, { bare: true, body: good })).status, 201);
});

test('premium: detailed comparison, forecasts and monthly review with advice', async () => {
  const rep = await call('GET', '/api/m/restaurant/reports?compare=1', { token: owner });
  assert.equal(rep.status, 200);
  assert.ok(rep.body.previous, 'previous period');
  assert.equal(rep.body.byWeekday.length, 7);
  assert.ok(Array.isArray(rep.body.byCategory));
  const f = await call('GET', '/api/m/restaurant/forecast?days=7', { token: owner });
  assert.equal(f.status, 200);
  assert.equal(f.body.days.length, 7);
  assert.ok(['low', 'medium', 'good'].includes(f.body.confidence));
  assert.ok(Array.isArray(f.body.purchases));
  const month = new Date().toISOString().slice(0, 7);
  const r = await call('GET', `/api/m/restaurant/monthly-review?month=${month}`, { token: owner });
  assert.equal(r.status, 200);
  assert.ok(r.body.orders > 0);
  assert.equal((await call('GET', '/api/m/restaurant/monthly-review', { token: owner })).body.month, month); // opens on the current month
  assert.ok(r.body.advice.length > 0);
  assert.ok(r.body.advice.every((a) => a.fr && a.en && a.level));
  assert.equal((await call('GET', '/api/m/restaurant/forecast', { token: waiter })).status, 403);
});

test('premium: several venues on one account, switch and compare', async () => {
  let sites = await call('GET', '/api/sites', { token: owner });
  assert.equal(sites.body.sites.length, 1);
  assert.equal(sites.body.canAdd, true);
  const added = await call('POST', '/api/sites', { token: owner, body: { name: 'Mbongui Plateau', establishmentType: 'lounge' } });
  assert.equal(added.status, 201);
  assert.equal((await call('POST', '/api/sites', { token: waiter, body: { name: 'X', establishmentType: 'bar' } })).status, 403);
  sites = await call('GET', '/api/sites', { token: owner });
  assert.equal(sites.body.sites.length, 2);
  const cmp = await call('GET', '/api/sites/compare', { token: owner });
  assert.equal(cmp.status, 200);
  assert.equal(cmp.body.sites.length, 2);
  assert.ok(cmp.body.sites.find((x) => x.id === ids.companyId).revenue > 0);
  // Switch: the owner now works in the lounge (bar engine), then comes back.
  const sw = await call('POST', `/api/sites/${added.body.id}/switch`, { token: owner });
  assert.equal(sw.body.company.establishmentType, 'lounge');
  const meta = await call('GET', '/api/meta', { token: owner });
  assert.equal(meta.body.modules[0].id, 'bar');
  assert.equal(meta.body.sites.length, 2);
  assert.equal((await call('GET', '/api/m/restaurant/plan', { token: owner })).status, 404);
  // Staff stay in their own venue.
  assert.equal((await call('GET', '/api/meta', { token: waiter })).body.company.id, ids.companyId);
  assert.equal((await call('POST', `/api/sites/${ids.companyId}/switch`, { token: other })).status, 404);
  await call('POST', `/api/sites/${ids.companyId}/switch`, { token: owner });
  assert.equal((await call('GET', '/api/meta', { token: owner })).body.company.id, ids.companyId);
});

test('subscription payment: venue reports it, the Sika team checks, activates, extends or suspends', async () => {
  const sup = store.getUserByEmail('other@test.io');
  store.saveUser({ ...sup, superAdmin: true });
  assert.equal((await call('GET', '/api/platform/companies', { token: owner })).status, 403);
  assert.equal((await call('GET', '/api/meta', { token: other })).body.user.superAdmin, true);
  // The team sets its own payment details and prices.
  const set = await call('PUT', '/api/platform/settings', { token: other, body: {
    prices: { essentiel: 15000, pro: 30000, premium: 60000 },
    payment: { mtn: { enabled: true, number: '06 000 00 01', name: 'SIKA SAS' }, bank: { enabled: true, bank: 'BGFI', holder: 'SIKA SAS', account: 'CG39 0000 1111' } },
  } });
  assert.equal(set.status, 200);
  assert.equal(set.body.prices.pro, 30000);
  const plans = await call('GET', '/api/plans', { token: owner });
  assert.deepEqual(plans.body.payment.methods.map((m) => m.id), ['mtn', 'bank', 'cash']);
  assert.equal(plans.body.plans.find((p) => p.id === 'pro').price, 30000);
  // The venue reports a payment; staff cannot.
  assert.equal((await call('POST', '/api/subscription/payment-report', { token: waiter, body: { method: 'mtn', amount: 30000 } })).status, 403);
  const rep = await call('POST', '/api/subscription/payment-report', { token: owner, body: { method: 'mtn', amount: 30000, months: 1, transaction: 'MP2412.1530.A1' } });
  assert.equal(rep.status, 201);
  assert.equal(rep.body.status, 'reported');
  const list = await call('GET', '/api/platform/companies', { token: other });
  const mine = list.body.find((c) => c.id === ids.companyId);
  assert.equal(mine.pendingPayments, 1);
  assert.equal(mine.owner.email, 'owner@test.io');
  // Activated until a date, payment marked as confirmed.
  const until = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  const act = await call('PUT', `/api/platform/companies/${ids.companyId}/subscription`, { token: other, body: { status: 'active', plan: 'pro', until, paymentId: rep.body.id } });
  assert.equal(act.status, 200);
  assert.equal(act.body.subscription.status, 'active');
  assert.equal(act.body.subscription.paidUntil, until);
  // Money received: a numbered paid invoice is issued, visible to the venue owner.
  assert.match(act.body.invoice.number, /^SIKA-\d{4}-0001$/);
  assert.equal(act.body.invoice.amount, 30000);
  assert.equal(act.body.invoice.method, 'mtn');
  assert.equal(act.body.invoice.periodTo, until);
  assert.equal((await call('GET', '/api/platform/payments', { token: other })).body.find((p) => p.id === rep.body.id).status, 'confirmed');
  // Suspended: read-only, but the owner can still report a payment.
  await call('PUT', `/api/platform/companies/${ids.companyId}/subscription`, { token: other, body: { status: 'suspended' } });
  const blocked = await call('POST', '/api/m/restaurant/categories', { token: owner, body: { name: 'Z' } });
  assert.equal(blocked.status, 402);
  assert.equal(blocked.body.error.code, 'subscription_suspended');
  assert.equal((await call('POST', '/api/subscription/payment-report', { token: owner, body: { method: 'cash', amount: 30000 } })).status, 201);
  // Expired paid period: read-only too.
  await call('PUT', `/api/platform/companies/${ids.companyId}/subscription`, { token: other, body: { status: 'active', plan: 'pro', until: '2020-01-01' } });
  assert.equal((await call('GET', '/api/meta', { token: owner })).body.company.subscription.status, 'expired');
  // Back to a trial for the remaining tests.
  const back = await call('PUT', `/api/platform/companies/${ids.companyId}/subscription`, { token: other, body: { status: 'trial', until } });
  assert.equal(back.body.subscription.status, 'trial');
  assert.equal((await call('POST', '/api/m/restaurant/categories', { token: owner, body: { name: 'Z' } })).status, 201);
});

test('test venues: a feature being tried exists for them alone, then opens to everyone', async () => {
  const path = `/api/platform/companies/${ids.companyId}/test`;
  FEATURES.essai = { fr: 'Nouveauté', en: 'New thing', testing: true };
  PLANS.premium.features.push('essai');
  const before = store.getCompany(ids.companyId);
  store.saveCompany({ ...before, plan: 'premium', subscription: { status: 'active', paidUntil: '2099-12-31' } });
  const sees = async () => {
    const meta = (await call('GET', '/api/meta', { token: owner })).body;
    const plans = (await call('GET', '/api/plans', { token: owner })).body;
    return [meta.company.subscription.features.includes('essai'), 'essai' in meta.planFor, 'essai' in plans.features, plans.plans.at(-1).features.includes('essai')];
  };
  try {
    assert.deepEqual(await sees(), [false, false, false, false], 'nothing of it elsewhere, not even a lock');
    assert.equal((await call('PUT', path, { token: owner, body: { test: true } })).status, 403, 'the Sika team decides');
    assert.equal((await call('PUT', path, { token: other, body: {} })).status, 400);
    assert.equal((await call('PUT', path, { token: other, body: { test: true } })).body.testVenue, true);
    assert.deepEqual(await sees(), [true, true, true, true]);
    assert.equal((await call('GET', '/api/platform/companies', { token: other })).body.find((c) => c.id === ids.companyId).testVenue, true);
    assert.equal((await call('PUT', path, { token: other, body: { test: false } })).body.testVenue, false);
    assert.deepEqual(await sees(), [false, false, false, false]);
    // Its routes too: not found for the others, instead of an offer to buy.
    FEATURES.accounting.testing = true;
    const accounts = () => call('GET', '/api/m/restaurant/accounting/salaries', { token: owner });
    assert.equal((await accounts()).status, 404);
    await call('PUT', path, { token: other, body: { test: true } });
    assert.equal((await accounts()).status, 200);
    await call('PUT', path, { token: other, body: { test: false } });
    delete FEATURES.accounting.testing;
    delete FEATURES.essai.testing;
    assert.deepEqual(await sees(), [true, true, true, true], 'validated: everyone has it');
  } finally {
    delete FEATURES.accounting.testing;
    delete FEATURES.essai;
    PLANS.premium.features.splice(PLANS.premium.features.indexOf('essai'), 1);
    store.saveCompany(before);
  }
});

test('platform admin: dashboard, client files, accounts and passwords, invoices, renewals, reminders', async () => {
  // `other` is a super-administrator since the previous test.
  const ov = await call('GET', '/api/platform/overview', { token: other });
  assert.equal(ov.status, 200);
  assert.ok(ov.body.kpis.venues >= 2);
  assert.equal(ov.body.kpis.revenueTotal, 30000);
  assert.equal(ov.body.revenueByMonth.length, 12);
  assert.equal(ov.body.revenueByMonth.at(-1).amount, 30000);
  assert.equal((await call('GET', '/api/platform/overview', { token: owner })).status, 403);

  // The team creates a client with a temporary password; the owner must change it at first login.
  assert.equal((await call('POST', '/api/platform/companies', { token: owner, body: {} })).status, 403);
  const created = await call('POST', '/api/platform/companies', { token: other, body: {
    companyName: 'Chez Mami', establishmentType: 'restaurant', ownerName: 'Mami Ngoma', ownerEmail: 'mami@test.io', phone: '06 111 22 33', city: 'Brazzaville', trialDays: 3 } });
  assert.equal(created.status, 201);
  assert.match(created.body.password, /^Sika-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const cid = created.body.id;
  let login = await call('POST', '/api/auth/login', { body: { email: 'mami@test.io', password: created.body.password } });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.mustChangePassword, true);
  assert.equal((await call('POST', '/api/auth/password', { token: login.body.token, body: { password: 'court' } })).status, 400);
  const changed = await call('POST', '/api/auth/password', { token: login.body.token, body: { password: 'MamiNgoma2026' } });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.user.mustChangePassword, false);
  // Without a temporary password, the current one is required.
  assert.equal((await call('POST', '/api/auth/password', { token: login.body.token, body: { password: 'Autre2026xx' } })).status, 400);

  // Client file with contacts, accounts, activity; notes can be edited.
  const file = await call('GET', `/api/platform/companies/${cid}`, { token: other });
  assert.equal(file.status, 200);
  assert.equal(file.body.profile.contactName, 'Mami Ngoma');
  assert.equal(file.body.profile.city, 'Brazzaville');
  assert.equal(file.body.users.length, 1);
  const prof = await call('PUT', `/api/platform/companies/${cid}/profile`, { token: other, body: { notes: 'Rappeler après la fête', whatsapp: '06 999' } });
  assert.equal(prof.body.notes, 'Rappeler après la fête');
  assert.equal((await call('PUT', `/api/platform/companies/${cid}/profile`, { token: other, body: { email: 'pas-un-email' } })).status, 400);

  // Password reset: a new temporary password, old sessions are signed out.
  const uid = file.body.users[0].id;
  const reset = await call('POST', `/api/platform/users/${uid}/reset-password`, { token: other });
  assert.equal(reset.status, 200);
  assert.equal((await call('GET', '/api/auth/me', { token: login.body.token })).status, 401);
  login = await call('POST', '/api/auth/login', { body: { email: 'mami@test.io', password: reset.body.password } });
  assert.equal(login.body.user.mustChangePassword, true);
  // Blocking the account stops access; unblocking restores it.
  await call('PUT', `/api/platform/users/${uid}`, { token: other, body: { active: false } });
  assert.equal((await call('POST', '/api/auth/login', { body: { email: 'mami@test.io', password: reset.body.password } })).status, 401);
  await call('PUT', `/api/platform/users/${uid}`, { token: other, body: { active: true } });
  assert.equal((await call('POST', `/api/platform/users/${store.getUserByEmail('other@test.io').id}/reset-password`, { token: other })).status, 409);

  // Renewals: the 3-day trial is in the list to follow up; a reminder is recorded.
  let due = (await call('GET', '/api/platform/overview', { token: other })).body.due.find((d) => d.companyId === cid);
  assert.equal(due.kind, 'trial_ending');
  assert.equal(due.lastReminderAt, null);
  assert.equal((await call('POST', `/api/platform/companies/${cid}/reminders`, { token: other, body: { channel: 'pigeon', message: 'x' } })).status, 400);
  const rem = await call('POST', `/api/platform/companies/${cid}/reminders`, { token: other, body: { channel: 'whatsapp', to: '06 999', kind: 'trial_ending', message: 'Votre essai se termine dans 3 jours.' } });
  assert.equal(rem.status, 201);
  due = (await call('GET', '/api/platform/overview', { token: other })).body.due.find((d) => d.companyId === cid);
  assert.ok(due.lastReminderAt);
  assert.equal((await call('GET', `/api/platform/companies/${cid}`, { token: other })).body.reminders.length, 1);

  // Manual invoice (e.g. cash received at the office); numbering continues.
  const inv = await call('POST', `/api/platform/companies/${cid}/invoices`, { token: other, body: { plan: 'essentiel', months: 3, amount: 45000, method: 'cash' } });
  assert.equal(inv.status, 201);
  assert.match(inv.body.number, /-0002$/);
  assert.equal(inv.body.client.name, 'Chez Mami');
  assert.equal((await call('POST', `/api/platform/companies/${cid}/invoices`, { token: other, body: { plan: 'essentiel', amount: 0 } })).status, 400);
  assert.equal((await call('GET', '/api/platform/invoices', { token: other })).body.length, 2);
  // Each venue sees only its own invoices.
  const mine = await call('GET', '/api/subscription/invoices', { token: owner });
  assert.deepEqual(mine.body.map((i) => i.amount), [30000]);
  assert.equal((await call('GET', '/api/subscription/invoices', { token: waiter })).status, 403);
});

test('interactive demo: each visitor gets a private copy to use freely; nothing reaches the outside world', async () => {
  const start = await call('POST', '/api/demo/start');
  assert.equal(start.status, 200);
  const co = start.body.company;
  assert.equal(co.demo, true);
  assert.equal(co.sandbox, true);
  assert.equal(co.name, 'La Terrasse du Fleuve');
  const T = start.body.token;
  const cid = co.id;
  const template = store.listCompanies().find((c) => c.demo && !c.sandbox);
  assert.notEqual(cid, template.id, 'a copy, not the shared venue');
  // Recent history, enough for the reports and the forecast.
  const from = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  const rep = await call('GET', `/api/m/restaurant/reports?from=${from}`, { token: T });
  assert.ok(rep.body.orders > 300, 'a month of orders');
  assert.ok((await call('GET', '/api/m/restaurant/forecast', { token: T })).body.days.length >= 7);
  assert.ok((await call('GET', '/api/m/restaurant/margins', { token: T })).body.totals.marginPct > 0);
  const menu = await call('GET', `/api/public/restaurant/${cid}/menu`);
  assert.ok(menu.body.rating.count > 50);

  // Everything is writable: menu, settings, team, orders, payment.
  const cat = await call('POST', '/api/m/restaurant/categories', { token: T, body: { name: 'Spécialités du visiteur' } });
  assert.equal(cat.status, 201);
  const dish = await call('POST', '/api/m/restaurant/products', { token: T, body: { name: 'Plat du visiteur', categoryId: cat.body.id, price: 3000, kind: 'food', available: true } });
  assert.equal(dish.status, 201);
  assert.equal((await call('PUT', '/api/company', { token: T, body: { name: 'Chez Moi (démo)' } })).status, 200);
  const tables = (await call('GET', '/api/m/restaurant/tables', { token: T })).body;
  const order = await call('POST', '/api/m/restaurant/orders', { token: T, body: { tableId: tables[0].id, items: [{ productId: dish.body.id, qty: 2 }] } });
  assert.equal(order.status, 201);
  const paid = await call('POST', `/api/m/restaurant/orders/${order.body.id}/pay`, { token: T, body: { payments: [{ method: 'cash', amount: order.body.total }] } });
  assert.equal(paid.status, 200);
  // No real number is kept or taken by a demo account.
  const m = await call('POST', '/api/members', { token: T, body: { name: 'Awa', phone: '+242 06 777 00 01', role: 'driver', password: 'Password123' } });
  assert.equal(m.status, 201);
  assert.equal(m.body.phone, '');

  // One tap to the waiter, kitchen, rider… screens.
  const status = await call('GET', '/api/demo/status', { token: T });
  assert.deepEqual(status.body.roles.map((r) => r.role), ['owner', 'manager', 'cashier', 'waiter', 'kitchen', 'barman', 'driver']);
  assert.ok(Date.parse(status.body.endsAt) > Date.now() + 3600e3);
  const asKitchen = await call('POST', '/api/demo/role', { token: T, body: { role: 'kitchen' } });
  assert.equal(asKitchen.body.user.role, 'kitchen');
  assert.equal(asKitchen.body.company.id, cid);

  // The guest page of the copy takes orders, from the table QR code and online (open around the clock).
  const codes = (await call('GET', '/api/m/restaurant/qr-codes', { token: T })).body;
  const tplTable = store.list('restaurant_tables', template.id)[0];
  assert.ok(!codes.some((c) => c.key === tplTable.qrToken), 'QR codes of their own');
  const guest = await call('POST', `/api/public/restaurant/${cid}/order`, { body: { tableId: codes[0].key, customerName: 'Moi', items: [{ productId: dish.body.id, qty: 1 }] } });
  assert.equal(guest.status, 201);
  assert.ok((await call('GET', '/api/m/restaurant/kitchen', { token: asKitchen.body.token })).body.some((i) => i.name === 'Plat du visiteur' && i.source === 'qr'));
  const meta = (await call('GET', '/api/meta', { token: T })).body;
  assert.equal(meta.company.online.enabled, true);
  const venue = await call('GET', `/api/public/venue/${meta.company.online.slug}`);
  assert.equal(venue.body.companyId, cid);
  const online = await call('POST', `/api/public/restaurant/${cid}/order`, { body: { mode: 'takeaway', payment: 'counter', clientKey: 'demo-visitor-key-0001', items: [{ productId: dish.body.id, qty: 1 }], customer: { name: 'Moi', phone: '+242 06 123 45 67' } } });
  assert.equal(online.status, 201);

  // What would reach the outside world or the Sika team is refused, kindly.
  for (const [method, path, body] of [
    ['POST', '/api/auth/password', { current: 'x', next: 'Password123' }],
    ['PUT', '/api/subscription', { plan: 'pro' }],
    ['POST', '/api/subscription/payment-report', { provider: 'mtn', reference: 'X' }],
    ['POST', '/api/sites', { name: 'Autre', establishmentType: 'bar' }],
    ['POST', '/api/push/test', {}],
  ]) {
    const r = await call(method, path, { token: T, body });
    assert.equal(r.status, 403, path);
    assert.equal(r.body.error.code, 'demo_unavailable', path);
  }
  assert.equal((await call('GET', '/api/platform/companies', { token: T })).status, 403);
  assert.ok(!(await call('GET', '/api/platform/companies', { token: other })).body.some((c) => c.id === cid), 'not a client of the platform');

  // A second visitor gets a copy of their own and sees none of the first one's changes.
  const second = await fetch(`${base}/api/demo/start`, { method: 'POST', headers: { 'x-forwarded-for': '10.0.0.2' } }).then((r) => r.json());
  assert.ok(second.token, JSON.stringify(second));
  assert.notEqual(second.company.id, cid);
  assert.equal(second.company.name, 'La Terrasse du Fleuve');
  const theirs = (await call('GET', '/api/m/restaurant/products', { token: second.token })).body;
  assert.ok(!theirs.some((p) => p.name === 'Plat du visiteur'));
  assert.equal((await call('GET', `/api/m/restaurant/products/${dish.body.id}`, { token: second.token })).status, 404);
  // The shared venue stays read-only and untouched.
  assert.equal(store.getCompany(template.id).name, 'La Terrasse du Fleuve');
  assert.equal((await call('POST', `/api/public/restaurant/${template.id}/order`, { body: { tableId: 'x', items: [] } })).body.error.code, 'demo_readonly');

  // Coming back: the same copy. "Recommencer": a fresh one, the old one is gone.
  assert.equal((await call('POST', '/api/demo/start', { token: T })).body.company.id, cid);
  const reset = await call('POST', '/api/demo/reset', { token: T });
  assert.equal(reset.status, 200);
  assert.notEqual(reset.body.company.id, cid);
  assert.equal(store.getCompany(cid), null);
  assert.equal(store.list('restaurant_orders', cid).length, 0);
  assert.equal(store.listUsers(cid).length, 0);
  assert.equal((await call('GET', '/api/meta', { token: T })).status, 401, 'old session signed out');

  // A copy unused for 2 hours is deleted by the cleanup.
  const old = store.getCompany(second.company.id);
  old.sandbox.createdAt = new Date(Date.now() - 3 * 3600e3).toISOString();
  store.saveCompany(old);
  for (const u of store.listUsers(old.id)) { u.lastSeenAt = old.sandbox.createdAt; store.saveUser(u); }
  await fetch(`${base}/api/demo/start`, { method: 'POST', headers: { 'x-forwarded-for': '10.0.0.3' } });
  assert.equal(store.getCompany(old.id), null);
  assert.equal(store.list('restaurant_products', old.id).length, 0);

  // Copies per address are limited.
  let last;
  for (let i = 0; i < 10; i++) last = await fetch(`${base}/api/demo/start`, { method: 'POST', headers: { 'x-forwarded-for': '10.0.0.9' } });
  assert.equal(last.status, 429);
});

test('settings: tax rate is bounded', async () => {
  const bad = await call('PUT', '/api/company', { token: owner, body: { taxRate: 99 } });
  assert.equal(bad.status, 400);
  const ok = await call('PUT', '/api/company', { token: owner, body: { taxRate: 18, language: 'en' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.language, 'en');
});

test('unknown routes and methods return proper errors; security headers are present', async () => {
  const nf = await call('GET', '/api/does-not-exist', { token: owner });
  assert.equal(nf.status, 404);
  const mm = await fetch(`${base}/api/auth/login`, { method: 'GET' });
  assert.equal(mm.status, 405);
  const page = await fetch(`${base}/api/auth/me`, { headers: { authorization: `Bearer ${owner}` } });
  assert.equal(page.headers.get('x-frame-options'), 'SAMEORIGIN'); // the Appearance page previews the guest page in a same-origin frame
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
});

test('passwords are stored hashed, never returned', async () => {
  const u = store.getUserByEmail('owner@test.io');
  assert.ok(u.passwordHash.startsWith('scrypt$'));
  const list = await call('GET', '/api/members', { token: owner });
  assert.ok(list.body.every((m) => m.passwordHash === undefined));
  assert.equal(hashPassword('x').startsWith('scrypt$'), true);
});

test('free trial: new companies get 7 days, then writes are blocked until subscription', async () => {
  const reg = await call('POST', '/api/auth/register', {
    body: { companyName: 'Essai Resto', name: 'Trial Owner', email: 'trial@test.io', password: 'Password123', establishmentType: 'restaurant' },
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.body.company.plan, 'trial');
  const days = (new Date(reg.body.company.trialEndsAt) - Date.now()) / 864e5;
  assert.ok(days > 6.9 && days <= 7.01, `trial lasts 7 days (got ${days})`);
  const token = reg.body.token;
  const write = await call('POST', '/api/m/restaurant/categories', { token, body: { name: 'Entrées' } });
  assert.equal(write.status, 201);

  // Expire the trial directly in the store.
  const company = store.getCompany(reg.body.company.id);
  store.saveCompany({ ...company, trialEndsAt: new Date(Date.now() - 1000).toISOString() });

  const blocked = await call('POST', '/api/m/restaurant/categories', { token, body: { name: 'Desserts' } });
  assert.equal(blocked.status, 402);
  assert.equal(blocked.body.error.code, 'trial_expired');
  const read = await call('GET', '/api/m/restaurant/categories', { token });
  assert.equal(read.status, 200);
  const meta = await call('GET', '/api/meta', { token });
  assert.equal(meta.body.company.trialExpired, true);
  const out = await call('POST', '/api/auth/logout', { token });
  assert.equal(out.status, 200);
});

test('subscription: offers unlock features, checked by the server', async () => {
  // Reuses the venue of the trial test (register is rate-limited per IP).
  const login = await call('POST', '/api/auth/login', { body: { email: 'trial@test.io', password: 'Password123' } });
  const token = login.body.token;
  const reg = { body: { company: { id: login.body.user.companyId } } };
  // Trial: everything open.
  const company0 = store.getCompany(reg.body.company.id);
  store.saveCompany({ ...company0, trialEndsAt: new Date(Date.now() + 864e5).toISOString() });
  assert.equal((await call('GET', '/api/meta', { token })).body.company.subscription.status, 'trial');
  assert.equal((await call('GET', '/api/m/restaurant/stock', { token })).status, 200);
  const offers = await call('GET', '/api/plans', { token });
  assert.deepEqual(offers.body.plans.map((p) => p.id), ['essentiel', 'pro', 'premium']);
  assert.match(offers.body.payment.reference, /^SIKA-/);

  // Trial over: read-only, except choosing an offer.
  const company = store.getCompany(reg.body.company.id);
  store.saveCompany({ ...company, trialEndsAt: new Date(Date.now() - 1000).toISOString() });
  assert.equal((await call('POST', '/api/m/restaurant/categories', { token, body: { name: 'X' } })).status, 402);
  const bad = await call('PUT', '/api/subscription', { token, body: { plan: 'gold' } });
  assert.equal(bad.status, 400);
  const chosen = await call('PUT', '/api/subscription', { token, body: { plan: 'essentiel' } });
  assert.equal(chosen.status, 200);
  assert.equal(chosen.body.subscription.plan, 'essentiel');
  assert.equal(chosen.body.subscription.status, 'payment_pending');
  assert.equal((await call('POST', '/api/m/restaurant/categories', { token, body: { name: 'Plats' } })).status, 201);

  // Essentiel: floor features yes; stock, reports, supervision no (402 + which offer unlocks it).
  const stock = await call('GET', '/api/m/restaurant/stock', { token });
  assert.equal(stock.status, 402);
  assert.equal(stock.body.error.code, 'plan_required');
  assert.equal(stock.body.error.details.plan, 'pro');
  assert.equal((await call('GET', '/api/m/restaurant/reports', { token })).status, 402);
  assert.equal((await call('GET', '/api/supervision', { token })).status, 402);
  for (const path of ['margins', 'deliveries', 'customers', 'campaigns', 'reservations', 'forecast', 'monthly-review']) {
    assert.equal((await call('GET', `/api/m/restaurant/${path}`, { token })).status, 402, path);
  }
  assert.equal((await call('POST', '/api/sites', { token, body: { name: 'Site 2', establishmentType: 'bar' } })).status, 402);
  assert.equal((await call('GET', '/api/m/restaurant/reports?compare=1', { token })).status, 402);
  assert.equal((await call('GET', '/api/m/restaurant/plan', { token })).status, 200);
  const meta = await call('GET', '/api/meta', { token });
  assert.equal(meta.body.modules[0].collections.stock.locked.plan, 'pro');
  assert.equal(meta.body.modules[0].collections.products.locked, null);

  // Essentiel: 3 staff accounts.
  for (let i = 1; i <= 3; i += 1) {
    const m = await call('POST', '/api/members', { token, body: { name: `Staff ${i}`, phone: `+242 06 800 00 0${i}`, role: 'manager', password: 'Password123' } });
    assert.equal(m.status, 201);
  }
  const fourth = await call('POST', '/api/members', { token, body: { name: 'Staff 4', phone: '+242 06 800 00 04', role: 'driver', password: 'Password123' } });
  assert.equal(fourth.status, 402);
  assert.equal(fourth.body.error.code, 'plan_limit');

  // Only the owner picks the offer.
  const staffToken = (await call('POST', '/api/auth/login', { body: { phone: '+242 068000001', password: 'Password123' } })).body.token;
  assert.equal((await call('PUT', '/api/subscription', { token: staffToken, body: { plan: 'premium' } })).status, 403);

  // Pro: stock, reports (with peak hours), unlimited staff.
  await call('PUT', '/api/subscription', { token, body: { plan: 'pro' } });
  assert.equal((await call('GET', '/api/m/restaurant/stock', { token })).status, 200);
  const rep = await call('GET', '/api/m/restaurant/reports', { token });
  assert.equal(rep.status, 200);
  assert.equal(rep.body.byHour.length, 24);
  assert.equal((await call('POST', '/api/members', { token, body: { name: 'Staff 4', phone: '+242 06 800 00 04', role: 'driver', password: 'Password123' } })).status, 201);
  // Back to Essentiel is refused while the team is too big.
  const down = await call('PUT', '/api/subscription', { token, body: { plan: 'essentiel' } });
  assert.equal(down.status, 409);
});

test('an active trial is not flagged as expired', async () => {
  const meta = await call('GET', '/api/meta', { token: owner });
  assert.equal(meta.body.company.trialExpired, false);
});

test('paid banners: the Sika team runs them on the home page, counts views and clicks, invoices the venue', async () => {
  const sup = store.getUserByEmail('other@test.io');
  store.saveUser({ ...sup, superAdmin: true });
  const png = `data:image/png;base64,${Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex').toString('base64')}`;
  const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

  // Only the Sika team manages them; a venue owner cannot.
  assert.equal((await call('POST', '/api/platform/ads', { token: owner, body: { title: 'X', image: png } })).status, 403);
  // A link must be https or a phone number (no javascript: link on our home page).
  assert.equal((await call('POST', '/api/platform/ads', { token: other, body: { title: 'X', image: png, link: 'javascript:alert(1)' } })).status, 400);
  assert.equal((await call('POST', '/api/platform/ads', { token: other, body: { title: 'Sans photo' } })).status, 400);

  const made = await call('POST', '/api/platform/ads', { token: other, body: {
    title: 'Chez Test · grillades', eyebrow: 'Poto-Poto', link: 'https://wa.me/242060000000', image: png, companyId: ids.companyId, from: day(-1), to: day(10),
  } });
  assert.equal(made.status, 200);
  assert.equal(made.body.live, true);
  // One that has not started yet is not shown.
  await call('POST', '/api/platform/ads', { token: other, body: { title: 'Plus tard', image: png, from: day(5), to: day(9) } });

  const shown = await call('GET', '/api/ads');
  assert.deepEqual(shown.body.map((a) => a.title), ['Chez Test · grillades']);
  assert.equal(shown.body[0].link, 'https://wa.me/242060000000');
  const img = await fetch(base + shown.body[0].image);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');

  // Clicks: one per visitor and hour.
  await call('POST', `/api/ads/${made.body.id}/click`, { body: {} });
  await call('POST', `/api/ads/${made.body.id}/click`, { body: {} });
  const listed = (await call('GET', '/api/platform/ads', { token: other })).body.find((a) => a.id === made.body.id);
  assert.equal(listed.clicks, 1);
  assert.equal(listed.views, 1);

  // Payment → a paid invoice in the venue's name, for the banner.
  const paid = await call('POST', `/api/platform/ads/${made.body.id}/payment`, { token: other, body: { amount: 25000, method: 'mtn' } });
  assert.equal(paid.status, 200);
  assert.equal(paid.body.invoice.kind, 'ad');
  assert.equal(paid.body.invoice.companyId, ids.companyId);
  assert.equal(paid.body.ad.paid, 25000);

  // Switched off: gone from the home page at once.
  await call('PUT', `/api/platform/ads/${made.body.id}`, { token: other, body: { active: false } });
  assert.equal((await call('GET', '/api/ads')).body.length, 0);
  assert.equal((await call('DELETE', `/api/platform/ads/${made.body.id}`, { token: other })).status, 200);
});


// A venue and its owner made straight in the database (sign-up is limited to 5 an hour per address).
async function venueFor(email, name) {
  const c = store.insertCompany({ name, currency: 'XAF', taxRate: 0, language: 'fr', establishmentType: 'restaurant', modules: ['restaurant'], counters: {},
    trialEndsAt: new Date(Date.now() + 7 * 864e5).toISOString() });
  store.insertUser({ companyId: c.id, name: `${name} Owner`, email, role: 'owner', passwordHash: hashPassword('Password123!'), active: true });
  const token = (await call('POST', '/api/auth/login', { body: { email, password: 'Password123!' } })).body.token;
  return { cid: c.id, token };
}

test('security: choosing a plan again never reopens free use, and a paid period is kept', async () => {
  const { cid, token: tok } = await venueFor('grace@test.io', 'Grace Test');
  // Trial over, offer chosen long ago, grace over: the account is blocked.
  const c = store.getCompany(cid);
  const longAgo = new Date(Date.now() - 60 * 864e5).toISOString();
  store.saveCompany({ ...c, trialEndsAt: longAgo, plan: 'pro', graceUsedAt: longAgo, subscription: { status: 'payment_pending', chosenAt: longAgo } });
  assert.equal((await call('GET', '/api/meta', { token: tok })).body.company.subscription.status, 'expired');
  // Picking an offer again (the same or another) does not open a new free period.
  await call('PUT', '/api/subscription', { token: tok, body: { plan: 'premium' } });
  await call('PUT', '/api/subscription', { token: tok, body: { plan: 'pro' } });
  assert.equal((await call('GET', '/api/meta', { token: tok })).body.company.subscription.status, 'expired');
  assert.equal((await call('POST', '/api/m/restaurant/categories', { token: tok, body: { name: 'X' } })).status, 402);

  // Paid customer: changing offer keeps the paid period and the current offer until the team switches it.
  const paid = store.getCompany(cid);
  store.saveCompany({ ...paid, plan: 'essentiel', subscription: { status: 'active', paidUntil: '2099-12-31' } });
  const up = await call('PUT', '/api/subscription', { token: tok, body: { plan: 'premium' } });
  assert.equal(up.status, 200);
  assert.equal(up.body.requestedPlan, 'premium');
  const after = (await call('GET', '/api/meta', { token: tok })).body.company.subscription;
  assert.equal(after.plan, 'essentiel');
  assert.equal(after.status, 'active');
  assert.equal(after.paidUntil, '2099-12-31');
  assert.equal(after.requestedPlan, 'premium');
});

test('security: a new password ends the other sessions; malformed addresses and odd names are refused', async () => {
  await venueFor('sess@test.io', 'Sess Test');
  const a = (await call('POST', '/api/auth/login', { body: { email: 'sess@test.io', password: 'Password123!' } })).body.token;
  const b = (await call('POST', '/api/auth/login', { body: { email: 'sess@test.io', password: 'Password123!' } })).body.token;
  assert.equal((await call('POST', '/api/auth/password', { token: a, body: { current: 'Password123!', password: 'Another12345!' } })).status, 200);
  assert.equal((await call('GET', '/api/meta', { token: a })).status, 200);
  assert.equal((await call('GET', '/api/meta', { token: b })).status, 401);

  // A member whose password the boss resets is signed out.
  const m = await hire(a, { name: 'Wanda Waiter', email: 'wanda@test.io', password: 'Password123', role: 'waiter' });
  const w = (await call('POST', '/api/auth/login', { body: { email: 'wanda@test.io', password: 'Password123' } })).body.token;
  await call('PUT', `/api/members/${m.body.id}`, { token: a, body: { password: 'Reset123456' } });
  assert.equal((await call('GET', '/api/meta', { token: w })).status, 401);

  for (const name of ['__proto__', 'constructor', 'toString']) {
    assert.equal((await call('GET', `/api/m/restaurant/${name}`, { token: a })).status, 404);
  }
  assert.equal((await fetch(`${base}/%E0%A4%A`)).status, 400);
});

test('online ordering: public page by address, takeaway, prepaid delivery held from the kitchen, rider flow', async () => {
  const { cid, token: tk } = await venueFor('online@test.io', 'Chez Online');
  const cat = (await call('POST', '/api/m/restaurant/categories', { token: tk, body: { name: 'Plats' } })).body.id;
  const dish = (await call('POST', '/api/m/restaurant/products', { token: tk, body: { name: 'Poulet DG', categoryId: cat, price: 6000, kind: 'food', available: true } })).body.id;
  const water = (await call('POST', '/api/m/restaurant/products', { token: tk, body: { name: 'Eau', categoryId: cat, price: 500, kind: 'drink', available: true } })).body.id;

  // Off by default: no public page.
  assert.equal((await call('GET', '/api/public/venue/chez-online')).status, 404);
  const allDay = Array.from({ length: 7 }, () => ({ open: '00:00', close: '23:59' }));
  const set = await call('PUT', '/api/company', { token: tk, body: {
    mobileMoney: { mtn: { enabled: true, merchant: '06 555 12 34', name: 'CHEZ ONLINE' } },
    online: { enabled: true, delivery: true, payOnPickup: true, minOrder: 1000, zones: [{ name: 'Moungali', fee: 1000, minutes: 15 }], schedule: allDay },
  } });
  assert.equal(set.status, 200);
  assert.equal(set.body.online.slug, 'chez-online');
  // The address is unique.
  const zipped = await venueFor('autre@test.io', 'Autre');
  assert.equal((await call('PUT', '/api/company', { token: zipped.token, body: { online: { enabled: true, slug: 'chez-online' } } })).body.error.code, 'validation');

  const venue = await call('GET', '/api/public/venue/chez-online');
  assert.deepEqual(venue.body, { module: 'restaurant', companyId: cid, slug: 'chez-online' });
  const api = `/api/public/restaurant/${cid}`;
  const menu = (await call('GET', `${api}/menu`)).body;
  assert.equal(menu.online.delivery, true);
  assert.equal(menu.online.takeaway, true);
  const zoneId = menu.online.zones[0].id;
  const who = { name: 'Ana', phone: '06 444 22 11' };

  // Rules: delivery is paid in advance, an address and a phone are required, a minimum applies.
  const key = (c) => c.repeat(32);
  assert.equal((await call('POST', `${api}/order`, { body: { mode: 'delivery', payment: 'counter', clientKey: key('a'), items: [{ productId: dish, qty: 1 }], customer: who, delivery: { zoneId, address: 'Rue 12, Moungali' } } })).body.error.code, 'prepayment_required');
  assert.equal((await call('POST', `${api}/order`, { body: { mode: 'delivery', payment: 'mtn', clientKey: key('b'), items: [{ productId: dish, qty: 1 }], customer: { name: 'Ana' }, delivery: { zoneId, address: '' } } })).body.error.code, 'validation');
  assert.equal((await call('POST', `${api}/order`, { body: { mode: 'takeaway', payment: 'counter', clientKey: key('c'), items: [{ productId: water, qty: 1 }], customer: who } })).body.error.code, 'min_order');

  // Takeaway, paid on pickup: straight to the kitchen.
  const ta = await call('POST', `${api}/order`, { body: { mode: 'takeaway', payment: 'counter', clientKey: key('d'), items: [{ productId: dish, qty: 1 }], customer: who } });
  assert.equal(ta.status, 201);
  assert.equal(ta.body.batch.mode, 'takeaway');
  assert.equal(ta.body.batch.awaitingPayment, false);

  // Delivery: fee added, mobile money pending, hidden from the kitchen until confirmed.
  const dl = await call('POST', `${api}/order`, { body: { mode: 'delivery', payment: 'mtn', clientKey: key('e'), items: [{ productId: dish, qty: 1 }], customer: who, delivery: { zoneId, address: 'Rue 12, Moungali' } } });
  assert.equal(dl.status, 201);
  assert.equal(dl.body.batch.total, 7000);
  assert.equal(dl.body.batch.payment.amount, 7000);
  assert.equal(dl.body.batch.awaitingPayment, true);
  const track = dl.body.trackingKey;
  const oid = dl.body.id;
  let kitchenItems = (await call('GET', '/api/m/restaurant/kitchen', { token: tk })).body;
  assert.equal(kitchenItems.filter((i) => i.orderId === oid).length, 0);
  assert.equal(kitchenItems.filter((i) => i.orderId === ta.body.id).length, 1);
  // The guest cannot switch a delivery to "pay at the counter".
  assert.equal((await call('POST', `${api}/track/${track}/payment`, { body: { payment: 'counter' } })).body.error.code, 'prepayment_required');

  const order = (await call('GET', `/api/m/restaurant/orders/${oid}`, { token: tk })).body;
  await call('POST', `/api/m/restaurant/orders/${oid}/batches/${order.batches[0].id}/mobile-money`, { token: tk, body: { action: 'confirm' } });
  kitchenItems = (await call('GET', '/api/m/restaurant/kitchen', { token: tk })).body.filter((i) => i.orderId === oid);
  assert.equal(kitchenItems.length, 1);
  for (const s of ['preparing', 'ready']) await call('PATCH', `/api/m/restaurant/orders/${oid}/items/${kitchenItems[0].id}`, { token: tk, body: { status: s } });

  // Rider: sees the free run, takes it, leaves, delivers. Nothing else is open to them.
  assert.equal((await hire(tk, { name: 'Junior Rider', email: 'rider@test.io', role: 'driver', password: 'Password123' })).status, 201);
  const rider = (await call('POST', '/api/auth/login', { body: { email: 'rider@test.io', password: 'Password123' } })).body.token;
  assert.equal((await call('GET', '/api/m/restaurant/orders', { token: rider })).status, 403);
  assert.deepEqual((await call('GET', '/api/m/restaurant/deliveries', { token: rider })).body.map((o) => o.id), [oid]);
  assert.equal((await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: rider, body: { status: 'on_the_way' } })).body.error.code, 'not_your_run');
  assert.equal((await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: rider, body: { take: true } })).body.delivery.driver, 'Junior Rider');
  await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: rider, body: { status: 'on_the_way' } });
  let guest = (await call('GET', `${api}/track/${track}`)).body;
  assert.equal(guest.status, 'on_the_way');
  assert.equal(guest.delivery.rider, 'Junior');
  assert.equal(guest.canReview, false);
  await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: rider, body: { status: 'delivered' } });
  guest = (await call('GET', `${api}/track/${track}`)).body;
  assert.equal(guest.status, 'delivered');
  assert.equal(guest.payment.paid, true);
  assert.equal(guest.canReview, true);
  assert.equal((await call('GET', `/api/m/restaurant/orders/${oid}`, { token: tk })).body.status, 'paid');

  // Scanned at a table: the guest may also take it away (packed, paid at the counter, no details
  // needed) or have it delivered (same rules as the public page), even outside the online hours.
  await call('PUT', '/api/company', { token: tk, body: { online: { enabled: false } } });
  const tb = (await call('POST', '/api/m/restaurant/tables', { token: tk, body: { name: 'T9', seats: 2 } })).body;
  const qrKey = (await call('GET', '/api/m/restaurant/qr-codes', { token: tk })).body.find((x) => x.id === tb.id).key;
  const tmenu = (await call('GET', `${api}/menu?table=${qrKey}`)).body;
  assert.deepEqual(tmenu.tableModes, { takeaway: true }); // in the venue: no home delivery offered
  const pack = await call('POST', `${api}/order`, { body: { mode: 'takeaway', tableId: qrKey, payment: 'counter', clientKey: key('f'), items: [{ productId: water, qty: 1 }] } });
  assert.equal(pack.status, 201);
  assert.equal(pack.body.batch.mode, 'takeaway');
  assert.equal(pack.body.batch.fromTable, 'T9');
  assert.equal((await call('POST', `${api}/order`, { body: { mode: 'delivery', tableId: qrKey, payment: 'mtn', clientKey: key('g'), items: [{ productId: dish, qty: 1 }] } })).body.error.code, 'validation');
  const fromTable = await call('POST', `${api}/order`, { body: { mode: 'delivery', tableId: qrKey, payment: 'mtn', clientKey: key('h'), items: [{ productId: dish, qty: 1 }], customer: who, delivery: { zoneId, address: 'Rue 12, Moungali' } } });
  assert.equal(fromTable.status, 201);
  assert.equal(fromTable.body.batch.awaitingPayment, true);

  // In the venue, a delivery may be paid at the till: nothing is cooked before, then it is.
  const cooking = async (oid2) => (await call('GET', '/api/m/restaurant/kitchen', { token: tk })).body.filter((i) => i.orderId === oid2).length;
  const tillOrder = { mode: 'delivery', tableId: qrKey, payment: 'counter', items: [{ productId: dish, qty: 1 }], customer: who, delivery: { zoneId, address: 'Rue 12, Moungali' } };
  const till = await call('POST', `${api}/order`, { body: { ...tillOrder, clientKey: key('i') } });
  assert.equal(till.status, 201);
  assert.equal(till.body.batch.awaitingPayment, true);
  assert.equal(await cooking(till.body.id), 0);
  const payTill = (amount) => call('POST', `/api/m/restaurant/orders/${till.body.id}/pay`, { token: tk, body: { payments: [{ method: 'cash', amount }] } });
  assert.equal((await payTill(1000)).body.remaining, 6000);
  assert.equal(await cooking(till.body.id), 0, 'a deposit is not enough');
  const settled = await payTill(10000);
  assert.deepEqual([settled.body.remaining, settled.body.change, settled.body.order.status], [0, 4000, 'open']);
  assert.equal(await cooking(till.body.id), 1);
  const seen = (await call('GET', `${api}/track/${till.body.trackingKey}`)).body;
  assert.deepEqual([seen.awaitingPayment, seen.payment.paid], [false, true]);
  // Paid in cash, then it cannot be delivered: given back in cash, once, and out of the day's till.
  const tillCash = async () => (await call('GET', '/api/m/restaurant/closing', { token: tk })).body.byMethod.cash;
  const inTill = await tillCash();
  const giveBack = (extra) => call('POST', `/api/m/restaurant/orders/${till.body.id}/refund`, { token: tk, body: { method: 'cash', amount: 7000, reason: 'no_rider', ...extra } });
  assert.equal((await giveBack({ amount: 7001 })).body.error.details.fields.amount, 'range');
  assert.equal((await giveBack({ method: 'mobile' })).body.error.details.fields.reference, 'required');
  const back = await giveBack();
  assert.deepEqual([back.status, back.body.status, back.body.paidAmount, back.body.delivery.status], [200, 'cancelled', 0, 'cancelled']);
  assert.equal((await giveBack()).body.paid.filter((p) => p.refund).length, 1);
  assert.equal(await tillCash(), inTill - 7000);
  assert.equal(await cooking(till.body.id), 0);
  assert.deepEqual((({ status, refund }) => [status, refund.method, refund.amount])((await call('GET', `${api}/track/${till.body.trackingKey}`)).body), ['cancelled', 'cash', 7000]);
  // Mobile money chosen first, then the till: still held.
  const swap = await call('POST', `${api}/track/${fromTable.body.trackingKey}/payment`, { body: { payment: 'counter' } });
  assert.equal(swap.status, 200);
  assert.equal(swap.body.awaitingPayment, true);

  // The table's link opened from home (no scan, or an old one): no table, no till.
  for (const visit of ['', `${Date.now() - 1000}.${'A'.repeat(43)}`, `${Date.now() + 1e6}.${'A'.repeat(43)}`]) {
    const away = (await call('GET', `${api}/menu?table=${qrKey}`, { visit })).body;
    assert.deepEqual([away.onSite, away.tableModes], [false, null]);
    for (const b of [tillOrder, { ...tillOrder, mode: 'takeaway' }, { tableId: qrKey, items: tillOrder.items }]) {
      assert.equal((await call('POST', `${api}/order`, { visit, body: { ...b, clientKey: key('j') } })).body.error.code, 'not_on_site');
    }
  }
});

test('online ordering: delivery priced by distance from the guest pin, areas kept as an option', async () => {
  const { cid, token: tk } = await venueFor('distance@test.io', 'Chez Distance');
  const cat = (await call('POST', '/api/m/restaurant/categories', { token: tk, body: { name: 'Plats' } })).body.id;
  const dish = (await call('POST', '/api/m/restaurant/products', { token: tk, body: { name: 'Poisson braisé', categoryId: cat, price: 6000, kind: 'food', available: true } })).body.id;
  const allDay = Array.from({ length: 7 }, () => ({ open: '00:00', close: '23:59' }));
  const api = `/api/public/restaurant/${cid}`;
  const put = (online) => call('PUT', '/api/company', { token: tk, body: { online } });
  await call('PUT', '/api/company', { token: tk, body: { mobileMoney: { mtn: { enabled: true, merchant: '06 555 12 34', name: 'CHEZ DISTANCE' } } } });

  // Distance chosen but the venue is not on the map yet: delivery is not offered.
  assert.equal((await put({ enabled: true, delivery: true, pricing: 'distance', tiers: [{ km: 3, fee: 1000, minutes: 15 }], schedule: allDay })).status, 200);
  assert.equal((await call('GET', `${api}/menu`)).body.online.delivery, false);

  // Settings are checked.
  assert.equal((await put({ pricing: 'car' })).body.error.code, 'validation');
  assert.equal((await put({ origin: { lat: 'x', lng: 15 } })).body.error.code, 'validation');
  assert.equal((await put({ tiers: [{ km: 0.2, fee: 500 }] })).body.error.code, 'validation');
  assert.equal((await put({ tiers: [{ km: 3, fee: 500 }, { km: 3, fee: 900 }] })).body.error.code, 'validation');

  // Venue in central Brazzaville, two steps (given out of order, kept sorted).
  const venue = { lat: -4.2634, lng: 15.2429 };
  const saved = await put({ origin: venue, tiers: [{ km: 6, fee: 1500, minutes: 25 }, { km: 3, fee: 1000, minutes: 15 }] });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.online.tiers.map((x) => x.km), [3, 6]);
  const info = (await call('GET', `${api}/menu`)).body.online;
  assert.equal(info.delivery, true);
  assert.equal(info.pricing, 'distance');
  assert.deepEqual(info.origin, venue);
  assert.deepEqual(info.zones, []);

  const key = (c) => c.repeat(32);
  const who = { name: 'Ana', phone: '06 444 22 11' };
  const order = (k, delivery) => call('POST', `${api}/order`, { body: { mode: 'delivery', payment: 'mtn', clientKey: key(k), items: [{ productId: dish, qty: 1 }], customer: who, delivery } });

  // A pin is required, a landmark too; a pin beyond the last step is refused with the distance.
  const noPin = await order('a', { address: 'Derrière la pharmacie' });
  assert.equal(noPin.body.error.code, 'validation');
  assert.equal(noPin.body.error.details.fields.location, 'required');
  assert.equal((await order('b', { address: 'Derrière la pharmacie', location: { lat: 'abc', lng: 15 } })).body.error.code, 'validation');
  const far = await order('c', { address: 'Derrière la pharmacie', location: { lat: venue.lat - 0.1, lng: venue.lng } });
  assert.equal(far.body.error.code, 'out_of_range');
  assert.equal(far.body.error.details.maxKm, 6);

  // Close by (~0.9 km by road): first step. Further (~4.3 km): second step.
  const near = await order('d', { address: 'Portail bleu, derrière la pharmacie', location: { lat: venue.lat - 0.006, lng: venue.lng } });
  assert.equal(near.status, 201);
  assert.equal(near.body.batch.total, 7000);
  const mid = await order('e', { address: 'Rond-point, maison jaune', location: { lat: venue.lat - 0.03, lng: venue.lng } });
  assert.equal(mid.status, 201);
  assert.equal(mid.body.batch.total, 7500);

  // The rider gets the pin; the guest sees the distance and the travel time.
  const staff = (await call('GET', `/api/m/restaurant/orders/${mid.body.id}`, { token: tk })).body;
  assert.deepEqual(staff.delivery.location, { lat: venue.lat - 0.03, lng: venue.lng });
  assert.equal(staff.delivery.fee, 1500);
  assert.ok(staff.delivery.distanceKm > 4 && staff.delivery.distanceKm < 4.6);
  const guest = (await call('GET', `${api}/track/${mid.body.trackingKey}`)).body;
  assert.equal(guest.delivery.distanceKm, staff.delivery.distanceKm);
  assert.equal(guest.delivery.minutes, 25);
  assert.equal(guest.delivery.zone, '');

  // Back to areas: the area sets the price; a pin is optional and kept for the rider.
  await put({ pricing: 'zones', zones: [{ name: 'Moungali', fee: 1200, minutes: 20 }] });
  const zinfo = (await call('GET', `${api}/menu`)).body.online;
  assert.equal(zinfo.pricing, 'zones');
  assert.equal(zinfo.origin, undefined);
  const zoneId = zinfo.zones[0].id;
  assert.equal((await order('f', { zoneId, address: 'Rue 12, Moungali' })).status, 201);
  const pinned = await order('g', { zoneId, address: 'Rue 12, Moungali', location: { lat: -4.25, lng: 15.25 } });
  assert.equal(pinned.body.batch.total, 7200);
  assert.deepEqual((await call('GET', `/api/m/restaurant/orders/${pinned.body.id}`, { token: tk })).body.delivery.location, { lat: -4.25, lng: 15.25 });
  // An address chosen on the map is enough: nothing to type (the landmark is optional).
  const mapOnly = await order('h', { zoneId, address: '', location: { lat: -4.26, lng: 15.25 }, label: 'Avenue de la Paix, Moungali, Brazzaville' });
  assert.equal(mapOnly.status, 201);
  assert.equal((await call('GET', `/api/m/restaurant/orders/${mapOnly.body.id}`, { token: tk })).body.delivery.label, 'Avenue de la Paix, Moungali, Brazzaville');
  // Neither a typed address nor a map address: refused.
  assert.equal((await order('i', { zoneId, address: '' })).body.error.details.fields.address, 'required');
});

test('riders: a ready run goes first to the nearest rider on duty, then to all; the guest follows the rider live', async () => {
  const { cid, token: tk } = await venueFor('riders@test.io', 'Chez Livreurs');
  const cat = (await call('POST', '/api/m/restaurant/categories', { token: tk, body: { name: 'Plats' } })).body.id;
  const dish = (await call('POST', '/api/m/restaurant/products', { token: tk, body: { name: 'Saka-saka', categoryId: cat, price: 5000, kind: 'food', available: true } })).body.id;
  const venue = { lat: -4.2634, lng: 15.2429 };
  await call('PUT', '/api/company', { token: tk, body: { mobileMoney: { mtn: { enabled: true, merchant: '06 555 12 34', name: 'CHEZ LIVREURS' } },
    online: { enabled: true, slug: 'chez-livreurs', delivery: true, pricing: 'distance', origin: venue, tiers: [{ km: 6, fee: 1000, minutes: 20 }], schedule: Array.from({ length: 7 }, () => ({ open: '00:00', close: '23:59' })) } } });
  const api = `/api/public/restaurant/${cid}`;
  const riderToken = async (name, email) => {
    assert.equal((await hire(tk, { name, email, role: 'driver', password: 'Password123' })).status, 201);
    return (await call('POST', '/api/auth/login', { body: { email, password: 'Password123' } })).body.token;
  };
  const near = await riderToken('Near Rider', 'near@test.io');
  const far = await riderToken('Far Rider', 'far@test.io');
  const off = await riderToken('Off Rider', 'off@test.io');
  // On duty, the rider screen shares the position; off duty, nothing is kept.
  assert.equal((await call('POST', '/api/m/restaurant/rider/position', { token: near, body: { lat: venue.lat - 0.004, lng: venue.lng } })).status, 200);
  await call('POST', '/api/m/restaurant/rider/position', { token: far, body: { lat: venue.lat - 0.03, lng: venue.lng } });
  await call('POST', '/api/m/restaurant/rider/position', { token: off, body: { lat: venue.lat, lng: venue.lng } });
  await call('POST', '/api/m/restaurant/rider/position', { token: off, body: { onDuty: false } });
  assert.equal((await call('POST', '/api/m/restaurant/rider/position', { token: near, body: { lat: 'x', lng: 1 } })).body.error.code, 'validation');
  assert.equal((await call('POST', '/api/m/restaurant/rider/position', { token: tk, body: { lat: 1, lng: 1 } })).status, 200); // staff may deliver too
  const riders = (await call('GET', '/api/m/restaurant/riders', { token: tk })).body;
  assert.deepEqual(riders.map((r) => [r.name, r.onDuty]), [['Near Rider', true], ['Far Rider', true], ['Off Rider', false]]);

  // An order is paid and cooked: once ready, the nearest rider on duty has it for a minute.
  const point = { lat: venue.lat - 0.01, lng: venue.lng + 0.01 };
  const placed = await call('POST', `${api}/order`, { body: { mode: 'delivery', payment: 'mtn', clientKey: 'r'.repeat(32), items: [{ productId: dish, qty: 1 }],
    customer: { name: 'Ana', phone: '06 444 22 11' }, delivery: { address: '', location: point, label: 'Avenue de la Paix, Moungali, Brazzaville' } } });
  assert.equal(placed.status, 201);
  const oid = placed.body.id;
  // The point confirmed on the map is the address; no older text comes with it.
  const stored = (await call('GET', `/api/m/restaurant/orders/${oid}`, { token: tk })).body.delivery;
  assert.equal(stored.address, 'Avenue de la Paix, Moungali, Brazzaville');
  assert.equal(stored.landmark, undefined);
  // With a landmark typed beside the pin: kept apart, never in place of the map address.
  const withMark = await call('POST', `${api}/order`, { body: { mode: 'delivery', payment: 'mtn', clientKey: 'q'.repeat(32), items: [{ productId: dish, qty: 1 }],
    customer: { name: 'Ana', phone: '06 444 22 11' }, delivery: { address: 'Portail bleu', location: point, label: 'Rue Vinsa, Moungali, Brazzaville' } } });
  const marked = (await call('GET', `/api/m/restaurant/orders/${withMark.body.id}`, { token: tk })).body.delivery;
  assert.deepEqual([marked.address, marked.landmark, marked.location], ['Rue Vinsa, Moungali, Brazzaville', 'Portail bleu', point]);
  const tracked = (await call('GET', `${api}/track/${withMark.body.trackingKey}`)).body.delivery;
  assert.deepEqual([tracked.address, tracked.landmark], ['Rue Vinsa, Moungali, Brazzaville', 'Portail bleu']);
  await call('POST', `${api}/track/${withMark.body.trackingKey}/cancel`, {});
  const o = (await call('GET', `/api/m/restaurant/orders/${oid}`, { token: tk })).body;
  await call('POST', `/api/m/restaurant/orders/${oid}/batches/${o.batches[0].id}/mobile-money`, { token: tk, body: { action: 'confirm' } });
  const item = o.items[0].id;
  for (const st of ['preparing', 'ready']) await call('PATCH', `/api/m/restaurant/orders/${oid}/items/${item}`, { token: tk, body: { status: st } });
  const offer = (await call('GET', `/api/m/restaurant/orders/${oid}`, { token: tk })).body.delivery.offer;
  assert.equal(offer.name, 'Near Rider');
  const list = async (tok) => (await call('GET', '/api/m/restaurant/deliveries', { token: tok })).body.map((x) => x.id);
  assert.deepEqual(await list(near), [oid]);
  assert.deepEqual(await list(far), []);
  assert.equal((await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: far, body: { take: true } })).body.error.code, 'offered_to_other');

  // The nearest rider lets it go: every rider sees it, first to tap wins.
  assert.equal((await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: far, body: { decline: true } })).body.error.code, 'not_your_run');
  await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: near, body: { decline: true } });
  assert.deepEqual(await list(far), [oid]);
  assert.equal((await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: far, body: { take: true } })).body.delivery.driver, 'Far Rider');
  assert.equal((await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: near, body: { take: true } })).body.error.code, 'already_taken');

  // The guest follows the order in the notifications: one per step, then silently as the rider gets nearer.
  const news = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => { if (!String(url).startsWith('https://fcm.googleapis.com/')) return realFetch(url, opts); news.push(String(url)); return new Response(null, { status: 201 }); };
  const phone = { endpoint: 'https://fcm.googleapis.com/fcm/send/guest', keys: { p256dh: Buffer.concat([Buffer.from([4]), (await import('node:crypto')).createECDH('prime256v1').generateKeys().subarray(1)]).toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') }, path: '/r/chez/suivi' };
  const follow = `${api}/track/${placed.body.trackingKey}/follow`;
  assert.equal((await call('POST', follow, { body: { ...phone, endpoint: 'https://evil.example.com/x' } })).status, 400);
  assert.equal((await call('POST', follow, { body: { ...phone, path: '//evil.example.com' } })).status, 400);
  assert.equal((await call('POST', `${api}/track/${'z'.repeat(32)}/follow`, { body: phone })).status, 404);
  assert.equal((await call('POST', follow, { body: phone })).status, 200);
  assert.equal(Buffer.from((await call('GET', `${api}/push-key`)).body.publicKey, 'base64url').length, 65);
  const said = async () => { await new Promise((r) => setTimeout(r, 40)); return news.splice(0).length; };

  // On the way: the guest sees where their rider is, and only then.
  const track = placed.body.trackingKey;
  let guest = (await call('GET', `${api}/track/${track}`)).body;
  assert.equal(guest.delivery.riderAt, null);
  await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: far, body: { status: 'on_the_way' } });
  assert.equal(await said(), 1, 'on the way');
  await call('POST', '/api/m/restaurant/rider/position', { token: far, body: { lat: venue.lat - 0.008, lng: venue.lng + 0.006 } });
  assert.equal(await said(), 0, 'no second one within the minute');
  guest = (await call('GET', `${api}/track/${track}`)).body;
  assert.deepEqual([guest.delivery.riderAt.lat, guest.delivery.riderAt.lng], [venue.lat - 0.008, venue.lng + 0.006]);
  assert.deepEqual(guest.delivery.location, point);
  // Another rider's position never shows on this run.
  await call('POST', '/api/m/restaurant/rider/position', { token: near, body: { lat: 0, lng: 0 } });
  assert.notEqual((await call('GET', `${api}/track/${track}`)).body.delivery.riderAt.lat, 0);
  // Delivered: the position is gone.
  await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: far, body: { status: 'delivered' } });
  guest = (await call('GET', `${api}/track/${track}`)).body;
  assert.equal(guest.delivery.riderAt, null);
  assert.equal(await said(), 1, 'delivered');
  assert.equal((await call('POST', follow, { body: phone })).status, 409);
  globalThis.fetch = realFetch;
  assert.equal((await call('GET', `/api/m/restaurant/orders/${oid}`, { token: tk })).body.delivery.riderAt, undefined);

  // No rider on duty with a position: the run is for everyone at once.
  for (const tok of [near, far]) await call('POST', '/api/m/restaurant/rider/position', { token: tok, body: { onDuty: false } });
  const p2 = await call('POST', `${api}/order`, { body: { mode: 'delivery', payment: 'mtn', clientKey: 's'.repeat(32), items: [{ productId: dish, qty: 1 }],
    customer: { name: 'Ben', phone: '06 444 22 12' }, delivery: { address: 'Portail vert', location: point } } });
  const o2 = (await call('GET', `/api/m/restaurant/orders/${p2.body.id}`, { token: tk })).body;
  await call('POST', `/api/m/restaurant/orders/${p2.body.id}/batches/${o2.batches[0].id}/mobile-money`, { token: tk, body: { action: 'confirm' } });
  for (const st of ['preparing', 'ready']) await call('PATCH', `/api/m/restaurant/orders/${p2.body.id}/items/${o2.items[0].id}`, { token: tk, body: { status: st } });
  assert.equal((await call('GET', `/api/m/restaurant/orders/${p2.body.id}`, { token: tk })).body.delivery.offer, undefined);
  assert.deepEqual(await list(near), [p2.body.id]);
});

test('delivery end to end: priced by the server, one order per tap, paid once, one rider wins, closed; other venues see nothing', async () => {
  const { cid, token: tk } = await venueFor('e2e@test.io', 'Chez Bout');
  const cat = (await call('POST', '/api/m/restaurant/categories', { token: tk, body: { name: 'Plats' } })).body.id;
  const stockId = (await call('POST', '/api/m/restaurant/stock', { token: tk, body: { name: 'Poisson', unit: 'kg', qty: 10, minQty: 0 } })).body.id;
  const dish = (await call('POST', '/api/m/restaurant/products', { token: tk, body: { name: 'Poisson salé', categoryId: cat, price: 4000, kind: 'food', stockItemId: stockId, qtyPerUnit: 1, available: true } })).body.id;
  const venue = { lat: -4.2634, lng: 15.2429 };
  await call('PUT', '/api/company', { token: tk, body: { mobileMoney: { mtn: { enabled: true, merchant: '06 555 12 34', name: 'CHEZ BOUT' } },
    online: { enabled: true, delivery: true, pricing: 'distance', origin: venue, tiers: [{ km: 3, fee: 1000, minutes: 15 }, { km: 6, fee: 1500, minutes: 25 }], schedule: Array.from({ length: 7 }, () => ({ open: '00:00', close: '23:59' })) } } });
  const api = `/api/public/restaurant/${cid}`;
  const stockQty = () => store.find('restaurant_stock', cid, stockId).qty;
  const member = async (name, email, role) => {
    assert.equal((await hire(tk, { name, email, role, password: 'Password123' })).status, 201);
    return (await call('POST', '/api/auth/login', { body: { email, password: 'Password123' } })).body.token;
  };
  const cashier2 = await member('Caisse Deux', 'e2e-cash@test.io', 'cashier');
  const r1 = await member('Rider Un', 'e2e-r1@test.io', 'driver');
  const r2 = await member('Rider Deux', 'e2e-r2@test.io', 'driver');
  const point = { lat: venue.lat - 0.006, lng: venue.lng }; // ~0.9 km by road: first step
  const body = (k, extra = {}) => ({ mode: 'delivery', payment: 'mtn', clientKey: k.repeat(32), items: [{ productId: dish, qty: 2, unitPrice: 1 }],
    customer: { name: 'Ana', phone: '06 444 22 11' }, delivery: { address: 'Portail bleu', location: point, label: 'Rue Vinsa, Moungali, Brazzaville', fee: 0 }, total: 1, ...extra });

  // Input checked by the server: name, phone, point on the map.
  const bad = async (patch) => (await call('POST', `${api}/order`, { body: { ...body('z'), clientKey: undefined, ...patch } })).body.error;
  assert.equal((await bad({ customer: { name: 'A', phone: '06 444 22 11' } })).details.fields.name, 'required');
  assert.equal((await bad({ customer: { name: 'Ana', phone: 'abc' } })).details.fields.phone, 'phone');
  assert.equal((await bad({ delivery: { address: 'Portail bleu', location: { lat: 999, lng: 15 } } })).details.fields.location, 'required');

  // A double tap / a retry: the same key three times at once makes one order, stock taken once.
  const taps = await Promise.all([1, 2, 3].map(() => call('POST', `${api}/order`, { body: body('e') })));
  assert.ok(taps.every((x) => [200, 201].includes(x.status)));
  assert.equal(new Set(taps.map((x) => x.body.id)).size, 1);
  const oid = taps[0].body.id;
  assert.equal(stockQty(), 8);
  // Prices, fee and total come from the server, whatever the phone sent.
  let o = (await call('GET', `/api/m/restaurant/orders/${oid}`, { token: tk })).body;
  assert.deepEqual([o.items[0].unitPrice, o.delivery.fee, o.total, o.batches[0].momo.amount], [4000, 1000, 9000, 9000]);
  assert.equal(o.delivery.address, 'Rue Vinsa, Moungali, Brazzaville');

  // Not paid yet: not in the kitchen, and no rider can take it.
  assert.ok(!(await call('GET', '/api/m/restaurant/kitchen', { token: tk })).body.some((i) => i.orderId === oid));
  assert.equal((await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: r1, body: { take: true } })).body.error.code, 'awaiting_payment');

  // Another venue reaches none of it.
  const other = await venueFor('e2e-other@test.io', 'Chez Autre');
  assert.equal((await call('GET', `/api/m/restaurant/orders/${oid}`, { token: other.token })).status, 404);
  assert.equal((await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: other.token, body: { status: 'delivered' } })).status, 404);
  assert.equal((await call('POST', `/api/m/restaurant/orders/${oid}/batches/${o.batches[0].id}/mobile-money`, { token: other.token, body: { action: 'confirm' } })).status, 404);
  assert.equal((await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: tk, body: { driverId: (await call('GET', '/api/auth/me', { token: other.token })).body.user.id } })).body.error.code, 'validation');
  assert.equal((await call('GET', `/api/public/restaurant/${other.cid}/track/${taps[0].body.trackingKey}`)).status, 404);

  // Two cashiers confirm the same mobile money at once: paid once.
  const confirms = await Promise.all([tk, cashier2].map((t) => call('POST', `/api/m/restaurant/orders/${oid}/batches/${o.batches[0].id}/mobile-money`, { token: t, body: { action: 'confirm' } })));
  assert.deepEqual(confirms.map((x) => x.status).sort(), [200, 409]);
  o = (await call('GET', `/api/m/restaurant/orders/${oid}`, { token: tk })).body;
  assert.equal(o.paidAmount, 9000);
  assert.equal(o.paid.length, 1);
  assert.ok((await call('GET', '/api/m/restaurant/kitchen', { token: tk })).body.some((i) => i.orderId === oid));

  // Riders on duty; the rider cannot leave before the food is ready, nor see the till.
  await call('POST', '/api/m/restaurant/rider/position', { token: r1, body: { lat: venue.lat - 0.002, lng: venue.lng } });
  await call('POST', '/api/m/restaurant/rider/position', { token: r2, body: { lat: venue.lat - 0.02, lng: venue.lng } });
  assert.equal((await call('GET', '/api/m/restaurant/closing', { token: r1 })).status, 403);
  assert.equal((await call('GET', '/api/m/restaurant/riders', { token: r1 })).status, 403);
  await call('PATCH', `/api/m/restaurant/orders/${oid}/items/${o.items[0].id}`, { token: tk, body: { status: 'preparing' } });
  await call('PATCH', `/api/m/restaurant/orders/${oid}/items/${o.items[0].id}`, { token: tk, body: { status: 'ready' } });
  o = (await call('GET', `/api/m/restaurant/orders/${oid}`, { token: tk })).body;
  assert.equal(o.delivery.offer.name, 'Rider Un');

  // The nearest lets it go; both tap "take" at the same moment: exactly one gets it.
  await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: r1, body: { decline: true } });
  const takes = await Promise.all([r1, r2].map((t) => call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: t, body: { take: true } })));
  assert.deepEqual(takes.map((x) => x.status).sort(), [200, 409]);
  const winner = takes[0].status === 200 ? r1 : r2;
  const loser = winner === r1 ? r2 : r1;
  assert.equal((await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: loser, body: { status: 'on_the_way' } })).body.error.code, 'not_your_run');
  assert.equal((await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: r1 === winner ? r1 : r2, body: { decline: true } })).status, 403);

  // One step at a time: not delivered before leaving.
  assert.equal((await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: winner, body: { status: 'delivered' } })).body.error.code, 'invalid_transition');
  assert.equal((await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: winner, body: { status: 'on_the_way' } })).body.delivery.status, 'on_the_way');
  const done = (await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: winner, body: { status: 'delivered' } })).body;
  assert.equal(done.status, 'paid'); // prepaid: closed with the handover, invoice issued
  assert.ok(done.invoiceId || done.invoiceNumber || done.closedAt);
  // Delivered is final: no going back, no other rider, no second payment.
  assert.equal((await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: tk, body: { status: 'pending' } })).body.error.code, 'invalid_transition');
  assert.equal((await call('PATCH', `/api/m/restaurant/orders/${oid}/delivery`, { token: tk, body: { driverId: '' } })).body.error.code, 'order_closed');
  assert.equal((await call('GET', `${api}/track/${taps[0].body.trackingKey}`)).body.status, 'delivered');
  assert.equal(stockQty(), 8);

  // Never paid: after 45 min the order is cancelled, its stock comes back, money confirmed late is refused,
  // and no rider can take it.
  const late = await call('POST', `${api}/order`, { body: body('f') });
  assert.equal(stockQty(), 6);
  const stored = store.find('restaurant_orders', cid, late.body.id);
  stored.openedAt = new Date(Date.now() - 50 * 60e3).toISOString();
  store.save('restaurant_orders', stored);
  assert.equal((await call('GET', `${api}/track/${late.body.trackingKey}`)).body.status, 'cancelled');
  assert.equal(stockQty(), 8);
  assert.equal((await call('POST', `/api/m/restaurant/orders/${late.body.id}/batches/${stored.batches[0].id}/mobile-money`, { token: tk, body: { action: 'confirm' } })).body.error.code, 'order_cancelled');
  assert.equal((await call('PATCH', `/api/m/restaurant/orders/${late.body.id}/delivery`, { token: r1, body: { take: true } })).body.error.code, 'run_closed');

  // Cancelled by the guest before paying: stock back too.
  const gone = await call('POST', `${api}/order`, { body: body('g') });
  assert.equal(stockQty(), 6);
  assert.equal((await call('POST', `${api}/track/${gone.body.trackingKey}/cancel`, {})).body.status, 'cancelled');
  assert.equal(stockQty(), 8);
});

test('page files: sent again only when they changed, pictures kept by the phone', async () => {
  const first = await fetch(`${base}/js/app.js`);
  await first.text();
  assert.equal(first.headers.get('cache-control'), 'private, no-cache');
  const again = await fetch(`${base}/js/app.js`, { headers: { 'If-None-Match': first.headers.get('etag') } });
  assert.deepEqual([again.status, (await again.text()).length], [304, 0]);
  const other = await fetch(`${base}/js/app.js`, { headers: { 'If-None-Match': '"old"' } });
  assert.ok(other.status === 200 && (await other.text()).length > 0);
  const zipped = await fetch(`${base}/js/app.js`);
  assert.equal(first.headers.get('content-encoding'), 'gzip');
  const plain = await fetch(`${base}/js/app.js`, { headers: { 'Accept-Encoding': 'identity' } });
  assert.equal(plain.headers.get('content-encoding'), null);
  assert.equal(await plain.text(), await zipped.text(), 'same file, compressed or not');
  const logo = await fetch(`${base}/img/pay/mtn.jpg`);
  await logo.arrayBuffer();
  assert.match(logo.headers.get('cache-control'), /max-age=86400/);
});

test('a paid delivery whose dishes are all marked served stays open until the rider hands it over', async () => {
  const { cid, token: tk } = await venueFor('handover@test.io', 'Chez Course');
  const cat = (await call('POST', '/api/m/restaurant/categories', { token: tk, body: { name: 'Plats' } })).body.id;
  const dish = (await call('POST', '/api/m/restaurant/products', { token: tk, body: { name: 'Maboké', categoryId: cat, price: 4000, kind: 'food', available: true } })).body.id;
  const venue = { lat: -4.2634, lng: 15.2429 };
  await call('PUT', '/api/company', { token: tk, body: { mobileMoney: { mtn: { enabled: true, merchant: '06 555 12 34', name: 'CHEZ COURSE' } },
    online: { enabled: true, delivery: true, takeaway: true, pricing: 'distance', origin: venue, tiers: [{ km: 3, fee: 1000, minutes: 15 }], schedule: Array.from({ length: 7 }, () => ({ open: '00:00', close: '23:59' })) } } });
  const api = `/api/public/restaurant/${cid}`;
  const placed = (await call('POST', `${api}/order`, { body: { mode: 'delivery', payment: 'mtn', clientKey: 'h'.repeat(32), items: [{ productId: dish, qty: 1 }], customer: { name: 'Ana', phone: '06 444 22 11' },
    delivery: { address: 'Portail bleu', location: { lat: venue.lat - 0.006, lng: venue.lng }, label: 'Rue Vinsa' } } })).body;
  const url = `/api/m/restaurant/orders/${placed.id}`;
  const order = async () => (await call('GET', url, { token: tk })).body;
  const guest = async () => (await call('GET', `${api}/track/${placed.trackingKey}`)).body;
  const o = await order();
  await call('POST', `${url}/batches/${o.batches[0].id}/mobile-money`, { token: tk, body: { action: 'confirm' } });
  for (const status of ['preparing', 'ready', 'served']) await call('PATCH', `${url}/items/${o.items[0].id}`, { token: tk, body: { status } });
  assert.deepEqual([(await order()).status, (await guest()).status], ['open', 'ready'], 'it can still leave');
  assert.equal((await guest()).canReview, false, 'no review before it arrives');
  // The team is told it waits for a rider (not "ready to serve" at a table).
  const alerts = async () => (await call('GET', '/api/m/restaurant/alerts', { token: tk })).body;
  assert.deepEqual((await alerts()).toLeave.map((x) => [x.number, x.rider]), [[o.number, '']]);
  await call('PATCH', `${url}/delivery`, { token: tk, body: { driver: 'Paul' } });
  assert.equal((await call('PATCH', `${url}/delivery`, { token: tk, body: { status: 'on_the_way' } })).status, 200);
  assert.deepEqual((await alerts()).toLeave, []);
  const going = await guest();
  assert.equal(going.status, 'on_the_way');
  assert.ok(going.delivery.onTheWayAt && going.delivery.minutes === 15 && going.delivery.location);
  await call('PATCH', `${url}/delivery`, { token: tk, body: { status: 'delivered' } });
  assert.deepEqual([(await order()).status, (await guest()).status], ['paid', 'delivered']);

  // Taken by the staff and paid at the till before it leaves: it can still leave too.
  const own = (await call('POST', '/api/m/restaurant/orders', { token: tk, body: { type: 'delivery', items: [{ productId: dish, qty: 1 }], delivery: { name: 'Luc', phone: '06 444 22 11', address: 'Rue 12' } } })).body;
  const paid = (await call('POST', `/api/m/restaurant/orders/${own.id}/pay`, { token: tk, body: { payments: [{ method: 'cash', amount: own.total }] } })).body;
  assert.deepEqual([paid.remaining, paid.order.status], [0, 'open']);
  for (const body of [{ driver: 'Paul' }, { status: 'on_the_way' }, { status: 'delivered' }]) assert.equal((await call('PATCH', `/api/m/restaurant/orders/${own.id}/delivery`, { token: tk, body })).status, 200);
  assert.equal((await call('GET', `/api/m/restaurant/orders/${own.id}`, { token: tk })).body.status, 'paid');
});

test('cancel and refund: a paid order not handed over is refunded by hand and recorded; stock, run, till and reports stay right', async () => {
  const { cid, token: tk } = await venueFor('refund@test.io', 'Chez Rembourse');
  const cat = (await call('POST', '/api/m/restaurant/categories', { token: tk, body: { name: 'Plats' } })).body.id;
  const stockId = (await call('POST', '/api/m/restaurant/stock', { token: tk, body: { name: 'Poisson', unit: 'kg', qty: 10, minQty: 0 } })).body.id;
  const dish = (await call('POST', '/api/m/restaurant/products', { token: tk, body: { name: 'Poisson salé', categoryId: cat, price: 4000, kind: 'food', stockItemId: stockId, qtyPerUnit: 1, available: true } })).body.id;
  const venue = { lat: -4.2634, lng: 15.2429 };
  await call('PUT', '/api/company', { token: tk, body: { mobileMoney: { mtn: { enabled: true, merchant: '06 555 12 34', name: 'CHEZ REMBOURSE' } },
    online: { enabled: true, delivery: true, takeaway: true, pricing: 'distance', origin: venue, tiers: [{ km: 3, fee: 1000, minutes: 15 }], schedule: Array.from({ length: 7 }, () => ({ open: '00:00', close: '23:59' })) } } });
  const api = `/api/public/restaurant/${cid}`;
  const stockQty = () => store.find('restaurant_stock', cid, stockId).qty;
  const member = async (name, email, role) => {
    await hire(tk, { name, email, role, password: 'Password123' });
    return (await call('POST', '/api/auth/login', { body: { email, password: 'Password123' } })).body.token;
  };
  const rider = await member('Rider R', 'refund-rider@test.io', 'driver');
  const cook = await member('Cuisine R', 'refund-cook@test.io', 'kitchen');
  const paidOrder = async (k, mode = 'delivery') => {
    const placed = await call('POST', `${api}/order`, { body: { mode, payment: 'mtn', clientKey: k.repeat(32), items: [{ productId: dish, qty: 2 }],
      customer: { name: 'Ana', phone: '06 444 22 11' }, ...(mode === 'delivery' ? { delivery: { address: 'Portail bleu', location: { lat: venue.lat - 0.006, lng: venue.lng }, label: 'Rue Vinsa, Brazzaville' } } : {}) } });
    const o = (await call('GET', `/api/m/restaurant/orders/${placed.body.id}`, { token: tk })).body;
    await call('POST', `/api/m/restaurant/orders/${o.id}/batches/${o.batches[0].id}/mobile-money`, { token: tk, body: { action: 'confirm' } });
    return { id: o.id, item: o.items[0].id, track: placed.body.trackingKey };
  };
  const refund = (id, body, token = tk) => call('POST', `/api/m/restaurant/orders/${id}/refund`, { token, body });
  const closing = async () => (await call('GET', '/api/m/restaurant/closing', { token: tk })).body;

  // 1. Before the kitchen started: full refund.
  const a = await paidOrder('a');
  assert.equal(stockQty(), 8);
  const before = await closing();
  assert.equal(before.total, 9000);
  // Only the till: not the rider, not the kitchen, not another venue.
  assert.equal((await refund(a.id, { amount: 9000, reason: 'dish_unavailable', reference: 'RB1' }, rider)).status, 403);
  assert.equal((await refund(a.id, { amount: 9000, reason: 'dish_unavailable', reference: 'RB1' }, cook)).status, 403);
  assert.equal((await refund(a.id, { amount: 9000, reason: 'dish_unavailable', reference: 'RB1' }, (await venueFor('refund-other@test.io', 'Autre')).token)).status, 404);
  // Checked: amount within what was paid, a reason, the MoMo reference.
  const invalid = (await refund(a.id, { amount: 9001, reason: 'nope', reference: '' })).body.error;
  assert.deepEqual(invalid.details.fields, { amount: 'range', reason: 'required', reference: 'required' });
  assert.equal((await refund(a.id, { amount: 10, reason: 'other', reference: 'RB1' })).body.error.details.fields.note, 'required');
  // Sent twice at once (double tap): one refund.
  const twice = await Promise.all([1, 2].map(() => refund(a.id, { amount: 9000, reason: 'dish_unavailable', reference: 'RB1' })));
  assert.ok(twice.every((x) => x.status === 200));
  let o = (await call('GET', `/api/m/restaurant/orders/${a.id}`, { token: tk })).body;
  assert.equal(o.status, 'cancelled');
  assert.equal(o.paid.filter((p) => p.refund).length, 1);
  assert.deepEqual([o.paidAmount, o.refund.amount, o.refund.reference], [0, 9000, 'RB1']);
  assert.equal(stockQty(), 10);
  assert.equal((await refund(a.id, { amount: 9000, reason: 'dish_unavailable', reference: 'RB2' })).body.error.code, 'already_refunded');
  // The till closes on the money kept: paid 9000, refunded 9000.
  assert.equal((await closing()).total, 0);
  // The guest is told, with the reason and the reference.
  const guest = (await call('GET', `${api}/track/${a.track}`)).body;
  assert.equal(guest.status, 'cancelled');
  assert.deepEqual(guest.refund, { amount: 9000, method: 'mobile', reason: 'dish_unavailable', note: '', reference: 'RB1', at: o.refund.at });

  // 2. Food ready and a rider on the run: partial refund (the venue keeps the delivery fee).
  const b = await paidOrder('b');
  for (const st of ['preparing', 'ready']) await call('PATCH', `/api/m/restaurant/orders/${b.id}/items/${b.item}`, { token: tk, body: { status: st } });
  await call('PATCH', `/api/m/restaurant/orders/${b.id}/delivery`, { token: rider, body: { take: true } });
  await call('PATCH', `/api/m/restaurant/orders/${b.id}/delivery`, { token: rider, body: { status: 'on_the_way' } });
  await call('POST', '/api/m/restaurant/rider/position', { token: rider, body: { lat: venue.lat - 0.003, lng: venue.lng } });
  const part = (await refund(b.id, { amount: 8000, reason: 'unreachable', reference: 'RB3' })).body;
  assert.deepEqual([part.status, part.total, part.paidAmount, part.delivery.status, part.delivery.riderAt], ['paid', 1000, 1000, 'cancelled', undefined]);
  assert.equal(stockQty(), 10);
  // The rider can no longer move it along; it is off the open runs.
  assert.equal((await call('PATCH', `/api/m/restaurant/orders/${b.id}/delivery`, { token: rider, body: { status: 'delivered' } })).status, 409);
  // Till: 9000 + 9000 in, 9000 + 8000 back = 1000 kept. Reports count the 1000 kept, not the cancelled order.
  assert.equal((await closing()).total, 1000);
  const rep = (await call('GET', '/api/m/restaurant/reports', { token: tk })).body;
  assert.equal(rep.revenue, 1000);

  // 3. Already delivered: refused here.
  const c = await paidOrder('c');
  for (const st of ['preparing', 'ready']) await call('PATCH', `/api/m/restaurant/orders/${c.id}/items/${c.item}`, { token: tk, body: { status: st } });
  await call('PATCH', `/api/m/restaurant/orders/${c.id}/delivery`, { token: rider, body: { take: true } });
  await call('PATCH', `/api/m/restaurant/orders/${c.id}/delivery`, { token: rider, body: { status: 'on_the_way' } });
  await call('PATCH', `/api/m/restaurant/orders/${c.id}/delivery`, { token: rider, body: { status: 'delivered' } });
  assert.equal((await refund(c.id, { amount: 9000, reason: 'other', note: 'Plat froid', reference: 'RB4' })).body.error.code, 'already_delivered');

  // 4. Online takeaway paid by MoMo: refundable too. Not paid by MoMo: nothing to refund.
  const d = await paidOrder('d', 'takeaway');
  assert.equal((await refund(d.id, { amount: 8000, reason: 'dish_unavailable', reference: 'RB5' })).body.status, 'cancelled');
  const unpaid = await call('POST', `${api}/order`, { body: { mode: 'takeaway', payment: 'mtn', clientKey: 'e'.repeat(32), items: [{ productId: dish, qty: 1 }], customer: { name: 'Ana', phone: '06 444 22 11' } } });
  assert.equal((await refund(unpaid.body.id, { amount: 4000, reason: 'dish_unavailable', reference: 'RB6' })).body.error.code, 'nothing_to_refund');
});

test('online ordering: the guest may cancel while about to pay; switching to pay on pickup sends it to the kitchen', async () => {
  const { cid, token: tk } = await venueFor('aboutpay@test.io', 'Chez Bientot');
  const cat = (await call('POST', '/api/m/restaurant/categories', { token: tk, body: { name: 'Plats' } })).body.id;
  const dish = (await call('POST', '/api/m/restaurant/products', { token: tk, body: { name: 'Ntaba', categoryId: cat, price: 5000, kind: 'food', available: true } })).body.id;
  const allDay = Array.from({ length: 7 }, () => ({ open: '00:00', close: '23:59' }));
  await call('PUT', '/api/company', { token: tk, body: {
    mobileMoney: { mtn: { enabled: true, merchant: '06 555 12 34', name: 'CHEZ BIENTOT' } },
    online: { enabled: true, delivery: true, payOnPickup: true, zones: [{ name: 'Bacongo', fee: 1000, minutes: 15 }], schedule: allDay },
  } });
  const api = `/api/public/restaurant/${cid}`;
  const zoneId = (await call('GET', `${api}/menu`)).body.online.zones[0].id;
  const who = { name: 'Ana', phone: '06 444 22 11' };
  const key = (c) => c.repeat(32);

  // Delivery waiting for its mobile money: the guest can still back out.
  const dl = await call('POST', `${api}/order`, { body: { mode: 'delivery', payment: 'mtn', clientKey: key('a'), items: [{ productId: dish, qty: 1 }], customer: who, delivery: { zoneId, address: 'Rue 3, Bacongo' } } });
  assert.equal(dl.body.batch.awaitingPayment, true);
  assert.equal(dl.body.batch.cancellable, true);
  const cancelled = await call('POST', `${api}/track/${dl.body.trackingKey}/cancel`, { body: {} });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.status, 'cancelled');
  assert.equal((await call('GET', `/api/m/restaurant/orders/${dl.body.id}`, { token: tk })).body.status, 'cancelled');

  // Reported as not received, then the SMS arrives after all: the till can still confirm it.
  const dl2 = await call('POST', `${api}/order`, { body: { mode: 'delivery', payment: 'mtn', clientKey: key('b'), items: [{ productId: dish, qty: 1 }], customer: who, delivery: { zoneId, address: 'Rue 3, Bacongo' } } });
  const bid = (await call('GET', `/api/m/restaurant/orders/${dl2.body.id}`, { token: tk })).body.batches[0].id;
  await call('POST', `/api/m/restaurant/orders/${dl2.body.id}/batches/${bid}/mobile-money`, { token: tk, body: { action: 'reject' } });
  assert.equal((await call('GET', `${api}/track/${dl2.body.trackingKey}`)).body.cancellable, true);
  const late = await call('POST', `/api/m/restaurant/orders/${dl2.body.id}/batches/${bid}/mobile-money`, { token: tk, body: { action: 'confirm' } });
  assert.equal(late.status, 200);
  const paid = (await call('GET', `${api}/track/${dl2.body.trackingKey}`)).body;
  assert.equal(paid.awaitingPayment, false);
  assert.equal(paid.cancellable, false);

  // Takeaway first meant to be paid by MTN, then "I pay on pickup": no longer held, the kitchen gets it.
  const ta = await call('POST', `${api}/order`, { body: { mode: 'takeaway', payment: 'mtn', clientKey: key('c'), items: [{ productId: dish, qty: 1 }], customer: who } });
  assert.equal(ta.body.batch.awaitingPayment, true);
  const kitchen = async () => (await call('GET', '/api/m/restaurant/kitchen', { token: tk })).body.filter((i) => i.orderId === ta.body.id).length;
  assert.equal(await kitchen(), 0);
  const switched = await call('POST', `${api}/track/${ta.body.trackingKey}/payment`, { body: { payment: 'counter' } });
  assert.equal(switched.body.awaitingPayment, false);
  assert.equal(await kitchen(), 1);
});

test('delivery addresses: the place under the pin and the search go through our server, cached', async () => {
  const rev = await call('GET', '/api/public/geo/reverse?lat=-4.25&lng=15.27');
  assert.equal(rev.status, 200);
  assert.equal(rev.body.label, 'Avenue de la Paix, Moungali, Brazzaville');
  assert.equal(rev.body.area, 'Moungali');
  // Same point again: answered from the cache, no second call to the provider.
  const before = geoCalls.length;
  assert.equal((await call('GET', '/api/public/geo/reverse?lat=-4.25&lng=15.27')).body.label, 'Avenue de la Paix, Moungali, Brazzaville');
  assert.equal(geoCalls.length, before);
  // No street: the nearest place is named.
  assert.equal((await call('GET', '/api/public/geo/reverse?lat=-4.2&lng=15.27')).body.label, 'Près de Pharmacie Mavré, Poto-Poto, Brazzaville');
  assert.equal((await call('GET', '/api/public/geo/reverse?lat=abc&lng=15')).body.error.code, 'validation');
  assert.ok(geoCalls.every((u) => u.includes('accept-language=fr') || u.includes('lang=fr')));

  // Suggestions are biased around the venue; no country is cut out (a guest abroad still sees results).
  const found = await call('GET', '/api/public/geo/search?q=avenue%20de%20la%20paix&lat=-4.26&lng=15.24');
  assert.equal(found.status, 200);
  assert.deepEqual(found.body.results.map((r) => r.label), ['Avenue de la Paix, Moungali, Brazzaville', 'Avenue de la Paix, Kinshasa']);
  assert.deepEqual([found.body.results[0].lat, found.body.results[0].lng], [-4.2543, 15.2738]);
  assert.ok(geoCalls.at(-1).includes('lat=-4.26') && geoCalls.at(-1).includes('lon=15.24'));
  assert.deepEqual((await call('GET', '/api/public/geo/search?q=av')).body.results, []);
  // Places around the guest, nearest first, with the distance; far ones are left out.
  const near = await call('GET', '/api/public/geo/nearby?lat=-4.2694&lng=15.247');
  assert.equal(near.status, 200);
  assert.deepEqual(near.body.places.map((p) => [p.title, p.metres]), [['Avenue de la Patte d’Oie', 25], ['Boulangerie de Diata', 105]]);
  assert.equal(near.body.places[1].label, 'Boulangerie de Diata, Avenue de la Patte d’Oie, Moukoundzi-Ngouaka, Brazzaville');
  assert.equal((await call('GET', '/api/public/geo/nearby?lat=x&lng=1')).body.error.code, 'validation');
  // Provider down: a clear error, not a crash.
  assert.equal((await call('GET', '/api/public/geo/search?q=panne')).body.error.code, 'geo_unavailable');

  // Plain OpenStreetMap labels.
  assert.equal(osmLabel({ suburb: 'Moukoundzi-Ngouaka', city_district: 'Makélékélé (arrondissement 1)', city: 'Brazzaville (commune)' }).label, 'Moukoundzi-Ngouaka, Makélékélé, Brazzaville');
  assert.equal(osmLabel({ road: 'Rue Mbaka', house_number: '12', suburb: 'Bacongo', city: 'Brazzaville' }).label, '12 Rue Mbaka, Bacongo, Brazzaville');

  // With a Google key, the same answers come from Google instead.
  const googleCalls = [];
  const g = createGeo({ env: { GOOGLE_MAPS_API_KEY: 'test-key' }, minGapMs: 0, fetchImpl: async (url) => {
    googleCalls.push(String(url));
    const json = (body) => ({ ok: true, json: async () => body });
    if (url.includes('/geocode/')) return json({ results: [{ formatted_address: 'x', address_components: [
      { long_name: 'Avenue Matsoua', types: ['route'] }, { long_name: 'Moungali', types: ['sublocality_level_1', 'sublocality'] }, { long_name: 'Brazzaville', types: ['locality'] }] }] });
    if (url.includes('/autocomplete/')) return json({ predictions: [{ place_id: 'p1', description: 'Marché Total, Brazzaville', structured_formatting: { main_text: 'Marché Total', secondary_text: 'Bacongo, Brazzaville' } }] });
    if (url.includes('/details/')) return json({ result: { geometry: { location: { lat: -4.28, lng: 15.25 } } } });
    throw new Error(url);
  } });
  assert.equal(g.provider, 'google');
  assert.equal((await g.reverse(-4.25, 15.27)).label, 'Avenue Matsoua, Moungali, Brazzaville');
  assert.deepEqual((await g.search('marche total', { lat: -4.26, lng: 15.24 }))[0], { id: 'p1', title: 'Marché Total', detail: 'Bacongo, Brazzaville', label: 'Marché Total, Bacongo, Brazzaville', lat: -4.28, lng: 15.25 });
  assert.ok(googleCalls.every((u) => u.includes('key=test-key')) && !googleCalls.some((u) => u.includes('components=')));
});

test('delivery addresses: the street the pin is on comes first, measured on its real line, even when the provider lists it last', async () => {
  const pin = { lat: -4.269, lng: 15.2418 };
  // A long street running through the pin: its middle point is ~330 m away.
  const line = { type: 'LineString', coordinates: [[15.2418 - 0.0002, -4.2690], [15.2418 + 0.006, -4.2690]] };
  const fake = async (url) => {
    const u = new URL(url);
    const json = (body) => ({ ok: true, json: async () => body });
    if (u.pathname === '/reverse' && u.hostname === 'photon.komoot.io') return json({ features: [
      { properties: { osm_type: 'N', osm_id: 1, osm_key: 'shop', name: 'Boutique Oumar', district: 'Diata', city: 'Brazzaville' }, geometry: { coordinates: [15.2420, -4.2692] } },
      { properties: { osm_type: 'N', osm_id: 2, osm_key: 'amenity', name: 'Bar La Référence', district: 'Diata', city: 'Brazzaville' }, geometry: { coordinates: [15.2421, -4.2693] } },
      { properties: { osm_type: 'W', osm_id: 3, osm_key: 'highway', name: 'Rue Yamba', district: 'Diata', city: 'Brazzaville' }, geometry: { coordinates: [15.2418, -4.2696] } },
      { properties: { osm_type: 'W', osm_id: 4, osm_key: 'highway', name: 'Rue Ndzabana Jadot', district: 'Diata', city: 'Brazzaville' }, geometry: { coordinates: [15.2448, -4.2690] } },
    ] });
    if (u.pathname === '/lookup') return json([
      { osm_id: 4, geojson: line },
      { osm_id: 3, geojson: { type: 'LineString', coordinates: [[15.2410, -4.2696], [15.2426, -4.2696]] } },
    ]);
    if (u.pathname === '/reverse') {
      // At the pin: an unnamed lane. Further north: a named street 60 m away (not where the guest is).
      if (u.searchParams.get('lat') === '-4.269') return json({ category: 'highway', name: '', address: { suburb: 'Diata', city: 'Brazzaville (commune)' }, geojson: { type: 'LineString', coordinates: [[15.2417, -4.2691], [15.2419, -4.2689]] } });
      return json({ category: 'highway', name: 'Avenue Loin', address: { road: 'Avenue Loin', suburb: 'Diata', city: 'Brazzaville (commune)' }, geojson: { type: 'LineString', coordinates: [[15.20, -4.2595], [15.30, -4.2595]] } });
    }
    throw new Error(url);
  };
  const geo = createGeo({ env: {}, fetchImpl: fake, minGapMs: 0 });
  const near = await geo.nearby(pin.lat, pin.lng);
  assert.deepEqual(near.map((p) => p.title), ['Rue Ndzabana Jadot', 'Boutique Oumar', 'Bar La Référence', 'Rue Yamba']);
  assert.ok(near[0].here && near[0].metres <= 1);
  assert.deepEqual([near[0].lat, near[0].lng], [pin.lat, pin.lng]); // choosing it keeps the pin where it is
  assert.equal(near[0].label, 'Rue Ndzabana Jadot, Diata, Brazzaville');
  assert.equal(near[3].metres, 66); // measured to the line, not to its middle
  // A named street 60 m away does not become the address: only the area is given.
  assert.equal((await geo.reverse(-4.26, 15.2418)).label, 'Diata, Brazzaville');
  assert.equal((await geo.reverse(-4.26, 15.2418)).line1, '');
});

test('online ordering: offered from a table QR code too; unpaid prepaid orders expire and free their stock', async () => {
  const { cid, token: tk } = await venueFor('expire@test.io', 'Chez Expire');
  const cat = (await call('POST', '/api/m/restaurant/categories', { token: tk, body: { name: 'Plats' } })).body.id;
  const dish = (await call('POST', '/api/m/restaurant/products', { token: tk, body: { name: 'Saka-saka', categoryId: cat, price: 4000, kind: 'food', available: true } })).body.id;
  const allDay = Array.from({ length: 7 }, () => ({ open: '00:00', close: '23:59' }));
  await call('PUT', '/api/company', { token: tk, body: {
    mobileMoney: { airtel: { enabled: true, merchant: '05 555 12 34', name: 'CHEZ EXPIRE' } },
    online: { enabled: true, delivery: true, payOnPickup: false, zones: [{ name: 'Poto-Poto', fee: 500, minutes: 10 }], schedule: allDay },
  } });
  // The table's menu carries the takeaway/delivery options as well.
  const tb = await call('POST', '/api/m/restaurant/tables', { token: tk, body: { name: 'T1', zone: 'Salle', seats: 2 } });
  const tkey = (await call('GET', '/api/m/restaurant/qr-codes', { token: tk })).body.find((x) => x.id === tb.body.id).key;
  const api = `/api/public/restaurant/${cid}`;
  const menu = (await call('GET', `${api}/menu?table=${tkey}`)).body;
  assert.equal(menu.table.name, 'T1');
  assert.equal(menu.online.delivery, true);
  assert.equal(menu.online.takeaway, true);

  // Sent from the table as a delivery, paid by Airtel Money that never arrives.
  const dl = await call('POST', `${api}/order`, { body: { mode: 'delivery', payment: 'airtel', tableId: tkey, clientKey: 'x'.repeat(32), items: [{ productId: dish, qty: 2 }],
    customer: { name: 'Ben', phone: '06 111 22 33' }, delivery: { zoneId: menu.online.zones[0].id, address: 'Avenue de la Paix' } } });
  assert.equal(dl.status, 201);
  assert.equal(dl.body.batch.mode, 'delivery');
  const coll = 'restaurant_orders';
  const o = store.find(coll, cid, dl.body.id);
  assert.equal(o.tableId, null);
  // Still within the delay: kept.
  assert.equal((await call('GET', `${api}/track/${dl.body.trackingKey}`)).body.status, 'received');
  o.openedAt = new Date(Date.now() - 50 * 60e3).toISOString();
  store.save(coll, o);
  const guest = (await call('GET', `${api}/track/${dl.body.trackingKey}`)).body;
  assert.equal(guest.status, 'cancelled');
  assert.equal(guest.expiredUnpaid, true);
  assert.equal(store.find(coll, cid, dl.body.id).cancelReason, 'unpaid_timeout');
  // A confirmed or paid order is never touched.
  const ta = await call('POST', `${api}/order`, { body: { mode: 'takeaway', payment: 'airtel', clientKey: 'y'.repeat(32), items: [{ productId: dish, qty: 1 }], customer: { name: 'Ben', phone: '06 111 22 33' } } });
  const o2 = store.find(coll, cid, ta.body.id);
  await call('POST', `/api/m/restaurant/orders/${o2.id}/batches/${o2.batches[0].id}/mobile-money`, { token: tk, body: { action: 'confirm' } });
  const o3 = store.find(coll, cid, ta.body.id);
  o3.openedAt = new Date(Date.now() - 90 * 60e3).toISOString();
  store.save(coll, o3);
  assert.equal((await call('GET', `${api}/track/${ta.body.trackingKey}`)).body.status, 'received');
});


test('QR codes: the public link pasted as their address still gives codes that open', async () => {
  const pasted = await call('PUT', '/api/company', { token: owner, body: { publicUrl: 'https://mon-mac.example.net/r/le-mbongui/' } });
  assert.equal(pasted.body.publicUrl, 'https://mon-mac.example.net');
  assert.equal((await call('PUT', '/api/company', { token: owner, body: { publicUrl: 'https://example.net/sika' } })).body.publicUrl, 'https://example.net/sika');
  await call('PUT', '/api/company', { token: owner, body: { publicUrl: '' } });
  const code = '/t/restaurant/00000000-0000-4000-8000-000000000000/mgxGLRWgN5YbFIQStsxzX';
  const r = await fetch(`${base}/r/le-mbongui${code}`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), code);
});

test('table QR codes use a plain path that opens the app (nothing after "#" to lose)', async () => {
  const cid = '6d1158ca-ff99-49e6-9b6e-02d3a6478041';
  const r = await fetch(`${base}/t/restaurant/${cid}/mgxGLRWgN5YbFIQStsxzX`, { redirect: 'manual' });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /src="\/js\/app\.js"/);
});

test('a demo join link redirects to the page that opens the copy', async () => {
  const r = await fetch(`${base}/d/AbCdEfGhIjKl`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/#/demo/rejoindre/AbCdEfGhIjKl');
  assert.equal((await call('POST', '/api/demo/join', { body: { code: 'nope-nope-nope' } })).status, 410);
});

test('an open table order moves to a free table, never onto a busy one', async () => {
  const tables = (await call('GET', '/api/m/restaurant/plan', { token: owner })).body;
  const free = tables.filter((x) => !x.orderId);
  assert.ok(free.length >= 2, 'two free tables');
  const o = await call('POST', '/api/m/restaurant/orders', { token: waiter, body: { tableId: free[0].id, items: [{ productId: ids.prod2, qty: 1 }] } });
  assert.equal(o.status, 201);
  const other = await call('POST', '/api/m/restaurant/orders', { token: waiter, body: { tableId: free[1].id, items: [{ productId: ids.prod2, qty: 1 }] } });
  // Onto a busy table: refused.
  assert.equal((await call('POST', `/api/m/restaurant/orders/${o.body.id}/move`, { token: waiter, body: { tableId: free[1].id } })).status, 409);
  // The kitchen cannot move orders.
  assert.equal((await call('POST', `/api/m/restaurant/orders/${o.body.id}/move`, { token: kitchen, body: { tableId: free[1].id } })).status, 403);
  await call('POST', `/api/m/restaurant/orders/${other.body.id}/cancel`, { token: owner, body: { reason: 'mistake' } });
  const moved = await call('POST', `/api/m/restaurant/orders/${o.body.id}/move`, { token: waiter, body: { tableId: free[1].id } });
  assert.equal(moved.status, 200);
  assert.equal(moved.body.tableId, free[1].id);
  const after = (await call('GET', '/api/m/restaurant/plan', { token: owner })).body;
  assert.equal(after.find((x) => x.id === free[0].id).orderId, null);
  assert.equal(after.find((x) => x.id === free[1].id).orderId, o.body.id);
  await call('POST', `/api/m/restaurant/orders/${o.body.id}/cancel`, { token: owner, body: { reason: 'mistake' } });
});

test('team: a manager adds and edits floor staff, never an account of their rank or above', async () => {
  const add = (token, role, phone) => call('POST', '/api/members', { token, body: { name: `Membre ${role}`, phone, role, password: 'Password123' } });
  const own = await add(owner, 'manager', '+242 06 900 00 01');
  assert.equal(own.status, 201);
  const peer = await add(owner, 'manager', '+242 06 900 00 02');
  assert.equal(peer.status, 201);
  const manager = (await call('POST', '/api/auth/login', { body: { phone: '+242069000001', password: 'Password123' } })).body.token;

  const hired = await add(manager, 'driver', '+242 06 900 00 03');
  assert.equal(hired.status, 201);
  for (const role of ['owner', 'admin', 'manager']) assert.equal((await add(manager, role, '+242 06 900 00 09')).status, 400, role);
  for (const role of ['waiter', 'cashier', 'barman', 'kitchen']) assert.equal((await add(owner, role, '+242 06 900 00 09')).status, 400, `${role}: no account, a code`);
  assert.equal((await add(owner, 'manager', '+242 6 900 00 01')).status, 409, 'same number written without its 0');

  const members = (await call('GET', '/api/members', { token: manager })).body;
  const boss = members.find((m) => m.role === 'owner');
  const put = (id, body) => call('PUT', `/api/members/${id}`, { token: manager, body });
  assert.equal((await put(hired.body.id, { role: 'cashier' })).status, 400);
  assert.equal((await put(hired.body.id, { active: false })).status, 200);
  // No way up: promoting someone, or taking over the account of a peer or of the owner.
  assert.equal((await put(hired.body.id, { role: 'admin' })).status, 400);
  assert.equal((await put(hired.body.id, { role: 'manager' })).status, 403);
  for (const id of [boss.id, peer.body.id]) assert.equal((await put(id, { password: 'Hacked12345' })).status, 403);
  assert.equal((await put(own.body.id, { role: 'waiter' })).status, 409);
  assert.equal((await put(own.body.id, { name: 'Grâce' })).status, 200);
  // The floor still has no access to the team.
  assert.equal((await add(waiter, 'driver', '+242 06 900 00 08')).status, 403);
});

test('restaurant barman: takes orders, but does not take payment', async () => {
  const free = (await call('GET', '/api/m/restaurant/plan', { token: owner })).body.find((x) => !x.orderId);
  const o = await call('POST', '/api/m/restaurant/orders', { token: barman, body: { tableId: free.id, items: [{ productId: ids.prod2, qty: 1 }] } });
  assert.equal(o.status, 201);
  assert.equal((await call('POST', `/api/m/restaurant/orders/${o.body.id}/pay`, { token: barman, body: { payments: [{ method: 'cash', amount: o.body.total }] } })).status, 403);
  await call('POST', `/api/m/restaurant/orders/${o.body.id}/cancel`, { token: owner, body: { reason: 'mistake' } });
});
