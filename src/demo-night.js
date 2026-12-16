// Public demo venues for the night: "Le Kintélé Lounge" (lounge bar with a kitchen) and
// "Club Mosaïque" (nightclub: everything made at the bar, VIP tables, bottle service, no kitchen).
// Fictional places in Brazzaville, with about 75 days of generated history (seeded, so the
// same every day), rebuilt once a day like the restaurant (src/demo.js). Visitors never touch
// them: each one gets a private copy (src/sandbox.js).
import fs from 'node:fs';
import path from 'node:path';
import { newId, newToken, hashPassword } from './security.js';

const MOD = 'bar';
const S = (c) => `${MOD}_${c}`;
const DAYS = 75;
const pad2 = (n) => String(n).padStart(2, '0');
const localDay = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = ['Arsène', 'Bénédicte', 'Christelle', 'Dieudonné', 'Exaucé', 'Fortuné', 'Gloire', 'Hermione', 'Ibrahim', 'Joëlle', 'Kévin', 'Lydie', 'Mireille', 'Nadège', 'Olivier', 'Patrice', 'Rachel', 'Serge', 'Tatiana', 'Ulrich', 'Vanessa', 'Wilfrid', 'Yolande', 'Zita', 'Brice', 'Carine', 'Déo', 'Elvire', 'Franck', 'Grâce'];
const LAST = ['Mabiala', 'Ngoma', 'Okemba', 'Loemba', 'Bouanga', 'Massamba', 'Nkounkou', 'Makosso', 'Ibara', 'Moukala', 'Samba', 'Tsiba', 'Kimbembe', 'Bakékolo', 'Mavoungou'];

