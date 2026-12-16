// Public demo venue: "La Terrasse du Fleuve", a fictional restaurant in Brazzaville that has been
// open for 18 months. Visitors open it from the home page without signing up; it is read-only
// (src/app.js refuses every change) and hidden from the platform lists.
//
// The history is generated (seeded, so the same every day) relative to today: sales with
// weekdays, lunch and dinner peaks, seasons and holidays, guest QR orders, deliveries,
// reviews, customers, stock, margins and reservations. It is rebuilt once a day so the
// latest days are never empty.
import fs from 'node:fs';
import path from 'node:path';
import { newId, newToken, hashPassword } from './security.js';

export const DEMO_EMAIL = 'visite@demo.sika';
const MOD = 'restaurant';
const S = (c) => `${MOD}_${c}`;
const DAYS = 540; // about 18 months
const round2 = (n) => Math.round(n * 100) / 100;

/** Small deterministic random generator (mulberry32). */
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

const CATEGORIES = [
  ['Entrées', 'Pour commencer'], ['Plats congolais', 'Les classiques de la maison'], ['Poissons du fleuve', 'Pêchés le matin'],
  ['Grillades', 'Au feu de bois'], ['Accompagnements', 'À ajouter à votre plat'], ['Desserts', 'Une touche sucrée'],
  ['Bières & softs', 'Bien fraîches'], ['Cocktails & vins', 'Pour la soirée'],
];
// [category, name, price, kind, photo, description, cost, popularity, stock item, qty per unit]
const PRODUCTS = [
  ['Entrées', 'Salade avocat-crevettes', 4000, 'food', 'salade-avocat', 'Avocat, crevettes du fleuve, tomate, citron vert.', 1500, 5],
  ['Entrées', 'Beignets de poisson', 3000, 'food', 'beignets-poisson', 'Six beignets croustillants, sauce pimentée maison.', 900, 7],
  ['Entrées', 'Soupe de poisson', 3500, 'food', 'soupe-poisson', 'Bouillon de capitaine aux herbes du jardin.', 1100, 4],
  ['Plats congolais', 'Saka-saka au poisson salé', 5000, 'food', 'saka-saka', 'Feuilles de manioc pilées, poisson salé, huile de palme.', 1700, 8, 'Poisson salé', 0.2],
  ['Plats congolais', 'Poulet à la moambé', 6500, 'food', 'moambe', 'Poulet mijoté dans la sauce noix de palme.', 2300, 10, 'Poulet entier', 0.5],
  ['Plats congolais', 'Poulet DG', 7500, 'food', 'poulet-dg', 'Poulet sauté aux plantains mûrs et légumes.', 2600, 9, 'Poulet entier', 0.5],
  ['Plats congolais', 'Mbika au poisson fumé', 5500, 'food', 'mbika', 'Sauce de graines de courge, poisson fumé.', 1800, 5],
  ['Poissons du fleuve', 'Liboké de capitaine', 8500, 'food', 'liboke', 'Capitaine à l’étouffée en feuilles de bananier.', 3600, 9, 'Capitaine', 1],
  ['Poissons du fleuve', 'Tilapia braisé', 7000, 'food', 'tilapia', 'Tilapia entier braisé, sauce tomate-piment.', 2700, 11, 'Tilapia frais', 1],
  ['Grillades', 'Poulet braisé entier', 9000, 'food', 'poulet-braise', 'Mariné au gingembre et à l’ail, à partager.', 3800, 8, 'Poulet entier', 1],
  ['Grillades', 'Demi-poulet braisé', 5000, 'food', 'demi-poulet', 'Demi-poulet mariné, sauce oignon.', 1900, 9, 'Poulet entier', 0.5],
  ['Grillades', 'Brochettes de bœuf (×5)', 4000, 'food', 'brochettes', 'Cinq brochettes, oignons et piment.', 1500, 10, 'Viande de bœuf', 0.3],
  ['Grillades', 'Côtes de porc braisées', 6000, 'food', 'cotes-porc', 'Côtes marinées, grillées au charbon.', 2400, 6, 'Côtes de porc', 0.4],
  ['Accompagnements', 'Foufou', 500, 'food', 'foufou', 'Pâte de manioc.', 120, 8],
  ['Accompagnements', 'Chikwangue', 500, 'food', 'chikwangue', 'Bâton de manioc.', 250, 9, 'Chikwangue', 1],
  ['Accompagnements', 'Bananes plantain frites', 1000, 'food', 'plantain', 'Alloco bien doré.', 250, 12, 'Bananes plantain', 2],
  ['Accompagnements', 'Frites maison', 1000, 'food', 'frites', 'Pommes de terre fraîches.', 300, 7],
  ['Accompagnements', 'Riz blanc', 1000, 'food', 'riz', 'Riz parfumé.', 200, 5],
  ['Desserts', 'Salade de fruits frais', 2000, 'dessert', 'salade-fruits', 'Mangue, ananas, papaye de saison.', 700, 4],
  ['Desserts', 'Mikaté (beignets sucrés)', 1500, 'dessert', 'mikate', 'Cinq beignets tièdes, sucre vanillé.', 300, 6],
  ['Desserts', 'Glace deux boules', 2500, 'dessert', 'glace', 'Vanille, chocolat ou coco.', 800, 3],
  ['Bières & softs', 'Ngok 65 cl', 1000, 'beer', 'ngok', 'Bière blonde congolaise.', 650, 16, 'Bière Ngok 65 cl', 1],
  ['Bières & softs', 'Primus 65 cl', 1000, 'beer', 'primus', 'Bière blonde.', 650, 12, 'Bière Primus 65 cl', 1],
  ['Bières & softs', 'Turbo King 65 cl', 1200, 'beer', 'turbo-king', 'Bière brune.', 750, 7, 'Turbo King 65 cl', 1],
  ['Bières & softs', 'Coca-Cola 33 cl', 700, 'soft', 'coca', 'Bien frais.', 400, 9, 'Coca-Cola 33 cl', 1],
  ['Bières & softs', 'Eau minérale 1,5 L', 1000, 'soft', 'eau', '', 500, 10, 'Eau minérale 1,5 L', 1],
  ['Bières & softs', 'Jus de gingembre maison', 1000, 'soft', 'gingembre', 'Gingembre frais, citron.', 250, 9],
  ['Bières & softs', 'Jus de bissap maison', 1000, 'soft', 'bissap', 'Fleurs d’hibiscus, menthe.', 250, 8],
  ['Cocktails & vins', 'Vin rouge (verre)', 3000, 'wine', 'vin', 'Verre de 15 cl.', 1800, 4, 'Vin rouge 75 cl', 0.2],
  ['Cocktails & vins', 'Cocktail du fleuve', 4500, 'cocktail', 'bissap', 'Rhum, bissap, citron vert, menthe.', 1400, 5],
];
const STOCK = [
  ['Poulet entier', 'unit', 46, 12, 3500, 'Marché Total'], ['Tilapia frais', 'unit', 9, 10, 2500, 'Port de Yoro'],
  ['Viande de bœuf', 'kg', 18, 5, 4500, 'Boucherie Moungali'], ['Côtes de porc', 'kg', 11, 3, 4000, 'Boucherie Moungali'],
  ['Poisson salé', 'kg', 6, 2, 5000, 'Marché Total'], ['Capitaine', 'unit', 3, 5, 3500, 'Port de Yoro'],
  ['Bananes plantain', 'unit', 140, 40, 100, 'Marché Total'], ['Chikwangue', 'unit', 70, 20, 250, 'Marché Total'],
  ['Bière Ngok 65 cl', 'bottle', 144, 48, 650, 'Brasseries du Congo'], ['Bière Primus 65 cl', 'bottle', 96, 48, 650, 'Brasseries du Congo'],
  ['Turbo King 65 cl', 'bottle', 40, 24, 750, 'Brasseries du Congo'], ['Coca-Cola 33 cl', 'bottle', 84, 24, 400, 'SCLB'],
  ['Eau minérale 1,5 L', 'bottle', 18, 24, 500, 'SCLB'], ['Vin rouge 75 cl', 'bottle', 14, 4, 9000, 'Cave du Plateau'],
];
const STAFF = [
  ['Grâce Malonga', 'manager'], ['Christ Nganga', 'cashier'], ['Merveille Okemba', 'server'], ['Prince Mabiala', 'server'],
  ['Divine Loemba', 'server'], ['Maman Pauline Bouesso', 'cook'], ['Fabrice Ngoma', 'cook'], ['Junior Bakala', 'barman'],
];
const FIRST = ['Arsène', 'Bénédicte', 'Christelle', 'Dieudonné', 'Exaucé', 'Fortuné', 'Gloire', 'Hermione', 'Ibrahim', 'Joëlle', 'Kévin', 'Lydie', 'Mireille', 'Nadège', 'Olivier', 'Patrice', 'Rachel', 'Serge', 'Tatiana', 'Ulrich', 'Vanessa', 'Wilfrid', 'Yolande', 'Zita', 'Brice', 'Carine', 'Déo', 'Elvire', 'Franck', 'Grâce'];
const LAST = ['Mabiala', 'Ngoma', 'Okemba', 'Loemba', 'Bouanga', 'Massamba', 'Nkounkou', 'Makosso', 'Ibara', 'Moukala', 'Samba', 'Tsiba', 'Kimbembe', 'Bakékolo', 'Mavoungou'];
const REVIEWS = {
  5: ['Excellent, le liboké est incroyable !', 'Service rapide et souriant, on reviendra.', 'Meilleur poulet DG de Brazza.', 'Vue magnifique sur le fleuve au coucher du soleil.', 'Commande au QR super pratique, servi en 15 minutes.', 'Tout était parfait, merci à Merveille.', 'Le tilapia braisé est une tuerie.', 'Ambiance top le samedi soir.', ''],
  4: ['Très bon, un peu d’attente le vendredi soir.', 'Bons plats, portions généreuses.', 'Bonne adresse, le jus de gingembre est top.', 'Très bien, prévoir de réserver le week-end.', ''],
  3: ['Correct mais un peu long à servir.', 'Bon repas, la musique était trop forte.', 'Moyen ce soir, d’habitude c’est mieux.'],
  2: ['Attente trop longue, plat arrivé tiède.', 'Rupture de tilapia, dommage.'],
  1: ['Commande oubliée, très déçu.'],
};
const REPLIES = ['Merci beaucoup, à très bientôt à la Terrasse !', 'Merci pour votre retour, toute l’équipe vous embrasse.', 'Toutes nos excuses, nous avons renforcé l’équipe le soir. Revenez nous voir !'];

