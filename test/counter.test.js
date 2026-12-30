// Counter orders: open tabs, "served right away", a waiter's paper (src/modules/hospitality.js).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { testStore } from './pg.js';
import { createApp } from '../src/app.js';
import { nightOf } from '../src/venue.js';

let server;
let base;
let store;
let n = 0;
const key = () => randomBytes(12).toString('hex');
const call = async (method, path, { token, body } = {}) => {
  const res = await fetch(base + path, {
    method, headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.1.0.${n}`, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const ok = (r, status) => { assert.ok(status ? r.status === status : r.status < 300, `${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const refused = (r, status, code) => { assert.equal(r.status, status, JSON.stringify(r.body)); if (code) assert.equal(r.body.error.code, code); };

before(async () => {
  store = testStore();
  server = http.createServer(createApp({ store, publicDir: new URL('../public', import.meta.url).pathname }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((r) => server.close(r)); store.close(); });

/** A venue with its team, a beer followed in stock, a dish, two tables, and its shared Bar screen. */
async function venue({ type = 'restaurant', tested = true, kitchen } = {}) {
  n += 1;
  const mod = type === 'restaurant' ? 'restaurant' : 'bar';
  const M = `/api/m/${mod}`;
  const email = `comptoir${n}@test.io`;
  const reg = ok(await call('POST', '/api/auth/register', { body: { companyName: `Lieu ${n}`, name: 'Patron', email, password: 'Password123', establishmentType: type } }), 201);
  const owner = reg.token;
  const cid = reg.user.companyId;
  store.saveCompany({ ...store.getCompany(cid), ...(tested ? { testVenue: true } : {}), ...(kitchen === undefined ? {} : { kitchen }), receipt: { kitchen: true } });
  const add = async (coll, body) => ok(await call('POST', `${M}/${coll}`, { token: owner, body }), 201);
  const person = async (name, role) => {
    const s = await add('staff', { name, role });
    return { staffId: s.id, pin: ok(await call('POST', `${M}/staff/${s.id}/pin`, { token: owner })).pin };
  };
  const cat = await add('categories', { name: 'Carte' });
  const product = (name, price, kind, more = {}) => add('products', { name, categoryId: cat.id, price, kind, available: true, ...more });
  const v = {
    M, mod, cid, owner, add, person,
    beer: await product('Bière', 1500, 'beer', { stockQty: 20 }), dish: await product('Brochettes', 4000, 'food'),
    t1: await add('tables', { name: 'T1', seats: 4 }), t2: await add('tables', { name: 'T2', seats: 4 }),
    grace: await person('Grâce', 'server'), junior: await person('Junior', 'server'), paul: await person('Paul', 'barman'), awa: await person('Awa', 'manager'),
  };
  v.screen = async (mode) => {
    const account = ok(await call('POST', '/api/auth/login', { body: { email, password: 'Password123' } })).token;
    return ok(await call('POST', '/api/screens', { token: account, body: { mode, sign: v.awa } }), 201).token;
  };
  v.bar = await v.screen('bar');
  v.one = (p = v.beer, qty = 1) => [{ productId: p.id, qty }];
  v.send = (body, token = v.bar) => call('POST', `${M}/orders`, { token, body: { type: 'counter', items: v.one(), sign: v.paul, ...body } });
  v.quick = (body = {}, token = v.bar) => v.send({ serve: true, clientKey: key(), pay: { payments: [{ method: 'cash', amount: 1500 }] }, ...body }, token);
  v.stock = () => store.list(`${mod}_stock`, cid)[0]?.qty ?? store.list(ordersKey(mod).replace('orders', 'stock'), cid)[0].qty;
  v.get = async (path, token = v.owner) => ok(await call('GET', M + path, { token }));
  v.orders = () => store.list(ordersKey(mod), cid);
  return v;
}
const ordersKey = (mod) => `${mod}_orders`;

test('a beer paid and served at once: one request, one signature, one key', async () => {
  for (const type of ['bar', 'nightclub', 'restaurant']) {
    const v = await venue({ type });
    const clientKey = key();
    const r = ok(await v.quick({ clientKey, pay: { payments: [{ method: 'cash', amount: 2000 }] } }), 201);
    assert.equal(r.change, 500);
    assert.equal(r.remaining, 0);
    assert.equal(r.order.status, 'paid');
    assert.equal(r.order.type, 'counter');
    assert.deepEqual(r.order.items.map((i) => i.status), ['served']);
    assert.equal(r.order.paid[0].by, 'Paul');
    assert.equal(r.order.staffName, 'Paul');
    assert.equal(r.invoice.type, 'counter');
    assert.equal(r.invoice.counter.no, 1);
    assert.equal(v.stock(), 19);
    assert.deepEqual(await v.get('/kitchen?station=bar', v.bar), [], 'nothing left to prepare');
    assert.deepEqual(ok(await call('POST', `${v.M}/tickets`, { token: v.bar, body: { station: 'bar' } })), [], 'no paper either');
    // Sent twice: the same sale.
    const again = ok(await v.quick({ clientKey, pay: { payments: [{ method: 'cash', amount: 2000 }] } }), 200);
    assert.equal(again.replay, true);
    assert.equal(again.invoice.id, r.invoice.id);
    assert.equal(again.change, 500);
    assert.equal(v.orders().length, 1);
    assert.equal(v.stock(), 19);
    const c = await v.get('/closing');
    assert.equal(c.total, 1500);
    assert.equal(c.tabs.count, 0);
  }
});

test('all or nothing: a payment refused leaves no order, no number and no stock taken', async () => {
  const v = await venue();
  const before = JSON.stringify(store.getCompany(v.cid).counters || {});
  refused(await v.quick({ pay: { payments: [{ method: 'card', amount: 9000 }] } }), 409, 'overpayment');
  refused(await v.quick({ pay: { payments: [] } }), 400);
  refused(await v.quick({ pay: { payments: [{ method: 'cash', amount: 1000 }] } }), 409, 'total_changed');
  refused(await v.quick({ clientKey: undefined }), 400, 'client_key_required');
  refused(await v.quick({ sign: v.grace }), 403); // a waiter does not take money
  refused(await v.quick({ sign: undefined }), 403);
  assert.equal(v.orders().length, 0);
  assert.equal(v.stock(), 20);
  assert.equal(JSON.stringify(store.getCompany(v.cid).counters || {}), before);
  assert.equal(ok(await v.quick()).order.number, 'CMD-000001');
});

test('the name or the number of the night, the same everywhere', async () => {
  const v = await venue();
  const named = ok(await v.send({ customerName: '  Awa ' }));
  const plain = ok(await v.send({}));
  const second = ok(await v.send({ customerName: 'awa' }));
  assert.deepEqual(named.counter, { no: 1, name: 'Awa' });
  assert.deepEqual(plain.counter, { no: 2, name: '' });
  assert.equal(second.counter.name, 'awa 2', 'two guests with one name are not mixed up');
  assert.equal(named.tableId, null);
  assert.deepEqual((await v.get('/kitchen?station=bar', v.bar)).map((i) => i.tableName), ['Comptoir · Awa', 'Comptoir · 2', 'Comptoir · awa 2']);
  assert.equal((await v.get('/kitchen?station=bar&lang=en', v.bar))[0].tableName, 'Counter · Awa');
  const slips = ok(await call('POST', `${v.M}/tickets`, { token: v.bar, body: { station: 'bar' } }));
  assert.deepEqual(slips.map((x) => x.place), ['Comptoir · Awa', 'Comptoir · 2', 'Comptoir · awa 2']);
  assert.equal((await v.get('/alerts')).toCook[0].place, 'Comptoir · Awa');
  // The number starts again with the next night.
  const c = store.getCompany(v.cid);
  store.saveCompany({ ...c, counters: { ...c.counters, [`${v.mod}_counter`]: { night: '2020-01-01', no: 87 } } });
  assert.equal(ok(await v.send({})).counter.no, 1);
});

test('an open tab: rounds added once each, settled at the end', async () => {
  const v = await venue({ type: 'bar' });
  const tab = ok(await v.send({ customerName: 'Marc', serve: true }), 201);
  assert.equal(tab.status, 'open');
  const round = { items: v.one(v.beer, 2), serve: true, clientKey: key(), sign: v.paul };
  const add = () => call('POST', `${v.M}/orders/${tab.id}/items`, { token: v.bar, body: round });
  assert.equal(ok(await add()).total, 4500);
  assert.equal(ok(await add()).total, 4500, 'sent twice, added once');
  assert.equal(ok(await call('POST', `${v.M}/orders/${tab.id}/items`, { token: v.bar, body: { ...round, clientKey: key() } })).total, 7500);
  assert.equal(v.stock(), 15);
  const c = await v.get('/closing');
  assert.equal(c.tabs.count, 1);
  assert.equal(c.tabs.total, 7500);
  assert.equal(c.tabs.list[0].place, 'Comptoir · Marc');
  assert.equal(c.tabs.list[0].server, 'Paul');
  assert.equal(c.total, 0, 'shown, not counted');
  assert.equal((await v.get('/closing', v.bar)).tabs.count, 1);
  const paid = ok(await call('POST', `${v.M}/orders/${tab.id}/pay`, { token: v.bar, body: { payments: [{ method: 'cash', amount: 7500 }], sign: v.paul } }));
  assert.equal(paid.invoice.counter.name, 'Marc');
  assert.equal((await v.get('/closing')).tabs.count, 0);
});

test('a tab forgotten the night before still shows, and never blocks the count', async () => {
  const v = await venue();
  const tab = ok(await v.send({}));
  const o = store.find(ordersKey(v.mod), v.cid, tab.id);
  store.save(ordersKey(v.mod), { ...o, openedAt: new Date(Date.now() - 30 * 3600e3).toISOString() });
  assert.equal((await v.get('/closing')).tabs.count, 1);
  assert.equal((await v.get('/closing?date=2020-01-01')).tabs.count, 0);
  ok(await v.quick());
  const till = (await v.get('/closing')).till[0];
  ok(await call('PUT', `${v.M}/closing/count`, { token: v.owner, body: { date: nightOf(), personId: till.id, counted: 1500 } }));
});

test('served right away: the drinks of the bar only', async () => {
  const v = await venue();
  const o = ok(await v.send({ serve: true, items: [...v.one(), ...v.one(v.dish)] }));
  assert.deepEqual(o.items.map((i) => [i.station, i.status]), [['bar', 'served'], ['kitchen', 'new']]);
  // Paid before it is cooked: the dish stays on the screens, the ticket is closed.
  const r = ok(await v.quick({ items: v.one(v.dish), pay: { payments: [{ method: 'cash', amount: 4000 }] } }));
  assert.equal(r.order.status, 'paid');
  const kitchen = await v.screen('kitchen');
  assert.equal((await v.get('/kitchen?station=kitchen', kitchen)).length, 2);
  // Step by step elsewhere: the jump does not open the ordinary route.
  const item = o.items[1];
  refused(await call('PATCH', `${v.M}/orders/${o.id}/items/${item.id}`, { token: kitchen, body: { status: 'ready' } }), 409, 'invalid_transition');
  for (const status of ['preparing', 'ready']) ok(await call('PATCH', `${v.M}/orders/${o.id}/items/${item.id}`, { token: kitchen, body: { status } }));
  // The waiters' screen has no bar: it cannot serve by itself.
  const floor = await v.screen('floor');
  refused(await v.send({ type: 'dine_in', tableId: v.t1.id, serve: true, sign: v.grace }, floor), 403);
  // In a club everything is made at the bar, yet a dish still is prepared.
  const club = await venue({ type: 'nightclub' });
  assert.deepEqual(ok(await club.send({ serve: true, items: [...club.one(), ...club.one(club.dish)] })).items.map((i) => i.status), ['served', 'new']);
});

test('ready at the counter: the bar is called for a dish, the room never rings', async () => {
  const v = await venue();
  const o = ok(await v.send({ customerName: 'Léa', items: [...v.one(), ...v.one(v.dish)] }));
  for (const i of o.items) for (const status of ['preparing', 'ready']) ok(await call('PATCH', `${v.M}/orders/${o.id}/items/${i.id}`, { token: v.owner, body: { status } }));
  const floor = await v.screen('floor');
  assert.deepEqual((await v.get('/alerts', floor)).ready, []);
  assert.equal((await v.get('/alerts', floor)).counterReady, undefined);
  assert.deepEqual((await v.get('/alerts', v.bar)).counterReady.map((x) => [x.name, x.place]), [['Brochettes', 'Comptoir · Léa']]);
  assert.deepEqual((await v.get('/service', floor)).ready.flatMap((x) => x.items.map((i) => i.name)), ['Brochettes']);
});

test('a waiter’s paper: the sale is hers, whoever typed it stays written', async () => {
  const v = await venue();
  const team = await v.get('/signers?for=taker', v.bar);
  assert.deepEqual(team.map((x) => x.name), ['Awa', 'Grâce', 'Junior', 'Paul']);
  const a = ok(await v.send({ type: 'dine_in', tableId: v.t1.id, takerId: v.grace.staffId }), 201);
  assert.equal(a.staffName, 'Grâce');
  assert.equal(a.typedBy, 'Paul');
  assert.deepEqual([a.items[0].by, a.items[0].typedBy], ['Grâce', 'Paul']);
  // Added to a table already open: the lines follow the paper, the table stays with its waiter.
  const b = ok(await v.send({ type: 'dine_in', tableId: v.t1.id, takerId: v.junior.staffId }), 200);
  assert.equal(b.id, a.id);
  assert.equal(b.staffName, 'Grâce');
  assert.deepEqual(b.items.map((i) => i.by), ['Grâce', 'Junior']);
  // The journal keeps the person who signed.
  const log = store.recentAudit(v.cid, 20).filter((x) => x.action.startsWith('order.'));
  assert.ok(log.every((x) => x.userName === 'Paul'));
  assert.ok(log.some((x) => x.detail.endsWith('prise par Grâce')));
  // No paper: the sale stays with the signer.
  assert.equal(ok(await v.send({})).items[0].by, 'Paul');
  ok(await call('POST', `${v.M}/orders/${a.id}/pay`, { token: v.bar, body: { payments: [{ method: 'cash', amount: 3000 }], sign: v.paul } }));
  const c = await v.get('/closing');
  assert.deepEqual(c.sales.people.map((p) => [p.name, p.sold]).sort(), [['Grâce', 1500], ['Junior', 1500]]);
  assert.deepEqual(c.till.map((p) => [p.name, p.expected]), [['Paul', 3000]]);
  // Someone who left, or who is not of this venue, cannot be chosen.
  ok(await call('PUT', `${v.M}/staff/${v.junior.staffId}`, { token: v.owner, body: { name: 'Junior', role: 'server', active: false } }));
  const count = v.orders().length;
  refused(await v.send({ takerId: v.junior.staffId }), 400, 'taker_not_found');
  refused(await v.send({ takerId: (await venue()).grace.staffId }), 400, 'taker_not_found');
  assert.equal(v.orders().length, count);
});

test('the shared Bar screen: orders, and nothing else of what the order right opens', async () => {
  const v = await venue();
  const delivery = { type: 'delivery', delivery: { name: 'X', phone: '+242065123456', address: 'Rue 12, Poto-Poto' } };
  refused(await v.send(delivery), 403);
  const run = ok(await call('POST', `${v.M}/orders`, { token: v.owner, body: { ...delivery, items: v.one() } }), 201);
  refused(await call('POST', `${v.M}/orders/${run.id}/items`, { token: v.bar, body: { items: v.one(), sign: v.paul } }), 403);
  refused(await call('POST', `${v.M}/reservations`, { token: v.bar, body: { name: 'Zoé', date: '2030-01-01', time: '20:00', people: 2, status: 'confirmed' } }), 403);
  refused(await call('POST', `${v.M}/products`, { token: v.bar, body: { name: 'X', price: 1 } }), 403);
  for (const p of ['/reports', '/invoices/x/none', '/staff', '/sensitive', '/stock']) assert.ok((await call('GET', v.M + p, { token: v.bar })).status >= 403, p);
  ok(await v.send({ type: 'takeaway', fromTableId: v.t1.id }), 201);
  ok(await v.send({ type: 'dine_in', tableId: v.t2.id }), 201);
  // The kitchen screen gains nothing.
  refused(await v.send({}, await v.screen('kitchen')), 403);
});

test('a venue that is not a test one sees and gains nothing', async () => {
  const v = await venue({ tested: false });
  refused(await v.send({}), 403);
  refused(await v.send({ type: 'dine_in', tableId: v.t1.id }), 403);
  refused(await call('POST', `${v.M}/orders`, { token: v.owner, body: { type: 'counter', items: v.one() } }), 404);
  refused(await call('POST', `${v.M}/orders`, { token: v.owner, body: { type: 'dine_in', tableId: v.t1.id, serve: true, items: v.one() } }), 404);
  refused(await call('POST', `${v.M}/orders`, { token: v.owner, body: { type: 'dine_in', tableId: v.t1.id, takerId: v.grace.staffId, items: v.one() } }), 404);
  refused(await call('POST', `${v.M}/orders`, { token: v.owner, body: { type: 'takeaway', clientKey: key(), pay: { payments: [{ method: 'cash', amount: 1500 }] }, items: v.one() } }), 404);
  assert.equal('tabs' in await v.get('/closing'), false);
  assert.equal('byPlace' in await v.get('/reports'), false);
  assert.equal('counter_orders' in ok(await call('GET', '/api/meta', { token: v.owner })).planFor, false);
});

test('the guest takes a table: a free one, never mixed with another bill', async () => {
  const v = await venue();
  const tab = ok(await v.send({ customerName: 'Marc', items: v.one(v.dish) }));
  ok(await v.send({ type: 'dine_in', tableId: v.t1.id }));
  const move = (tableId) => call('POST', `${v.M}/orders/${tab.id}/move`, { token: v.bar, body: { tableId, sign: v.paul } });
  refused(await move(v.t1.id), 409, 'table_busy');
  // Paid, but a dish is still to come: the table is not free either.
  const paid = ok(await v.quick({ type: 'dine_in', tableId: v.t2.id, items: v.one(v.dish), pay: { payments: [{ method: 'cash', amount: 4000 }] } }));
  refused(await move(v.t2.id), 409, 'table_busy');
  ok(await call('POST', `${v.M}/orders/${paid.order.id}/served`, { token: v.owner }));
  const moved = ok(await move(v.t2.id));
  assert.deepEqual([moved.type, moved.tableName, moved.total, moved.items.length], ['dine_in', 'T2', 4000, 1]);
  assert.equal((await v.get('/kitchen?station=kitchen')).find((i) => i.orderId === tab.id).tableName, 'T2');
  assert.equal((await v.get('/plan')).find((t) => t.id === v.t2.id).orderId, tab.id);
  const bill = ok(await call('POST', `${v.M}/orders/${tab.id}/pay`, { token: v.bar, body: { payments: [{ method: 'cash', amount: 4000 }], sign: v.paul } })).invoice;
  assert.equal(bill.tableName, 'T2');
  assert.equal(bill.type, undefined);
});

test('paid at once is for a new bill only', async () => {
  const v = await venue();
  ok(await v.send({ type: 'dine_in', tableId: v.t1.id }));
  refused(await v.quick({ type: 'dine_in', tableId: v.t1.id }), 409, 'table_open');
  assert.equal(v.orders()[0].items.length, 1);
});

test('a mistake on a drink already served: the manager’s code, never the bar’s', async () => {
  const v = await venue();
  const tab = ok(await v.send({ serve: true }));
  const item = tab.items[0];
  refused(await call('PATCH', `${v.M}/orders/${tab.id}/items/${item.id}`, { token: v.bar, body: { status: 'cancelled', reason: 'mistake', sign: v.awa } }), 409, 'already_served');
  const cancel = (sign) => call('POST', `${v.M}/orders/${tab.id}/cancel`, { token: v.bar, body: { reason: 'mistake', sign } });
  refused(await cancel(v.paul), 403);
  assert.equal(v.stock(), 19);
  ok(await cancel(v.awa));
  assert.equal(v.stock(), 20);
  const log = (await v.get('/sensitive'))[0];
  assert.equal(log.place, 'Comptoir · 1');
  assert.equal(log.by, 'Awa');
});

test('refund: at the counter as at a table, only mobile money is given back from the till', async () => {
  const v = await venue();
  const tab = ok(await v.send({ items: v.one(v.dish) }));
  const pay = (method, amount) => call('POST', `${v.M}/orders/${tab.id}/pay`, { token: v.bar, body: { payments: [{ method, amount }], sign: v.paul } });
  ok(await pay('cash', 1000));
  const back = (amount) => call('POST', `${v.M}/orders/${tab.id}/refund`, { token: v.bar, body: { method: 'cash', amount, reason: 'dish_unavailable', sign: v.awa } });
  refused(await back(1000), 409, 'nothing_to_refund');
  ok(await pay('mobile', 500));
  refused(await back(1000), 400);
  ok(await back(500));
});

test('reports: the counter apart from the tables and takeaway, old orders unchanged', async () => {
  const v = await venue();
  ok(await v.quick());
  ok(await v.quick({ type: 'dine_in', tableId: v.t1.id }));
  // What used to be typed for a guest at the counter: a takeaway, and it stays one.
  const old = ok(await v.quick({ type: 'takeaway', counter: true })).order;
  assert.equal(old.customerName, 'Comptoir');
  const legacy = store.find(ordersKey(v.mod), v.cid, old.id);
  const { type, ...untyped } = legacy;
  store.save(ordersKey(v.mod), { ...untyped, id: `${legacy.id}x`, tableName: 'T9' });
  const { byPlace } = await v.get('/reports');
  assert.deepEqual(Object.fromEntries(Object.entries(byPlace).map(([k, x]) => [k, x.orders])), { table: 2, counter: 1, takeaway: 1, delivery: 0 });
  const pays = await v.get(`/accounting/payments?from=${nightOf()}&to=${nightOf()}`);
  assert.ok(pays.rows.some((x) => x.place === 'Comptoir · 1'));
  const live = ok(await call('GET', '/api/supervision', { token: v.owner }));
  assert.equal(live.takings.onCounter, 0);
  assert.ok(live.moves.some((m) => m.type === 'counter' && m.kind === 'paid'));
  ok(await v.send({ customerName: 'Marc' }));
  const now = ok(await call('GET', '/api/supervision', { token: v.owner }));
  assert.equal(now.takings.onCounter, 1500);
  assert.equal(now.takings.onTables, 0);
  assert.equal(now.tabs[0].name, 'Marc');
});

test('without network: kept, sent once, dated when it was taken', async () => {
  const v = await venue();
  const takenAt = new Date(Date.now() - 60e3).toISOString();
  const clientKey = key();
  const body = { clientKey, takenAt, sign: { ...v.paul, pin: v.paul.pin === '9753' ? '9752' : '9753' } };
  const r = ok(await v.quick(body), 201);
  assert.equal(r.order.paid[0].at, takenAt);
  assert.equal(r.order.paid[0].unverified, true, 'a wrong code does not lose it');
  assert.equal(ok(await v.quick(body), 200).order.id, r.order.id);
  assert.equal(v.orders().length, 1);
  // The money is in the drawer: a price raised meanwhile leaves the difference due.
  const part = ok(await v.quick({ takenAt, pay: { payments: [{ method: 'cash', amount: 1000 }] } }));
  assert.equal(part.remaining, 500);
  assert.equal(part.order.status, 'open');
  // A round for a tab settled meanwhile opens a new tab under the same name.
  const tab = ok(await v.send({ customerName: 'Marc', serve: true }));
  ok(await call('POST', `${v.M}/orders/${tab.id}/pay`, { token: v.bar, body: { payments: [{ method: 'cash', amount: 1500 }], sign: v.paul } }));
  const late = { items: v.one(), serve: true, clientKey: key(), takenAt, sign: v.paul };
  const add = () => call('POST', `${v.M}/orders/${tab.id}/items`, { token: v.bar, body: late });
  const kept = ok(await add());
  assert.notEqual(kept.id, tab.id);
  assert.equal(kept.counter.name, 'Marc');
  assert.equal(ok(await add()).id, kept.id);
  refused(await call('POST', `${v.M}/orders/${tab.id}/items`, { token: v.bar, body: { items: v.one(), sign: v.paul } }), 409, 'order_closed');
});

test('the last beer cannot be sold twice', async () => {
  const v = await venue();
  ok(await v.send({ items: v.one(v.beer, 20) }));
  refused(await v.quick(), 409, 'insufficient_stock');
  assert.equal(v.stock(), 0);
  assert.equal(v.orders().length, 1);
});
