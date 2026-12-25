// Tickets of the bar and the kitchen; sales and till, person by person.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Store } from '../src/db.js';
import { createApp } from '../src/app.js';
import { nightOf } from '../src/venue.js';

let server;
let base;
let store;
let n = 0;
const M = '/api/m/restaurant';
const call = async (method, path, { token, body } = {}) => {
  const res = await fetch(base + path, {
    method, headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.2.0.${n}`, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const ok = async (...args) => { const r = await call(...args); assert.ok(r.status < 300, `${args[1]} ${r.status} ${JSON.stringify(r.body)}`); return r.body; };

/** Table T1 belongs to Grâce, T2 to nobody. */
async function venue({ team = true } = {}) {
  n += 1;
  const reg = await ok('POST', '/api/auth/register', { body: { companyName: `Fin ${n}`, name: 'Patron', email: `fin${n}@test.io`, password: 'Password123', establishmentType: 'restaurant' } });
  const owner = reg.token;
  const cid = store.listCompanies().find((c) => c.name === `Fin ${n}`).id;
  const add = (coll, body) => ok('POST', `${M}/${coll}`, { token: owner, body });
  const person = async (name, role) => { const s = await add('staff', { name, role }); return { staffId: s.id, pin: (await ok('POST', `${M}/staff/${s.id}/pin`, { token: owner })).pin }; };
  const cat = await add('categories', { name: 'Carte' });
  const dish = await add('products', { name: 'Poulet', categoryId: cat.id, price: 5000, kind: 'food', available: true });
  const t1 = await add('tables', { name: 'T1', seats: 4 });
  const t2 = await add('tables', { name: 'T2', seats: 4 });
  const drink = await add('products', { name: 'Ngok', categoryId: cat.id, price: 1000, kind: 'beer', available: true });
  const v = { owner, drink, cid, dish, t1, t2 };
  if (team) {
    v.awa = await person('Awa', 'manager'); v.grace = await person('Grâce', 'server'); v.junior = await person('Junior', 'server');
    v.assign = (who, ...tables) => ok('PUT', `${M}/staff/${who.staffId}/tables`, { token: owner, body: { tableIds: tables.map((x) => x.id) } });
    await v.assign(v.grace, t1);
    const account = (await ok('POST', '/api/auth/login', { body: { email: `fin${n}@test.io`, password: 'Password123' } })).token;
    v.floor = (await ok('POST', '/api/screens', { token: account, body: { mode: 'floor', sign: v.awa } })).token;
    v.leo = await person('Léo', 'barman');
    for (const mode of ['bar', 'kitchen']) {
      const again = (await ok('POST', '/api/auth/login', { body: { email: `fin${n}@test.io`, password: 'Password123' } })).token;
      v[mode] = (await ok('POST', '/api/screens', { token: again, body: { mode, sign: v.awa } })).token;
    }
  }
  let k = 0;
  /** A guest scans the table and orders (the page gives the visit it needs). */
  v.guest = async (table, extra = {}) => {
    const key = `guest-${n}-${(k += 1)}`.padEnd(24, 'x');
    const qr = store.find('restaurant_tables', cid, table.id).qrToken;
    const page = await ok('GET', `/api/public/restaurant/${cid}/visit?table=${encodeURIComponent(qr)}`);
    const r = await call('POST', `/api/public/restaurant/${cid}/order`, { body: { tableId: qr, clientKey: key, visit: page.pass, items: [{ productId: dish.id, qty: 2 }], customer: { name: 'Marie', phone: '066000001', consent: true }, consent: true, ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return store.list('restaurant_orders', cid).sort((a, b) => b.number.localeCompare(a.number)).find((o) => (o.tableId || o.fromTableId) === table.id);
  };
  v.order = (id) => store.find('restaurant_orders', cid, id);
  v.service = () => ok('GET', `${M}/service`, { token: v.floor });
  v.step = (o, status) => ok('PATCH', `${M}/orders/${o.id}/items/${o.items[0].id}`, { token: owner, body: { status } });
  return v;
}
before(async () => {
  store = new Store(':memory:');
  server = http.createServer(createApp({ store, publicDir: new URL('../public', import.meta.url).pathname }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((r) => server.close(r)); store.close(); });

const today = () => nightOf();
const tickets = (token, body) => ok('POST', `${M}/tickets`, { token, body });
const printing = (v, on = true) => ok('PUT', '/api/company', { token: v.owner, body: { receipt: { kitchen: on } } });
const send = (v, table, items, sign) => ok('POST', `${M}/orders`, { token: v.floor, body: { tableId: table.id, items, sign } });

test('tickets: drinks at the bar, dishes in the kitchen, guests’ orders too, each one once', async () => {
  const v = await venue();
  await send(v, v.t1, [{ productId: v.dish.id, qty: 1 }], v.grace);
  assert.deepEqual(await tickets(v.kitchen, { station: 'kitchen' }), [], 'only when the venue wants it');
  await printing(v);
  assert.equal((await tickets(v.kitchen, { station: 'kitchen' })).length, 1);
  const o = await send(v, v.t2, [{ productId: v.dish.id, qty: 2, note: 'bien cuit' }, { productId: v.drink.id, qty: 3 }], v.junior);
  const [k] = await tickets(v.kitchen, { station: 'kitchen' });
  assert.deepEqual([k.station, k.place, k.by, k.order, k.lines], ['kitchen', 'T2', 'Junior', o.number, [{ qty: 2, name: 'Poulet', note: 'bien cuit' }]]);
  assert.ok(k.at);
  assert.ok(!/price|total|5000/i.test(JSON.stringify(k)), 'no price');
  const [b] = await tickets(v.bar, { station: 'bar' });
  assert.deepEqual(b.lines, [{ qty: 3, name: 'Ngok', note: '' }]);
  assert.deepEqual(await tickets(v.kitchen, { station: 'kitchen' }), [], 'not given to a second device');
  assert.equal((await call('POST', `${M}/tickets`, { token: v.kitchen, body: { station: 'bar' } })).status, 403);
  assert.equal((await call('POST', `${M}/tickets`, { token: v.kitchen, body: { orderId: o.id } })).status, 403);

  // The kitchen ticket came out; the bar had no paper: offered again a little later, there only.
  await ok('POST', `${M}/tickets/printed`, { token: v.kitchen, body: { orderId: o.id, items: k.items } });
  const doc = v.order(o.id);
  for (const i of doc.items) i.ticket.at = new Date(Date.now() - 100e3).toISOString();
  store.save('restaurant_orders', doc);
  assert.deepEqual(await tickets(v.kitchen, { station: 'kitchen' }).then((l) => l.filter((x) => x.orderId === o.id)), []);
  assert.equal((await tickets(v.bar, { station: 'bar' }))[0].order, o.number);
  const shown = await ok('GET', `${M}/kitchen`, { token: v.owner });
  assert.deepEqual(shown.filter((i) => i.orderId === o.id).map((i) => [i.name, i.printed]).sort(), [['Ngok', false], ['Poulet', true]]);

  const q = await v.guest(v.t1);
  const [g] = await tickets(v.kitchen, { station: 'kitchen' });
  assert.deepEqual([g.orderId, g.place, g.by], [q.id, 'T1', 'Grâce'], 'a guest’s order, under the server of the table');
});

test('tickets: the sending device prints only for the stations that do not; nothing old, nothing twice after a cut', async () => {
  const v = await venue();
  await printing(v);
  const items = [{ productId: v.dish.id, qty: 1 }, { productId: v.drink.id, qty: 1 }];
  const o = await send(v, v.t2, items, v.junior);
  assert.deepEqual((await tickets(v.floor, { orderId: o.id })).map((x) => x.station).sort(), ['bar', 'kitchen'], 'no printing screen: both come out where it was sent');
  await tickets(v.kitchen, { station: 'kitchen' });
  const p = await send(v, v.t2, items, v.junior);
  assert.deepEqual((await tickets(v.floor, { orderId: p.id })).map((x) => x.station), ['bar']);
  assert.equal((await tickets(v.kitchen, { station: 'kitchen' })).length, 1);

  const off = (extra) => ok('POST', `${M}/orders`, { token: v.floor, body: { tableId: v.t1.id, items: items.slice(0, 1), sign: v.grace, clientKey: `cut-${extra.printed}`.padEnd(20, 'x'), takenAt: new Date().toISOString(), ...extra } });
  await off({ printed: true });
  assert.deepEqual(await tickets(v.kitchen, { station: 'kitchen' }), [], 'the paper came out during the cut');
  await off({ printed: false });
  assert.equal((await tickets(v.kitchen, { station: 'kitchen' })).length, 1);

  // First time a printer is plugged at the bar: the drinks of an hour ago stay on the screen only.
  const old = v.order(p.id);
  for (const i of old.items) { delete i.ticket; i.createdAt = new Date(Date.now() - 36e5).toISOString(); }
  store.save('restaurant_orders', old);
  assert.ok(!(await tickets(v.bar, { station: 'bar' })).some((x) => x.orderId === p.id && x.at < new Date(Date.now() - 30 * 60e3).toISOString()));
});

test('sales per person: each item under who added it, the sum is the revenue', async () => {
  const v = await venue();
  const pay = (o, sign = v.leo) => ok('POST', `${M}/orders/${o.id}/pay`, { token: v.bar, body: { payments: [{ method: 'cash', amount: v.order(o.id).total }], sign } });
  const act = (path, body) => ok('POST', `${M}/orders/${path}`, { token: v.floor, body: { reason: 'other', note: 'test', sign: v.awa, ...body } });
  // Grâce's table, a colleague adds to it; 10 % off the whole order.
  const a = await send(v, v.t1, [{ productId: v.dish.id, qty: 2 }], v.grace);
  await send(v, v.t1, [{ productId: v.drink.id, qty: 5 }], v.junior);
  await act(`${a.id}/discount`, { kind: 'percent', value: 10, reason: 'other' });
  await pay(a);
  // One dish offered, one removed.
  const b = await send(v, v.t2, [{ productId: v.dish.id, qty: 1 }, { productId: v.drink.id, qty: 1 }, { productId: v.drink.id, qty: 2, note: 'x' }], v.junior);
  await act(`${b.id}/discount`, { kind: 'offer', itemId: b.items[0].id, qty: 1 });
  await ok('PATCH', `${M}/orders/${b.id}/items/${b.items[1].id}`, { token: v.floor, body: { status: 'cancelled', reason: 'other', note: 'test', sign: v.awa } });
  await pay(b);
  const q = await v.guest(v.t1); // Grâce's, by the table
  await pay(q);

  const c = await ok('GET', `${M}/closing?date=${today()}`, { token: v.owner });
  const by = Object.fromEntries(c.sales.people.map((p) => [p.name, p]));
  assert.deepEqual([by['Grâce'].orders, by['Grâce'].sold, by['Grâce'].discounts], [2, 19000, 1500]);
  assert.deepEqual([by.Junior.orders, by.Junior.sold, by.Junior.offered, by.Junior.cancelled, by.Junior.cancelledAmount], [2, 6500, 5000, 1, 1000]);
  assert.equal(by['Léo'], undefined, 'collecting is not selling');
  const rep = await ok('GET', `${M}/reports?from=${today()}&to=${today()}`, { token: v.owner });
  assert.equal(rep.byPerson.people.reduce((s, p) => s + p.sold, 0), rep.revenue);
  assert.equal(rep.byPerson.people.reduce((s, p) => s + p.discounts + p.offered, 0), rep.discounts.total);
});

test('till per person: expected, counted, difference; the figures stay with the manager', async () => {
  const v = await venue();
  const order = (qty) => send(v, v.t2, [{ productId: v.dish.id, qty }], v.junior);
  const pay = (o, payments, sign) => ok('POST', `${M}/orders/${o.id}/pay`, { token: v.bar, body: { payments, sign } });
  await pay(await order(2), [{ method: 'cash', amount: 6000 }, { method: 'mobile', amount: 4000 }], v.leo);
  await pay(await order(1), [{ method: 'cash', amount: 10000 }], v.awa); // 5 000 given back as change
  const url = `${M}/closing?date=${today()}`;
  const c = await ok('GET', url, { token: v.owner });
  assert.equal(c.total, 15000, 'the general closing is unchanged');
  assert.deepEqual(c.till.map((p) => [p.name, p.total, p.expected, p.count]), [['Léo', 10000, 6000, null], ['Awa', 5000, 5000, null]]);
  const screen = await ok('GET', url, { token: v.bar });
  assert.deepEqual([screen.till, screen.sales], [undefined, undefined]);
  const count = (token, body) => call('PUT', `${M}/closing/count`, { token, body: { date: today(), personId: v.leo.staffId, ...body } });
  assert.equal((await count(v.bar, { counted: 6000 })).status, 403);
  assert.equal((await count(v.owner, { counted: '' })).status, 400);
  assert.equal((await count(v.owner, { counted: -1 })).status, 400);
  assert.equal((await count(v.owner, { counted: 1, personId: v.junior.staffId })).status, 404);
  assert.equal((await count(v.owner, { counted: 5500 })).body.count.gap, -500);
  assert.equal((await count(v.owner, { counted: 6000 })).body.count.gap, 0);
  assert.equal(store.list('restaurant_tillcounts', v.cid).length, 1, 'counting again replaces');
  await pay(await order(1), [{ method: 'cash', amount: 5000 }], v.leo);
  const leo = (await ok('GET', url, { token: v.owner })).till[0];
  // Cash taken after the count is not missing: it waits for the next count.
  assert.deepEqual([leo.expected, leo.count.expected, leo.count.gap, leo.count.since, leo.count.by], [11000, 6000, 0, 5000, 'Patron']);
  assert.deepEqual(((c) => [c.gap, c.since])((await count(v.owner, { counted: 11000 })).body.count), [0, 0]);
});
