// Actions signed by a manager: cancellations, discounts, offered items, handing over (src/discounts.js).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Store } from '../src/db.js';
import { createApp } from '../src/app.js';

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
  let stock;
  const cat = await add('categories', { name: 'Carte' });
  const dish = await add('products', { name: 'Poulet', categoryId: cat.id, price: 5000, kind: 'food', available: true });
  const drink = await add('products', { name: 'Jus', categoryId: cat.id, price: 1000, kind: 'drink', available: true });
  const beer = await add('products', { name: 'Bière', categoryId: cat.id, price: 1500, kind: 'beer', available: true, stockItemId: (stock = await add('stock', { name: 'Bière', qty: 20, unit: 'bottle' })).id, qtyPerUnit: 1 });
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
  return { owner, add, beer, stock, person, screen, signIn, dish, drink, t1, t2,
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


/** A waiters' screen with an order of Grâce at T1: 2 × Poulet, 2 × Bière (13 000). */
async function table() {
  const v = await venue();
  const s = await v.screen('floor');
  const o = await call('POST', `${M}/orders`, { token: s.token, body: { tableId: v.t1.id, items: [{ productId: v.dish.id, qty: 2 }, { productId: v.beer.id, qty: 2 }], sign: v.grace } });
  assert.equal(o.status, 201, JSON.stringify(o.body));
  const at = `${M}/orders/${o.body.id}`;
  const act = (path, body, sign = v.awa) => call('POST', `${at}/${path}`, { token: s.token, body: { reason: 'gesture', ...body, sign } });
  return { v, s, at, act, dish: o.body.items[0].id, beer: o.body.items[1].id, show: async () => (await call('GET', at, { token: v.owner })).body };
}

test('discounts: a manager’s code and a reason, on an item or the whole order, whole francs', async () => {
  const { v, act, dish, beer, show } = await table();
  assert.equal((await act('discount', { kind: 'percent', value: 10 }, v.grace)).status, 403, 'not the waiter');
  assert.equal((await act('discount', { kind: 'percent', value: 10, reason: '' })).body.error.code, 'reason_required');
  assert.equal((await act('discount', { kind: 'percent', value: 10, reason: 'other', note: '' })).body.error.code, 'reason_required');
  for (const bad of [{ kind: 'percent', value: 101 }, { kind: 'percent', value: 0 }, { kind: 'amount', value: -5 }, { kind: 'offer' }, { kind: 'offer', itemId: beer, qty: 3 }, { kind: 'x', value: 5 }]) {
    assert.equal((await act('discount', bad)).body.error.code, 'invalid_discount', JSON.stringify(bad));
  }
  assert.equal((await show()).total, 13000, 'nothing changed so far');
  // One beer of the two is offered, then 15 % on what is left (11 500 → 1 725).
  let o = (await act('discount', { itemId: beer, kind: 'offer', qty: 1 })).body;
  assert.equal(o.total, 11500);
  o = (await act('discount', { kind: 'percent', value: 15 })).body;
  assert.equal(o.discount.amount, 1725);
  assert.equal(o.total, 9775);
  assert.equal(o.discountTotal, 3225);
  assert.equal(o.items.reduce((s, i) => s + i.net, 0), 9775, 'the lines add up to the total');
  assert.equal(o.discount.by, 'Awa');
  // Replacing it, then taking everything off.
  assert.equal((await act('discount', { kind: 'amount', value: 50000 })).body.total, 0, 'never below zero');
  await act('discount', { kind: 'none', reason: '' });
  o = (await act('discount', { itemId: beer, kind: 'none', reason: '' })).body;
  assert.equal(o.total, 13000);
  assert.equal(o.discountTotal, undefined);
  assert.equal((await act('discount', { itemId: dish, kind: 'amount', value: 1000 })).body.total, 12000);
  // More dishes on the ticket: the percentage follows, the amount stays.
  await act('discount', { kind: 'percent', value: 10 });
  o = (await call('POST', `${M}/orders`, { token: v.owner, body: { tableId: v.t1.id, items: [{ productId: v.drink.id, qty: 1 }] } })).body;
  assert.equal(o.total, 11700);
});

test('an offered item costs nothing but leaves the stock, and shows on the invoice and in the reports', async () => {
  const { v, act, beer, at } = await table();
  await act('discount', { itemId: beer, kind: 'offer' });
  const stock = (await call('GET', `${M}/stock`, { token: v.owner })).body;
  assert.equal((stock.items || stock).find((x) => x.id === v.stock.id).qty, 18);
  await act('discount', { kind: 'percent', value: 10 });
  const bar = await v.screen('bar');
  const paid = await call('POST', `${at}/pay`, { token: bar.token, body: { payments: [{ method: 'cash', amount: 9000 }], sign: v.paul } });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  const inv = paid.body.invoice;
  assert.equal(inv.total, 9000);
  assert.deepEqual(inv.discount, { kind: 'percent', value: 10, amount: 1000 });
  assert.deepEqual([inv.lines[1].total, inv.lines[1].off, inv.lines[1].discount], [3000, 3000, { kind: 'offer', qty: 2 }]);
  const r = (await call('GET', `${M}/reports`, { token: v.owner })).body;
  assert.equal(r.revenue, 9000);
  assert.deepEqual(r.discounts, { orders: 1, total: 4000, offered: 3000 });
  assert.equal(r.products.reduce((s, p) => s + p.revenue, 0), 9000, 'sales per dish match the takings');
  assert.equal((await act('discount', { kind: 'percent', value: 5 })).status, 409, 'closed');
});

test('everything offered: the ticket is closed without a payment', async () => {
  const { v, act, at } = await table();
  const bar = await v.screen('bar');
  const close = () => call('POST', `${at}/pay`, { token: bar.token, body: { payments: [], sign: v.paul } });
  assert.equal((await close()).status, 400, 'not while something is due');
  await act('discount', { kind: 'percent', value: 100, reason: 'house_guest' });
  const done = await close();
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.order.status, 'paid');
  assert.equal(done.body.invoice.total, 0);
});

