// A venue that signs up stays out of the Sika app until the Sika team approves it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { testStore } from './pg.js';
import { createApp } from '../src/app.js';
import { subscribe } from '../src/push.js';

const CODE = 'ESSAI-1234-ABCD';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
let [server, base, store, team] = [];
let n = 0;
const call = async (method, url, { token, body, code, visit } = {}) => {
  const res = await fetch(base + url, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: {
    'content-type': 'application/json', 'x-forwarded-for': `10.7.0.${n}`, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(code ? { 'x-sika-test': code } : {}), ...(visit ? { 'x-sika-visit': visit } : {}) } });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const ok = async (...args) => { const r = await call(...args); assert.ok(r.status < 300, `${args[0]} ${args[1]} ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const HOURS = Array.from({ length: 7 }, () => ({ open: '00:00', close: '00:00' }));
const guest = (key) => ({ clientKey: `cle-du-telephone-${key}`, customer: { name: 'Awa', phone: '064442211' } });

/** Someone signs up by themselves and prepares everything: menu, table, online orders. */
async function signUp(type = 'restaurant') {
  n += 1;
  const reg = await ok('POST', '/api/auth/register', { body: { companyName: `Nouveau ${n}`, name: 'Patron', email: `nouveau${n}@test.io`, password: 'Password123', establishmentType: type } });
  const v = { token: reg.token, id: reg.company.id, review: reg.company.appReview, slug: `nouveau-${n}`, name: `Nouveau ${n}` };
  if (type === 'hotel') {
    await ok('PUT', '/api/company', { token: v.token, body: { mobileMoney: { mtn: { enabled: true, merchant: '000111', name: 'H' } } } });
    await ok('POST', '/api/m/hotel/rooms', { token: v.token, body: { name: '101', typeId: (await ok('POST', '/api/m/hotel/roomtypes', { token: v.token, body: { name: 'Standard', price: 30000, capacity: 2, onApp: true } })).id } });
    return { ...v, pub: `/api/public/hotel/${v.id}` };
  }
  const mod = type === 'restaurant' ? 'restaurant' : 'bar';
  const category = await ok('POST', `/api/m/${mod}/categories`, { token: v.token, body: { name: 'Plats' } });
  const product = await ok('POST', `/api/m/${mod}/products`, { token: v.token, body: { name: `Saka-saka ${n}`, price: 3000, kind: 'food', categoryId: category.id, available: true } });
  await ok('POST', `/api/m/${mod}/tables`, { token: v.token, body: { name: 'T1', seats: 4 } });
  await ok('PUT', '/api/company', { token: v.token, body: { online: { enabled: true, slug: v.slug, takeaway: true, payOnPickup: true, schedule: HOURS } } });
  const [{ key }] = await ok('GET', `/api/m/${mod}/qr-codes`, { token: v.token });
  return { ...v, product, key, pub: `/api/public/${mod}/${v.id}` };
}
/** Where a guest can meet the venue from afar. */
async function seen(v, code) {
  const get = async (url) => (await call('GET', url, { code })).body;
  const day = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
  const all = await get('/api/public/directory');
  const found = await get(`/api/public/directory?q=${encodeURIComponent(v.product.name)}`);
  return {
    list: all.venues.some((x) => x.companyId === v.id), nights: all.nights.some((x) => x.venue.companyId === v.id),
    search: found.dishes.some((x) => x.venue.companyId === v.id) || found.venues.some((x) => x.companyId === v.id),
    videos: (await get('/api/public/videos')).videos.some((x) => x.company.companyId === v.id),
    ads: (await get('/api/ads?placement=app_featured')).some((x) => x.venue.slug === v.slug) || (await get('/api/ads?placement=app_home')).some((x) => x.title === v.name),
    page: (await call('GET', `/api/public/venue/${v.slug}`, { code })).status === 200, menu: (await call('GET', `${v.pub}/menu`, { code })).status === 200,
    order: (await call('POST', `${v.pub}/order`, { code, body: { ...guest(`o${n}-${Math.random()}`.replace('.', '')), mode: 'takeaway', payment: 'counter', items: [{ productId: v.product.id, qty: 1 }] } })).status === 201,
    booking: (await call('POST', `${v.pub}/book`, { code, body: { ...guest(`b${n}-${Math.random()}`.replace('.', '')), date: day, time: '20:00', people: 2 } })).status === 201,
  };
}
const everywhere = (yes, over = {}) => ({ list: yes, nights: yes, search: yes, videos: yes, ads: yes, page: yes, menu: yes, order: yes, booking: yes, ...over });
/** A night, a published video and a banner, so that each of them has something to hide. */
async function dress(v) {
  const c = store.getCompany(v.id);
  store.saveCompany({ ...c, testVenue: true }); // the videos are still being tried there
  const day = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
  await ok('POST', '/api/m/bar/events', { token: v.token, body: { name: 'Afro', date: day, time: '22:00', status: 'planned' } });
  v.video = store.insert('videos', { companyId: v.id, status: 'published', caption: 'Ici', action: 'order', key: 'k', publishedAt: new Date().toISOString() }).id;
  await ok('POST', '/api/platform/ads', { token: team, body: { title: v.name, image: PNG, companyId: v.id, placements: ['app_home', 'app_featured'] } });
}
const decide = (v, body, token = team) => call('PUT', `/api/platform/companies/${v.id}/app-review`, { token, body });
const waiting = async () => (await ok('GET', '/api/platform/approvals', { token: team }));

before(async () => {
  store = testStore();
  server = http.createServer(createApp({ store, testCode: CODE, superAdmins: ['equipe@test.io'], publicDir: new URL('../public', import.meta.url).pathname }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  team = (await ok('POST', '/api/auth/register', { body: { companyName: 'Sika', name: 'Équipe', email: 'equipe@test.io', password: 'Password123', establishmentType: 'bar' } })).token;
});
after(async () => { await new Promise((r) => server.close(r)); store.close(); });

test('Approval: whoever signs up is nowhere in the app, then everywhere once approved, then nowhere again', async () => {
  const v = await signUp('lounge');
  assert.deepEqual(v.review, { status: 'pending', reason: '' });
  await dress(v);
  assert.deepEqual(await seen(v), everywhere(false));
  const liked = async () => (await call('POST', `/api/public/videos/${v.video}/like`, { body: { device: 'telephone-de-merveille' } })).status;
  assert.deepEqual([(await fetch(`${base}/v/${v.video}`)).status, await liked()], [404, 404]);
  assert.equal((await decide(v, { publish: true })).status, 200);
  assert.deepEqual(await seen(v), everywhere(true));
  assert.deepEqual([(await fetch(`${base}/v/${v.video}`)).status, await liked()], [200, 200]);
  assert.equal((await ok('GET', '/api/auth/me', { token: v.token })).company.appReview, null);
  // Hidden again: the owner reads why.
  assert.equal((await decide(v, { publish: false, reason: 'Photos à refaire' })).status, 200);
  assert.deepEqual(await seen(v), everywhere(false));
  assert.deepEqual((await ok('GET', '/api/auth/me', { token: v.token })).company.appReview, { status: 'refused', reason: 'Photos à refaire' });
  // The reason is optional, and the owner cannot lift the decision.
  assert.equal((await decide(v, { publish: false })).status, 200);
  await ok('PUT', '/api/company', { token: v.token, body: { appVisible: true, appReview: { status: 'approved' } } });
  assert.equal((await seen(v)).list, false);
});

test('Approval: the QR code of a table works all along, and the owner sees their own page', async () => {
  const v = await signUp();
  const { pass } = await ok('GET', `${v.pub}/visit?table=${v.key}`);
  const menu = await ok('GET', `${v.pub}/menu?table=${v.key}`, { visit: pass });
  assert.deepEqual([menu.onSite, menu.products.length, menu.bookings], [true, 1, false]);
  const order = { ...guest('a-table'), tableId: v.key, visit: pass, payment: 'counter', items: [{ productId: v.product.id, qty: 1 }] };
  const made = await call('POST', `${v.pub}/order`, { body: order });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal((await call('GET', `${v.pub}/track/${made.body.trackingKey}`)).status, 200);
  assert.equal((await call('POST', `${v.pub}/order`, { body: { ...order, ...guest('a-emporter'), mode: 'takeaway' } })).status, 201, 'taken away from the table');
  // A made-up table opens nothing.
  assert.equal((await call('GET', `${v.pub}/menu?table=une-table-inventee`)).status, 404);
  const other = await signUp();
  const page = async (token) => [(await call('GET', `/api/public/venue/${v.slug}`, { token })).status, (await call('GET', `${v.pub}/menu`, { token })).status];
  assert.deepEqual([await page(v.token), await page(team), await page(other.token), await page()], [[200, 200], [200, 200], [404, 404], [404, 404]]);
});

test('Approval: a hotel waits too', async () => {
  const v = await signUp('hotel');
  const sees = async () => [(await ok('GET', '/api/public/hotels')).hotels.some((x) => x.companyId === v.id), (await call('GET', `${v.pub}/rooms`)).status];
  assert.deepEqual(await sees(), [false, 404]);
  assert.equal((await call('POST', `${v.pub}/book`, { body: { ...guest('chambre'), pay: 'mtn' } })).body.error.code, 'bookings_closed');
  await decide(v, { publish: true });
  assert.deepEqual(await sees(), [true, 200]);
});

test('Approval: the venues already there, and those the team makes, have nothing to wait for', async () => {
  const old = await signUp();
  const { appReview, ...before_ } = store.getCompany(old.id); // as saved before this rule
  store.saveCompany(before_);
  const shown = await seen(old);
  assert.deepEqual([shown.list, shown.search, shown.page, shown.menu, shown.order, shown.booking], Array(6).fill(true));
  assert.equal((await waiting()).some((x) => x.id === old.id), false);
  // Hidden by its owner: its own page still opens, as before.
  await ok('PUT', '/api/company', { token: old.token, body: { appVisible: false } });
  assert.deepEqual([(await seen(old)).list, (await seen(old)).page], [false, true]);
  // A hidden test venue, with the test code.
  store.saveCompany({ ...store.getCompany(old.id), testVenue: true });
  assert.deepEqual([(await seen(old)).list, (await seen(old, CODE)).list], [false, true]);
  // One the team already showed can be hidden, then approved.
  await ok('PUT', '/api/company', { token: old.token, body: { appVisible: true } });
  await decide(old, { publish: false });
  assert.equal((await seen(old)).list, false);
  await decide(old, { publish: true });
  assert.equal((await seen(old)).list, true);
  const made = await ok('POST', '/api/platform/companies', { token: team, body: { companyName: 'Par l’équipe', ownerName: 'Patron', ownerEmail: 'parlequipe@test.io', establishmentType: 'nightclub' } });
  assert.equal('appReview' in store.getCompany(made.id), false);
  assert.equal((await ok('GET', '/api/public/directory')).venues.some((x) => x.companyId === made.id), true);
});

test('Approval: a second venue of the same owner waits as well', async () => {
  const v = await signUp();
  await decide(v, { publish: true });
  const site = await ok('POST', '/api/sites', { token: v.token, body: { name: 'Deuxième', establishmentType: 'nightclub' } });
  assert.equal((await ok('GET', '/api/public/directory')).venues.some((x) => x.companyId === site.id), false);
  assert.equal((await waiting()).some((x) => x.id === site.id), true);
});

test('Approval: the team reads who waits and what is missing; nobody else can', async () => {
  const v = await signUp();
  await ok('PUT', '/api/company', { token: v.token, body: { phone: '06 444 22 11', address: 'Bacongo, Brazzaville' } });
  const row = (await waiting()).find((x) => x.id === v.id);
  assert.equal((await ok('GET', '/api/platform/waiting', { token: team })).approvals, (await waiting()).filter((x) => x.status === 'pending').length);
  assert.deepEqual([row.name, row.establishmentType, row.city, row.status, row.owner], [v.name, 'restaurant', 'Bacongo, Brazzaville', 'pending', { name: 'Patron', phone: '', email: `nouveau${n}@test.io` }]);
  assert.ok(row.createdAt);
  assert.deepEqual(row.missing.map((x) => x.fr), ['Position sur la carte', 'Logo', 'Photo de couverture', 'Présentation']);
  for (const token of [v.token, '']) {
    const denied = token ? 403 : 401;
    for (const path of ['approvals', 'waiting']) assert.equal((await call('GET', `/api/platform/${path}`, { token })).status, denied);
    assert.equal((await decide(v, { publish: true }, token)).status, denied);
  }
  assert.equal((await decide(v, { publish: 'oui' })).status, 400);
  assert.equal((await decide({ id: 'inconnu' }, { publish: true })).status, 404);
  assert.equal((await seen(v)).list, false);
});

test('Approval: the phones of the team ring at a sign-up, the owner’s at the answer', async () => {
  const phone = (name) => { const e = crypto.createECDH('prime256v1'); e.generateKeys(); return { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: e.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } }; };
  const rung = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, o) => { if (!String(url).startsWith('https://fcm.')) return real(url, o); rung.push(String(url).split('/').pop()); return new Response(null, { status: 201 }); };
  try {
    subscribe(store, store.getUserByEmail('equipe@test.io'), phone('equipe'));
    const v = await signUp();
    subscribe(store, store.getUserByEmail(`nouveau${n}@test.io`), phone('patron'));
    assert.deepEqual(rung, ['equipe']);
    await decide(v, { publish: true });
    assert.deepEqual(rung, ['equipe', 'patron']);
  } finally { globalThis.fetch = real; }
});
