// Vehicle rental: a whole rental from the booking to the invoice, the deposit that is never a sale,
// the vehicles booked in the Sika app, and the rule that matters most: a vehicle (or a driver) is
// never given to two clients at the same time.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { testStore } from './pg.js';
import { createApp } from '../src/app.js';
import { nightOf } from '../src/venue.js';
import { daysFor } from '../src/modules/rental.js';

let server;
let base;
let store;
let team;
const call = async (method, path, { token, body, ip, code } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(ip ? { 'x-forwarded-for': ip } : {}), ...(code ? { 'x-sika-test': code } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const moment = (ms) => new Date(ms + 3600e3).toISOString().slice(0, 16);
const today = moment(Date.now()).slice(0, 10);
const day = (d) => new Date(Date.parse(`${today}T12:00:00Z`) + d * 864e5).toISOString().slice(0, 10);
const at = (d, time = '10:00') => `${day(d)}T${time}`;
const m = '/api/m/rental';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
let n = 0;
/** A company with a RAV4 (with or without a driver), a Hilux (with a driver only) and one driver. */
async function company({ verified = true, momo = true, taxRate = 0 } = {}) {
  n += 1;
  const made = await call('POST', '/api/platform/companies', { token: team, body: { companyName: `Loueur ${n}`, ownerName: 'Patron', ownerEmail: `loueur${n}@test.io`, password: 'Password123', establishmentType: 'rental', currency: 'XAF' } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const cid = made.body.id;
  const login = await call('POST', '/api/auth/login', { ip: `10.7.0.${n}`, body: { email: `loueur${n}@test.io`, phone: `loueur${n}@test.io`, password: 'Password123' } });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const token = login.body.token;
  await call('POST', '/api/auth/password', { token, body: { password: 'Password456' } });
  if (taxRate) await call('PUT', '/api/company', { token, body: { taxRate } });
  if (momo) assert.equal((await call('PUT', '/api/company', { token, body: { mobileMoney: { mtn: { enabled: true, merchant: '000222', name: 'LOUEUR TEST' } } } })).status, 200);
  assert.equal((await call('PUT', '/api/company', { token, body: { phone: '06 700 00 11' } })).status, 200);
  if (verified) assert.equal((await call('PUT', `/api/platform/companies/${cid}/rental-verified`, { token: team, body: { verified: true } })).status, 200);
  const make = async (coll, body) => { const r = await call('POST', `${m}/${coll}`, { token, body }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body; };
  const rav4 = await make('vehicles', { brand: 'Toyota', model: 'RAV4', plate: '123 ab 4', category: 'suv', seats: 5, priceSelf: 50000, priceDriver: 70000, weekDiscount: 10, monthDiscount: 20, outside: true, outsideFee: 15000, deposit: 200000, kmPerDay: 200, kmExtra: 150, mileage: 42000, insuranceUntil: day(300), onApp: true });
  const hilux = await make('vehicles', { brand: 'Toyota', model: 'Hilux', plate: '987 CD 6', category: 'pickup', seats: 5, priceDriver: 90000, deposit: 0, insuranceUntil: day(300), onApp: true });
  const driver = await make('drivers', { name: 'Jean Mabiala', phone: '06 555 11 22', licence: 'P-778899', active: true });
  const api = (method, path, body) => call(method, m + path, { token, body });
  const rent = (body) => api('POST', '/rentals', { name: 'Awa Bemba', phone: '06 612 34 56', from: at(3), to: at(5), vehicleId: rav4.id, ...body });
  return { token, cid, api, rent, make, rav4, hilux, driver, pub: `/api/public/rental/${cid}` };
}
let k = 0;
const key = () => `client-key-number-${String((k += 1)).padStart(6, '0')}`;
const ask = (c, body = {}) => call('POST', `${c.pub}/book`, { ip: `10.6.${n}.${(k += 1) % 250}`, body: { clientKey: key(), customer: { name: 'Merveille', phone: `06 ${String(6000000 + k)}` }, from: at(10), to: at(12), vehicleId: c.rav4.id, pay: 'mtn', ...body } });
/** A rental that starts today, whatever the hour of the test. */
const nowish = () => ({ from: `${today}T00:00`, to: at(2, '00:30') });
const handover = { documentKind: 'id', documentNumber: 'CG-1234', licenceNumber: 'P-0001', km: 42010, fuel: 8, deposit: 200000, depositMethod: 'cash' };

before(async () => {
  store = testStore();
  server = http.createServer(createApp({ store, testCode: 'ESSAI-1234-ABCD', publicDir: new URL('../public', import.meta.url).pathname, superAdmins: ['equipe@test.io'] }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const reg = await call('POST', '/api/auth/register', { ip: '10.5.0.1', body: { companyName: 'Sika', name: 'Équipe', email: 'equipe@test.io', password: 'Password123', establishmentType: 'bar' } });
  team = reg.body.token;
});
after(async () => { await new Promise((r) => server.close(r)); store.close(); });

test('Rental: only the Sika team opens a company while the mode is tried', async () => {
  const open = await call('POST', '/api/auth/register', { ip: '10.5.0.2', body: { companyName: 'Loueur pressé', name: 'Patron', email: 'presse@test.io', password: 'Password123', establishmentType: 'rental' } });
  assert.deepEqual([open.status, open.body.error.details?.fields?.establishmentType ?? open.body.error.fields?.establishmentType], [400, 'required']);
  const meta = (await call('GET', '/api/meta', { token: team })).body;
  assert.ok(!meta.establishmentTypes.some((x) => x.id === 'rental') && !('rental' in meta.planFor), 'the others hear nothing of it');
  assert.equal((await call('PUT', '/api/company', { token: team, body: { establishmentType: 'rental' } })).status, 400);
  const c = await company();
  const mine = (await call('GET', '/api/meta', { token: c.token })).body;
  assert.deepEqual([mine.modules[0].id, mine.company.profile.type, mine.company.rentalVerified], ['rental', 'rental', true]);
  // Taken out of the tests, the mode closes.
  await call('PUT', `/api/platform/companies/${c.cid}/test`, { token: team, body: { test: false } });
  assert.equal((await c.api('GET', '/summary')).status, 404);
  assert.equal((await call('GET', `${c.pub}/vehicles`)).body.vehicles.length, 0);
});

test('Rental: days are 24 hours, with an hour of grace', () => {
  assert.equal(daysFor('2027-01-01T09:00', '2027-01-01T12:00'), 1);
  assert.equal(daysFor('2027-01-01T09:00', '2027-01-02T10:00'), 1);
  assert.equal(daysFor('2027-01-01T09:00', '2027-01-02T10:01'), 2);
  assert.equal(daysFor('2027-01-01T09:00', '2027-01-08T09:00'), 7);
});

test('Rental: a whole rental, from the booking to the invoice; the deposit is not a sale', async () => {
  const c = await company();
  const made = await c.rent(nowish());
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const s = made.body;
  assert.deepEqual([s.status, s.days, s.total, s.plate, s.depositDue], ['confirmed', 2, 100000, '123 AB 4', 200000]);
  assert.equal((await c.api('POST', `/rentals/${s.id}/pay`, { payments: [{ method: 'mobile', provider: 'mtn', reference: 'MP1', amount: 100000 }] })).body.rental.due, 0);
  // The keys: identity, licence, mileage, fuel, deposit.
  const start = (more) => c.api('POST', `/rentals/${s.id}/start`, { ...handover, ...more });
  assert.equal((await start({ licenceNumber: '' })).status, 400);
  assert.equal((await start({ km: 41000 })).status, 400, 'the counter does not go backwards');
  assert.equal((await start({ deposit: '' })).status, 400);
  assert.equal((await c.api('POST', `/rentals/${s.id}/photos`, { stage: 'start', data: PNG })).body.photos.length, 1);
  const gone = await start({});
  assert.deepEqual([gone.status, gone.body.status, gone.body.deposit.status], [200, 'ongoing', 'held'], JSON.stringify(gone.body));
  const photo = await c.api('GET', `/rentals/${s.id}/photos/${gone.body.photos[0].id}`);
  assert.equal(photo.body.data, PNG);
  // The deposit is in the drawer, and nowhere in the sales.
  const till = async () => (await c.api('GET', `/closing?date=${nightOf()}`)).body;
  let closing = await till();
  assert.deepEqual([closing.total, closing.deposits.received.cash, closing.deposits.held, closing.till[0].expected], [100000, 200000, 200000, 200000]);
  // Back with 500 km (400 included), less fuel and a scratch.
  const back = await c.api('POST', `/rentals/${s.id}/return`, { km: 42510, fuel: 6, damages: 'Rayure portière droite' });
  assert.deepEqual([back.status, back.body.status, back.body.end.extraKm, back.body.end.fuelMissing, back.body.due], [200, 'returned', 100, 2, 15000], JSON.stringify(back.body));
  await c.api('POST', `/rentals/${s.id}/extras`, { name: 'Rayure portière', price: 30000 });
  assert.equal((await c.api('POST', `/rentals/${s.id}/close`, {})).body.error.code, 'deposit_held');
  const deposit = (body) => c.api('POST', `/rentals/${s.id}/deposit`, body);
  assert.equal((await deposit({ keep: 60000, reason: 'Rayure' })).status, 400, 'no more than what is due');
  assert.equal((await deposit({ keep: 45000 })).status, 400, 'a reason is needed');
  const settled = await deposit({ keep: 45000, reason: 'Rayure et kilomètres', method: 'cash' });
  assert.deepEqual([settled.body.due, settled.body.deposit.kept, settled.body.deposit.status], [0, 45000, 'settled']);
  const closed = await c.api('POST', `/rentals/${s.id}/close`, {});
  assert.deepEqual([closed.status, closed.body.invoice.total, closed.body.invoice.rental.plate], [200, 145000, '123 AB 4'], JSON.stringify(closed.body));
  assert.equal((await c.api('POST', `/rentals/${s.id}/close`, {})).body.invoice.id, closed.body.invoice.id);
  // The drawer holds what was kept, and the sales are those of the invoice.
  closing = await till();
  assert.deepEqual([closing.byMethod.deposit, closing.deposits.returned.cash, closing.deposits.held, closing.till[0].expected], [45000, 155000, 0, 45000]);
  const report = (await c.api('GET', `/reports?from=${nightOf()}&to=${nightOf()}`)).body;
  assert.deepEqual([report.revenue, report.orders], [145000, 1]);
  const books = await c.api('GET', `/accounting/ledger?from=${nightOf()}&to=${nightOf()}`);
  const flat = books.body.entries.flatMap((e) => e.lines);
  const balance = (acc) => flat.filter((l) => l.acc === acc).reduce((t, l) => t + l.debit - l.credit, 0);
  assert.deepEqual([balance('165'), balance('411'), balance('706'), balance('571'), balance('552')], [0, 0, -145000, 45000, 100000]);
  // The vehicle is to clean, and knows its mileage.
  const car = (await c.api('GET', '/vehicles')).body.find((v) => v.id === c.rav4.id);
  assert.deepEqual([car.state, car.mileage], ['dirty', 42510]);
});

test('Rental: a vehicle and a driver are never given twice', async () => {
  const c = await company();
  assert.equal((await c.rent()).status, 201);
  assert.equal((await c.rent({ from: at(4), to: at(6) })).body.error.code, 'vehicle_taken');
  assert.equal((await c.rent({ from: at(5, '10:30'), to: at(6) })).body.error.code, 'vehicle_taken', 'an hour to get it ready');
  const next = await c.rent({ from: at(5, '11:00'), to: at(6), withDriver: true });
  assert.deepEqual([next.status, next.body.driverName, next.body.total], [201, 'Jean Mabiala', 70000]);
  // The only driver is taken: the Hilux waits.
  const hilux = { vehicleId: c.hilux.id, from: at(5, '15:00'), to: at(6, '15:00') };
  assert.equal((await c.rent(hilux)).body.error.code, 'not_offered');
  assert.equal((await c.rent({ ...hilux, withDriver: true })).body.error.code, 'no_driver');
  await c.make('drivers', { name: 'Paul', phone: '06 555 33 44', licence: 'P-2', active: true });
  assert.equal((await c.rent({ ...hilux, withDriver: true })).body.driverName, 'Paul');
  // Two at the very same time: one wins.
  const both = await Promise.all([1, 2, 3].map(() => c.rent({ from: at(20), to: at(22) })));
  assert.deepEqual(both.map((x) => x.status).sort(), [201, 409, 409]);
  // Days in the garage, and a breakdown.
  assert.equal((await c.api('POST', '/upkeep', { vehicleId: c.rav4.id, from: day(4), to: day(4) })).status, 409);
  await c.make('upkeep', { vehicleId: c.rav4.id, from: day(30), to: day(31), reason: 'Vidange' });
  assert.equal((await c.rent({ from: at(31), to: at(32) })).body.error.code, 'vehicle_taken');
  assert.equal((await c.rent({ from: at(32), to: at(33) })).status, 201);
  assert.equal((await c.api('POST', `/vehicles/${c.rav4.id}/state`, { state: 'out' })).body.error.code, 'vehicle_busy');
});

test('Rental: prices by length, out of the city, longer and earlier', async () => {
  const c = await company();
  const week = await c.rent({ from: at(3), to: at(10) });
  assert.deepEqual([week.body.days, week.body.dayPrice, week.body.total], [7, 45000, 315000]);
  const month = await c.rent({ from: at(40), to: at(70), outside: true, destination: 'Pointe-Noire' });
  assert.deepEqual([month.body.dayPrice, month.body.total], [40000, 40000 * 30 + 15000 * 30]);
  assert.equal((await c.rent({ vehicleId: c.hilux.id, withDriver: true, outside: true })).body.error.code, 'city_only');
  // One day more keeps the price of the day agreed, even if the vehicle costs more since.
  const short = (await c.rent({ from: at(20), to: at(22) })).body;
  await call('PUT', `${m}/vehicles/${c.rav4.id}`, { token: c.token, body: { priceSelf: 60000 } });
  assert.equal((await c.api('PUT', `/rentals/${short.id}`, { to: at(23) })).body.total, 150000);
  assert.equal((await c.api('PUT', `/rentals/${short.id}`, { to: at(41) })).body.error.code, 'vehicle_taken');
  assert.equal((await c.api('GET', `/rentals/${short.id}`)).body.to, at(23), 'a refused change changes nothing');
  assert.equal((await c.rent({ rate: 35000, from: at(24), to: at(26) })).body.total, 70000);
});

test('Rental: an insurance that has ended keeps the keys on the hook', async () => {
  const c = await company();
  await call('PUT', `${m}/vehicles/${c.rav4.id}`, { token: c.token, body: { insuranceUntil: day(-1) } });
  const s = (await c.rent(nowish())).body;
  assert.equal((await c.api('POST', `/rentals/${s.id}/start`, handover)).body.error.code, 'papers_over');
  assert.deepEqual((await c.api('GET', '/alerts')).body.papers.map((x) => x.insurance), ['over']);
  assert.ok(!(await call('GET', `${c.pub}/vehicles`)).body.vehicles.some((v) => v.id === c.rav4.id), 'nor is it shown in the app');
});

test('Rental: a late return is seen, keeps the vehicle, and is billed', async () => {
  const c = await company();
  const s = (await c.rent(nowish())).body;
  await c.api('POST', `/rentals/${s.id}/start`, handover);
  // Two days have gone by since it should have been back.
  const rec = store.find('rental_orders', c.cid, s.id);
  store.save('rental_orders', { ...rec, from: at(-4), to: at(-2), days: 2 });
  assert.deepEqual((await c.api('GET', '/alerts')).body.overdue.length, 1);
  const soon = moment(Date.now() + 10 * 60e3);
  assert.equal((await c.rent({ from: soon, to: moment(Date.now() + 30 * 3600e3) })).body.error.code, 'vehicle_taken');
  const waived = await c.api('GET', `/rentals/${s.id}`);
  assert.equal(waived.body.overdue, true);
  const back = (await c.api('POST', `/rentals/${s.id}/return`, { km: 42100, fuel: 8 })).body;
  assert.ok(back.end.lateDays >= 2 && back.items.some((i) => i.name === 'Retard, jour' && i.unitPrice === 50000));
});

test('Rental: booked and paid for in the app', async () => {
  const c = await company({ taxRate: 18 });
  const list = (await call('GET', `/api/public/rentals?from=${at(10)}&to=${at(12)}`)).body.vehicles.filter((v) => v.company.companyId === c.cid);
  assert.deepEqual(list.map((v) => [v.name, v.offer.total, v.offer.days]), [['Toyota RAV4', 118000, 2]]);
  assert.ok(!JSON.stringify(list).includes('123 AB'), 'the plate is given once booked');
  const driven = (await call('GET', `/api/public/rentals?from=${at(10)}&to=${at(12)}&driver=1`)).body.vehicles.filter((v) => v.company.companyId === c.cid);
  assert.equal(driven.length, 2);
  const one = (await call('GET', `${c.pub}/vehicles/${c.rav4.id}?from=${at(10)}&to=${at(12)}&outside=1`)).body;
  assert.equal(one.offer.total, 153400);
  assert.equal((await call('GET', `${c.pub}/vehicles/${c.rav4.id}?from=${at(10, '05:00')}&to=${at(12)}`)).body.why, 'hours');
  assert.equal((await ask(c, { total: 1 })).body.error.code, 'price_changed');
  assert.equal((await ask(c, { outside: true })).status, 400, 'the destination is asked');
  const clientKey = key();
  const booked = await ask(c, { clientKey, total: 118000 });
  assert.deepEqual([booked.status, booked.body.status, booked.body.payment.amount, booked.body.deposit.amount, booked.body.plate], [201, 'pending', 118000, 200000, ''], JSON.stringify(booked.body));
  assert.equal((await ask(c, { clientKey })).body.number, booked.body.number, 'the same key books once');
  // Held while it is being paid: gone from the search.
  assert.equal((await ask(c)).body.error.code, 'vehicle_taken');
  assert.ok(!(await call('GET', `${c.pub}/vehicles?from=${at(10)}&to=${at(12)}`)).body.vehicles.length);
  const mine = (path, body = {}) => call('POST', `${c.pub}/book/${clientKey}/${path}`, { ip: '10.4.0.9', body });
  assert.equal((await mine('paid')).body.payment.status, 'declared');
  assert.equal((await mine('cancel')).body.error.code, 'paid');
  const row = (await c.api('GET', '/rentals?when=pending')).body.rows[0];
  assert.ok(!('tokenHash' in row));
  const ok = await c.api('POST', `/rentals/${row.id}/payment`, { action: 'confirm' });
  assert.deepEqual([ok.body.status, ok.body.due], ['confirmed', 0]);
  const sure = (await call('GET', `${c.pub}/book/${clientKey}`)).body;
  assert.deepEqual([sure.status, sure.plate], ['confirmed', '123 AB 4']);
  assert.equal((await mine('review', { rating: 5 })).body.error.code, 'not_back');
  // Cancelled by the company, by its own rule: half goes back.
  assert.equal((await c.api('POST', `/rentals/${row.id}/cancel`, {})).body.error.code, 'refund_needed');
  const off = await c.api('POST', `/rentals/${row.id}/cancel`, { refund: 59000, refundMethod: 'cash', reason: 'Client empêché' });
  assert.deepEqual([off.body.status, off.body.retained], ['cancelled', 59000]);
  assert.equal((await call('GET', `${c.pub}/book/${clientKey}`)).body.refunded, 59000);
});

test('Rental: a booking not paid for in time frees the vehicle; paid too late, it is taken again or flagged', async () => {
  const c = await company();
  const expire = (number) => { const s = store.list('rental_orders', c.cid, (x) => x.number === number)[0]; store.save('rental_orders', { ...s, holdUntil: new Date(Date.now() - 1000).toISOString() }); };
  const first = key();
  const a = await ask(c, { clientKey: first });
  expire(a.body.number);
  assert.equal((await call('GET', `${c.pub}/book/${first}`)).body.expired, true);
  assert.equal((await call('POST', `${c.pub}/book/${first}/paid`, { body: {} })).body.status, 'pending', 'still free: taken again');
  const row = (await c.api('GET', '/rentals?when=pending')).body.rows[0];
  await c.api('POST', `/rentals/${row.id}/payment`, { action: 'reject' });
  expire(a.body.number);
  assert.equal((await c.rent({ from: at(10), to: at(12) })).status, 201);
  assert.equal((await call('POST', `${c.pub}/book/${first}/paid`, { body: {} })).body.payment.status, 'late');
  assert.equal((await c.api('GET', '/alerts')).body.late.length, 1);
});

test('Rental: only companies checked by the Sika team are in the app', async () => {
  const c = await company({ verified: false });
  assert.equal((await call('GET', `${c.pub}/vehicles`)).body.vehicles.length, 0);
  assert.equal((await ask(c)).status, 403);
  assert.equal((await call('PUT', `/api/platform/companies/${c.cid}/rental-verified`, { token: c.token, body: { verified: true } })).status, 403);
  const poor = await company({ momo: false });
  assert.equal((await ask(poor)).status, 403, 'nothing can be paid in advance without a merchant number');
  const silent = await company();
  await call('PUT', '/api/company', { token: silent.token, body: { phone: '' } });
  assert.equal((await ask(silent)).status, 403, 'nobody books where nobody can be called');
});

test('Rental: a hidden test company shows and books only with the test code of the app', async () => {
  const c = await company();
  const own = store.getCompany(c.cid);
  store.saveCompany({ ...own, appVisible: false, testVenue: true });
  const seen = async (code) => (await call('GET', '/api/public/rentals', { code })).body.vehicles.filter((v) => v.company.companyId === c.cid).length;
  assert.deepEqual([await seen(), await seen('ESSAI1234ABCD')], [0, 2]);
  assert.equal((await ask(c)).status, 403);
  const body = { clientKey: key(), customer: { name: 'Merveille', phone: '06 611 11 11' }, from: at(10), to: at(12), vehicleId: c.rav4.id, pay: 'mtn' };
  assert.equal((await call('POST', `${c.pub}/book`, { code: 'ESSAI1234ABCD', body })).status, 201);
});

test('Rental: a driver with an account sees their own runs, without the money', async () => {
  const c = await company();
  await c.rent({ withDriver: true });
  await c.rent({ from: at(8), to: at(9) });
  const made = await call('POST', '/api/members', { token: c.token, body: { name: 'Jean Mabiala', phone: '+242065551122', password: 'Password123', role: 'driver' } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const login = await call('POST', '/api/auth/login', { ip: '10.3.0.1', body: { phone: '+242065551122', password: 'Password123' } });
  const mine = await call('GET', `${m}/missions`, { token: login.body.token });
  assert.deepEqual([mine.status, mine.body.rows.length, 'total' in mine.body.rows[0]], [200, 1, false], JSON.stringify(mine.body));
  assert.equal((await call('GET', `${m}/rentals`, { token: login.body.token })).status, 403);
});

test('Rental: colour, trim, equipment, and a vehicle whose plate is not known yet', async () => {
  const c = await company();
  const prado = { brand: 'Toyota', model: 'Prado', trim: 'VX', year: 2024, color: 'pearl', equipment: ['sunroof', 'awd'], category: 'suv', seats: 7, priceSelf: 100000, deposit: 500000, insuranceUntil: day(300), onApp: true };
  const [a, b] = [await c.make('vehicles', prado), await c.make('vehicles', prado)]; // two alike, no plate yet: not a duplicate
  assert.deepEqual([a.plate, a.equipment], ['', ['awd', 'sunroof']]);
  assert.equal((await c.api('POST', '/vehicles', { ...prado, equipment: ['wings'] })).status, 400);
  assert.equal((await c.api('POST', '/vehicles', { ...prado, plate: '--' })).status, 400);
  const shown = async () => (await call('GET', `${c.pub}/vehicles`)).body.vehicles.filter((v) => v.model === 'Prado');
  assert.equal((await shown()).length, 0);
  assert.equal((await call('GET', `${c.pub}/vehicles/${a.id}`)).status, 404);
  assert.equal((await ask(c, { vehicleId: a.id })).status, 404);
  const no = await c.rent({ vehicleId: a.id });
  assert.deepEqual([no.status, no.body.error?.code || no.body.code], [409, 'no_plate'], JSON.stringify(no.body));
  assert.equal((await c.api('GET', `/availability?from=${at(3)}&to=${at(5)}`)).body.vehicles.find((v) => v.id === a.id).free, false);
  // The company gives the plate: the vehicle can be rented.
  assert.equal((await c.api('PUT', `/vehicles/${a.id}`, { plate: '555 pr 1' })).body.plate, '555 PR 1');
  assert.equal((await c.api('PUT', `/vehicles/${b.id}`, { plate: '555-PR-1' })).status, 409);
  assert.equal((await c.api('PUT', `/vehicles/${a.id}`, { plate: '' })).status, 400);
  const [seen] = await shown();
  assert.deepEqual([seen.id, seen.trim, seen.color.fr, seen.equipment.map((x) => x.fr)], [a.id, 'VX', 'Blanc nacré', ['4 roues motrices', 'Toit ouvrant']]);
  assert.ok(!JSON.stringify(seen).includes('555'), 'the plate is given once booked');
  assert.equal((await c.rent({ vehicleId: a.id })).status, 201);
});