// [category, name, price, kind, photo, description, cost, popularity, stock item, qty per unit]
const LOUNGE = {
  name: 'Le Kintélé Lounge', seed: 4242, accent: '#7c3aed',
  description: 'Lounge bar avec cuisine : grillades, tapas africaines, cocktails signature et bouteilles, DJ le week-end.',
  hours: 'Mardi – dimanche, 17h – 2h', address: 'Route de Kintélé, Brazzaville', phone: '+242 06 611 00 00',
  theme: { preset: 'night', primary: '#7c3aed', secondary: '#f59e0b', background: '#f6f3ff', font: 'outfit', radius: 'soft', pattern: 'dots' },
  categories: [['Tapas & grillades', 'Préparé en cuisine'], ['Plats', 'Préparé en cuisine'], ['Cocktails signature', 'Au bar'], ['Bières & softs', 'Bien fraîches'], ['Bouteilles', 'Service à table']],
  products: [
    ['Tapas & grillades', 'Brochettes de bœuf (×5)', 4000, 'food', 'brochettes', 'Cinq brochettes, oignons et piment.', 1500, 12, 'Viande de bœuf', 0.3],
    ['Tapas & grillades', 'Ailes de poulet épicées', 4500, 'food', 'demi-poulet', 'Huit ailes, sauce pili-pili.', 1600, 10, 'Ailes de poulet', 0.5],
    ['Tapas & grillades', 'Beignets de poisson', 3500, 'food', 'beignets-poisson', 'Six beignets, sauce maison.', 1000, 7],
    ['Tapas & grillades', 'Alloco', 1500, 'food', 'plantain', 'Bananes plantain frites.', 300, 11, 'Bananes plantain', 2],
    ['Tapas & grillades', 'Frites maison', 1500, 'food', 'frites', '', 350, 9],
    ['Plats', 'Poulet braisé entier', 9000, 'food', 'poulet-braise', 'À partager, sauce oignon.', 3800, 7, 'Poulet entier', 1],
    ['Plats', 'Tilapia braisé', 7500, 'food', 'tilapia', 'Tilapia entier braisé.', 2800, 6, 'Tilapia frais', 1],
    ['Plats', 'Côtes de porc braisées', 6500, 'food', 'cotes-porc', 'Côtes marinées au charbon.', 2400, 5],
    ['Cocktails signature', 'Kintélé Sunset', 5000, 'cocktail', 'bissap', 'Rhum, bissap, passion, citron vert.', 1500, 10],
    ['Cocktails signature', 'Gingembre Mule', 5000, 'cocktail', 'gingembre', 'Vodka, gingembre frais, citron.', 1400, 9],
    ['Cocktails signature', 'Mojito', 4500, 'cocktail', null, 'Rhum, menthe, citron vert.', 1300, 11],
    ['Cocktails signature', 'Cocktail sans alcool', 3000, 'cocktail', 'bissap', 'Bissap, ananas, menthe.', 700, 5],
    ['Bières & softs', 'Ngok 65 cl', 1500, 'beer', 'ngok', '', 650, 16, 'Bière Ngok 65 cl', 1],
    ['Bières & softs', 'Primus 65 cl', 1500, 'beer', 'primus', '', 650, 12, 'Bière Primus 65 cl', 1],
    ['Bières & softs', 'Heineken 33 cl', 2000, 'beer', null, '', 900, 9, 'Heineken 33 cl', 1],
    ['Bières & softs', 'Coca-Cola 33 cl', 1000, 'soft', 'coca', '', 400, 8, 'Coca-Cola 33 cl', 1],
    ['Bières & softs', 'Eau minérale 1,5 L', 1500, 'soft', 'eau', '', 500, 7, 'Eau minérale 1,5 L', 1],
    ['Bouteilles', 'Moët & Chandon Impérial', 85000, 'bottle', null, 'Champagne 75 cl, seau et flûtes.', 42000, 2, 'Moët Impérial 75 cl', 1],
    ['Bouteilles', 'Hennessy VS', 70000, 'bottle', null, 'Cognac 70 cl, softs offerts.', 33000, 2, 'Hennessy VS 70 cl', 1],
    ['Bouteilles', 'Johnnie Walker Black Label', 60000, 'bottle', null, 'Whisky 70 cl, softs offerts.', 27000, 2, 'Black Label 70 cl', 1],
    ['Bouteilles', 'Vin rouge (bouteille)', 18000, 'wine', 'vin', 'Bordeaux 75 cl.', 9000, 3, 'Vin rouge 75 cl', 1],
  ],
  stock: [
    ['Viande de bœuf', 'kg', 14, 5, 4500, 'Boucherie Moungali'], ['Ailes de poulet', 'kg', 9, 4, 3000, 'Marché Total'],
    ['Poulet entier', 'unit', 22, 8, 3500, 'Marché Total'], ['Tilapia frais', 'unit', 6, 8, 2500, 'Port de Yoro'], ['Bananes plantain', 'unit', 90, 30, 100, 'Marché Total'],
    ['Bière Ngok 65 cl', 'bottle', 120, 48, 650, 'Brasseries du Congo'], ['Bière Primus 65 cl', 'bottle', 96, 48, 650, 'Brasseries du Congo'], ['Heineken 33 cl', 'bottle', 60, 24, 900, 'SCLB'],
    ['Coca-Cola 33 cl', 'bottle', 72, 24, 400, 'SCLB'], ['Eau minérale 1,5 L', 'bottle', 30, 24, 500, 'SCLB'],
    ['Moët Impérial 75 cl', 'bottle', 9, 6, 42000, 'Cave du Plateau'], ['Hennessy VS 70 cl', 'bottle', 7, 4, 33000, 'Cave du Plateau'],
    ['Black Label 70 cl', 'bottle', 3, 4, 27000, 'Cave du Plateau'], ['Vin rouge 75 cl', 'bottle', 12, 6, 9000, 'Cave du Plateau'],
  ],
  tables: [
    ...[1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ name: `Table ${i}`, zone: 'Lounge', seats: 4 })),
    ...[9, 10, 11, 12, 13, 14].map((i) => ({ name: `Table ${i}`, zone: 'Terrasse', seats: 4 })),
    { name: 'Carré VIP 1', zone: 'Carré VIP', seats: 8, vip: true },
    { name: 'Carré VIP 2', zone: 'Carré VIP', seats: 10, vip: true },
  ],
  open: [2, 3, 4, 5, 6, 0], // Tuesday → Sunday
  perNight: 26,
  events: [[5, 'After-work du vendredi', 0], [6, 'Samedi DJ Live', 0]],
  kitchen: true,
};

