// A test hotel, « Hôtel Mayombe », made through the API of a running server (like the lounge and the club).
// Accounts: owner +242 06 900 40 01 (proprietaire@hotelmayombe.test), manager +242 06 900 40 02,
// accountant +242 06 900 40 03, same password. The rest of the team signs with a code on the shared screens.
// The password is never written here: PASSWORD=… or, without it, one is drawn. OUT=<file> receives the access note.
// No Mobile Money number on purpose: nobody could send it money.
// Usage: BASE=http://localhost:3000 OUT=acces.txt node scripts/demo-hotel.js   (does nothing if the hotel is there)
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openStore } from '../src/db.js';
import { setSubscription } from '../src/billing.js';
import { storageKey } from '../src/collections.js';
import { nightOf } from '../src/venue.js';

const BASE = (process.env.BASE || 'http://localhost:3000').replace(/\/+$/, '');
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const NAME = 'Hôtel Mayombe';
const EMAIL = 'proprietaire@hotelmayombe.test';
const OWNER = '+242 06 900 40 01';
const MANAGER = '+242 06 900 40 02';
const ACCOUNTANT = '+242 06 900 40 03';

// The premium offer is set in the database directly, as open-test-venues.js does.
const store = openStore(path.join(root, 'data', 'sika-suite.db'));
if (store.getUserByEmail(EMAIL)) {
  console.log(`${NAME} : déjà là (${EMAIL}).`);
  store.close();
  process.exit(0);
}

