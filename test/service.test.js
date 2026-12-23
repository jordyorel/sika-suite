// Guests' QR orders and the server of the table, "Prêtes à servir", takeaway for a table.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Store } from '../src/db.js';
import { createApp } from '../src/app.js';

let server;
let base;
let store;
let n = 0;
const M = '/api/m/restaurant';
const call = async (method, path, { token, body } = {}) => {
  const res = await fetch(base + path, {
    method, headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.1.0.${n}`, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const ok = async (...args) => { const r = await call(...args); assert.ok(r.status < 300, `${args[1]} ${r.status} ${JSON.stringify(r.body)}`); return r.body; };

/** Table T1 belongs to Grâce, T2 to nobody. */
async function venue({ team = true } = {}) {
  n += 1;
  const reg = await ok('POST', '/api/auth/register', { body: { companyName: `Salle ${n}`, name: 'Patron', email: `salle${n}@test.io`, password: 'Password123', establishmentType: 'restaurant' } });
  const owner = reg.token;
  const cid = store.listCompanies().find((c) => c.name === `Salle ${n}`).id;
  const add = (coll, body) => ok('POST', `${M}/${coll}`, { token: owner, body });
  const person = async (name, role) => { const s = await add('staff', { name, role }); return { staffId: s.id, pin: (await ok('POST', `${M}/staff/${s.id}/pin`, { token: owner })).pin }; };
  const cat = await add('categories', { name: 'Carte' });
  const dish = await add('products', { name: 'Poulet', categoryId: cat.id, price: 5000, kind: 'food', available: true });
  const t1 = await add('tables', { name: 'T1', seats: 4 });
  const t2 = await add('tables', { name: 'T2', seats: 4 });
  const v = { owner, cid, dish, t1, t2 };
  if (team) {
    v.awa = await person('Awa', 'manager'); v.grace = await person('Grâce', 'server'); v.junior = await person('Junior', 'server');
    v.assign = (who, ...tables) => ok('PUT', `${M}/staff/${who.staffId}/tables`, { token: owner, body: { tableIds: tables.map((x) => x.id) } });
    await v.assign(v.grace, t1);
    const account = (await ok('POST', '/api/auth/login', { body: { email: `salle${n}@test.io`, password: 'Password123' } })).token;
    v.floor = (await ok('POST', '/api/screens', { token: account, body: { mode: 'floor', sign: v.awa } })).token;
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

test('a guest’s order goes to the server of the table, and follows the table to a new one', async () => {
  const v = await venue();
  const o = await v.guest(v.t1);
  assert.deepEqual([o.staffName, o.staffId], ['Grâce', v.grace.staffId]);
  const alerts = await ok('GET', `${M}/alerts`, { token: v.floor });
  assert.deepEqual([alerts.qr[0].place, alerts.qr[0].server, alerts.qr[0].nobody], ['T1', 'Grâce', false]);
  assert.equal((await ok('GET', `${M}/kitchen`, { token: v.owner }))[0].by, 'Grâce', 'the kitchen sees who will serve it');
  assert.deepEqual((await v.service()).toTake, []);
  await v.assign(v.junior, v.t1);
  assert.equal(v.order(o.id).staffName, 'Junior');
});

test('a table without a server: the first person free takes the order with their code, once', async () => {
  const v = await venue();
  const o = await v.guest(v.t2);
  assert.equal(o.staffName, null);
  const [x] = (await v.service()).toTake;
  assert.deepEqual([x.place, x.nobody, x.count, x.name], ['T2', true, 2, 'Marie']);
  assert.equal((await ok('GET', `${M}/plan`, { token: v.floor })).find((t) => t.id === v.t2.id).nobody, true);
  const take = (sign, token = v.floor) => call('POST', `${M}/orders/${o.id}/take`, { token, body: { sign } });
  assert.equal((await take(undefined)).status, 403);
  assert.equal((await take({ ...v.junior, pin: v.junior.pin === '9753' ? '9752' : '9753' })).body.error.code, 'pin_wrong');
  assert.equal((await take(v.junior, v.owner)).status, 403, 'from a shared screen only');
  assert.equal((await take(v.junior)).body.staffName, 'Junior');
  const again = await take(v.grace);
  assert.deepEqual([again.status, again.body.error.code], [409, 'already_taken']);
  assert.deepEqual((await v.service()).toTake, []);
  const tile = (await ok('GET', `${M}/plan`, { token: v.floor })).find((t) => t.id === v.t2.id);
  assert.deepEqual([tile.staffName, tile.nobody], ['Junior', false]);
  // Assigned afterwards: whoever took it keeps it.
  await v.assign(v.grace, v.t1, v.t2);
  assert.equal(v.order(o.id).staffName, 'Junior');
});

test('adding dishes to a guest’s order without a server takes it; without a team nothing is "without a server"', async () => {
  const v = await venue();
  const o = await v.guest(v.t2);
  await ok('POST', `${M}/orders`, { token: v.floor, body: { tableId: v.t2.id, items: [{ productId: v.dish.id, qty: 1 }], sign: v.junior } });
  assert.equal(v.order(o.id).staffName, 'Junior');
  const alone = await venue({ team: false });
  await alone.guest(alone.t1);
  assert.equal((await ok('GET', `${M}/plan`, { token: alone.owner })).some((t) => t.nobody), false);
  assert.deepEqual((await ok('GET', `${M}/service`, { token: alone.owner })).toTake, []);
});

test('ready to serve: the oldest first, one tap serves what was shown and nothing else', async () => {
  const v = await venue();
  const a = await v.guest(v.t1);
  const b = await ok('POST', `${M}/orders`, { token: v.floor, body: { tableId: v.t2.id, items: [{ productId: v.dish.id, qty: 1, note: 'sans piment' }, { productId: v.dish.id, qty: 3, note: 'bien cuit' }], sign: v.junior } });
  assert.deepEqual((await v.service()).ready, []);
  for (const s of ['preparing', 'ready']) await v.step(b, s);
  await new Promise((r) => setTimeout(r, 5));
  for (const s of ['preparing', 'ready']) await v.step(a, s);
  const { ready } = await v.service();
  assert.deepEqual(ready.map((x) => [x.place, x.server, x.items.length]), [['T2', 'Junior', 1], ['T1', 'Grâce', 1]]);
  assert.ok(v.order(b.id).items[0].readyAt);
  // The second dish becomes ready while the waiter reads the list: it stays there.
  const second = b.items[1].id;
  for (const status of ['preparing', 'ready']) await ok('PATCH', `${M}/orders/${b.id}/items/${second}`, { token: v.owner, body: { status } });
  const served = await ok('POST', `${M}/orders/${b.id}/serve`, { token: v.floor, body: { items: ready[0].items.map((i) => i.id) } });
  assert.deepEqual(served.items.map((i) => i.status), ['served', 'ready']);
  await ok('POST', `${M}/orders/${b.id}/serve`, { token: v.floor, body: { items: ready[0].items.map((i) => i.id) } }); // tapped twice
  assert.deepEqual((await v.service()).ready.map((x) => [x.place, x.items[0].id]).sort(), [['T1', a.items[0].id], ['T2', second]].sort());
});

test('takeaway taken by a waiter: the table is written everywhere, the table itself stays free', async () => {
  const v = await venue();
  const send = (body) => call('POST', `${M}/orders`, { token: v.floor, body: { type: 'takeaway', items: [{ productId: v.dish.id, qty: 1 }], sign: v.junior, ...body } });
  assert.equal((await send({ fromTableId: 'nope' })).status, 400);
  const o = (await send({ fromTableId: v.t1.id })).body;
  assert.deepEqual([o.type, o.tableId, o.fromTable], ['takeaway', null, 'T1']);
  assert.equal((await ok('GET', `${M}/kitchen`, { token: v.owner }))[0].tableName, 'À emporter · T1');
  assert.equal((await ok('GET', `${M}/kitchen?lang=en`, { token: v.owner }))[0].tableName, 'Takeaway · T1');
  const tile = (await ok('GET', `${M}/plan`, { token: v.floor })).find((t) => t.id === v.t1.id);
  assert.deepEqual([tile.status, tile.orderId, tile.takeaway], ['free', null, 1]);
  // Nobody would know who it is for: refused, unless the waiter says it is for the counter.
  assert.deepEqual([(await send({})).status, (await send({})).body.error.code], [409, 'table_required']);
  assert.equal((await send({ clientKey: 'k'.repeat(20), takenAt: new Date().toISOString() })).status, 201, 'taken without network: never lost');
  assert.equal((await send({ counter: true, customerName: '' })).body.customerName, 'Comptoir');
  const c = (await send({ customerName: 'Marie' })).body;
  for (const s of ['preparing', 'ready']) await v.step(c, s);
  assert.equal((await v.service()).ready[0].place, 'À emporter · Marie');
  const paid = await ok('POST', `${M}/orders/${o.id}/pay`, { token: v.owner, body: { payments: [{ method: 'cash', amount: 5000 }] } });
  assert.equal(paid.invoice.fromTable, 'T1');
});

test('a QR order nobody starts: the manager is told after the delay of the venue; other orders keep 15 min', async () => {
  const v = await venue();
  const late = async () => (await ok('GET', `${M}/alerts`, { token: v.owner })).late;
  const age = (id, min) => { const o = v.order(id); for (const i of o.items) i.createdAt = new Date(Date.now() - min * 60e3).toISOString(); store.save('restaurant_orders', o); };
  const o = await v.guest(v.t1);
  const w = await ok('POST', `${M}/orders`, { token: v.floor, body: { tableId: v.t2.id, items: [{ productId: v.dish.id, qty: 1 }], sign: v.junior } });
  assert.equal((await ok('GET', '/api/company', { token: v.owner })).guestLate, 3);
  age(o.id, 2.5); age(w.id, 10);
  assert.deepEqual(await late(), []);
  age(o.id, 3.2);
  assert.deepEqual((await late()).map((x) => [x.place, x.server]), [['T1', 'Grâce']]);
  assert.equal((await ok('GET', `${M}/alerts`, { token: v.floor })).late, undefined, 'the manager only');
  assert.equal((await ok('PUT', '/api/company', { token: v.owner, body: { guestLate: 5 } })).guestLate, 5);
  assert.deepEqual(await late(), []);
  age(o.id, 6);
  assert.equal((await late()).length, 1);
  await v.step(v.order(o.id), 'preparing');
  assert.deepEqual(await late(), [], 'started: no longer late');
});
