// Before the launch only the Sika team opens accounts; it can open the sign-ups to all by itself.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { testStore } from './pg.js';
import { createApp } from '../src/app.js';
import { platformSettings } from '../src/billing.js';

let [server, base, store, team, owner, cid] = [];
const call = async (method, url, { token, body } = {}) => {
  const res = await fetch(base + url, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) } });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
let n = 0;
const signUp = () => { n += 1; return call('POST', '/api/auth/register', { body: { companyName: `Lieu ${n}`, name: 'Patron', email: `patron${n}@test.io`, password: 'Password123', establishmentType: 'restaurant' } }); };
const settings = (body, token = team) => call('PUT', '/api/platform/settings', { token, body });

before(async () => {
  store = testStore();
  server = http.createServer(createApp({ store, superAdmins: ['patron1@test.io'], publicDir: new URL('../public', import.meta.url).pathname }));
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  team = (await signUp()).body.token;
  const o = (await signUp()).body;
  owner = o.token; cid = o.company.id;
  store.remove('platform_settings', 'platform', 'settings'); // a site where nothing was ever set
});
after(() => { server.close(); store.close(); });

test('Sign-up: on request unless the team opens it', async () => {
  assert.equal(platformSettings(store).signup, 'request');
  const before = store.listCompanies().length;
  const no = await signUp();
  assert.deepEqual([no.status, no.body.error.code], [403, 'signup_on_request']);
  assert.match(no.body.error.message, /sur demande.* \/ .*on request/);
  assert.equal(store.listCompanies().length, before);
  assert.equal((await settings({ signup: 'open' })).body.signup, 'open');
  assert.equal((await call('GET', '/api/public/signup')).body.open, true);
  assert.equal((await signUp()).status, 201);
  // Saving prices alone, or nonsense, leaves the choice as it is.
  assert.equal((await settings({ prices: { pro: 1000 } })).body.signup, 'open');
  assert.equal((await settings({ signup: 'tous' })).body.signup, 'open');
  assert.equal((await settings({ signup: 'request' })).body.signup, 'request');
  assert.equal((await signUp()).status, 403);
});

test('Sign-up: only the team changes the setting; visitors read the WhatsApp numbers and nothing else', async () => {
  assert.equal((await settings({ signup: 'open' }, owner)).status, 403);
  assert.equal((await settings({ signup: 'open' }, '')).status, 401);
  assert.deepEqual((await call('GET', '/api/public/signup')).body, { open: false, whatsapp: [] });
  await settings({ contact: { phone: '+242060000001', email: 'equipe@test.io', whatsapp: '+242060000002', whatsapp2: '+242060000003' } });
  assert.deepEqual((await call('GET', '/api/public/signup')).body, { open: false, whatsapp: ['+242060000002', '+242060000003'] });
  // The same number twice, or one that WhatsApp could not call, gives no broken link.
  await settings({ contact: { whatsapp: '06 000', whatsapp2: '+242060000003' } });
  assert.deepEqual((await call('GET', '/api/public/signup')).body.whatsapp, ['+242060000003']);
  // What venues read to pay stays where it was.
  assert.equal((await call('GET', '/api/plans', { token: owner })).body.payment.contact.phone, '+242060000001');
});

test('Sign-up: the team, staff and known owners go on as before', async () => {
  assert.equal((await call('POST', '/api/auth/login', { body: { email: 'patron2@test.io', password: 'Password123' } })).status, 200);
  const made = await call('POST', '/api/platform/companies', { token: team, body: { companyName: 'Chez Mami', ownerName: 'Mami Ngoma', phone: '+242061112233', city: 'Brazzaville', establishmentType: 'restaurant', currency: 'XAF', trialDays: 14 } });
  assert.equal(made.status, 201);
  assert.equal(store.getCompany(made.body.id).appReview, undefined); // approved from the start
  const login = await call('POST', '/api/auth/login', { body: { phone: '+242061112233', password: made.body.password } });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.mustChangePassword, true);
  assert.equal((await call('POST', '/api/members', { token: owner, body: { name: 'Junior', phone: '+242064445566', role: 'manager', password: 'Password123' } })).status, 201);
  const second = await call('POST', '/api/sites', { token: owner, body: { name: 'Lieu bis', establishmentType: 'bar' } });
  assert.equal(second.status, 201);
  assert.equal(store.listCompanies().find((c) => c.name === 'Lieu bis').appReview.status, 'pending');
  assert.equal(store.getCompany(cid).name, 'Lieu 2');
});