const password = process.env.PASSWORD || `Mayombe-${randomBytes(6).toString('base64url')}`;
const call = async (m, p, body, token) => {
  const r = await fetch(BASE + p, { method: m, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => null);
  if (r.status >= 400) throw new Error(`${m} ${p} ${r.status} ${JSON.stringify(j)}`);
  return j;
};
// An older server knows no hotel: stop before creating anything.
await call('GET', '/api/public/hotels');

const day = (d) => new Date(Date.parse(`${nightOf()}T12:00:00Z`) + d * 864e5).toISOString().slice(0, 10);
const reg = await call('POST', '/api/auth/register', { companyName: NAME, name: 'Clarisse Moukala', email: EMAIL, phone: OWNER, password, currency: 'XAF', language: 'fr', establishmentType: 'hotel' });
const T = reg.token;
const api = (m, p, b) => call(m, `/api/m/hotel${p}`, b, T);

const cover = path.join(root, 'scripts', 'demo-img', 'hotel-cover.jpg');
await call('PUT', '/api/company', { cover: `data:image/jpeg;base64,${fs.readFileSync(cover).toString('base64')}`, online: { origin: { lat: -4.2694, lng: 15.2832 } }, hours: 'Réception ouverte 24 h/24', address: 'Avenue Foch, Centre-ville, Brazzaville', phone: '+242 06 900 40 00', description: 'Hôtel d’essai : chambres, prix et clients sont fictifs.' }, T);
await call('POST', '/api/members', { name: 'Grâce Malonga', phone: MANAGER, role: 'manager', password }, T);
await call('POST', '/api/members', { name: 'Prosper Itoua', phone: ACCOUNTANT, role: 'accountant', password }, T);
// The team, by name, with the monthly wage. Whoever signs on a shared screen has a code.
const codes = [];
const wages = [];
for (const [name, role, job, wage, phone] of [
  ['Grâce Malonga', 'manager', 'gérante', 350000, MANAGER], ['Merveille Okemba', 'receptionist', 'réception, jour', 150000, '+242 06 900 40 11'],
  ['Christ Nganga', 'receptionist', 'réception, nuit', 160000, '+242 06 900 40 12'], ['Joëlle Makosso', 'cashier', 'caisse', 140000, '+242 06 900 40 13'],
  ['Pauline Bouesso', 'housekeeper', 'ménage', 100000, '+242 06 900 40 14'], ['Nadège Tsiba', 'housekeeper', 'ménage', 100000, '+242 06 900 40 15'],
  ['Mireille Samba', 'cook', 'cuisine', 130000, '+242 06 900 40 16'], ['Junior Bakala', 'porter', 'bagages', 90000, '+242 06 900 40 17'],
  ['Patrice Bakékolo', 'technician', 'entretien', 130000, '+242 06 900 40 18'], ['Ulrich Samba', 'security', 'sécurité', 100000, '+242 06 900 40 19'],
]) {
  const person = await api('POST', '/staff', { name, role, phone, active: true });
  const pin = await api('POST', `/staff/${person.id}/pin`, {}).then((r) => r.pin, (err) => { if (!/ 409 /.test(err.message)) throw err; return null; });
  codes.push(`${name} (${job}) : ${pin || 'pas de code nécessaire'}`);
  wages.push([person.id, wage]);
}
if (process.env.OUT) {
  fs.writeFileSync(process.env.OUT, `${NAME} (hôtel d'essai, SIKA Suite)

COMPTES
Propriétaire : ${OWNER} ou ${EMAIL}
Gérante : ${MANAGER}
Comptable : ${ACCOUNTANT}
Mot de passe des trois comptes : ${password}

CODES DE L'ÉQUIPE, sur les écrans partagés
${codes.join('\n')}

INSTALLER UN ÉCRAN (Réception ou Ménage)
Sur la page de connexion, touchez « Installer un écran de service », puis connectez-vous avec le compte de la gérante et son code.
`, { mode: 0o600 });
}
await api('PUT', '/settings', { checkin: '14:00', checkout: '11:00', stars: 3, amenities: ['wifi', 'parking', 'restaurant', 'bar', 'generator', 'laundry', 'shuttle', 'reception24'], policy: 'Annulation gratuite jusqu’à la veille.' });

const type = {};
const text = { Standard: 'Climatisation, douche chaude, télévision et bureau.', 'Double confort': 'Climatisation, télévision, minibar et balcon.', Suite: 'Chambre et salon séparés, minibar, baignoire et balcon.' };
for (const x of [
  { name: 'Standard', price: 30000, capacity: 2, beds: '1 grand lit', size: 18, onApp: true },
  { name: 'Double confort', price: 45000, weekendPrice: 50000, capacity: 3, beds: '2 lits', size: 24, breakfast: true, onApp: true },
  { name: 'Suite', price: 90000, capacity: 4, beds: '1 grand lit et 2 petits', size: 42, breakfast: true, onApp: true },
]) type[x.name] = (await api('POST', '/roomtypes', { ...x, description: text[x.name] })).id;
await api('POST', '/rooms/series', { typeId: type.Standard, first: 101, last: 105, floor: '1er étage' });
await api('POST', '/rooms/series', { typeId: type['Double confort'], first: 201, last: 203, floor: '2e étage' });
await api('POST', '/rooms/series', { typeId: type.Suite, first: 301, last: 302, floor: '3e étage' });
const products = {};
for (const [name, price, kind] of [['Petit-déjeuner', 5000, 'food'], ['Eau minérale', 1000, 'drink'], ['Déjeuner ou dîner', 8000, 'food'], ['Soda 33 cl', 1000, 'drink'], ['Bière 65 cl', 1500, 'drink'], ['Blanchisserie', 1000, 'service'], ['Navette aéroport', 10000, 'service']]) products[name] = (await api('POST', '/products', { name, price, kind, available: true })).id;
// Dearer nights around the New Year.
const year = Number(day(0).slice(0, 4));
const feast = day(0) >= `${year}-01-03` ? [`${year}-12-30`, `${year + 1}-01-02`] : [day(0), `${year}-01-02`];
for (const [t, price] of [['Standard', 35000], ['Double confort', 55000], ['Suite', 110000]]) await api('POST', '/rates', { name: 'Fêtes de fin d’année', typeId: type[t], from: feast[0], to: feast[1], price });

// Stays of the past weeks. The API books from today on: each one is made, settled, then moved back in time.
const S = (c) => storageKey('hotel', c);
const back = (v, days) => (Array.isArray(v) ? v.map((x) => back(x, days)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, back(x, days)]))
  : typeof v === 'string' && /^20\d\d-\d\d-\d\d(T[\d:.]+Z)?$/.test(v) ? new Date(Date.parse(v.length > 10 ? v : `${v}T00:00:00Z`) - days * 864e5).toISOString().slice(0, v.length) : v);
