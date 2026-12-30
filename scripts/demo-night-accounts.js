// Two test venues, made through the API of a running server (like "Le Mbongui"):
//   « Le Lounge 242 »      lounge bar with a kitchen          +242 06 900 20 01
//   « VIP Club Brazza »    nightclub (bar only, VIP, bottles)  +242 06 900 30 01
// The password is never written here: PASSWORD=… or, without it, one is drawn for each venue and shown once.
// Each has its team by name, and a manager's account (same password): +242 06 900 20 02, +242 06 900 30 02.
// Usage: BASE=http://localhost:3000 node scripts/demo-night-accounts.js   (does nothing for a venue already there)
// Then `node scripts/open-test-venues.js`: they signed up like anyone, and wait for an approval to show in the app.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const IMG = path.join(root, 'scripts', 'demo-img');
const BASE = (process.env.BASE || 'http://localhost:3000').replace(/\/+$/, '');
const call = async (m, p, body, token) => {
  const r = await fetch(BASE + p, { method: m, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => null);
  if (r.status >= 400) throw new Error(`${m} ${p} ${r.status} ${JSON.stringify(j)}`);
  return j;
};
const photo = (n) => (n && fs.existsSync(`${IMG}/${n}.jpg`) ? { photo: { name: `${n}.jpg`, type: 'image/jpeg', data: `data:image/jpeg;base64,${fs.readFileSync(`${IMG}/${n}.jpg`).toString('base64')}` } } : {});
const pad2 = (n) => String(n).padStart(2, '0');
const day = (d) => { const x = new Date(); x.setDate(x.getDate() + d); return `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())}`; };
const nextDays = (weekdays, count) => { const out = []; for (let d = 0; out.length < count && d < 40; d++) { const x = new Date(); x.setDate(x.getDate() + d); if (weekdays.includes(x.getDay())) out.push(day(d)); } return out; };

const newPassword = (name) => process.env.PASSWORD || `${name}-${randomBytes(6).toString('base64url')}`;

const VENUES = [
  {
    key: 'lounge', email: 'proprietaire@lounge242.test', phone: '+242 06 900 20 01', managerPhone: '+242 06 900 20 02', password: newPassword('Lounge'),
    company: { companyName: 'Le Lounge 242', name: 'Rodrigue Massamba', establishmentType: 'lounge' },
    settings: { currency: 'XAF', address: 'Boulevard Denis Sassou Nguesso, Mpila, Brazzaville', phone: '+242 06 642 42 42', kitchen: true, hours: 'Mardi – dimanche, 17h – 2h', description: 'Lounge bar avec cuisine : grillades, cocktails signature, carrés VIP et DJ le week-end.' },
    team: [['Grâce Malonga', 'manager'], ['Christ Nganga', 'cashier'], ['Junior Bakala', 'barman'], ['Merveille Okemba', 'server'], ['Maman Pauline Bouesso', 'cook']],
    categories: ['Grillades & tapas', 'Plats', 'Cocktails signature', 'Bières & softs', 'Bouteilles'],
    products: [
      ['Grillades & tapas', 'Brochettes de bœuf (×5)', 4000, 'food', 'brochettes', 'Viande de bœuf', 0.3], ['Grillades & tapas', 'Ailes de poulet pili-pili', 4500, 'food', 'demi-poulet'],
      ['Grillades & tapas', 'Beignets de poisson', 3500, 'food', 'beignets-poisson'], ['Grillades & tapas', 'Alloco', 1500, 'food', 'plantain'], ['Grillades & tapas', 'Frites maison', 1500, 'food', 'frites'],
      ['Plats', 'Poulet braisé entier', 9000, 'food', 'poulet-braise', 'Poulet entier', 1], ['Plats', 'Tilapia braisé', 7500, 'food', 'tilapia'], ['Plats', 'Côtes de porc braisées', 6500, 'food', 'cotes-porc'],
      ['Cocktails signature', 'Mpila Sunset', 5000, 'cocktail', 'bissap'], ['Cocktails signature', 'Gingembre Mule', 5000, 'cocktail', 'gingembre'], ['Cocktails signature', 'Mojito', 4500, 'cocktail'],
      ['Bières & softs', 'Ngok 65 cl', 1500, 'beer', 'ngok', 'Ngok 65 cl', 1], ['Bières & softs', 'Primus 65 cl', 1500, 'beer', 'primus', 'Primus 65 cl', 1], ['Bières & softs', 'Coca-Cola 33 cl', 1000, 'soft', 'coca'], ['Bières & softs', 'Eau minérale', 1000, 'soft', 'eau'],
      ['Bouteilles', 'Moët & Chandon Impérial', 85000, 'bottle', null, 'Moët Impérial 75 cl', 1], ['Bouteilles', 'Hennessy VS', 70000, 'bottle', null, 'Hennessy VS 70 cl', 1], ['Bouteilles', 'Johnnie Walker Black Label', 60000, 'bottle'],
      ['Bouteilles', 'Vin rouge (bouteille)', 18000, 'wine', 'vin'],
    ],
    stock: [['Viande de bœuf', 'kg', 12, 4, 4500], ['Poulet entier', 'unit', 20, 6, 3500], ['Ngok 65 cl', 'bottle', 96, 48, 650], ['Primus 65 cl', 'bottle', 72, 48, 650], ['Moët Impérial 75 cl', 'bottle', 6, 4, 42000], ['Hennessy VS 70 cl', 'bottle', 3, 4, 33000]],
    tables: [...[1, 2, 3, 4, 5, 6].map((i) => ({ name: `Table ${i}`, zone: 'Lounge', seats: 4 })), ...[7, 8, 9, 10].map((i) => ({ name: `Table ${i}`, zone: 'Terrasse', seats: 4 })),
      { name: 'Carré VIP 1', zone: 'Carré VIP', seats: 8, vip: true }, { name: 'Carré VIP 2', zone: 'Carré VIP', seats: 10, vip: true }],
    events: [[[5], 'After-work du vendredi', 0], [[6], 'Samedi DJ Live', 0]],
  },
  {
    key: 'club', email: 'proprietaire@vipclub.test', phone: '+242 06 900 30 01', managerPhone: '+242 06 900 30 02', password: newPassword('Club'),
    company: { companyName: 'VIP Club Brazza', name: 'Hervé Tsiba', establishmentType: 'nightclub' },
    settings: { currency: 'XAF', address: 'Avenue de la Paix, Poto-Poto, Brazzaville', phone: '+242 06 777 24 24', hours: 'Jeudi – samedi, 23h – 5h', description: 'Boîte de nuit : DJ résidents, carrés VIP, service bouteilles.' },
    team: [['Grâce Malonga', 'manager'], ['Christ Nganga', 'cashier'], ['Junior Bakala', 'barman'], ['Merveille Okemba', 'server']],
    categories: ['Bouteilles', 'Cocktails', 'Bières & softs', 'Shots'],
    products: [
      ['Bouteilles', 'Moët & Chandon Impérial', 120000, 'bottle', null, 'Moët Impérial 75 cl', 1], ['Bouteilles', 'Moët Ice Impérial', 150000, 'bottle'], ['Bouteilles', 'Veuve Clicquot', 140000, 'bottle'],
      ['Bouteilles', 'Hennessy VS', 90000, 'bottle', null, 'Hennessy VS 70 cl', 1], ['Bouteilles', 'Hennessy XO', 350000, 'bottle'], ['Bouteilles', 'Johnnie Walker Black Label', 80000, 'bottle'], ['Bouteilles', 'Absolut Vodka', 60000, 'bottle'],
      ['Cocktails', 'Mojito', 5000, 'cocktail'], ['Cocktails', 'Sex on the beach', 5000, 'cocktail', 'bissap'], ['Cocktails', 'Vodka Red Bull', 6000, 'cocktail'],
      ['Bières & softs', 'Heineken 33 cl', 2500, 'beer', null, 'Heineken 33 cl', 1], ['Bières & softs', 'Ngok 65 cl', 2000, 'beer', 'ngok'], ['Bières & softs', 'Red Bull', 3000, 'soft'], ['Bières & softs', 'Coca-Cola 33 cl', 1500, 'soft', 'coca'], ['Bières & softs', 'Eau minérale', 1500, 'soft', 'eau'],
      ['Shots', 'Shot tequila', 3000, 'spirit'], ['Shots', 'Shot Jägermeister', 3500, 'spirit'],
    ],
    stock: [['Moët Impérial 75 cl', 'bottle', 18, 12, 42000], ['Hennessy VS 70 cl', 'bottle', 9, 10, 33000], ['Heineken 33 cl', 'bottle', 160, 72, 900]],
    tables: [...[1, 2, 3, 4].map((i) => ({ name: `Table ${i}`, zone: 'Bar', seats: 4 })), ...[1, 2, 3, 4, 5, 6].map((i) => ({ name: `Carré VIP ${i}`, zone: 'Piste', seats: 6, vip: true })),
      { name: 'Carré VIP 7', zone: 'Mezzanine VIP', seats: 10, vip: true }, { name: 'Carré VIP 8', zone: 'Mezzanine VIP', seats: 14, vip: true }],
    events: [[[4], 'Jeudi Afro Vibes', 5000], [[5], 'Vendredi Ndombolo Night', 10000], [[6], 'Samedi Prestige', 15000]],
  },
];

const NAMES = ['Arsène Mabiala', 'Bénédicte Ngoma', 'Christelle Okemba', 'Dieudonné Loemba', 'Exaucé Bouanga', 'Fortuné Massamba', 'Gloire Nkounkou', 'Joëlle Makosso', 'Kévin Ibara', 'Lydie Moukala', 'Mireille Samba', 'Nadège Tsiba', 'Olivier Kimbembe', 'Patrice Bakékolo', 'Rachel Mavoungou', 'Serge Ngoma', 'Tatiana Loemba', 'Ulrich Samba'];

for (const v of VENUES) {
  // Taken phone or e-mail: the venue is there already.
  const reg = await call('POST', '/api/auth/register', { ...v.company, email: v.email, phone: v.phone, password: v.password }).catch((err) => { if (/ 409 /.test(err.message)) return null; throw err; });
  if (!reg) { console.log(`${v.company.companyName} : déjà là (${v.phone}).`); continue; }
  const T = reg.token;
  const M = '/api/m/bar';
  await call('PUT', '/api/company', { ...v.settings, mobileMoney: { mtn: { enabled: true, merchant: v.settings.phone, name: v.company.companyName.toUpperCase() }, airtel: { enabled: true, merchant: v.settings.phone.replace('06', '05'), name: v.company.companyName.toUpperCase() } } }, T);
  // The team, by name; only the manager also has an account.
  for (const [name, role] of v.team) {
    if (role === 'manager') await call('POST', '/api/members', { name, phone: v.managerPhone, role, password: v.password }, T);
    await call('POST', `${M}/staff`, { name, role, phone: '', active: true }, T);
  }
  const stock = {};
  for (const [name, unit, qty, minQty, unitCost] of v.stock) stock[name] = (await call('POST', `${M}/stock`, { name, unit, qty, minQty, unitCost, supplier: 'Cave du Plateau' }, T)).id;
  const cats = {};
  for (const [i, name] of v.categories.entries()) cats[name] = (await call('POST', `${M}/categories`, { name, sortOrder: i + 1 }, T)).id;
  const products = {};
  for (const [cat, name, price, kind, ph, st, q] of v.products) {
    products[name] = await call('POST', `${M}/products`, { name, categoryId: cats[cat], price, kind, available: true, cost: Math.round(price * 0.4), ...photo(ph), ...(st ? { stockItemId: stock[st], qtyPerUnit: q } : {}) }, T);
  }
  const tables = {};
  for (const tb of v.tables) tables[tb.name] = (await call('POST', `${M}/tables`, tb, T)).id;
  // Events of the coming nights, and table reservations for them.
  const events = {};
  for (const [wd, name, price] of v.events) {
    for (const date of nextDays(wd, 3)) events[date] = (await call('POST', `${M}/events`, { name, date, status: 'planned', ticketPrice: price, capacity: v.key === 'club' ? 450 : 0 }, T)).id;
  }
  let k = 0;
  for (const [date, eventId] of Object.entries(events)) {
    for (const tname of Object.keys(tables).filter((x) => x.includes('VIP') || x.startsWith('Carré') || x.startsWith('Box')).slice(0, 3)) {
      await call('POST', `${M}/reservations`, { name: NAMES[k++ % NAMES.length], phone: `+242 06 ${400 + k} 11 22`, date, time: v.key === 'club' ? '23:30' : '21:00', people: 6, tableId: tables[tname], eventId, status: 'confirmed', notes: k % 3 ? '' : 'Anniversaire : cierges sur la bouteille' }, T);
    }
  }
  // Tables at work: one paid, others open.
  const order = (table, items) => call('POST', `${M}/orders`, { tableId: tables[table], items: items.map(([name, qty]) => ({ productId: products[name].id, qty })) }, T);
  if (v.key === 'lounge') {
    const a = await order('Table 2', [['Brochettes de bœuf (×5)', 2], ['Alloco', 2], ['Ngok 65 cl', 4]]);
    await call('POST', `${M}/orders/${a.id}/pay`, { payments: [{ method: 'cash', amount: a.total }] }, T);
    const vip = await order('Carré VIP 1', [['Moët & Chandon Impérial', 1], ['Mojito', 3]]);
    await call('POST', `${M}/orders/${vip.id}/pay`, { payments: [{ method: 'mobile', provider: 'mtn', amount: vip.total }] }, T);
    await order('Table 4', [['Poulet braisé entier', 1], ['Frites maison', 2], ['Mpila Sunset', 2]]);
    await order('Table 7', [['Primus 65 cl', 3], ['Beignets de poisson', 1]]);
    await order('Carré VIP 2', [['Hennessy VS', 1], ['Coca-Cola 33 cl', 4], ['Ailes de poulet pili-pili', 2]]);
  } else {
    const a = await order('Carré VIP 2', [['Moët & Chandon Impérial', 1]]);
    await call('POST', `${M}/orders/${a.id}/pay`, { payments: [{ method: 'cash', amount: a.total }] }, T);
    await order('Carré VIP 7', [['Moët Ice Impérial', 1], ['Hennessy VS', 1], ['Red Bull', 6]]);
    await order('Carré VIP 4', [['Johnnie Walker Black Label', 1], ['Coca-Cola 33 cl', 4]]);
    await order('Table 1', [['Heineken 33 cl', 4], ['Shot tequila', 4]]);
  }
  console.log(`${v.company.companyName} : prêt. ${v.phone} / ${v.password}`);
}
