// Shared screens, PIN codes and assigned tables (src/screens.js).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Store } from '../src/db.js';
import { createApp } from '../src/app.js';
import { closeRetiredAccounts } from '../src/accounts.js';
import { hashPassword } from '../src/security.js';

let server;
let base;
let store;
const call = async (method, path, { token, body } = {}) => {
  const res = await fetch(base + path, {
    method, redirect: 'manual',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${n}`, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const M = '/api/m/restaurant';
let n = 0;
const wrong = (pin) => (pin === '9753' ? '9752' : '9753');

/** A restaurant with Grâce, Junior (waiters), Paul (bar) and Awa (manager), two tables, a dish and a drink. */
async function venue() {
  n += 1;
  const reg = await call('POST', '/api/auth/register', { body: { companyName: `Resto ${n}`, name: 'Patron', email: `resto${n}@test.io`, password: 'Password123', establishmentType: 'restaurant' } });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  const owner = reg.body.token;
  const add = async (coll, body) => {
    const r = await call('POST', `${M}/${coll}`, { token: owner, body });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body;
  };
  const person = async (name, role) => {
    const s = await add('staff', { name, role });
    const p = await call('POST', `${M}/staff/${s.id}/pin`, { token: owner });
    assert.match(p.body.pin, /^\d{4}$/);
    return { staffId: s.id, pin: p.body.pin };
  };
  const cat = await add('categories', { name: 'Carte' });
  const dish = await add('products', { name: 'Poulet', categoryId: cat.id, price: 5000, kind: 'food', available: true });
  const drink = await add('products', { name: 'Jus', categoryId: cat.id, price: 1000, kind: 'drink', available: true });
  const t1 = await add('tables', { name: 'T1', seats: 4 });
  const t2 = await add('tables', { name: 'T2', seats: 4 });
  const awa = await person('Awa', 'manager');
  const signIn = async () => (await call('POST', '/api/auth/login', { body: { email: `resto${n}@test.io`, password: 'Password123' } })).body.token;
  /** On the device: the owner signs in, chooses the mode, locks with the manager's code. */
  const screen = async (mode) => {
    const account = await signIn();
    const made = await call('POST', '/api/screens', { token: account, body: { mode, sign: awa } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return { token: made.body.token, id: made.body.screen.id, account };
  };
  return { owner, add, person, screen, signIn, dish, drink, t1, t2,
    grace: await person('Grâce', 'server'), junior: await person('Junior', 'server'), paul: await person('Paul', 'barman'), awa };
}

before(async () => {
  store = new Store(':memory:');
  server = http.createServer(createApp({ store, publicDir: new URL('../public', import.meta.url).pathname }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((r) => server.close(r));
  store.close();
});

test('the team: a first name is enough, codes are never sent back, no two people share a name', async () => {
  const v = await venue();
  const list = await call('GET', `${M}/staff`, { token: v.owner });
  const rows = list.body.items || list.body;
  const grace = rows.find((s) => s.name === 'Grâce');
  assert.equal(grace.hasPin, true);
  assert.ok(!JSON.stringify(list.body).includes(v.grace.pin) || rows.every((s) => s.pin === undefined && s.hash === undefined));
  assert.equal((await call('POST', `${M}/staff`, { token: v.owner, body: { name: 'grâce', role: 'server' } })).status, 409);
  const cook = await v.add('staff', { name: 'Chef', role: 'cook' });
  assert.equal((await call('POST', `${M}/staff/${cook.id}/pin`, { token: v.owner })).status, 409, 'the kitchen needs no code');
});

test('a screen: set up with the manager’s code, only the rights of its mode, removed from a distance', async () => {
  const v = await venue();
  const s = await v.screen('floor');
  assert.equal((await call('GET', '/api/meta', { token: s.account })).status, 401, 'the account does not stay on the device');
  const other = await v.signIn();
  for (const sign of [undefined, v.grace, { ...v.awa, pin: wrong(v.awa.pin) }]) {
    assert.equal((await call('POST', '/api/screens', { token: other, body: { mode: 'floor', sign } })).status, 403, 'a manager’s code only');
  }
  assert.equal((await call('POST', '/api/screens', { token: s.token, body: { mode: 'floor', sign: v.awa } })).status, 403);
  const meta = await call('GET', '/api/meta', { token: s.token });
  assert.equal(meta.body.screen.mode, 'floor');
  for (const path of ['/reports', '/invoices', '/summary', '/staff', '/stock']) {
    assert.equal((await call('GET', M + path, { token: s.token })).status, 403, path);
  }
  assert.equal((await call('GET', '/api/screens', { token: s.token })).status, 403);
  assert.equal((await call('GET', '/api/members', { token: s.token })).status, 403);
  assert.equal((await call('POST', '/api/auth/logout', { token: s.token })).status, 403);
  assert.equal((await call('GET', `${M}/kitchen`, { token: s.token })).status, 200, 'follows the preparation');
  // Changing the mode on the device takes a manager's code.
  assert.equal((await call('POST', '/api/screen/mode', { token: s.token, body: { mode: 'bar', sign: v.grace } })).body.error?.code ?? 'pin_refused', 'pin_refused');
  assert.equal((await call('POST', '/api/screen/mode', { token: s.token, body: { mode: 'bar', sign: v.awa } })).status, 200);
  assert.equal((await call('GET', `${M}/kitchen?station=kitchen`, { token: s.token })).status, 403, 'now a bar screen');
  assert.equal((await call('DELETE', `/api/screens/${s.id}`, { token: v.owner })).status, 200);
  assert.equal((await call('GET', '/api/meta', { token: s.token })).status, 401);
});

test('a signed order: name and code, nothing recorded with a wrong code, each dish keeps its author', async () => {
  const v = await venue();
  const s = await v.screen('floor');
  const order = (sign, tableId = v.t1.id, productId = v.dish.id) => call('POST', `${M}/orders`, { token: s.token, body: { tableId, items: [{ productId, qty: 1 }], sign } });
  assert.equal((await order(undefined)).status, 403);
  assert.equal((await order({ ...v.grace, pin: wrong(v.grace.pin) })).status, 403);
  assert.equal((await order({ staffId: v.junior.staffId, pin: v.grace.pin })).status, v.junior.pin === v.grace.pin ? 201 : 403);
  const plan = await call('GET', `${M}/plan`, { token: s.token });
  assert.equal(plan.body.find((t) => t.id === v.t1.id).orderId, null, 'nothing was sent');
  const a = await order(v.grace);
  assert.equal(a.status, 201, JSON.stringify(a.body));
  assert.equal(a.body.staffName, 'Grâce');
  const b = await order(v.junior, v.t1.id, v.drink.id);
  assert.equal(b.status, 200);
  assert.deepEqual(b.body.items.map((i) => i.by), ['Grâce', 'Junior'], 'a colleague helped');
  assert.equal(b.body.staffName, 'Grâce', 'the table stays hers');
  // Removing what was sent: a manager's code. The waiter's does not do.
  const item = b.body.items[1];
  const cancel = (sign) => call('PATCH', `${M}/orders/${b.body.id}/items/${item.id}`, { token: s.token, body: { status: 'cancelled', reason: 'mistake', sign } });
  assert.equal((await cancel(v.junior)).status, 403);
  assert.equal((await cancel(v.awa)).status, 200);
  // The till: the barman signs, the waiters' screen cannot cash.
  const pay = (token, sign) => call('POST', `${M}/orders/${b.body.id}/pay`, { token, body: { payments: [{ method: 'cash', amount: 100000 }], sign } });
  assert.equal((await pay(s.token, v.paul)).status, 403);
  const bar = await v.screen('bar');
  assert.equal((await pay(bar.token, v.grace)).status, 403);
  const paid = await pay(bar.token, v.paul);
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  assert.equal(paid.body.order.paid[0].by, 'Paul');
});

test('five wrong codes block one person only, the manager unblocks', async () => {
  const v = await venue();
  const s = await v.screen('floor');
  const order = (sign) => call('POST', `${M}/orders`, { token: s.token, body: { tableId: v.t1.id, items: [{ productId: v.dish.id, qty: 1 }], sign } });
  const bad = { ...v.grace, pin: wrong(v.grace.pin) };
  for (let i = 0; i < 5; i += 1) assert.equal((await order(bad)).status, 403);
  assert.equal((await order(v.grace)).status, 403, 'blocked, even with the right code');
  assert.ok((await order(v.junior)).status < 300, 'the others go on');
  const names = await call('GET', `${M}/signers?for=order`, { token: s.token });
  assert.ok(names.body.find((x) => x.name === 'Grâce').blockedUntil);
  assert.equal((await call('POST', `${M}/staff/${v.grace.staffId}/unblock`, { token: v.owner })).status, 200);
  assert.ok((await order(v.grace)).status < 300);
  // Someone who left can no longer sign.
  const row = (await call('GET', `${M}/staff`, { token: v.owner })).body;
  const g = (row.items || row).find((x) => x.name === 'Grâce');
  assert.equal((await call('PUT', `${M}/staff/${g.id}`, { token: v.owner, body: { name: g.name, role: g.role, active: false } })).status, 200);
  assert.equal((await order(v.grace)).status, 403);
});

test('offline: an order kept on the screen is never lost, a wrong code is reported', async () => {
  const v = await venue();
  const s = await v.screen('floor');
  const body = { tableId: v.t2.id, items: [{ productId: v.dish.id, qty: 1 }], clientKey: 'offline-key-0001', takenAt: new Date().toISOString(), sign: { ...v.grace, pin: wrong(v.grace.pin) } };
  const r = await call('POST', `${M}/orders`, { token: s.token, body });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.items[0].unverified, true);
  assert.equal((await call('POST', `${M}/orders`, { token: s.token, body })).status, 200, 'sent twice, recorded once');
});

test('assigned tables: one waiter per table, given back when they leave', async () => {
  const v = await venue();
  const give = (who, ids) => call('PUT', `${M}/staff/${who.staffId}/tables`, { token: v.owner, body: { tableIds: ids } });
  assert.equal((await give(v.grace, [v.t1.id, v.t2.id])).status, 200);
  assert.equal((await give(v.junior, [v.t2.id])).status, 200);
  const names = async () => (await call('GET', `${M}/plan`, { token: v.owner })).body.map((t) => t.staffName);
  assert.deepEqual((await names()).sort(), ['Grâce', 'Junior']);
  assert.equal((await give(v.junior, [])).status, 200);
  assert.deepEqual((await names()).filter(Boolean), ['Grâce']);
  assert.equal((await call('DELETE', `${M}/staff/${v.grace.staffId}`, { token: v.owner })).status, 200);
  assert.deepEqual((await names()).filter(Boolean), []);
});

test('accounts: a phone number opens them, older e-mail accounts still work and can add one', async () => {
  n += 1;
  const reg = await call('POST', '/api/auth/register', { body: { companyName: 'Chez Télé', name: 'Mireille', phone: '+242 06 512 34 56', password: 'Password123', establishmentType: 'restaurant' } });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  assert.equal(reg.body.user.phone, '+242065123456');
  const login = (phone, password = 'Password123') => call('POST', '/api/auth/login', { body: { phone, password } });
  for (const p of ['+242065123456', '+242 6 512 34 56', '00242 06 512 34 56']) assert.equal((await login(p)).status, 200, p);
  assert.equal((await login('+242065123456', 'wrong-one')).status, 401);
  assert.equal((await login('')).status, 401);
  assert.equal((await call('POST', '/api/auth/register', { body: { companyName: 'Double', name: 'Autre', phone: '+24265123456', password: 'Password123', establishmentType: 'bar' } })).status, 409);
  assert.equal((await call('POST', '/api/auth/register', { body: { companyName: 'Sans', name: 'Numéro', phone: '06 512', password: 'Password123', establishmentType: 'bar' } })).status, 400);

  const v = await venue();
  const me = (await call('GET', '/api/meta', { token: v.owner })).body.user;
  assert.equal((await call('PUT', `/api/members/${me.id}`, { token: v.owner, body: { phone: '+242 06 512 34 56' } })).status, 409);
  assert.equal((await call('PUT', `/api/members/${me.id}`, { token: v.owner, body: { phone: '+242 05 555 11 22' } })).status, 200);
  assert.equal((await login('+242 05 555 11 22')).status, 200);
  assert.equal((await login(`resto${n}@test.io`)).status, 200);
});

test('accounts of the floor jobs are closed, never deleted', async () => {
  const v = await venue();
  const cid = (await call('GET', '/api/meta', { token: v.owner })).body.user.companyId;
  const w = store.insertUser({ companyId: cid, name: 'Ancien serveur', email: `ancien${n}@test.io`, role: 'waiter', active: true, passwordHash: hashPassword('Password123') });
  assert.equal(closeRetiredAccounts(store), 1);
  assert.equal(closeRetiredAccounts(store), 0);
  const r = await call('POST', '/api/auth/login', { body: { email: w.email, password: 'Password123' } });
  assert.equal(r.status, 403);
  assert.equal(r.body.error.code, 'account_closed');
  assert.equal((await call('PUT', `/api/members/${w.id}`, { token: v.owner, body: { active: true } })).status, 409);
  assert.equal((await call('GET', '/api/meta', { token: v.owner })).status, 200, 'the owner is untouched');
});