const pad2 = (n) => String(n).padStart(2, '0');
const localDay = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** Remove every record of a company (catalog, orders, reviews…) but keep the company and its users. */
function purgeRecords(store, cid) {
  store.run("DELETE FROM docs WHERE kind IN ('record', 'audit') AND company_id = ?", [cid]);
}

/**
 * Creates or refreshes the demo venue. Returns its company id.
 * imgDir: folder with the dish photos (scripts/demo-img).
 */
export function buildDemo(store, { imgDir }) {
  const started = Date.now();
  // The shared venue, not a visitor's copy of it (src/sandbox.js).
  let company = store.listCompanies().find((c) => c.demo && !c.sandbox && (c.demoKind || 'restaurant') === 'restaurant');
  const today = localDay(new Date());
  if (company && company.demoBuiltFor === today) return company.id;

  const readImg = (n) => {
    const file = path.join(imgDir, n);
    if (!fs.existsSync(file)) return null;
    return `data:image/${n.endsWith('png') ? 'png' : 'jpeg'};base64,${fs.readFileSync(file).toString('base64')}`;
  };

  // Thousands of documents: written in one transaction (a few requests on Turso).
  store.transaction(() => {
    if (!company) {
      company = store.insertCompany({
        name: 'La Terrasse du Fleuve', demo: true, internal: true, currency: 'XAF', taxRate: 0, language: 'fr',
        establishmentType: 'restaurant', modules: [MOD], counters: {},
      });
      store.insertUser({ companyId: company.id, name: 'Visiteur (démo)', email: DEMO_EMAIL, role: 'owner', passwordHash: hashPassword(newToken()), active: true });
    } else {
      purgeRecords(store, company.id);
    }
    const cid = company.id;
    Object.assign(company, {
      address: 'Corniche, quartier Plateau, Brazzaville', phone: '+242 06 500 00 00',
      description: 'Cuisine congolaise et poissons du fleuve, en terrasse face au Congo. Ouvert depuis 2025.',
      hours: 'Tous les jours, 11h30 – 23h30', accentColor: '#0f766e', qrOrdering: true,
      theme: { preset: 'ocean', primary: '#0f766e', secondary: '#f59e0b', background: '#f0f7f6', font: 'playfair', radius: 'soft', pattern: 'waves' },
      qrStyle: { color: '#0b3b37', frame: '#0f766e', text: 'Scannez pour voir la carte et commander', logo: true, dots: 'rounded', corners: 'rounded', gradient: false, color2: '#0f766e', template: 'card' },
      plan: 'premium', subscription: { status: 'active', paidUntil: '2099-12-31', activatedAt: new Date().toISOString() },
      logo: readImg('logo.png'), cover: readImg('cover.jpg'),
      receipt: { width: '80', auto: false, footer: 'Merci et à bientôt à la Terrasse !' },
    });
    const rand = rng(20251);
    const pick = (arr) => arr[Math.floor(rand() * arr.length)];
    const now = new Date();
    const ins = (coll, doc, at) => {
      const t = (at || now).toISOString();
      return store._put('record', S(coll), { id: newId(), createdAt: t, updatedAt: t, companyId: cid, ...doc }, cid);
    };

    // ---- catalog -----------------------------------------------------------------------
    const stock = {};
    for (const [name, unit, qty, minQty, unitCost, supplier] of STOCK) stock[name] = ins('stock', { name, unit, qty, minQty, unitCost, supplier });
    const cats = {};
    CATEGORIES.forEach(([name, description], i) => { cats[name] = ins('categories', { name, description, sortOrder: i + 1 }); });
    const products = PRODUCTS.map(([cat, name, price, kind, ph, description, cost, pop, st, q]) => {
      const data = readImg(`${ph}.jpg`);
      return ins('products', {
        name, categoryId: cats[cat].id, price, kind, available: true, description, cost,
        ...(data ? { photo: { name: `${ph}.jpg`, type: 'image/jpeg', data } } : {}),
        ...(st ? { stockItemId: stock[st].id, qtyPerUnit: q } : {}), pop,
      });
    });
    const byCat = (c) => products.filter((p) => p.categoryId === cats[c].id);
    const tables = [];
    for (let i = 1; i <= 10; i++) tables.push(ins('tables', { name: `T${i}`, zone: 'Salle', seats: i % 3 === 0 ? 6 : 4, qrToken: newToken() }));
    for (let i = 11; i <= 18; i++) tables.push(ins('tables', { name: `T${i}`, zone: 'Terrasse fleuve', seats: 4, qrToken: newToken() }));
    tables.push(ins('tables', { name: 'Salon VIP', zone: 'Étage', seats: 12, vip: true, minSpend: 80000, notes: 'Sur réservation', qrToken: newToken() }));
    const staff = STAFF.map(([name, role]) => ins('staff', { name, role, phone: `+242 06 ${Math.floor(100 + rand() * 899)} ${Math.floor(10 + rand() * 89)} ${Math.floor(10 + rand() * 89)}`, email: '', active: true }));
    const servers = staff.filter((s) => s.role === 'server');

    // ---- customers --------------------------------------------------------------------
    const customers = [];
    for (let i = 0; i < 420; i++) {
      customers.push({ name: `${pick(FIRST)} ${pick(LAST)}`, phone: `+242 0${rand() < 0.6 ? 6 : 5} ${Math.floor(100 + rand() * 899)} ${Math.floor(10 + rand() * 89)} ${Math.floor(10 + rand() * 89)}`,
        smsConsent: rand() < 0.62, visits: 0, firstVisitAt: null, lastVisitAt: null });
    }

    // ---- 18 months of sales -------------------------------------------------------------
    const weighted = (list) => {
      const total = list.reduce((s, p) => s + p.pop, 0);
      return () => { let r = rand() * total; for (const p of list) { r -= p.pop; if (r <= 0) return p; } return list[list.length - 1]; };
    };
    const mains = weighted([...byCat('Plats congolais'), ...byCat('Poissons du fleuve'), ...byCat('Grillades')]);
    const starters = weighted(byCat('Entrées'));
    const sides = weighted(byCat('Accompagnements'));
    const desserts = weighted(byCat('Desserts'));
    const drinks = weighted([...byCat('Bières & softs'), ...byCat('Cocktails & vins')]);
    const WEEKDAY = [1.2, 0.62, 0.68, 0.78, 0.9, 1.3, 1.5]; // Sunday … Saturday
    const MONTH = [0.85, 0.9, 0.95, 0.95, 1, 0.95, 1.05, 1.15, 1, 1, 1.02, 1.3];
    const HOLIDAYS = { '01-01': 1.6, '02-14': 1.5, '05-01': 1.3, '06-10': 1.2, '08-15': 1.7, '11-28': 1.3, '12-24': 1.6, '12-25': 1.5, '12-31': 1.9 };
    let orderSeq = 0;
    let invoiceSeq = 0;
    const reviewsToMake = [];
    const recentFrom = new Date(now.getTime() - 45 * 864e5);
    const qrSince = new Date(now.getTime() - 300 * 864e5); // QR ordering switched on ~10 months ago
    for (let back = DAYS; back >= 0; back--) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
      const age = DAYS - back; // days since opening
      const ramp = Math.min(1, 0.45 + age / 200) * (1 + (age / 365) * 0.12); // opening ramp, then +12 %/year
      const key = `${pad2(day.getMonth() + 1)}-${pad2(day.getDate())}`;
      const factor = WEEKDAY[day.getDay()] * MONTH[day.getMonth()] * (HOLIDAYS[key] || 1) * ramp * (0.88 + rand() * 0.24);
      const count = Math.round(30 * factor);
      for (let n = 0; n < count; n++) {
        // Lunch 12–14 h, dinner 19–22 h, a few in the afternoon and late evening.
        const slot = rand();
        const hour = slot < 0.36 ? 12 + Math.floor(rand() * 3) : slot < 0.46 ? 15 + Math.floor(rand() * 3) : slot < 0.92 ? 19 + Math.floor(rand() * 3) : 22 + Math.floor(rand() * 2);
        const opened = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, Math.floor(rand() * 60), Math.floor(rand() * 60));
        if (opened > now) continue;
        const closed = new Date(opened.getTime() + (35 + rand() * 70) * 60e3);
        if (closed > now) continue; // still at the table: the open tables below cover "now"
        const r = rand();
        const type = r < 0.84 ? 'dine_in' : r < 0.94 ? 'takeaway' : 'delivery';
        const covers = type === 'dine_in' ? 1 + Math.floor(rand() * rand() * 7) : 1 + Math.floor(rand() * 3);
        const lines = new Map();
        const add = (p, q = 1) => { const l = lines.get(p.id) || { p, qty: 0 }; l.qty += q; lines.set(p.id, l); };
        for (let c = 0; c < covers; c++) {
          if (hour >= 15 && hour < 18 && rand() < 0.6) { add(drinks()); if (rand() < 0.5) add(starters()); continue; }
          add(mains());
          if (rand() < 0.75) add(sides());
          if (rand() < 0.3) add(starters());
          if (rand() < 0.22) add(desserts());
          add(drinks(), 1 + (rand() < 0.45 ? 1 : 0) + (hour >= 19 && rand() < 0.3 ? 1 : 0));
        }
        const table = type === 'dine_in' ? (covers >= 8 && rand() < 0.5 ? tables[tables.length - 1] : tables[Math.floor(rand() * (tables.length - 1))]) : null;
        const items = [...lines.values()].map(({ p, qty }) => ({
          id: newId(), productId: p.id, name: p.name, unitPrice: p.price, qty, note: '', status: 'served', createdAt: opened.toISOString(),
          stockItemId: p.stockItemId || null, stockUsed: p.stockItemId ? round2(qty * (p.qtyPerUnit ?? 1)) : 0, unitCost: p.cost,
        }));
        const fee = type === 'delivery' ? 1000 : 0;
        const subtotal = items.reduce((s, i) => s + i.qty * i.unitPrice, 0);
        const total = subtotal + fee;
        orderSeq += 1;
        const cancelled = rand() < 0.015;
        const fromQr = type === 'dine_in' && opened > qrSince && rand() < 0.42;
        const m = rand();
        const method = m < 0.5 ? 'cash' : m < 0.82 ? 'mobile' : m < 0.95 ? 'card' : 'transfer';
        // The customer base grows over time: only the first part of the list has discovered the place yet.
        const known = Math.max(15, Math.round(customers.length * Math.pow(age / DAYS, 0.85)));
        const cust = rand() < 0.45 ? customers[Math.floor(Math.pow(rand(), 1.7) * known)] : null;
        if (cust && !cancelled) {
          const d = localDay(opened);
          cust.visits += 1; cust.firstVisitAt ||= d; cust.lastVisitAt = d;
        }
        const order = {
          number: `CMD-${String(orderSeq).padStart(6, '0')}`, type, tableId: table?.id || null, tableName: table?.name || null,
          staffId: type === 'dine_in' ? pick(servers).id : null, customerName: cust?.name || '', source: fromQr ? 'qr' : 'staff',
          status: cancelled ? 'cancelled' : 'paid', items: cancelled ? items.map((i) => ({ ...i, status: 'cancelled' })) : items,
          paid: cancelled ? [] : [{ method, amount: total, at: closed.toISOString(), ...(method === 'mobile' ? { provider: rand() < 0.65 ? 'mtn' : 'airtel' } : {}) }],
          paidAmount: cancelled ? 0 : total, subtotal, tax: 0, total, change: 0,
          openedAt: opened.toISOString(), closedAt: closed.toISOString(),
          ...(type === 'delivery' ? { delivery: { name: cust?.name || `${pick(FIRST)} ${pick(LAST)}`, phone: cust?.phone || '', address: `${pick(['Moungali', 'Poto-Poto', 'Bacongo', 'Ouenzé', 'Plateau', 'Talangaï'])}, Brazzaville`, fee, driver: pick(['Rodrigue', 'Aimé']), status: 'delivered' } } : {}),
        };
        if (!cancelled && closed > recentFrom) {
          invoiceSeq += 1;
          const inv = ins('invoices', {
            number: `RES-${closed.getFullYear()}-${String(invoiceSeq).padStart(6, '0')}`, orderId: null, orderNumber: order.number, tableName: order.tableName,
            customName: order.customerName, customer: { name: order.customerName, email: '', phone: '' },
            lines: items.map((i) => ({ name: i.name, qty: i.qty, unitPrice: i.unitPrice, total: i.qty * i.unitPrice })).concat(fee ? [{ name: 'Frais de livraison / Delivery fee', qty: 1, unitPrice: fee, total: fee }] : []),
            subtotal, taxRate: 0, tax: 0, total, payments: order.paid, change: 0, issuedAt: closed.toISOString(),
          }, closed);
          order.invoiceId = inv.id;
        }
        const saved = ins('orders', order, opened);
        if (order.invoiceId) { const inv = store.find(S('invoices'), cid, order.invoiceId); inv.orderId = saved.id; store._put('record', S('invoices'), inv, cid); }
        if (fromQr && !cancelled && rand() < 0.09) reviewsToMake.push({ order: saved, at: new Date(closed.getTime() + rand() * 3 * 3600e3) });
      }
    }

    // ---- reviews -----------------------------------------------------------------------
    for (const { order, at } of reviewsToMake) {
      if (at > now) continue;
      const r = rand();
      const rating = r < 0.62 ? 5 : r < 0.86 ? 4 : r < 0.95 ? 3 : r < 0.985 ? 2 : 1;
      const review = {
        orderId: order.id, batchId: newId(), orderNumber: order.number, tableName: order.tableName || '',
        rating, comment: pick(REVIEWS[rating]), name: order.customerName ? order.customerName.split(' ')[0] : pick(FIRST), hidden: false,
      };
      if (rand() < (rating <= 3 ? 0.8 : 0.25)) review.reply = { text: rating <= 3 ? REPLIES[2] : pick(REPLIES.slice(0, 2)), at: new Date(at.getTime() + 5 * 3600e3).toISOString(), by: 'Grâce Malonga' };
      ins('reviews', review, at);
    }

    // ---- customers, campaigns, reservations ----------------------------------------------
    for (const c of customers.filter((x) => x.visits)) {
      ins('customers', { ...c, consentAt: c.smsConsent ? `${c.firstVisitAt}T20:00:00.000Z` : null, consentSource: 'qr', source: 'qr' }, new Date(`${c.firstVisitAt}T20:00:00`));
    }
    for (const [days, message, target, recipients] of [[200, 'Soirée poisson braisé ce vendredi : -10 % sur le tilapia !', 'all', 180], [120, 'Fête de l’indépendance : menu spécial le 15 août, réservez votre table.', 'all', 214],
      [60, 'Vous nous manquez ! Un jus maison offert pour votre prochaine visite.', 'lapsed', 96], [14, 'Réveillon du 31 : menu du fleuve à 25 000 FCFA, places limitées.', 'loyal', 88]]) {
      ins('campaigns', { message, target, recipients, text: `La Terrasse du Fleuve: ${message} STOP au +242 06 500 00 00`, status: 'not_configured', createdBy: 'Grâce Malonga' }, new Date(now.getTime() - days * 864e5));
    }
    for (let d = -6; d <= 10; d++) {
      const date = localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + d));
      for (let k = 0; k < 1 + Math.floor(rand() * 4); k++) {
        const people = 2 + Math.floor(rand() * 9);
        ins('reservations', {
          name: `${pick(FIRST)} ${pick(LAST)}`, phone: '', date, time: pick(['12:30', '13:00', '19:30', '20:00', '20:30', '21:00']), people,
          tableId: people >= 9 ? tables[tables.length - 1].id : pick(tables).id,
          status: d < 0 ? (rand() < 0.88 ? 'arrived' : 'no_show') : 'confirmed', notes: rand() < 0.3 ? pick(['Anniversaire', 'Terrasse si possible', 'Allergie arachide', 'Repas d’affaires']) : '',
        });
      }
    }

    // ---- right now: a few tables in progress -------------------------------------------------
    const live = [['T4', 3, 'preparing'], ['T12', 2, 'new'], ['T15', 4, 'ready'], ['T7', 2, 'served']];
    for (const [tname, covers, status] of live) {
      const table = tables.find((x) => x.name === tname);
      const opened = new Date(now.getTime() - (10 + rand() * 40) * 60e3);
      const items = [];
      for (let c = 0; c < covers; c++) for (const p of [mains(), sides(), drinks()]) {
        items.push({ id: newId(), productId: p.id, name: p.name, unitPrice: p.price, qty: 1, note: '', status, createdAt: opened.toISOString(), stockItemId: p.stockItemId || null, stockUsed: 0, unitCost: p.cost });
      }
      const subtotal = items.reduce((s, i) => s + i.unitPrice, 0);
      orderSeq += 1;
      ins('orders', { number: `CMD-${String(orderSeq).padStart(6, '0')}`, type: 'dine_in', tableId: table.id, tableName: table.name, staffId: pick(servers).id, customerName: '',
        source: tname === 'T12' ? 'qr' : 'staff', status: 'open', items, paid: [], paidAmount: 0, subtotal, tax: 0, total: subtotal, openedAt: opened.toISOString() }, opened);
    }

    company.counters = { [`${MOD}_order`]: orderSeq, [`${MOD}_invoice`]: invoiceSeq };
    company.demoBuiltFor = today;
    company.createdAt = new Date(now.getTime() - DAYS * 864e5).toISOString();
    store.saveCompany(company);
  });
  console.log(`Démo « La Terrasse du Fleuve » prête (${Math.round((Date.now() - started) / 100) / 10} s).`);
  return company.id;
}
