// The accountant's space, in every kind of venue: a closed account, right figures, expenses, Excel.
// Then one evening of service from end to end (PIN, tables, tickets, discounts, till) in each of them.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { inflateRawSync } from 'node:zlib';
import { Store } from '../src/db.js';
import { createApp } from '../src/app.js';
import { nightOf } from '../src/venue.js';
import { initialsOf } from '../src/invoice-number.js';

let server;
let base;
let store;
let n = 0;
const TYPES = { restaurant: 'restaurant', bar: 'bar', lounge: 'bar', nightclub: 'bar' };
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const raw = (method, path, token, body) => fetch(base + path, {
  method, headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.7.0.${n}`, ...(token ? { authorization: `Bearer ${token}` } : {}) },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const call = async (...a) => { const r = await raw(...a); const x = await r.text(); return { status: r.status, body: x ? JSON.parse(x) : null }; };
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
  const mail = `compta${n}@test.io`;
  const owner = (await ok('POST', '/api/auth/register', null, { companyName: `Compta ${n}`, name: 'Patron', email: mail, password: 'Password123', establishmentType: type })).token;
  const M = `/api/m/${TYPES[type]}`;
  const add = (coll, body) => ok('POST', `${M}/${coll}`, owner, body);
  const person = async (name, role) => { const s = await add('staff', { name, role }); return { staffId: s.id, pin: (await ok('POST', `${M}/staff/${s.id}/pin`, owner)).pin }; };
  const cat = await add('categories', { name: 'Carte' });
  const v = { owner, M, cid: store.listCompanies().find((c) => c.name === `Compta ${n}`).id };
  v.dish = await add('products', { name: 'Brochettes', categoryId: cat.id, price: 5000, kind: 'food', available: true });
  v.drink = await add('products', { name: 'Ngok', categoryId: cat.id, price: 1000, kind: 'beer', available: true });
  v.t1 = await add('tables', { name: 'T1', seats: 4 });
  v.awa = await person('Awa', 'manager'); v.grace = await person('Grâce', 'server'); v.leo = await person('Léo', 'barman');
  await ok('PUT', `${M}/staff/${v.grace.staffId}/tables`, owner, { tableIds: [v.t1.id] });
  v.login = async (who = { email: mail, password: 'Password123' }) => (await ok('POST', '/api/auth/login', null, who)).token;
  v.screen = async (mode) => (await ok('POST', '/api/screens', await v.login(), { mode, sign: v.awa })).token;
  const phone = `+24206${String(4440000 + n)}`;
  await ok('POST', '/api/members', owner, { name: 'Mme Ondongo', phone, password: 'Provisoire1', role: 'accountant' });
  v.accountant = await v.login({ phone, password: 'Provisoire1' });
  const mgr = `+24206${String(5550000 + n)}`;
  await ok('POST', '/api/members', owner, { name: 'Gérant', phone: mgr, password: 'Provisoire1', role: 'manager' });
  v.manager = await v.login({ phone: mgr, password: 'Provisoire1' });
  return v;
}

/** Texts and numbers of each sheet of an Excel file, read back from the zip. */
function sheetsOf(buf) {
  const files = {};
  let at = buf.readUInt32LE(buf.length - 6);
  for (let k = buf.readUInt16LE(buf.length - 12); k > 0; k--) {
    const [size, len, extra, note, from] = [buf.readUInt32LE(at + 20), buf.readUInt16LE(at + 28), buf.readUInt16LE(at + 30), buf.readUInt16LE(at + 32), buf.readUInt32LE(at + 42)];
    const data = from + 30 + buf.readUInt16LE(from + 26) + buf.readUInt16LE(from + 28);
    files[buf.toString('utf8', at + 46, at + 46 + len)] = inflateRawSync(buf.subarray(data, data + size)).toString('utf8');
    at += 46 + len + extra + note;
  }
  const names = [...files['xl/workbook.xml'].matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]);
  return Object.fromEntries(names.map((name, i) => [name, [...files[`xl/worksheets/sheet${i + 1}.xml`].matchAll(/<row [^>]*>(.*?)<\/row>/g)].map((r) => [...r[1].matchAll(/<(?:v|t[^>]*)>([^<]*)</g)].map((c) => c[1]))]));
}

for (const type of Object.keys(TYPES)) {
  test(`${type}: a whole service, then the accounts`, async () => {
    const v = await venue(type);
    const { M } = v;
    const floor = await v.screen('floor');
    const bar = await v.screen('bar');
    const hasKitchen = type === 'restaurant' || type === 'lounge';

    // The waiter sends with their code only, on their table; dishes and drinks go where they are made.
    const items = [{ productId: v.dish.id, qty: 2 }, { productId: v.drink.id, qty: 3 }];
    assert.notEqual((await call('POST', `${M}/orders`, floor, { tableId: v.t1.id, items })).status, 201, 'no code, no order');
    assert.equal((await call('POST', `${M}/orders`, floor, { type: 'takeaway', items, sign: v.grace })).body.error.code, 'table_required');
    const o = await ok('POST', `${M}/orders`, floor, { tableId: v.t1.id, items, sign: v.grace });
    assert.equal(o.staffName, 'Grâce');
    assert.deepEqual(o.items.map((i) => i.station), [hasKitchen ? 'kitchen' : 'bar', 'bar']);
    if (hasKitchen) await v.screen('kitchen');

    // A discount, an item offered and one removed: only with the manager's code, and all written down.
    const drink = o.items[1];
    assert.ok((await call('POST', `${M}/orders/${o.id}/discount`, floor, { kind: 'offer', itemId: drink.id, qty: 1, reason: 'other', note: 'Retard', sign: v.grace })).status >= 400);
    await ok('POST', `${M}/orders/${o.id}/discount`, floor, { kind: 'offer', itemId: drink.id, qty: 1, reason: 'other', note: 'Retard', sign: v.awa });
    const due = (await ok('GET', `${M}/orders/${o.id}`, v.owner)).total;
    assert.equal(due, 12000);
    assert.ok((await call('POST', `${M}/orders/${o.id}/pay`, floor, { payments: [{ method: 'cash', amount: due }], sign: v.grace })).status >= 400, 'the waiter does not collect');
    await ok('POST', `${M}/orders/${o.id}/pay`, bar, { sign: v.leo, payments: [{ method: 'cash', amount: 7000 }, { method: 'mobile', provider: 'mtn', amount: 5000, reference: 'MP1' }] });
    const day = nightOf();
    const closing = await ok('GET', `${M}/closing?date=${day}`, v.owner);
    assert.deepEqual([closing.till[0].name, closing.till[0].expected, closing.sales.people.find((p) => p.name === 'Grâce').sold], ['Léo', 7000, 12000]);
    await ok('PUT', `${M}/closing/count`, v.manager, { date: day, personId: v.leo.staffId, counted: 6500 });

    // The accountant: these figures, nothing of the service, nothing to change.
    const A = v.accountant;
    const q = `from=${day}&to=${day}`;
    assert.equal((await ok('GET', `${M}/accounting/sales?${q}`, A)).totals.total, 12000);
    const pay = await ok('GET', `${M}/accounting/payments?${q}`, A);
    assert.deepEqual(pay.totals.map((x) => [x.provider || x.method, x.total]), [['cash', 7000], ['mtn', 5000]]);
    const [close] = await ok('GET', `${M}/accounting/closings?${q}`, A);
    assert.deepEqual([close.total, close.cash, close.gap, close.waiting], [12000, 7000, -500, false]);
    const [inv] = (await ok('GET', `${M}/accounting/invoices?${q}`, A)).rows;
    assert.equal((await ok('GET', `${M}/invoices/${inv.id}`, A)).total, 12000);
    const closed = [];
    for (const path of ['signers', 'summary', 'service', 'plan', 'orders', `orders/${o.id}`, 'sensitive', 'qr-codes', 'kitchen', 'closing', 'reviews', 'margins', 'deliveries', 'riders', 'campaigns', 'forecast', 'monthly-review', 'reports', 'products', 'categories', 'tables', 'stock', 'staff', 'customers']) {
      const { status } = await call('GET', `${M}/${path}`, A);
      if (status !== 403) closed.push(`${path} ${status}`);
    }
    assert.deepEqual(closed, [], 'closed to the accountant');
    assert.deepEqual(Object.keys(await ok('GET', `${M}/alerts`, A)), ['at'], 'no alert of the service');
    for (const [m, path, body] of [['POST', `${M}/orders`, { tableId: v.t1.id, items }], ['POST', `${M}/orders/${o.id}/cancel`, {}], ['PUT', `${M}/closing/count`, { date: day, personId: v.leo.staffId, counted: 7000 }],
      ['POST', `${M}/products`, { name: 'X', price: 1 }], ['PUT', '/api/company', { name: 'Autre' }], ['GET', '/api/members'], ['POST', '/api/members', { name: 'Z', phone: '+242069999999', password: 'Password123', role: 'manager' }]]) {
      assert.equal((await call(m, path, A, body)).status, 403, `accountant ${m} ${path}`);
    }
    // The manager runs the room, not the accounts; the shared screens even less.
    for (const token of [v.manager, floor, bar]) assert.equal((await call('GET', `${M}/accounting/expenses`, token)).status, 403);
    assert.equal((await call('POST', '/api/members', v.manager, { name: 'Ami', phone: '+242068888888', password: 'Password123', role: 'accountant' })).body.error.details?.fields?.role, 'option');

    const rows = sheetsOf(Buffer.from(await (await raw('GET', `${M}/accounting/export?${q}`, A)).arrayBuffer()));
    assert.deepEqual(rows['Ventes par jour'].at(-1), ['Total', '1', '12000', '0', '12000', '1000']);
    assert.equal(rows.Encaissements.length, 4);
    assert.deepEqual(rows['Clôtures'][1].slice(1), ['Léo', '7000', '6500', '-500', '0', 'Gérant']);
    assert.ok(rows['Remises et annulations'][1].includes('Offert') && rows['Remises et annulations'][1].includes('Retard'));
  });
}

test('expenses: paid or owed, paid in several times, receipt kept apart, deleted ones out of the totals', async () => {
  const v = await venue('restaurant');
  const E = `${v.M}/accounting/expenses`;
  const A = v.accountant;
  const day = nightOf();
  const add = (body) => call('POST', E, A, { date: day, kind: 'goods', amount: 40000, ...body });
  for (const [body, field] of [[{ amount: 0 }, 'amount'], [{ amount: 'abc' }, 'amount'], [{ date: '2026-02-31' }, 'date'], [{ kind: 'constructor' }, 'kind'], [{ tax: 50000 }, 'tax'], [{ payment: { method: 'gold' } }, 'method'], [{ proof: { name: 'x.html', data: 'data:text/html;base64,PGI+' } }, 'proof']]) {
    const r = await add(body);
    assert.deepEqual([r.status, Object.keys(r.body.error.details.fields)], [400, [field]]);
  }
  const twice = { supplier: 'Brasserie', label: '=1+1', clientKey: 'k'.repeat(20), payment: { method: 'mobile' }, proof: { name: 'recu.png', data: PIXEL } };
  const a = (await add(twice)).body;
  assert.equal((await add(twice)).body.id, a.id, 'sent twice, written once');
  assert.deepEqual([a.paid, a.left], [40000, 0]);
  const rent = (await add({ kind: 'rent', amount: 100000, dueDate: day })).body;
  assert.equal((await call('POST', `${E}/${rent.id}/pay`, A, { amount: 100001, method: 'cash' })).status, 400);
  assert.equal((await ok('POST', `${E}/${rent.id}/pay`, A, { amount: 60000, method: 'transfer' })).left, 40000);
  assert.equal((await call('PUT', `${E}/${rent.id}`, A, { kind: 'rent', amount: 50000, date: day })).status, 409);
  let list = await ok('GET', `${E}?from=${day}&to=${day}`, A);
  assert.deepEqual([list.total, list.paidOut, list.dueTotal, list.rows.length, list.suppliers], [140000, 100000, 40000, 2, ['Brasserie']]);
  assert.ok(!JSON.stringify(list).includes('base64'), 'the lists stay light');
  assert.equal((await ok('GET', `${E}/${a.id}/proof`, v.owner)).data, PIXEL);
  assert.equal((await call('GET', `${E}/${a.id}/proof`, v.manager)).status, 403);
  const other = await venue('bar');
  assert.equal((await call('GET', `/api/m/bar/accounting/expenses/${a.id}/proof`, other.owner)).status, 404);
  await ok('PUT', `${E}/${a.id}`, A, { kind: 'goods', amount: 40000, date: day, proof: null });
  assert.equal((await call('GET', `${E}/${a.id}/proof`, A)).status, 404);
  const file = sheetsOf(Buffer.from(await (await raw('GET', `${v.M}/accounting/export?from=${day}&to=${day}`, A)).arrayBuffer()));
  assert.equal(file['Dettes fournisseurs'].at(-1).at(-1), '40000');
  await ok('DELETE', `${E}/${rent.id}`, A);
  list = await ok('GET', `${E}?from=${day}&to=${day}`, A);
  assert.deepEqual([list.total, list.dueTotal], [40000, 0]);
  // The offer: Premium. Without it the figures stay closed, on the server too.
  const c = store.getCompany(v.cid);
  store.saveCompany({ ...c, plan: 'pro', subscription: { status: 'active', plan: 'pro', paidUntil: '2099-01-01' } });
  assert.equal((await call('GET', E, v.owner)).status, 402);
});

test('a night is not cut in two: what is paid at 3 a.m. belongs to the evening before', async () => {
  const v = await venue('nightclub');
  const o = await ok('POST', `${v.M}/orders`, v.owner, { tableId: v.t1.id, items: [{ productId: v.drink.id, qty: 2 }] });
  await ok('POST', `${v.M}/orders/${o.id}/pay`, v.owner, { payments: [{ method: 'cash', amount: 2000 }] });
  const late = '2026-12-13T02:00:00.000Z'; // 3 a.m. in Brazzaville
  const saved = store.find('bar_orders', v.cid, o.id);
  saved.paid[0].at = late; saved.closedAt = late;
  store.save('bar_orders', saved);
  const night = async (d) => [(await ok('GET', `${v.M}/closing?date=${d}`, v.owner)).total, (await ok('GET', `${v.M}/reports?from=${d}&to=${d}`, v.owner)).revenue, (await ok('GET', `${v.M}/accounting/closings?from=${d}&to=${d}`, v.accountant)).length];
  assert.deepEqual(await night('2026-12-12'), [2000, 2000, 1]);
  assert.deepEqual(await night('2026-12-13'), [0, 0, 0]);
});

test('salaries: set by the owner alone, paid by the accountant, hidden from the manager', async () => {
  const v = await venue('lounge');
  const W = `${v.M}/accounting/salaries`;
  const A = v.accountant;
  const id = v.grace.staffId;
  const line = (r, pid = id) => { const p = r.rows.find((x) => x.id === pid); return [p.salary, p.paid, p.left, p.bonus]; };
  assert.equal((await call('GET', W, v.manager)).status, 403);
  assert.equal((await call('PUT', `${W}/${id}`, A, { amount: 90000, month: '2026-11' })).status, 403, 'the accountant does not set a salary');
  assert.equal((await call('POST', `${W}/${id}/pay`, A, { method: 'cash', month: '2026-11' })).body.error.code, 'no_salary');
  await ok('PUT', `${W}/${id}`, v.owner, { amount: 90000, month: '2026-10' });
  await ok('PUT', `${W}/${id}`, v.owner, { amount: 100000, month: '2026-12' });
  assert.deepEqual(line(await ok('GET', `${W}?month=2026-11`, A)), [90000, 0, 90000, 0], 'a raise does not change the months before');
  const pay = (body) => call('POST', `${W}/${id}/pay`, A, { method: 'mobile', month: '2026-12', date: '2026-12-20', ...body });
  const key = 's'.repeat(20);
  await pay({ amount: 30000, clientKey: key });
  assert.deepEqual(line((await pay({ amount: 30000, clientKey: key })).body), [100000, 30000, 70000, 0], 'sent twice, paid once');
  assert.equal((await pay({ amount: 70001 })).status, 400);
  assert.equal((await pay({ bonus: true })).status, 400);
  await pay({ amount: 15000, bonus: true });
  assert.deepEqual(line((await pay({})).body), [100000, 100000, 0, 15000]);
  assert.equal((await pay({})).body.error.code, 'already_paid');
  const spent = await ok('GET', `${v.M}/accounting/expenses?from=2026-12-01&to=2026-12-31`, A);
  assert.deepEqual([spent.total, spent.paidOut, spent.kinds.length, spent.dueTotal], [115000, 115000, 1, 0], 'counted once among the expenses');
  // A payment written by mistake, removed from the expenses: due again.
  await ok('DELETE', `${v.M}/accounting/expenses/${spent.rows.find((e) => e.amount === 70000).id}`, A);
  assert.deepEqual(line(await ok('GET', `${W}?month=2026-12`, A)), [100000, 30000, 70000, 15000]);
  // Nothing of it reaches the manager through the team list; someone who left keeps their payments.
  assert.ok(!JSON.stringify(await ok('GET', `${v.M}/staff`, v.manager)).includes('100000'));
  await ok('DELETE', `${v.M}/staff/${id}`, v.owner);
  const dec = await ok('GET', `${W}?month=2026-12`, A);
  assert.equal(dec.rows.find((x) => x.id === id).name, 'Grâce');
  assert.ok(!(await ok('GET', `${W}?month=2026-11`, A)).rows.some((x) => x.id === id));
  const file = sheetsOf(Buffer.from(await (await raw('GET', `${v.M}/accounting/export?from=2026-12-01&to=2026-12-31`, A)).arrayBuffer()));
  assert.ok(file.Salaires[1].includes('Grâce') && file.Salaires[1].includes('30000'));
});

test('invoice numbers carry the letters of the venue, not of the module', async () => {
  const names = { Caribou: 'CRB', 'Le Mbongui': 'MBN', 'Le Lounge 242': 'LNG', 'VIP Club Brazza': 'VCB', "L'Été": 'ETE', VIP: 'VIP', 'Caribou Bar': 'CRB', 'La Terrasse du Fleuve': 'TRF', 242: '', 'ресторан': '' };
  for (const [name, letters] of Object.entries(names)) assert.equal(initialsOf(name), letters, name);
  const v = await venue('lounge');
  const sell = async () => { const o = await ok('POST', `${v.M}/orders`, v.owner, { tableId: v.t1.id, items: [{ productId: v.drink.id, qty: 1 }] }); return (await ok('POST', `${v.M}/orders/${o.id}/pay`, v.owner, { payments: [{ method: 'cash', amount: 1000 }] })).invoice.number.replace(/-\d{4}-/, ' '); };
  const set = (body) => call('PUT', '/api/company', v.owner, body);
  // Before the first invoice the letters follow the name, even when the page sends them back as shown.
  assert.equal((await set({ name: 'Caribou', invoicePrefix: (await ok('GET', '/api/company', v.owner)).invoicePrefix })).body.invoicePrefix, 'CRB');
  assert.equal(await sell(), 'CRB 000001');
  assert.equal((await set({ name: 'Autre Nom' })).body.invoicePrefix, 'CRB', 'invoices are out: the letters stay');
  assert.equal((await set({ invoicePrefix: 'k-b' })).status, 400);
  assert.equal((await set({ invoicePrefix: 'krb' })).body.invoicePrefix, 'KRB');
  assert.equal(await sell(), 'KRB 000002', 'the count goes on');
});

test('the owner may pay themselves a salary, or not: nothing shows until they choose to', async () => {
  const v = await venue('bar');
  const W = `${v.M}/accounting/salaries`;
  const of = async (token, month = '2026-12') => { const r = await ok('GET', `${W}?month=${month}`, token); return [r.rows.find((p) => p.owner)?.salary ?? null, r.me?.name ?? null]; };
  assert.deepEqual(await of(v.owner), [null, 'Patron']);
  assert.deepEqual(await of(v.accountant), [null, null], 'the accountant is not told');
  const { me } = await ok('GET', W, v.owner);
  assert.equal((await call('PUT', `${W}/${me.id}`, v.accountant, { amount: 1, month: '2026-11' })).status, 403);
  await ok('PUT', `${W}/${me.id}`, v.owner, { amount: 300000, month: '2026-11' });
  assert.deepEqual(await of(v.accountant), [300000, null]);
  assert.equal((await ok('POST', `${W}/${me.id}/pay`, v.accountant, { method: 'transfer', month: '2026-11' })).totals.left, 0);
  await ok('PUT', `${W}/${me.id}`, v.owner, { amount: 0, month: '2026-12' });
  assert.deepEqual([await of(v.owner), await of(v.owner, '2026-11')], [[null, 'Patron'], [300000, 'Patron']], 'stopped from December, November kept');
  // Also on the team list, for their manager code: one person, still optional.
  await ok('POST', `${v.M}/staff`, v.owner, { name: 'patron', role: 'manager' });
  const r = await ok('GET', `${W}?month=2026-12`, v.owner);
  assert.ok(r.me && !r.rows.some((p) => p.name.toLowerCase() === 'patron'));
  assert.deepEqual(await of(v.owner, '2026-11'), [300000, 'Patron'], 'same person, same history');
});
