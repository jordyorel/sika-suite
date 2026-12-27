// Hotels: a whole stay from the booking to the invoice, the rooms booked in the Sika app, and the
// rule that matters most: a room is never sold twice for the same night.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { approve, testStore } from './pg.js';
import { createApp } from '../src/app.js';
import { nightOf } from '../src/venue.js';

let server;
let base;
let store;
const call = async (method, path, { token, body, ip } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(ip ? { 'x-forwarded-for': ip } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const today = nightOf();
const day = (d) => new Date(Date.parse(`${today}T12:00:00Z`) + d * 864e5).toISOString().slice(0, 10);
const m = '/api/m/hotel';
let n = 0;
/** A hotel with two standard rooms (101, 102) and one suite (201). */
async function hotel({ taxRate = 0, momo = true } = {}) {
  n += 1;
  const reg = await call('POST', '/api/auth/register', { ip: `10.9.0.${n}`, body: { companyName: `Hôtel ${n}`, name: 'Patron', email: `hotel${n}@test.io`, password: 'Password123', establishmentType: 'hotel', currency: 'XAF' } });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  const token = reg.body.token;
  const cid = reg.body.company.id;
  approve(store, cid);
  if (taxRate) await call('PUT', '/api/company', { token, body: { taxRate } });
  if (momo) assert.equal((await call('PUT', '/api/company', { token, body: { mobileMoney: { mtn: { enabled: true, merchant: '000111', name: 'HOTEL TEST' } } } })).status, 200);
  const make = async (coll, body) => { const r = await call('POST', `${m}/${coll}`, { token, body }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body; };
  const standard = await make('roomtypes', { name: 'Standard', price: 30000, capacity: 2, onApp: true });
  const suite = await make('roomtypes', { name: 'Suite', price: 80000, capacity: 4, onApp: true });
  const r101 = await make('rooms', { name: '101', typeId: standard.id });
  const r102 = await make('rooms', { name: '102', typeId: standard.id });
  const r201 = await make('rooms', { name: '201', typeId: suite.id });
  const api = (method, path, body) => call(method, m + path, { token, body });
  const stay = (body) => api('POST', '/stays', { name: 'Awa Bemba', phone: '06 612 34 56', checkin: today, checkout: day(2), typeId: standard.id, adults: 2, ...body });
  return { token, cid, api, stay, make, standard, suite, r101, r102, r201, pub: `/api/public/hotel/${cid}` };
}
let k = 0;
const key = () => `guest-key-number-${String((k += 1)).padStart(6, '0')}`;
const ask = (h, body = {}, ip = `10.8.${n}.${(k += 1) % 250}`) => call('POST', `${h.pub}/book`, { ip, body: { clientKey: key(), customer: { name: 'Merveille', phone: `06 ${String(6000000 + k)}` }, checkin: day(5), checkout: day(7), typeId: h.standard.id, adults: 2, pay: 'mtn', ...body } });

before(async () => {
  store = testStore();
  server = http.createServer(createApp({ store, publicDir: new URL('../public', import.meta.url).pathname }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((r) => server.close(r)); store.close(); });

test('Hotel: a whole stay, from the booking to the invoice and the cleaning', async () => {
  const h = await hotel();
  const booked = await h.stay();
  assert.equal(booked.status, 201, JSON.stringify(booked.body));
  const s = booked.body;
  assert.deepEqual([s.status, s.nights, s.total, s.roomName], ['confirmed', 2, 60000, '101']);
  // A deposit, then the arrival with an identity document.
  assert.equal((await h.api('POST', `/stays/${s.id}/pay`, { payments: [{ method: 'mobile', provider: 'mtn', reference: 'MP123', amount: 20000 }] })).body.stay.due, 40000);
  assert.equal((await h.api('POST', `/stays/${s.id}/arrive`, {})).status, 400);
  const inside = await h.api('POST', `/stays/${s.id}/arrive`, { documentKind: 'passport', documentNumber: 'AB12345' });
  assert.equal(inside.body.status, 'in_house');
  // Extras: from the list, or typed in.
  const water = await h.make('products', { name: 'Eau minérale', price: 1000, kind: 'drink', available: true });
  await h.api('POST', `/stays/${s.id}/extras`, { productId: water.id, qty: 3 });
  const more = await h.api('POST', `/stays/${s.id}/extras`, { name: 'Blanchisserie', price: 5000 });
  assert.equal(more.body.total, 68000);
  const line = more.body.items.find((i) => i.name === 'Blanchisserie');
  assert.equal((await h.api('POST', `/stays/${s.id}/extras/${line.id}/cancel`, {})).body.total, 63000);
  // Leaving two nights early is billed one night; nothing leaves before the bill is settled.
  const short = await h.api('POST', `/stays/${s.id}/depart`, { bill: 'planned' });
  assert.deepEqual([short.status, short.body.error.details.due], [409, 43000]);
  const early = await h.api('POST', `/stays/${s.id}/depart`, {});
  assert.deepEqual([early.status, early.body.error.details.due], [409, 13000]);
  assert.equal((await h.api('GET', `/stays/${s.id}`)).body.total, 63000, 'a refused departure changes nothing');
  const paid = await h.api('POST', `/stays/${s.id}/pay`, { payments: [{ method: 'cash', amount: 50000 }] });
  assert.deepEqual([paid.body.change, paid.body.stay.due], [7000, 0]);
  const left = await h.api('POST', `/stays/${s.id}/depart`, { bill: 'planned' });
  assert.equal(left.status, 200, JSON.stringify(left.body));
  assert.deepEqual([left.body.stay.status, left.body.invoice.total, left.body.invoice.stay.nights], ['paid', 63000, 2]);
  assert.match(left.body.invoice.number, /-000001$/);
  // Pressed twice: the same invoice.
  assert.equal((await h.api('POST', `/stays/${s.id}/depart`, {})).body.invoice.id, left.body.invoice.id);
  const room = (list) => list.find((x) => x.name === '101').state;
  assert.equal(room((await h.api('GET', '/housekeeping')).body), 'dirty');
  await h.api('POST', `/rooms/${h.r101.id}/state`, { state: 'clean' });
  assert.equal(room((await h.api('GET', '/rooms')).body), 'clean');
  // The shared engine reads the stay like any sale: report, till, books.
  const report = (await h.api('GET', `/reports?from=${today}&to=${today}`)).body;
  assert.deepEqual([report.revenue, report.orders], [63000, 1]);
  const lines = (await h.api('GET', `/accounting/ledger?from=${today}&to=${today}`));
  assert.equal(lines.status, 200, JSON.stringify(lines.body));
  const sale = lines.body.entries.find((e) => e.book === 'VE');
  assert.deepEqual(sale.lines.map((l) => [l.acc, l.debit, l.credit]).sort(), [['411', 63000, 0], ['701', 0, 3000], ['706', 0, 60000]]);
  assert.equal(store.find('hotel_invoices', h.cid, left.body.invoice.id).payments.reduce((t, p) => t + p.amount, 0), 63000);
});

test('Hotel: the same night is never sold twice', async () => {
  const h = await hotel();
  const a = (await h.stay({ checkin: day(3), checkout: day(6) })).body;
  const b = (await h.stay({ checkin: day(4), checkout: day(5) })).body;
  assert.notEqual(a.roomId, b.roomId);
  assert.equal((await h.stay({ checkin: day(4), checkout: day(8) })).body.error.code, 'no_room');
  assert.equal((await h.stay({ roomId: a.roomId, checkin: day(5), checkout: day(8) })).body.error.code, 'room_taken');
  // Leaving in the morning, another arrives in the afternoon: no clash.
  assert.equal((await h.stay({ roomId: a.roomId, checkin: day(6), checkout: day(8) })).status, 201);
  // Dates or rooms changed by hand obey the same rule.
  assert.equal((await h.api('PUT', `/stays/${a.id}`, { checkout: day(7) })).body.error.code, 'room_taken');
  assert.equal((await h.api('PUT', `/stays/${b.id}`, { roomId: a.roomId })).body.error.code, 'room_taken');
  // From the app at the same instant, on the last room.
  const last = await Promise.all([0, 1, 2, 3, 4].map(() => ask(h, { typeId: h.suite.id })));
  assert.deepEqual(last.map((x) => x.status).sort(), [201, 409, 409, 409, 409]);
  // A cancelled stay gives its nights back.
  await h.api('POST', `/stays/${b.id}/cancel`, { reason: 'client' });
  assert.equal((await h.stay({ checkin: day(4), checkout: day(5) })).status, 201);
  // No two stays overlap in any room, whatever happened above.
  const held = store.list('hotel_orders', h.cid).filter((s) => ['pending', 'confirmed', 'in_house'].includes(s.status));
  for (const x of held) for (const y of held) if (x.id < y.id && x.roomId === y.roomId) assert.ok(x.checkout <= y.checkin || y.checkout <= x.checkin);
});

test('Hotel: a room booked in the app shows in the planning, is confirmed, followed and cancelled', async () => {
  const h = await hotel({ taxRate: 10 });
  const found = (await call('GET', `/api/public/hotels?checkin=${day(5)}&checkout=${day(7)}&guests=2`)).body.hotels.find((x) => x.companyId === h.cid);
  assert.deepEqual([found.from, found.offer.total, found.offer.type], [33000, 66000, 'Standard']);
  assert.equal((await call('GET', '/api/public/directory')).body.venues.some((v) => v.companyId === h.cid), false, 'not among the restaurants');
  const page = (await call('GET', `${h.pub}/rooms?checkin=${day(5)}&checkout=${day(7)}&guests=3`)).body;
  assert.deepEqual(page.types.map((x) => [x.name, x.left, x.total, x.fits]), [['Standard', 2, 66000, false], ['Suite', 1, 176000, true]]);
  const clientKey = key();
  assert.equal((await ask(h, { clientKey, total: 60000 })).body.error.code, 'price_changed');
  assert.equal((await ask(h, { clientKey, pay: undefined })).body.error.fields?.pay ?? 'option', 'option');
  assert.equal((await ask(h, { clientKey, pay: 'airtel' })).status, 400, 'only the operators the hotel has');
  const got = await ask(h, { clientKey, total: 66000 });
  assert.deepEqual([got.status, got.body.status, got.body.room, got.body.paid], [201, 'pending', '', 0]);
  assert.deepEqual((({ provider, amount, status, merchant, merchantName }) => [provider, amount, status, merchant, merchantName])(got.body.payment), ['mtn', 66000, 'pending', '000111', 'HOTEL TEST']);
  assert.equal((await ask(h, { clientKey })).status, 200, 'sent twice, booked once');
  // Not paid: the nights are held, and nobody at the hotel is asked anything yet.
  const plan = (await h.api('GET', `/planning?from=${today}&days=14`)).body.stays;
  assert.deepEqual(plan.map((s) => [s.name, s.status, s.source, s.checkin]), [['Merveille', 'pending', 'app', day(5)]]);
  const id = plan[0].id;
  assert.equal((await h.api('GET', '/alerts')).body.requests.length, 0);
  assert.equal((await h.api('POST', `/stays/${id}/arrive`, { documentNumber: 'AB123' })).body.error.code, 'stay_closed');
  assert.equal((await h.api('POST', `/stays/${id}/pay`, { payments: [{ method: 'cash', amount: 100 }] })).status, 409, 'not in part');
  assert.equal((await h.api('POST', `/stays/${id}/payment`, { action: 'reject' })).body.error.code, 'not_declared');
  // « J'ai payé »: the desk is told, looks, does not find it; the guest tries again.
  const said = (await call('POST', `${h.pub}/book/${clientKey}/paid`, { body: {} })).body;
  assert.deepEqual([said.status, said.payment.status, said.payment.until], ['pending', 'declared', null]);
  assert.deepEqual((await h.api('GET', '/alerts')).body.requests.map((x) => [x.id, x.amount, x.reference]), [[id, 66000, got.body.payment.reference]]);
  assert.equal((await call('POST', `${h.pub}/book/${clientKey}/cancel`, { body: {} })).body.error.code, 'paid');
  assert.equal((await h.api('POST', `/stays/${id}/cancel`, {})).body.error.code, 'payment_declared');
  assert.equal((await h.api('POST', `/stays/${id}/payment`, { action: 'reject' })).body.waiting, 'guest');
  assert.equal((await call('GET', `${h.pub}/book/${clientKey}`)).body.payment.status, 'rejected');
  await call('POST', `${h.pub}/book/${clientKey}/paid`, { body: {} });
  const ok = (await h.api('POST', `/stays/${id}/payment`, { action: 'confirm' })).body;
  assert.deepEqual([ok.status, ok.due, ok.paid[0].method, ok.paid[0].provider, ok.paid[0].amount], ['confirmed', 0, 'mobile', 'mtn', 66000]);
  assert.equal((await h.api('POST', `/stays/${id}/payment`, { action: 'confirm' })).body.paid.length, 1, 'pressed twice, received once');
  const after = (await call('GET', `${h.pub}/book/${clientKey}`)).body;
  assert.deepEqual([after.status, after.paid], ['confirmed', 66000]);
  assert.equal((await call('GET', `${h.pub}/book/${key()}`)).status, 404);
  assert.equal('tokenHash' in (await h.api('GET', '/stays')).body.rows[0], false);
  // Paid: giving it up is settled with the hotel, which gives back what it wants.
  assert.equal((await call('POST', `${h.pub}/book/${clientKey}/cancel`, { body: {} })).body.error.code, 'paid');
  assert.equal((await h.api('POST', `/stays/${id}/cancel`, {})).body.error.code, 'refund_needed');
  const closed = (await h.api('POST', `/stays/${id}/cancel`, { refund: 60000, refundMethod: 'cash' })).body;
  assert.deepEqual([closed.status, closed.retained, closed.paidAmount], ['cancelled', 6000, 6000]);
  // Given up before paying: free again at once.
  const second = key();
  await ask(h, { clientKey: second });
  assert.equal((await call('POST', `${h.pub}/book/${second}/cancel`, { body: {} })).body.status, 'cancelled');
  assert.equal((await h.api('GET', `/planning?from=${today}&days=14`)).body.stays.length, 0);
  assert.equal((await h.api('GET', '/alerts')).body.bookingsOff.length, 0, 'the hotel never heard of it');
});

test('Hotel: without a mobile money account nothing is booked in the app', async () => {
  const h = await hotel({ momo: false });
  assert.equal((await call('GET', `${h.pub}/rooms`)).body.bookings, false);
  assert.equal((await ask(h)).body.error.code, 'bookings_closed');
});

test('Hotel: several rooms in one booking, one payment, and each room its own stay', async () => {
  const h = await hotel();
  const clientKey = key();
  const rooms = [{ typeId: h.standard.id, qty: 2 }, { typeId: h.suite.id, qty: 1 }];
  assert.equal((await ask(h, { rooms: [{ typeId: h.standard.id, qty: 3 }] })).body.error.code, 'no_room');
  assert.equal((await ask(h, { rooms: [{ typeId: h.standard.id, qty: 2 }], adults: 5 })).status, 400, 'more people than beds');
  assert.equal(store.list('hotel_orders', h.cid).length, 0, 'all the rooms or none');
  // The search of the app: a party too large for one room is offered several.
  const found = async (guests) => (await call('GET', `/api/public/hotels?checkin=${day(5)}&checkout=${day(7)}&guests=${guests}`)).body.hotels.find((x) => x.companyId === h.cid).offer;
  assert.deepEqual([(await found(2)).rooms, (await found(7)).rooms, (await found(7)).type, await found(30)], [1, 3, '2 × Standard, Suite', null]);
  const got = (await ask(h, { clientKey, rooms, adults: 5, children: 2, total: 280000 })).body;
  assert.deepEqual([got.type, got.rooms, got.total, got.payment.amount, got.adults, got.children], ['2 × Standard, Suite', 3, 280000, 280000, 5, 2]);
  await call('POST', `${h.pub}/book/${clientKey}/paid`, { body: {} });
  assert.equal((await h.api('GET', '/alerts')).body.requests.length, 1, 'one booking rings once');
  const [row] = (await h.api('GET', '/stays?when=pending')).body.rows;
  assert.deepEqual([row.group.size, row.group.total, row.group.members.map((x) => x.roomName)], [3, 280000, ['101', '102', '201']]);
  await h.api('POST', `/stays/${row.id}/payment`, { action: 'confirm' });
  const made = store.list('hotel_orders', h.cid);
  assert.deepEqual(made.map((s) => [s.roomName, s.status, s.paidAmount, s.adults, s.children]).sort(), [['101', 'confirmed', 60000, 2, 0], ['102', 'confirmed', 60000, 2, 0], ['201', 'confirmed', 160000, 1, 2]]);
  // One room leaves the group with its money; then the rest, in one go.
  const one = made.find((s) => s.roomName === '102');
  assert.equal((await h.api('POST', `/stays/${one.id}/cancel`, { refund: 60000, refundMethod: 'cash' })).body.status, 'cancelled');
  assert.deepEqual((({ status, rooms: n, total }) => [status, n, total])((await call('GET', `${h.pub}/book/${clientKey}`)).body), ['confirmed', 2, 220000]);
  assert.equal((await h.api('POST', `/stays/${row.id}/cancel`, { group: true, refund: 100000, refundMethod: 'cash' })).status, 200);
  const left = store.list('hotel_orders', h.cid);
  assert.deepEqual([left.every((s) => s.status === 'cancelled'), left.reduce((t, s) => t + s.paidAmount, 0)], [true, 120000]);
  // At the desk: the same, paid in one go, each guest leaving with their own invoice.
  const desk = await h.stay({ rooms: [{ typeId: h.standard.id, qty: 2 }], typeId: undefined, adults: 3 });
  assert.deepEqual([desk.status, desk.body.group.size, desk.body.group.due], [201, 2, 120000], JSON.stringify(desk.body));
  const paid = (await h.api('POST', `/stays/${desk.body.id}/pay`, { group: true, payments: [{ method: 'cash', amount: 130000 }] })).body;
  assert.deepEqual([paid.change, paid.stay.group.due, paid.stay.due], [10000, 0, 0]);
  const invoices = [];
  for (const x of desk.body.group.members) {
    assert.equal((await h.api('POST', `/stays/${x.id}/arrive`, { documentNumber: 'CNI777' })).status, 200);
    invoices.push((await h.api('POST', `/stays/${x.id}/depart`, { bill: 'planned' })).body.invoice.total);
  }
  assert.deepEqual(invoices, [60000, 60000]);
});

test('Hotel: paid after the time ran out', async () => {
  const h = await hotel();
  const expire = () => { for (const s of store.list('hotel_orders', h.cid, (x) => x.holdUntil)) store.save('hotel_orders', { ...s, holdUntil: new Date(Date.now() - 1000).toISOString() }); };
  const a = key();
  await ask(h, { clientKey: a, typeId: h.suite.id });
  expire();
  assert.equal((await call('GET', `${h.pub}/book/${a}`)).body.expired, true);
  // The room is still free: it is theirs again.
  assert.deepEqual((({ status, payment }) => [status, payment.status])((await call('POST', `${h.pub}/book/${a}/paid`, { body: {} })).body), ['pending', 'declared']);
  assert.equal((await ask(h, { typeId: h.suite.id })).body.error.code, 'no_room');
  await call('POST', `${h.pub}/book/${a}/paid`, { body: { sent: false } });
  expire();
  // Somebody else took it: the hotel knows it has money to give back.
  assert.equal((await ask(h, { typeId: h.suite.id })).status, 201);
  assert.deepEqual((({ status, payment }) => [status, payment.status])((await call('POST', `${h.pub}/book/${a}/paid`, { body: {} })).body), ['cancelled', 'late']);
  const alerts = (await h.api('GET', '/alerts')).body;
  assert.deepEqual([alerts.late.length, alerts.requests.length], [1, 0]);
  assert.equal((await h.api('POST', `/stays/${alerts.late[0].id}/payment`, { action: 'confirm' })).body.error.code, 'no_room');
});

test('Hotel: a dinner at its restaurant goes on the room, and is counted once', async () => {
  const h = await hotel({ taxRate: 10 });
  const made = await call('POST', '/api/sites', { token: h.token, body: { name: 'La Table', establishmentType: 'restaurant', ofHotel: true } });
  assert.deepEqual([made.status, made.body.hotelId], [201, h.cid], JSON.stringify(made.body));
  const [awa, paul] = [(await h.stay()).body, (await h.stay({ name: 'Paul Mabiala' })).body];
  for (const s of [awa, paul]) assert.equal((await h.api('POST', `/stays/${s.id}/arrive`, { documentNumber: 'CNI111' })).status, 200);
  const go = (id) => call('POST', `/api/sites/${id}/switch`, { token: h.token, body: {} });
  const eat = (method, path, body) => call(method, `/api/m/restaurant${path}`, { token: h.token, body });
  await go(made.body.id);
  const category = (await eat('POST', '/categories', { name: 'Plats' })).body;
  const dish = (await eat('POST', '/products', { categoryId: category.id, name: 'Poulet braisé', price: 5000, kind: 'food', available: true })).body;
  const order = async () => { const r = await eat('POST', '/orders', { type: 'takeaway', items: [{ productId: dish.id, qty: 2 }] }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body; };
  const o = await order();
  assert.equal(o.total, 11000);
  const guests = (await eat('GET', '/hotel-guests')).body.guests;
  assert.deepEqual(guests.map((g) => [g.room, g.name]), [['101', 'Awa Bemba'], ['102', 'Paul Mabiala']]);
  const pay = (id, payments) => eat('POST', `/orders/${id}/pay`, { payments });
  assert.equal((await pay(o.id, [{ method: 'room', stayId: paul.id, amount: 5000 }])).body.error.code, 'room_partial');
  assert.equal((await pay(o.id, [{ method: 'room', stayId: 'nope', amount: 11000 }])).body.error.code, 'guest_left');
  const done = (await pay(o.id, [{ method: 'cash', amount: 1000 }, { method: 'room', stayId: paul.id, amount: 10000 }])).body;
  assert.deepEqual([done.order.status, done.invoice.total, done.order.paid[1].room], ['paid', 11000, '102'], JSON.stringify(done));
  const closing = (await eat('GET', `/closing?date=${today}`)).body;
  assert.deepEqual([closing.total, closing.byMethod.room], [1000, 10000], 'the hotel collects the rest');
  assert.equal((await eat('GET', `/reports?from=${today}&to=${today}`)).body.revenue, 11000);
  const books = async (api) => { const r = await api('GET', `/accounting/ledger?from=${today}&to=${today}`); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.entries; };
  const owed = (entries, acc) => entries.flatMap((e) => e.lines).filter((l) => l.acc === acc).reduce((t, l) => t + l.debit - l.credit, 0);
  let entries = await books(eat);
  assert.deepEqual([owed(entries, '4711'), owed(entries, '411')], [10000, 0]);
  await go(h.cid);
  // The wrong guest: moved. Then paid with the room, tax not added twice.
  const bill = (await h.api('GET', `/stays/${paul.id}`)).body;
  assert.deepEqual([bill.total, bill.due, bill.charges[0].amount], [76000, 76000, 10000]);
  assert.equal((await h.api('POST', `/stays/${paul.id}/charges/${bill.charges[0].id}/move`, { to: awa.id })).body.total, 66000);
  assert.equal((await h.api('POST', `/stays/${awa.id}/depart`, { bill: 'planned' })).body.error.details.due, 76000);
  await h.api('POST', `/stays/${awa.id}/pay`, { payments: [{ method: 'cash', amount: 76000 }] });
  const left = (await h.api('POST', `/stays/${awa.id}/depart`, { bill: 'planned' })).body;
  assert.deepEqual([left.invoice.total, left.invoice.toPay, left.invoice.venues[0].name], [66000, 76000, 'La Table']);
  assert.equal((await h.api('GET', `/reports?from=${today}&to=${today}`)).body.revenue, 66000, 'the dinner is the restaurant’s sale');
  entries = await books(h.api);
  assert.deepEqual([owed(entries, '4712'), owed(entries, '411')], [-10000, 0]);
  // Gone: nothing more on that room. Detached: no room at all.
  await go(made.body.id);
  const late = await order();
  assert.equal((await pay(late.id, [{ method: 'room', stayId: awa.id, amount: 11000 }])).body.error.code, 'guest_left');
  await go(h.cid);
  assert.equal((await call('PUT', `/api/sites/${made.body.id}/hotel`, { token: h.token, body: { linked: false } })).body.hotelId, null);
  await go(made.body.id);
  assert.equal((await pay(late.id, [{ method: 'room', stayId: paul.id, amount: 11000 }])).body.error.code, 'no_hotel');
});

test('Hotel: a booking nobody pays gives its room back; bad requests are refused', async () => {
  const h = await hotel();
  const clientKey = key();
  await ask(h, { clientKey, typeId: h.suite.id });
  const rec = store.list('hotel_orders', h.cid)[0];
  store.save('hotel_orders', { ...rec, holdUntil: new Date(Date.now() - 1000).toISOString() });
  assert.deepEqual((({ status, expired }) => [status, expired])((await call('GET', `${h.pub}/book/${clientKey}`)).body), ['cancelled', true]);
  assert.equal((await ask(h, { typeId: h.suite.id })).status, 201);
  for (const [body, status] of [[{ adults: 3 }, 400], [{ checkin: day(-2) }, 400], [{ checkout: day(5) }, 400], [{ checkin: '2026-02-31' }, 400], [{ checkout: day(200) }, 400], [{ typeId: 'nope' }, 404], [{ customer: { name: 'A', phone: '1' } }, 400], [{ clientKey: 'x' }, 400]]) {
    assert.equal((await ask(h, body)).status, status, JSON.stringify(body));
  }
  // The hotel leaves the app: no more bookings there.
  await call('PUT', '/api/company', { token: h.token, body: { appVisible: false } });
  assert.equal((await ask(h)).status, 403);
  assert.equal((await call('GET', '/api/public/hotels')).body.hotels.some((x) => x.companyId === h.cid), false);
});

test('Hotel: prices by night, extension, change of room and rooms out of order', async () => {
  const h = await hotel();
  await h.make('rates', { name: 'Fêtes', typeId: h.standard.id, from: day(1), to: day(1), price: 50000 });
  const s = (await h.stay({ checkout: day(3) })).body;
  assert.deepEqual(s.nightPrices.map((x) => x.price), [30000, 50000, 30000]);
  // A later rise does not touch what was agreed; the nights added take the new price.
  await h.api('PUT', `/roomtypes/${h.standard.id}`, { price: 40000 });
  assert.deepEqual((await h.api('PUT', `/stays/${s.id}`, { checkout: day(4) })).body.nightPrices.map((x) => x.price), [30000, 50000, 30000, 40000]);
  assert.equal((await h.api('POST', `/rooms/${s.roomId}/state`, { state: 'out' })).body.error.code, 'room_busy');
  assert.equal((await h.api('POST', `/rooms/${h.r102.id}/state`, { state: 'out', note: 'Climatisation' })).status, 200);
  assert.equal((await h.stay({ checkin: day(1) })).body.error.code, 'no_room');
  await h.api('POST', `/rooms/${h.r102.id}/state`, { state: 'dirty' });
  await h.api('POST', `/stays/${s.id}/arrive`, { documentNumber: 'CNI998' });
  assert.equal((await h.api('PUT', `/stays/${s.id}`, { roomId: h.r102.id })).body.error.code, 'room_not_ready');
  await h.api('POST', `/rooms/${h.r102.id}/state`, { state: 'clean' });
  const moved = (await h.api('PUT', `/stays/${s.id}`, { roomId: h.r102.id })).body;
  assert.deepEqual([moved.roomName, moved.total], ['102', 150000]);
  const rooms = (await h.api('GET', '/housekeeping')).body;
  assert.deepEqual(rooms.map((x) => [x.name, x.state, x.occupied]), [['101', 'dirty', false], ['102', 'clean', true], ['201', 'clean', false]]);
  assert.equal((await h.api('DELETE', `/rooms/${h.r102.id}`)).status, 409);
  assert.equal((await h.api('DELETE', `/roomtypes/${h.standard.id}`)).status, 409);
  assert.equal((await h.api('POST', '/rooms/series', { typeId: h.standard.id, first: 101, last: 110, floor: '1' })).body.made, 8);
  const full = (await h.api('GET', `/occupancy?from=${today}&to=${day(1)}`)).body;
  assert.deepEqual([full.sold, full.revenue], [2, 80000]);
});

test('Hotel: the front desk screen signs with a code, housekeeping sees only the rooms', async () => {
  const h = await hotel();
  const person = async (name, role) => { const p = await h.make('staff', { name, role, active: true }); return { staffId: p.id, pin: (await h.api('POST', `/staff/${p.id}/pin`, {})).body.pin }; };
  const boss = await person('Chef', 'manager');
  const desk = await person('Grâce', 'receptionist');
  const screens = (await call('GET', '/api/screens', { token: h.token })).body;
  assert.deepEqual(screens.modes.map((x) => x.id), ['desk', 'housekeeping']);
  const install = async (mode) => { const login = await call('POST', '/api/auth/login', { body: { email: `hotel${n}@test.io`, password: 'Password123' } }); const r = await call('POST', '/api/screens', { token: login.body.token, body: { mode, sign: boss } }); assert.ok(r.body.token, JSON.stringify(r.body)); return r.body.token; };
  const at = await install('desk');
  const linen = await install('housekeeping');
  const body = { name: 'Paul Mabiala', checkin: today, checkout: day(1), typeId: h.standard.id };
  assert.equal((await call('POST', `${m}/stays`, { token: at, body })).body.error.code, 'sign_required');
  const s = await call('POST', `${m}/stays`, { token: at, body: { ...body, sign: desk } });
  assert.deepEqual([s.status, s.body.staffName], [201, 'Grâce']);
  // A price of one's own is a manager's.
  assert.equal((await call('POST', `${m}/stays`, { token: at, body: { ...body, rate: 10000, sign: desk } })).body.error.code, 'pin_refused');
  assert.equal((await call('POST', `${m}/stays`, { token: at, body: { ...body, rate: 10000, sign: boss } })).body.total, 10000);
  assert.equal((await call('GET', `${m}/housekeeping`, { token: linen })).status, 200);
  assert.equal((await call('POST', `${m}/rooms/${h.r201.id}/state`, { token: linen, body: { state: 'dirty' } })).status, 200);
  for (const path of ['/stays', '/planning', '/customers', '/invoices', '/reports']) assert.equal((await call('GET', m + path, { token: linen })).status, 403, path);
  // What belongs to restaurants does not exist here.
  assert.ok((await h.api('GET', '/orders')).status >= 404);
  assert.ok((await h.api('POST', '/orders', { items: [] })).status >= 404);
});

test('Hotel: another venue cannot read or touch these stays', async () => {
  const a = await hotel();
  const b = await hotel();
  const s = (await a.stay()).body;
  assert.equal((await b.api('GET', `/stays/${s.id}`)).status, 404);
  assert.equal((await b.api('POST', `/stays/${s.id}/cancel`, {})).status, 404);
  assert.equal((await b.stay({ roomId: a.r101.id })).status, 409);
});
