// Remote supervision (src/supervision.js): tables, waiting orders, takings, moves, and the chosen alerts.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Store } from '../src/db.js';
import { createApp } from '../src/app.js';
import { subscribe, wantsAlert } from '../src/push.js';
import { createWatch } from '../src/supervision.js';
import crypto from 'node:crypto';

let server;
let base;
let store;
let handler;
let token;
let cid;
const M = '/api/m/restaurant';
const call = async (method, path, body, tk = token) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(tk ? { authorization: `Bearer ${tk}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const add = async (coll, body) => { const r = await call('POST', `${M}/${coll}`, body); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body; };
const seen = async () => (await call('GET', '/api/supervision')).body;
const change = (id, fn) => { const o = store.find('restaurant_orders', cid, id); fn(o); store.save('restaurant_orders', o); };
const ago = (min) => new Date(Date.now() - min * 60e3).toISOString();
let dish;
let tables;
const order = async (tb, qty = 1) => { const r = await call('POST', `${M}/orders`, { tableId: tb.id, items: [{ productId: dish.id, qty }] }); assert.ok(r.status < 300, JSON.stringify(r.body)); return r.body; };

before(async () => {
  store = new Store(':memory:');
  handler = createApp({ store, publicDir: new URL('../public', import.meta.url).pathname });
  server = http.createServer((q, s) => handler(q, s));
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  const reg = await call('POST', '/api/auth/register', { companyName: 'Vue de loin', name: 'Patron', email: 'loin@test.io', password: 'Password123', establishmentType: 'restaurant' }, null);
  token = reg.body.token;
  cid = (await call('GET', '/api/auth/me')).body.company.id;
  const cat = await add('categories', { name: 'Carte' });
  dish = await add('products', { name: 'Poulet', categoryId: cat.id, price: 5000, kind: 'food', available: true });
  tables = [];
  for (const name of ['Table 10', 'Table 2', 'Table 1']) tables.push(await add('tables', { name, seats: 2 }));
});
after(() => { server.close(); store.close(); });

test('every table with its state, in order; what is late, what is to pay', async () => {
  const [t10, t2, t1] = tables;
  const a = await order(t2, 2);
  let s = await seen();
  assert.deepEqual(s.tables.map((x) => [x.name, x.state]), [['Table 1', 'free'], ['Table 2', 'busy'], ['Table 10', 'free']]);
  assert.equal(s.takings.onTables, 10000);
  // 14 minutes is fine, 18 is late.
  change(a.id, (o) => { o.items[0].createdAt = ago(14); });
  assert.equal((await seen()).tables[1].state, 'busy');
  change(a.id, (o) => { o.items[0].createdAt = ago(18); });
  s = await seen();
  assert.deepEqual([s.tables[1].state, s.tables[1].waiting, s.tables[1].orders[0].items[0].total], ['late', 2, 10000]);
  // Started: no longer waiting. All served: to pay.
  change(a.id, (o) => { o.items[0].status = 'preparing'; });
  assert.equal((await seen()).tables[1].state, 'busy');
  change(a.id, (o) => { o.items[0].status = 'served'; });
  s = await seen();
  assert.deepEqual([s.tables[1].state, s.tables[1].due], ['pay', 10000]);
  const paid = await call('POST', `${M}/orders/${a.id}/pay`, { payments: [{ method: 'cash', amount: 10000 }] });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  s = await seen();
  assert.deepEqual([s.tables[1].state, s.takings.today, s.takings.onTables, s.takings.lastWeek], ['free', 10000, 0, null]);
  assert.ok(t10 && t1);
});

test('takings compared with the same day last week, up to the same time only', async () => {
  const week = 7 * 864e5;
  const old = (min, total) => store.insert('restaurant_orders', { companyId: cid, number: `OLD-${total}`, status: 'paid', items: [], total, closedAt: new Date(Date.now() - week + min * 60e3).toISOString() });
  // A moment before and after: the same day, unless the test runs at midnight.
  const [before_, after_] = [old(-1, 8000), old(1, 700)];
  const sameDay = new Date(before_.closedAt).toISOString().slice(0, 10) === new Date(Date.now() - week).toISOString().slice(0, 10);
  assert.equal((await seen()).takings.lastWeek, sameDay ? 8000 : null);
  for (const o of [before_, after_]) store.remove('restaurant_orders', cid, o.id);
});

test('latest moves: money and cancellations with the place, the amount and who; not the sign-ins', async () => {
  const b = await order(tables[2]);
  const c = await call('POST', `${M}/orders/${b.id}/cancel`, { reason: 'mistake' });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  const s = await seen();
  assert.deepEqual(s.moves.slice(0, 2).map((m) => [m.kind, m.table, m.amount, m.by]), [['cancelled', 'Table 1', 5000, 'Patron'], ['order', 'Table 1', 5000, 'Patron']]);
  assert.ok(s.moves.some((m) => m.kind === 'paid' && m.amount === 10000));
  assert.ok(s.moves.every((m) => m.kind));
});

test('each manager chooses their alerts', async () => {
  assert.deepEqual((await seen()).alerts, { cancelled: true, late: true, lowStock: true, report: false });
  const r = await call('PUT', '/api/supervision/alerts', { late: false, report: true, role: 'admin', lowStock: 'x' });
  assert.deepEqual(r.body, { cancelled: true, late: false, lowStock: true, report: true });
  const user = store.listUsers(cid)[0];
  assert.deepEqual([user.role, wantsAlert(user, 'late'), wantsAlert(user, 'report'), wantsAlert(user, 'qr')], ['owner', false, true, true]);
  assert.equal((await call('PUT', '/api/supervision/alerts', { late: true }, null)).status, 401);
  await call('PUT', '/api/supervision/alerts', { late: true });
});

test('the watch tells each late order once, and the report when the venue closes', async () => {
  const keys = crypto.createECDH('prime256v1');
  const user = store.listUsers(cid)[0];
  subscribe(store, user, { endpoint: 'https://web.push.apple.com/abc', keys: { p256dh: keys.generateKeys().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } });
  const sent = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => { if (String(url).includes('push.apple')) { sent.push(url); return { status: 201 }; } return real(url, init); };
  try {
    const o = await order(tables[0]);
    change(o.id, (x) => { x.items[0].createdAt = ago(16); });
    sent.length = 0;
    handler.watch(); handler.watch();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(sent.length, 1);
    // Closing time (23:00 in Brazzaville, 22:00 UTC): one report.
    const company = store.getCompany(cid);
    const watch = createWatch({ store, allowed: () => true, subscribed: () => true, modulesOf: () => [{ id: 'restaurant', waitingOrders: () => [], awaitingPayment: () => false }] });
    const at = (h, m) => Date.parse(`2026-12-23T${h}:${m}:00Z`);
    sent.length = 0;
    watch(at('21', '59')); watch(at('22', '00')); watch(at('22', '01'));
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(sent.length, 1);
    assert.ok(company);
  } finally { globalThis.fetch = real; }
});