const CLUB = {
  name: 'Club Mosaïque', seed: 9090, accent: '#db2777',
  description: 'Boîte de nuit : DJ résidents, carrés VIP, service bouteilles. Jeudi au samedi, 23h – 5h.',
  hours: 'Jeudi – samedi, 23h – 5h', address: 'Avenue de la Paix, Poto-Poto, Brazzaville', phone: '+242 06 722 00 00',
  theme: { preset: 'night', primary: '#db2777', secondary: '#facc15', background: '#fdf2f8', font: 'outfit', radius: 'soft', pattern: 'dots' },
  categories: [['Bouteilles', 'Service à table, softs offerts'], ['Cocktails', 'Au bar'], ['Bières & softs', 'Bien fraîches'], ['Shots', 'Pour la piste']],
  products: [
    ['Bouteilles', 'Moët & Chandon Impérial', 120000, 'bottle', null, 'Champagne 75 cl, seau et cierges.', 42000, 5, 'Moët Impérial 75 cl', 1],
    ['Bouteilles', 'Moët Ice Impérial', 150000, 'bottle', null, 'Champagne 75 cl, sur glace.', 52000, 3, 'Moët Ice 75 cl', 1],
    ['Bouteilles', 'Veuve Clicquot', 140000, 'bottle', null, 'Champagne 75 cl.', 48000, 2, 'Veuve Clicquot 75 cl', 1],
    ['Bouteilles', 'Hennessy VS', 90000, 'bottle', null, 'Cognac 70 cl, 6 softs offerts.', 33000, 5, 'Hennessy VS 70 cl', 1],
    ['Bouteilles', 'Hennessy XO', 350000, 'bottle', null, 'Cognac 70 cl, service prestige.', 160000, 1, 'Hennessy XO 70 cl', 1],
    ['Bouteilles', 'Johnnie Walker Black Label', 80000, 'bottle', null, 'Whisky 70 cl, 6 softs offerts.', 27000, 4, 'Black Label 70 cl', 1],
    ['Bouteilles', 'Absolut Vodka', 60000, 'bottle', null, 'Vodka 70 cl, jus et Red Bull.', 15000, 4, 'Absolut 70 cl', 1],
    ['Cocktails', 'Mojito', 5000, 'cocktail', null, '', 1300, 9],
    ['Cocktails', 'Sex on the beach', 5000, 'cocktail', 'bissap', '', 1400, 7],
    ['Cocktails', 'Vodka Red Bull', 6000, 'cocktail', null, '', 1800, 10],
    ['Bières & softs', 'Heineken 33 cl', 2500, 'beer', null, '', 900, 14, 'Heineken 33 cl', 1],
    ['Bières & softs', 'Ngok 65 cl', 2000, 'beer', 'ngok', '', 650, 10, 'Bière Ngok 65 cl', 1],
    ['Bières & softs', 'Red Bull', 3000, 'soft', null, '', 1200, 8, 'Red Bull 25 cl', 1],
    ['Bières & softs', 'Coca-Cola 33 cl', 1500, 'soft', 'coca', '', 400, 6, 'Coca-Cola 33 cl', 1],
    ['Bières & softs', 'Eau minérale', 1500, 'soft', 'eau', '', 400, 6, 'Eau minérale 50 cl', 1],
    ['Shots', 'Shot tequila', 3000, 'spirit', null, '', 800, 7],
    ['Shots', 'Shot Jägermeister', 3500, 'spirit', null, '', 900, 5],
  ],
  stock: [
    ['Moët Impérial 75 cl', 'bottle', 18, 12, 42000, 'Cave du Plateau'], ['Moët Ice 75 cl', 'bottle', 8, 6, 52000, 'Cave du Plateau'],
    ['Veuve Clicquot 75 cl', 'bottle', 6, 4, 48000, 'Cave du Plateau'], ['Hennessy VS 70 cl', 'bottle', 14, 10, 33000, 'Cave du Plateau'],
    ['Hennessy XO 70 cl', 'bottle', 2, 2, 160000, 'Cave du Plateau'], ['Black Label 70 cl', 'bottle', 11, 6, 27000, 'Cave du Plateau'],
    ['Absolut 70 cl', 'bottle', 4, 6, 15000, 'Cave du Plateau'], ['Heineken 33 cl', 'bottle', 180, 72, 900, 'SCLB'],
    ['Bière Ngok 65 cl', 'bottle', 96, 48, 650, 'Brasseries du Congo'], ['Red Bull 25 cl', 'can', 140, 48, 1200, 'SCLB'],
    ['Coca-Cola 33 cl', 'bottle', 96, 24, 400, 'SCLB'], ['Eau minérale 50 cl', 'bottle', 120, 48, 400, 'SCLB'],
  ],
  tables: [
    ...[1, 2, 3, 4, 5, 6].map((i) => ({ name: `Table ${i}`, zone: 'Bar', seats: 4 })),
    ...[1, 2, 3, 4, 5, 6].map((i) => ({ name: `Carré VIP ${i}`, zone: 'Piste', seats: 6, vip: true })),
    { name: 'Carré VIP 7', zone: 'Mezzanine VIP', seats: 10, vip: true },
    { name: 'Carré VIP 8', zone: 'Mezzanine VIP', seats: 14, vip: true },
  ],
  open: [4, 5, 6], // Thursday → Saturday
  perNight: 70,
  events: [[4, 'Jeudi Afro Vibes', 5000], [5, 'Vendredi Ndombolo Night', 10000], [6, 'Samedi Mosaïque Prestige', 15000]],
  kitchen: false,
};