const stay = (name, t, from, to, phone, more = {}) => api('POST', '/stays', { name, phone, checkin: day(from), checkout: day(to), typeId: type[t], adults: 1, ...more });
const paid = (total, method) => ({ payments: [{ method, amount: total }] });
for (const [name, t, nights, ago, method, extra] of [
  ['Olivier Kimbembe', 'Standard', 2, 27, 'cash', 'Petit-déjeuner'], ['Tatiana Loemba', 'Double confort', 3, 23, 'card', 'Navette aéroport'], ['Kévin Ibara', 'Standard', 1, 20, 'cash', null],
  ['Bénédicte Ngoma', 'Suite', 2, 17, 'card', 'Déjeuner ou dîner'], ['Fortuné Massamba', 'Standard', 4, 13, 'cash', 'Blanchisserie'], ['Christelle Okemba', 'Double confort', 2, 9, 'cash', 'Petit-déjeuner'],
  ['Dieudonné Loemba', 'Standard', 2, 6, 'cash', 'Bière 65 cl'], ['Gloire Nkounkou', 'Double confort', 1, 3, 'card', null],
]) {
  const usual = { Standard: 30000, 'Double confort': 45000, Suite: 90000 }[t];
  const s = await stay(name, t, 0, nights, `+242 06 41${ago % 10} 22 33`, { rate: usual });
  await api('POST', `/stays/${s.id}/arrive`, { documentKind: 'id', documentNumber: `ESSAI${1000 + ago}` });
  const bill = extra ? await api('POST', `/stays/${s.id}/extras`, { productId: products[extra], qty: 2 }) : s;
  await api('POST', `/stays/${s.id}/pay`, paid(bill.total, method));
  await api('POST', `/stays/${s.id}/depart`, { bill: 'planned' });
  const { id, companyId, ...rest } = store.find(S('orders'), reg.company.id, s.id);
  // Left on day(nights - ago): the money and the invoice carry that day too.
  const moved = back(rest, ago);
  const left = back(rest, ago - nights);
  store.save(S('orders'), { id, companyId, ...moved, paid: left.paid, closedAt: left.closedAt });
  const inv = store.find(S('invoices'), reg.company.id, rest.invoiceId);
  store.save(S('invoices'), { ...back(inv, ago - nights), id: inv.id, companyId, number: inv.number, stay: back(inv.stay, ago) });
  await api('POST', `/rooms/${rest.roomId}/state`, { state: 'clean' });
}
// Today: a guest in the house, one arriving, others later in the week.
const here = await stay('Arsène Mabiala', 'Standard', 0, 3, '+242 06 401 11 22');
await api('POST', `/stays/${here.id}/arrive`, { documentKind: 'passport', documentNumber: 'ESSAI0001' });
await api('POST', `/stays/${here.id}/extras`, { productId: products['Petit-déjeuner'], qty: 1 });
await stay('Lydie Moukala', 'Standard', 0, 2, '+242 06 402 11 22', { source: 'phone' });
await stay('Serge Ngoma', 'Double confort', 1, 4, '+242 06 403 11 22');
await stay('Rachel Mavoungou', 'Suite', 3, 5, '+242 06 404 11 22', { source: 'agency' });

// Wages set by the owner: last month paid in full, one advance this month.
const month = day(0).slice(0, 7);
const lastDay = new Date(Date.parse(`${month}-01T12:00:00Z`) - 864e5).toISOString().slice(0, 10);
const last = lastDay.slice(0, 7);
for (const [id, amount] of wages) {
  await api('PUT', `/accounting/salaries/${id}`, { amount, month: last });
  await api('POST', `/accounting/salaries/${id}/pay`, { method: amount >= 150000 ? 'transfer' : 'cash', month: last, date: lastDay });
}
const accountant = (await api('GET', `/accounting/salaries?month=${month}`)).rows.find((x) => x.name === 'Prosper Itoua');
await api('PUT', `/accounting/salaries/${accountant.id}`, { amount: 200000, month: last });
await api('POST', `/accounting/salaries/${accountant.id}/pay`, { method: 'transfer', month: last, date: lastDay });
await api('POST', `/accounting/salaries/${wages[4][0]}/pay`, { method: 'cash', month, amount: 30000, date: day(0) });
// Expenses: this month's, some still to pay.
for (const [kind, supplier, label, amount, method] of [
  ['rent', 'Bailleur (fictif)', 'Loyer du mois', 600000, 'transfer'], ['utilities', 'Électricité (fictif)', 'Facture d’électricité', 185000, 'cash'], ['utilities', 'Eau (fictif)', 'Facture d’eau', 60000, null],
  ['phone', 'Internet (fictif)', 'Fibre du mois', 45000, 'mobile'], ['goods', 'Marché', 'Petits-déjeuners et repas', 120000, 'cash'], ['goods', 'Dépôt de boissons (fictif)', 'Eau, sodas et bières', 95000, 'cash'],
  ['equipment', 'Linge de maison (fictif)', 'Draps et serviettes', 150000, 'cash'], ['repairs', 'Froid et climatisation (fictif)', 'Entretien des climatiseurs', 80000, null], ['transport', 'Station-service', 'Carburant du groupe et de la navette', 70000, 'cash'],
]) {
  await api('POST', '/accounting/expenses', { kind, supplier, label, amount, date: `${month}-01`, ...(method ? { payment: { method } } : { dueDate: day(10) }) });
}

setSubscription(store, reg.company.id, { plan: 'premium', status: 'active', until: '2036-12-31', note: 'Compte de test' }, 'demo-hotel');
store.close();
console.log(`${NAME} : prêt.`);
