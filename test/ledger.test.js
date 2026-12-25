// The books in the OHADA form (src/ledger.js): balanced entries, trial balance, closing of a month.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Store } from '../src/db.js';
import { createApp } from '../src/app.js';
import { nightOf } from '../src/venue.js';

let server; let base; let store; let n = 0;
const call = async (method, path, token, body) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.2.0.${n}`, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text };
};
const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]} ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
before(async () => {
  store = new Store(':memory:');
  server = http.createServer(createApp({ store, publicDir: new URL('../public', import.meta.url).pathname }));
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((r) => server.close(r)); store.close(); });

async function venue(type) {
  n += 1;
  const phone = `+24206777${String(1000 + n)}`;
  const o = (await ok('POST', '/api/auth/register', null, { companyName: `Livre ${n}`, name: 'Patron', phone, password: 'Password123', establishmentType: type })).token;
  const coll = type === 'restaurant' ? 'restaurant' : 'bar';
  const M = `/api/m/${coll}`;
  const cid = store.listCompanies().find((c) => c.name === `Livre ${n}`).id;
  const cat = await ok('POST', `${M}/categories`, o, { name: 'Carte' });
  const dish = await ok('POST', `${M}/products`, o, { name: 'Brochettes', categoryId: cat.id, price: 5000, kind: 'food', available: true });
  const drink = await ok('POST', `${M}/products`, o, { name: 'Ngok', categoryId: cat.id, price: 1000, kind: 'beer', available: true });
  const t1 = await ok('POST', `${M}/tables`, o, { name: 'T1', seats: 4 });
  return { o, M, cid, coll, dish, drink, t1, L: `${M}/accounting/ledger` };
}
const line = (r, acc) => { const x = r.balance.find((b) => b.acc === acc); return x ? [x.open, x.debit, x.credit, x.end] : null; };
function balanced(r) {
  for (const e of r.entries) assert.equal(e.lines.reduce((s, l) => s + l.debit, 0).toFixed(2), e.lines.reduce((s, l) => s + l.credit, 0).toFixed(2), JSON.stringify(e));
  for (const k of ['open', 'end']) assert.equal(Math.round(r.balance.reduce((s, x) => s + x[k], 0) * 100), 0, `balance: ${k}`);
}

for (const type of ['restaurant', 'bar', 'lounge', 'nightclub']) {
  test(`${type}: sales, payments, expenses and wages in the books, always balanced`, async () => {
    const v = await venue(type);
    const { o, M, L } = v;
    await ok('PUT', '/api/company', o, { taxRate: 18 });
    const day = nightOf();
    const q = `?from=${day}&to=${day}`;
    const order = await ok('POST', `${M}/orders`, o, { tableId: v.t1.id, items: [{ productId: v.dish.id, qty: 2 }, { productId: v.drink.id, qty: 3 }] });
    assert.equal(order.total, 15340);
    await ok('POST', `${M}/orders/${order.id}/pay`, o, { payments: [{ method: 'cash', amount: 10000 }, { method: 'mobile', provider: 'mtn', amount: 5340, reference: 'MP1' }] });
    await ok('POST', `${M}/accounting/expenses`, o, { date: day, kind: 'goods', supplier: 'Brasseries', amount: 5900, tax: 900, payment: { method: 'cash' } });
    await ok('POST', `${M}/accounting/expenses`, o, { date: day, kind: 'rent', supplier: 'M. Okemba', amount: 100000 });
    const staff = await ok('POST', `${M}/staff`, o, { name: 'Grâce', role: 'server' });
    await ok('PUT', `${M}/accounting/salaries/${staff.id}`, o, { amount: 90000, month: day.slice(0, 7) });
    await ok('POST', `${M}/accounting/salaries/${staff.id}/pay`, o, { method: 'mobile', month: day.slice(0, 7), amount: 30000 });
    const till = (await ok('GET', `${M}/closing?date=${day}`, o)).till[0];
    await ok('PUT', `${M}/closing/count`, o, { date: day, personId: till.id, counted: 9500 });

    const r = await ok('GET', L + q, o);
    balanced(r);
    assert.deepEqual(line(r, '701'), [0, 0, 3000, -3000]);
    assert.deepEqual(line(r, '702'), [0, 0, 10000, -10000]);
    assert.deepEqual(line(r, '4431'), [0, 0, 2340, -2340]);
    assert.deepEqual(line(r, '411'), [0, 15340, 15340, 0]);
    assert.deepEqual(line(r, '571'), [0, 10000, 6400, 3600]); // less the purchase and the 500 missing
    assert.deepEqual(line(r, '552'), [0, 5340, 30000, -24660]);
    assert.deepEqual([line(r, '601')[1], line(r, '4452')[1], line(r, '401')[3], line(r, '622')[1], line(r, '661')[1], line(r, '422')[3], line(r, '658')[1]], [5000, 900, -100000, 100000, 30000, 0, 500]);
    assert.equal(r.result.sales, 13000);
    assert.equal(r.result.net, 13000 - 5000 - 100000 - 30000 - 500);
    assert.deepEqual(r.entries.map((e) => e.n), [...Array(r.count)].map((_, i) => r.count - i), 'numbered without a gap');
    const cash = await ok('GET', `${L}/account/571${q}`, o);
    assert.deepEqual([cash.rows.at(-1).left, cash.count], [3600, 3]);
    assert.equal((await call('GET', `${L}/account/999${q}`, o)).status, 404);
    const file = await fetch(`${base}${L}/export${q}`, { headers: { authorization: `Bearer ${o}` } });
    assert.equal(Buffer.from(await file.arrayBuffer()).subarray(0, 2).toString(), 'PK');
  });
}

test('refunds: money given back, and the part kept', async () => {
  const v = await venue('restaurant');
  const { o, M, L } = v;
  const mk = await ok('POST', `${M}/staff`, o, { name: 'Awa', role: 'manager' });
  const pin = (await ok('POST', `${M}/staff/${mk.id}/pin`, o)).pin;
  const order = await ok('POST', `${M}/orders`, o, { tableId: v.t1.id, items: [{ productId: v.dish.id, qty: 2 }] });
  await ok('POST', `${M}/orders/${order.id}/pay`, o, { payments: [{ method: 'mobile', provider: 'airtel', amount: 6000, reference: 'A1' }] });
  await ok('POST', `${M}/orders/${order.id}/refund`, o, { amount: 4000, method: 'cash', reason: 'other', note: 'Rupture', sign: { staffId: mk.id, pin } });
  const r = await ok('GET', L, o);
  balanced(r);
  assert.deepEqual([line(r, '552')[3], line(r, '571')[3], line(r, '411')[3], line(r, '758')[3]], [6000, -4000, 0, -2000]);
});

test('accounts, entries typed by hand, and a closed month that no longer changes', async () => {
  const v = await venue('lounge');
  const { o, M, L } = v;
  const day = nightOf();
  const [y, m] = day.split('-').map(Number);
  const before = new Date(Date.UTC(y, m - 2, 10)).toISOString().slice(0, 10);
  const E = `${M}/accounting/expenses`;
  const bill = await ok('POST', E, o, { date: before, kind: 'equipment', supplier: 'Frigo', amount: 300000, payment: { method: 'transfer' } });
  const owed = await ok('POST', E, o, { date: before, kind: 'rent', supplier: 'M. Okemba', amount: 80000 });

  assert.equal((await call('PUT', `${L}/uses/equipment`, o, { acc: '701' })).status, 400, 'an expense does not go to a sales account');
  assert.equal((await call('PUT', `${L}/uses/equipment`, o, { acc: '2445' })).body.error.details.fields.name, 'required');
  await ok('PUT', `${L}/uses/equipment`, o, { acc: '2445', name: 'Matériel de froid' });
  const entry = (lines, extra) => call('POST', `${L}/entries`, o, { date: before, label: 'Apport du propriétaire', lines, ...extra });
  assert.equal((await entry([{ acc: '521', debit: 500000 }, { acc: '101', credit: 400000 }])).status, 400, 'not balanced');
  assert.equal((await entry([{ acc: '521', debit: 5, credit: 5 }, { acc: '101', credit: 0 }])).status, 400);
  assert.equal((await entry([{ acc: '521', debit: 5 }, { acc: '9', credit: 5 }])).status, 400);
  const twice = { clientKey: 'e'.repeat(20) };
  const made = (await entry([{ acc: '521', debit: 500000 }, { acc: '101', credit: 500000 }], twice)).body;
  assert.equal((await entry([{ acc: '521', debit: 500000 }, { acc: '101', credit: 500000 }], twice)).body.id, made.id);

  const last = `?from=${before.slice(0, 7)}-01&to=${day}`;
  let r = await ok('GET', L + last, o);
  balanced(r);
  assert.deepEqual([line(r, '2445')[3], line(r, '521')[3], line(r, '101')[3]], [300000, 200000, -500000]);
  assert.deepEqual(r.toClose, [before.slice(0, 7)]);
  assert.equal((await call('POST', `${L}/close`, o, { month: day.slice(0, 7) })).status, 400, 'the month under way stays open');
  await ok('POST', `${L}/close`, o, { month: before.slice(0, 7) });
  assert.equal((await call('POST', `${L}/close`, o, { month: before.slice(0, 7) })).status, 409);

  // Closed: no new entry, no change of a figure, even with other accounts; paying today is fine.
  assert.equal((await call('POST', E, o, { date: before, kind: 'goods', amount: 1000 })).body.error.code, 'month_closed');
  assert.equal((await call('PUT', `${E}/${bill.id}`, o, { date: before, kind: 'equipment', amount: 310000 })).status, 409);
  assert.equal((await call('PUT', `${E}/${bill.id}`, o, { date: before, kind: 'equipment', supplier: 'Frigo', label: 'Congélateur', amount: 300000 })).status, 200);
  assert.equal((await call('DELETE', `${E}/${bill.id}`, o)).status, 409);
  assert.equal((await call('DELETE', `${L}/entries/${made.id}`, o)).status, 409);
  assert.equal((await entry([{ acc: '521', debit: 5 }, { acc: '101', credit: 5 }])).status, 409);
  await ok('PUT', `${L}/uses/equipment`, o, { acc: '6056' });
  await ok('POST', `${E}/${owed.id}/pay`, o, { method: 'cash', date: day });
  r = await ok('GET', L + last, o);
  balanced(r);
  assert.deepEqual([line(r, '2445')[3], line(r, '401')[3], line(r, '571')[3], r.closedTo], [300000, 0, -80000, before.slice(0, 7)]);
  const now = await ok('GET', `${L}?from=${day}&to=${day}`, o);
  balanced(now);
  assert.deepEqual(line(now, '401'), [-80000, 80000, 0, 0], 'the period before is the opening balance');
  // The year before: its result is carried, sales and expenses start again from zero.
  const jan = `${y + 1}-01-01`;
  r = await ok('GET', `${L}?from=${jan}&to=${jan}`, o);
  balanced(r);
  assert.equal(r.balance.some((x) => /^[678]/.test(x.acc)), false);
  assert.equal(line(r, '130')[0], 80000);

  // The manager and the other offers see nothing of it.
  const mgr = `+24206888${String(1000 + n)}`;
  await ok('POST', '/api/members', o, { name: 'Gérant', phone: mgr, password: 'Provisoire1', role: 'manager' });
  const mt = (await ok('POST', '/api/auth/login', null, { phone: mgr, password: 'Provisoire1' })).token;
  for (const [mth, path] of [['GET', L], ['GET', `${L}/export`], ['POST', `${L}/close`], ['POST', `${L}/entries`], ['PUT', `${L}/uses/goods`]]) assert.equal((await call(mth, path, mt, mth === 'GET' ? undefined : {})).status, 403, path);
});