test('never below what the guest already paid; the till cashes the new total', async () => {
  const { v, act, at, show } = await table();
  await call('POST', `${at}/pay`, { token: v.owner, body: { payments: [{ method: 'cash', amount: 12000 }] } });
  assert.equal((await act('discount', { kind: 'amount', value: 5000 })).body.error.code, 'already_paid');
  assert.equal((await show()).total, 13000);
  assert.equal((await act('discount', { kind: 'amount', value: 1000 })).status, 200);
  assert.equal((await call('POST', `${at}/pay`, { token: v.owner, body: { payments: [] } })).body.order.status, 'paid', 'the deposit covers it');
});

test('cancelling and handing over from the waiters’ screen; the history keeps who, what, why and how much', async () => {
  const { v, s, act, at, dish } = await table();
  assert.equal((await act('staff', { staffId: v.junior.staffId, reason: 'end_of_shift' }, v.grace)).status, 403);
  const given = await act('staff', { staffId: v.junior.staffId, reason: 'end_of_shift' });
  assert.equal(given.body.staffName, 'Junior');
  const plan = (await call('GET', `${M}/plan`, { token: s.token })).body;
  assert.equal(plan.find((x) => x.id === v.t1.id).staffName, 'Junior');
  assert.equal((await call('PATCH', `${at}/items/${dish}`, { token: s.token, body: { status: 'cancelled', sign: v.awa } })).body.error.code, 'reason_required');
  assert.equal((await call('PATCH', `${at}/items/${dish}`, { token: s.token, body: { status: 'cancelled', reason: 'unavailable', sign: v.awa } })).status, 200);
  assert.equal((await act('cancel', { reason: 'other', note: 'Coupure de courant' }, v.junior)).status, 403);
  assert.equal((await act('cancel', { reason: 'other', note: 'Coupure de courant' })).body.status, 'cancelled');
  const kitchen = await v.screen('kitchen');
  assert.equal((await call('POST', `${at}/cancel`, { token: kitchen.token, body: { reason: 'mistake', sign: v.awa } })).status, 403);
  assert.equal((await call('GET', `${M}/sensitive`, { token: s.token })).status, 403, 'not for a shared screen');
  // Everyday actions push each other out after 500; these stay.
  const cid = (await call('GET', '/api/meta', { token: v.owner })).body.company.id;
  for (let i = 0; i < 520; i += 1) store.audit({ companyId: cid, action: 'x' });
  const log = (await call('GET', `${M}/sensitive`, { token: v.owner })).body;
  assert.deepEqual(log.map((a) => [a.action, a.by, a.server, a.reason, a.amount]), [
    ['order.cancelled', 'Awa', 'Junior', 'other', 3000],
    ['order.item_cancelled', 'Awa', 'Grâce', 'unavailable', 10000],
    ['order.handed_over', 'Awa', 'Grâce', 'end_of_shift', 13000],
  ]);
  assert.equal(log[0].note, 'Coupure de courant');
});

test('a QR guest sees the discount, not who gave it nor why', async () => {
  const v = await venue();
  const qr = (await call('GET', `${M}/qr-codes`, { token: v.owner })).body.find((x) => x.id === v.t1.id);
  const cid = (await call('GET', '/api/meta', { token: v.owner })).body.company.id;
  const { pass } = (await call('GET', `/api/public/restaurant/${cid}/visit?table=${encodeURIComponent(qr.key)}`)).body;
  const send = await call('POST', `/api/public/restaurant/${cid}/order`, { body: { tableId: qr.key, visit: pass, items: [{ productId: v.dish.id, qty: 1 }, { productId: v.drink.id, qty: 1 }], customer: { name: 'Léa', phone: '069001122', consent: true } } });
  assert.equal(send.status, 201, JSON.stringify(send.body));
  const o = `${M}/orders/${send.body.id}/discount`;
  const juice = (await call('GET', `${M}/orders/${send.body.id}`, { token: v.owner })).body.items[1].id;
  await call('POST', o, { token: v.owner, body: { itemId: juice, kind: 'offer', reason: 'wait' } });
  await call('POST', o, { token: v.owner, body: { kind: 'percent', value: 20, reason: 'other', note: 'Client fâché' } });
  const seen = await call('GET', `/api/public/restaurant/${cid}/track/${send.body.trackingKey}`);
  assert.equal(seen.body.total, 4000);
  assert.deepEqual(seen.body.discount, { kind: 'percent', value: 20, amount: 1000 });
  assert.deepEqual(seen.body.items[1].discount, { kind: 'offer', qty: 1 });
  assert.ok(!JSON.stringify(seen.body).includes('fâché') && !JSON.stringify(seen.body).includes('Patron'));
});

test('the remote supervision shows what a manager signed, with the amount', async () => {
  const { v, act, beer } = await table();
  await act('discount', { itemId: beer, kind: 'offer' });
  await act('staff', { staffId: v.junior.staffId, reason: 'mistake' });
  await act('cancel', { reason: 'guest_left' });
  const { moves } = (await call('GET', '/api/supervision', { token: v.owner })).body;
  assert.deepEqual(moves.slice(0, 3).map((m) => [m.kind, m.item, m.amount, m.by]), [
    ['cancelled', '', 10000, 'Awa'], ['handedOver', 'Grâce → Junior', null, 'Awa'], ['offered', '2 × Bière', 3000, 'Awa']]);
});