const SPECS = { lounge: LOUNGE, nightclub: CLUB };

/** Creates or refreshes the lounge or nightclub demo venue. Returns its company id. */
export function buildNightDemo(store, { imgDir, kind }) {
  const spec = SPECS[kind];
  if (!spec) throw new Error(`unknown demo kind ${kind}`);
  const started = Date.now();
  let company = store.listCompanies().find((c) => c.demo && !c.sandbox && c.demoKind === kind);
  const today = localDay(new Date());
  // The version follows changes to what is generated: a new one rebuilds the venue at once.
  const built = `${today}.v3`;
  if (company && company.demoBuiltFor === built) return company.id;
  const readImg = (n) => {
    if (!n) return null;
    const file = path.join(imgDir, n);
    if (!fs.existsSync(file)) return null;
    return `data:image/${n.endsWith('png') ? 'png' : 'jpeg'};base64,${fs.readFileSync(file).toString('base64')}`;
  };

  store.transaction(() => {
    if (!company) {
      company = store.insertCompany({
        name: spec.name, demo: true, demoKind: kind, internal: true, currency: 'XAF', taxRate: 0, language: 'fr',
        establishmentType: kind, modules: [MOD], counters: {},
      });
      store.insertUser({ companyId: company.id, name: 'Visiteur (démo)', email: `visite.${kind}@demo.sika`, role: 'owner', passwordHash: hashPassword(newToken()), active: true });
    } else {
      store.run("DELETE FROM docs WHERE kind IN ('record', 'audit') AND company_id = ?", [company.id]);
    }
    const cid = company.id;
    Object.assign(company, {
      name: spec.name, address: spec.address, phone: spec.phone, description: spec.description, hours: spec.hours,
      accentColor: spec.accent, qrOrdering: true, theme: spec.theme,
      qrStyle: { color: '#1f1235', frame: spec.accent, text: 'Scannez pour commander depuis votre table', logo: false, dots: 'rounded', corners: 'rounded', gradient: false, color2: spec.accent, template: 'card' },
      plan: 'premium', subscription: { status: 'active', paidUntil: '2099-12-31', activatedAt: new Date().toISOString() },
      kitchen: spec.kitchen,
      receipt: { width: '80', auto: false, footer: `Merci et à bientôt au ${spec.name} !` },
    });
    const rand = rng(spec.seed);
    const pick = (arr) => arr[Math.floor(rand() * arr.length)];
    const now = new Date();
    const ins = (coll, doc, at) => {
      const t = (at || now).toISOString();
      return store._put('record', S(coll), { id: newId(), createdAt: t, updatedAt: t, companyId: cid, ...doc }, cid);
    };

    // ---- catalog, tables, team -------------------------------------------------------------
    const stock = {};
    for (const [name, unit, qty, minQty, unitCost, supplier] of spec.stock) stock[name] = ins('stock', { name, unit, qty, minQty, unitCost, supplier });
    const cats = {};
    spec.categories.forEach(([name, description], i) => { cats[name] = ins('categories', { name, description, sortOrder: i + 1 }); });
    const products = spec.products.map(([cat, name, price, kind2, ph, description, cost, pop, st, q]) => {
      const data = readImg(ph ? `${ph}.jpg` : null);
      return ins('products', {
        name, categoryId: cats[cat].id, price, kind: kind2, available: true, description, cost, pop,
        ...(data ? { photo: { name: `${ph}.jpg`, type: 'image/jpeg', data } } : {}),
        ...(st ? { stockItemId: stock[st].id, qtyPerUnit: q } : {}),
      });
    });
    const tables = spec.tables.map((tb) => ins('tables', { ...tb, qrToken: newToken() }));
    const vipTables = tables.filter((x) => x.vip);
    const plainTables = tables.filter((x) => !x.vip);
    const staff = (kind === 'nightclub'
      ? [['Grâce Malonga', 'manager'], ['Christ Nganga', 'cashier'], ['Junior Bakala', 'barman'], ['Ornella Samba', 'barman'], ['Merveille Okemba', 'server'], ['Prince Mabiala', 'server'], ['Chancel Ibara', 'security'], ['DJ Kaysha', 'dj']]
      : [['Grâce Malonga', 'manager'], ['Christ Nganga', 'cashier'], ['Junior Bakala', 'barman'], ['Merveille Okemba', 'server'], ['Divine Loemba', 'server'], ['Maman Pauline Bouesso', 'cook']])
      .map(([name, role]) => ins('staff', { name, role, phone: `+242 06 ${Math.floor(100 + rand() * 899)} ${Math.floor(10 + rand() * 89)} ${Math.floor(10 + rand() * 89)}`, email: '', active: true }));
    const servers = staff.filter((s) => s.role === 'server' || s.role === 'barman');

    const weighted = (list) => {
      const total = list.reduce((s, p) => s + p.pop, 0);
      return () => { let r = rand() * total; for (const p of list) { r -= p.pop; if (r <= 0) return p; } return list[list.length - 1]; };
    };
    const ofKind = (...k) => products.filter((p) => k.includes(p.kind));
    const food = ofKind('food').length ? weighted(ofKind('food')) : null;
    const drinks = weighted(ofKind('beer', 'soft', 'cocktail', 'spirit'));
    const bottles = weighted(ofKind('bottle'));
    const stationOf = (p) => (spec.kitchen && p.kind === 'food' ? 'kitchen' : 'bar');

    // ---- events of every open night, then sales ------------------------
    let orderSeq = 0;
    let invoiceSeq = 0;
    const customers = Array.from({ length: 260 }, () => ({ name: `${pick(FIRST)} ${pick(LAST)}`, phone: `+242 0${rand() < 0.6 ? 6 : 5} ${Math.floor(100 + rand() * 899)} ${Math.floor(10 + rand() * 89)} ${Math.floor(10 + rand() * 89)}`, smsConsent: rand() < 0.6, visits: 0, firstVisitAt: null, lastVisitAt: null }));
    const eventOf = {};
    for (let back = DAYS; back >= -14; back--) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
      const ev = spec.events.find(([wd]) => wd === day.getDay());
      if (!ev) continue;
      const date = localDay(day);
      eventOf[date] = ins('events', {
        name: ev[1], date, ticketPrice: ev[2] || 0,
        capacity: kind === 'nightclub' ? 450 : 0, vipOnly: false, status: back > 0 ? 'finished' : 'planned',
        description: kind === 'nightclub' ? 'DJ résidents, carrés VIP sur réservation.' : 'DJ et cocktails signature.',
      }, new Date(day.getTime() - 10 * 864e5));
    }

    for (let back = DAYS; back >= 0; back--) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
      if (!spec.open.includes(day.getDay())) continue;
      const date = localDay(day);
      const event = eventOf[date] || null;
      const weekend = day.getDay() === 5 || day.getDay() === 6;
      const factor = (weekend ? 1.35 : 0.8) * (0.85 + rand() * 0.3);
      // A night: from 19 h (lounge) or 23 h (club) to 2 h / 5 h.
      const startH = kind === 'nightclub' ? 23 : 18;
      const span = kind === 'nightclub' ? 6 : 8;
      const at = () => new Date(day.getFullYear(), day.getMonth(), day.getDate(), startH + Math.floor(Math.pow(rand(), 0.8) * span), Math.floor(rand() * 60));

      // Tables: VIP with bottles, the others with drinks.
      const count = Math.round(spec.perNight * factor);
      const usedVip = new Set();
      for (let n = 0; n < count; n++) {
        const opened = at();
        if (opened > now) continue;
        const closed = new Date(opened.getTime() + (60 + rand() * 150) * 60e3);
        if (closed > now) continue;
        const vip = rand() < (kind === 'nightclub' ? 0.32 : 0.12) ? vipTables.find((x) => !usedVip.has(x.id) && rand() < 0.6) : null;
        if (vip) usedVip.add(vip.id);
        const table = vip || (rand() < 0.85 ? pick(plainTables) : null);
        const lines = new Map();
        const add = (p, q = 1) => { const l = lines.get(p.id) || { p, qty: 0 }; l.qty += q; lines.set(p.id, l); };
        const people = vip ? 4 + Math.floor(rand() * vip.seats) : 1 + Math.floor(rand() * 4);
        if (vip) {
          for (let b = 1 + Math.floor(rand() * (kind === 'nightclub' ? 4 : 2)); b > 0; b--) add(bottles());
          for (let k = 0; k < people; k++) if (rand() < 0.5) add(drinks());
        } else {
          for (let k = 0; k < people; k++) {
            add(drinks(), 1 + Math.floor(rand() * 2.4));
            if (food && rand() < 0.55) add(food());
          }
          if (rand() < (kind === 'nightclub' ? 0.08 : 0.06)) add(bottles());
        }
        const items = [...lines.values()].map(({ p, qty }) => ({
          id: newId(), productId: p.id, name: p.name, unitPrice: p.price, qty, note: '', status: 'served', createdAt: opened.toISOString(),
          stockItemId: p.stockItemId || null, stockUsed: p.stockItemId ? qty * (p.qtyPerUnit ?? 1) : 0, unitCost: p.cost, station: stationOf(p), kind: p.kind,
        }));
        const subtotal = items.reduce((s, i) => s + i.qty * i.unitPrice, 0);
        orderSeq += 1;
        const m = rand();
        const method = m < 0.48 ? 'cash' : m < 0.82 ? 'mobile' : 'card';
        const cust = vip || rand() < 0.3 ? customers[Math.floor(Math.pow(rand(), 1.6) * customers.length)] : null;
        if (cust) { cust.visits += 1; cust.firstVisitAt ||= date; cust.lastVisitAt = date; }
        const order = {
          number: `CMD-${String(orderSeq).padStart(6, '0')}`, type: 'dine_in', tableId: table?.id || null, tableName: table?.name || null,
          staffId: pick(servers).id, customerName: cust?.name || '', source: table && rand() < 0.3 ? 'qr' : 'staff', status: 'paid', items,
          paid: [{ method, amount: subtotal, at: closed.toISOString(), ...(method === 'mobile' ? { provider: rand() < 0.65 ? 'mtn' : 'airtel' } : {}) }],
          paidAmount: subtotal, subtotal, tax: 0, total: subtotal, change: 0, openedAt: opened.toISOString(), closedAt: closed.toISOString(),
        };
        invoiceSeq += 1;
        const saved = ins('orders', order, opened);
        ins('invoices', {
          number: `BAR-${closed.getFullYear()}-${String(invoiceSeq).padStart(6, '0')}`, orderId: saved.id, orderNumber: order.number, tableName: order.tableName,
          customName: order.customerName, customer: { name: order.customerName, email: '', phone: '' },
          lines: items.map((i) => ({ name: i.name, qty: i.qty, unitPrice: i.unitPrice, total: i.qty * i.unitPrice })),
          subtotal, taxRate: 0, tax: 0, total: subtotal, payments: order.paid, change: 0, issuedAt: closed.toISOString(),
        }, closed);
      }
    }

    // ---- customers and table reservations for the coming nights ---------------------------
    for (const c of customers.filter((x) => x.visits)) {
      ins('customers', { ...c, consentAt: c.smsConsent ? `${c.firstVisitAt}T22:00:00.000Z` : null, consentSource: 'qr', source: 'qr' }, new Date(`${c.firstVisitAt}T22:00:00`));
    }
    for (let d = -3; d <= 14; d++) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d);
      if (!spec.open.includes(day.getDay())) continue;
      const date = localDay(day);
      const n = kind === 'nightclub' ? 3 + Math.floor(rand() * 5) : 2 + Math.floor(rand() * 4);
      const free = [...vipTables];
      for (let k = 0; k < n && free.length; k++) {
        const tb = rand() < 0.75 ? free.splice(Math.floor(rand() * free.length), 1)[0] : pick(plainTables);
        ins('reservations', {
          name: `${pick(FIRST)} ${pick(LAST)}`, phone: `+242 06 ${Math.floor(100 + rand() * 899)} ${Math.floor(10 + rand() * 89)} ${Math.floor(10 + rand() * 89)}`, date,
          time: kind === 'nightclub' ? pick(['23:30', '00:00', '00:30']) : pick(['19:30', '20:00', '21:00', '22:00']), people: tb.seats ? Math.min(tb.seats, 3 + Math.floor(rand() * 8)) : 4,
          tableId: tb.id, eventId: eventOf[date]?.id || null,
          status: d < 0 ? (rand() < 0.85 ? 'arrived' : 'no_show') : 'confirmed',
          notes: rand() < 0.4 ? pick(['Anniversaire : cierges sur la bouteille', 'Moët déjà réservé', 'Client fidèle', 'Arrivée tardive', 'Enterrement de vie de garçon']) : '',
        });
      }
    }

    // ---- right now: tables at work (bottles on their way, a VIP under its minimum…) ---------
    const live = kind === 'nightclub'
      ? [['Carré VIP 7', 'served', 2], ['Carré VIP 2', 'new', 1], ['Carré VIP 5', 'ready', 1], ['Table 3', 'preparing', 0]]
      : [['Carré VIP 1', 'served', 1], ['Table 3', 'preparing', 0], ['Table 6', 'new', 0], ['Table 10', 'ready', 0]];
    for (const [name, status, nBottles] of live) {
      const table = tables.find((x) => x.name === name);
      const opened = new Date(now.getTime() - (15 + rand() * 60) * 60e3);
      const picked = [];
      for (let b = 0; b < nBottles; b++) picked.push(bottles());
      for (let k = 0; k < 3; k++) picked.push(drinks());
      if (food) picked.push(food(), food());
      const items = picked.map((p) => ({ id: newId(), productId: p.id, name: p.name, unitPrice: p.price, qty: 1, note: '', status, createdAt: opened.toISOString(), stockItemId: p.stockItemId || null, stockUsed: 0, unitCost: p.cost, station: stationOf(p), kind: p.kind }));
      const subtotal = items.reduce((s, i) => s + i.unitPrice, 0);
      orderSeq += 1;
      ins('orders', { number: `CMD-${String(orderSeq).padStart(6, '0')}`, type: 'dine_in', tableId: table.id, tableName: table.name, staffId: pick(servers).id, customerName: '',
        source: status === 'new' ? 'qr' : 'staff', status: 'open', items, paid: [], paidAmount: 0, subtotal, tax: 0, total: subtotal, openedAt: opened.toISOString() }, opened);
    }

    company.counters = { [`${MOD}_order`]: orderSeq, [`${MOD}_invoice`]: invoiceSeq };
    company.demoBuiltFor = built;
    company.createdAt = new Date(now.getTime() - DAYS * 864e5).toISOString();
    store.saveCompany(company);
  });
  console.log(`Démo « ${spec.name} » prête (${Math.round((Date.now() - started) / 100) / 10} s).`);
  return company.id;
}
