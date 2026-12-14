// Builds the "Le Mbongui" demo restaurant (Brazzaville): menu with photos, stock, 13 tables,
// staff accounts, no sales. Usage: npm run demo   (env: SIKA_DB; stop the server first).
// Accounts (password Mbongui2026): proprietaire@, gerante@, caisse@, serveuse@, serveur@, cuisine@lembongui.test
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/db.js';
import { createApp } from '../src/app.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DB = process.env.SIKA_DB || path.join(root, 'data', 'sika-suite.db');
const IMG = path.join(root, 'scripts', 'demo-img');
fs.mkdirSync(path.dirname(DB), { recursive: true });
const store = new Store(DB);
if (store.getUserByEmail('proprietaire@lembongui.test')) {
  console.log('Le Mbongui existe déjà dans cette base : connectez-vous avec proprietaire@lembongui.test / Mbongui2026');
  store.close();
  process.exit(0);
}
const server = http.createServer(createApp({ store, publicDir: path.join(root, 'public') }));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${server.address().port}`;
const call = async (m, p, body, token) => {
  const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json(); if (r.status >= 400) throw new Error(`${m} ${p} ${r.status} ${JSON.stringify(j)}`); return j;
};
const img = (n) => `data:image/${n.endsWith('png') ? 'png' : 'jpeg'};base64,` + fs.readFileSync(`${IMG}/${n}`).toString('base64');
const photo = (n) => ({ name: `${n}.jpg`, type: 'image/jpeg', data: img(`${n}.jpg`) });
const PASS = 'Mbongui2026';

const reg = await call('POST', '/api/auth/register', { companyName: 'Le Mbongui', name: 'Hierat (propriétaire)', email: 'proprietaire@lembongui.test', password: PASS, currency: 'XAF', language: 'fr', establishmentType: 'restaurant' });
const T = reg.token; const cid = reg.company.id; const M = '/api/m/restaurant';
await call('PUT', '/api/company', {
  phone: '+242 06 000 00 00', address: 'Avenue de la Paix, Moungali, Brazzaville', taxRate: 0,
  description: 'Cuisine congolaise et grillades au feu de bois, dans une ambiance de mbongui.',
  hours: 'Tous les jours, 11h – 23h30', accentColor: '#B45309', qrOrdering: true,
  logo: img('logo.png'), cover: img('cover.jpg'),
}, T);

// Stock
const stock = {};
for (const [name, unit, qty, minQty, unitCost, supplier] of [
  ['Poulet entier', 'unit', 40, 10, 3500, 'Marché Total'], ['Tilapia frais', 'unit', 25, 6, 2500, 'Port de Yoro'],
  ['Viande de bœuf', 'kg', 15, 4, 4500, 'Boucherie Moungali'], ['Côtes de porc', 'kg', 10, 3, 4000, 'Boucherie Moungali'],
  ['Poisson salé', 'kg', 8, 2, 5000, 'Marché Total'], ['Capitaine', 'unit', 12, 4, 4000, 'Port de Yoro'],
  ['Bananes plantain', 'unit', 120, 30, 100, 'Marché Total'], ['Chikwangue', 'unit', 60, 15, 250, 'Marché Total'],
  ['Bière Ngok 65 cl', 'bottle', 96, 24, 650, 'Brasseries du Congo'], ['Bière Primus 65 cl', 'bottle', 72, 24, 650, 'Brasseries du Congo'],
  ['Turbo King 65 cl', 'bottle', 48, 12, 750, 'Brasseries du Congo'], ['Coca-Cola 33 cl', 'bottle', 72, 24, 400, 'SCLB'],
  ['Eau minérale 1,5 L', 'bottle', 60, 12, 500, 'SCLB'], ['Vin rouge 75 cl', 'bottle', 12, 3, 9000, 'Cave du Plateau'],
]) stock[name] = (await call('POST', `${M}/stock`, { name, unit, qty, minQty, unitCost, supplier }, T)).id;

// Menu
const cats = {};
let order = 1;
for (const [name, description] of [
  ['Entrées', 'Pour commencer'], ['Plats congolais', 'Les classiques de la maison'], ['Grillades', 'Braisés au feu de bois'],
  ['Accompagnements', 'À ajouter à votre plat'], ['Desserts', 'Une touche sucrée'], ['Boissons', 'Bières, softs et jus maison'],
]) cats[name] = (await call('POST', `${M}/categories`, { name, description, sortOrder: order++ }, T)).id;
const P = [
  ['Entrées', 'Salade avocat-crevettes', 3500, 'food', 'salade-avocat', 'Avocat, crevettes, tomate, vinaigrette citron.'],
  ['Entrées', 'Beignets de poisson', 3000, 'food', 'beignets-poisson', 'Six beignets croustillants, sauce pimentée.'],
  ['Entrées', 'Soupe de poisson', 3000, 'food', 'soupe-poisson', 'Bouillon parfumé au poisson frais et aux herbes.'],
  ['Plats congolais', 'Saka-saka au poisson salé', 4500, 'food', 'saka-saka', 'Feuilles de manioc pilées, poisson salé, huile de palme.', 'Poisson salé', 0.2],
  ['Plats congolais', 'Poulet à la moambé', 6000, 'food', 'moambe', 'Poulet mijoté dans la sauce noix de palme.', 'Poulet entier', 0.5],
  ['Plats congolais', 'Liboké de capitaine', 7500, 'food', 'liboke', 'Capitaine cuit à l’étouffée en feuilles de bananier.', 'Capitaine', 1],
  ['Plats congolais', 'Mbika au poisson fumé', 5000, 'food', 'mbika', 'Sauce de graines de courge, poisson fumé.'],
  ['Plats congolais', 'Poulet DG', 7000, 'food', 'poulet-dg', 'Poulet sauté aux plantains mûrs et légumes.', 'Poulet entier', 0.5],
  ['Grillades', 'Poulet braisé entier', 8000, 'food', 'poulet-braise', 'Mariné au gingembre et à l’ail, servi avec piment.', 'Poulet entier', 1],
  ['Grillades', 'Demi-poulet braisé', 4500, 'food', 'demi-poulet', 'Demi-poulet mariné, sauce oignon.', 'Poulet entier', 0.5],
  ['Grillades', 'Brochettes de bœuf (×5)', 3500, 'food', 'brochettes', 'Cinq brochettes, oignons et piment.', 'Viande de bœuf', 0.3],
  ['Grillades', 'Tilapia braisé', 6500, 'food', 'tilapia', 'Tilapia entier braisé, sauce tomate-piment.', 'Tilapia frais', 1],
  ['Grillades', 'Côtes de porc braisées', 5500, 'food', 'cotes-porc', 'Côtes marinées, grillées au charbon.', 'Côtes de porc', 0.4],
  ['Accompagnements', 'Foufou', 500, 'food', 'foufou', 'Pâte de manioc.'],
  ['Accompagnements', 'Chikwangue', 500, 'food', 'chikwangue', 'Bâton de manioc.', 'Chikwangue', 1],
  ['Accompagnements', 'Bananes plantain frites', 1000, 'food', 'plantain', 'Alloco bien doré.', 'Bananes plantain', 2],
  ['Accompagnements', 'Frites', 1000, 'food', 'frites', 'Frites maison.'],
  ['Accompagnements', 'Riz blanc', 1000, 'food', 'riz', 'Riz parfumé.'],
  ['Desserts', 'Salade de fruits frais', 2000, 'dessert', 'salade-fruits', 'Mangue, ananas, papaye selon la saison.'],
  ['Desserts', 'Mikaté (beignets sucrés)', 1000, 'dessert', 'mikate', 'Cinq beignets tièdes.'],
  ['Desserts', 'Glace deux boules', 2000, 'dessert', 'glace', 'Vanille et chocolat.'],
  ['Boissons', 'Ngok 65 cl', 1000, 'beer', 'ngok', 'Bière blonde congolaise, bien fraîche.', 'Bière Ngok 65 cl', 1],
  ['Boissons', 'Primus 65 cl', 1000, 'beer', 'primus', 'Bière blonde.', 'Bière Primus 65 cl', 1],
  ['Boissons', 'Turbo King 65 cl', 1200, 'beer', 'turbo-king', 'Bière brune.', 'Turbo King 65 cl', 1],
  ['Boissons', 'Coca-Cola 33 cl', 700, 'soft', 'coca', '', 'Coca-Cola 33 cl', 1],
  ['Boissons', 'Eau minérale 1,5 L', 1000, 'soft', 'eau', '', 'Eau minérale 1,5 L', 1],
  ['Boissons', 'Jus de gingembre maison', 1000, 'soft', 'gingembre', 'Gingembre frais, citron, un peu de sucre.'],
  ['Boissons', 'Jus de bissap maison', 1000, 'soft', 'bissap', 'Fleurs d’hibiscus, menthe.'],
  ['Boissons', 'Vin rouge (verre)', 3000, 'wine', 'vin', 'Verre de 15 cl.', 'Vin rouge 75 cl', 0.2],
];
const prod = {};
for (const [cat, name, price, kind, ph, description, st, q] of P) {
  prod[name] = (await call('POST', `${M}/products`, {
    name, categoryId: cats[cat], price, kind, available: true, description, photo: photo(ph),
    ...(st ? { stockItemId: stock[st], qtyPerUnit: q } : {}),
  }, T)).id;
}

// Tables
const tables = {};
for (let i = 1; i <= 8; i++) tables[`T${i}`] = (await call('POST', `${M}/tables`, { name: `T${i}`, zone: 'Salle', seats: i % 3 === 0 ? 6 : 4 }, T)).id;
for (let i = 9; i <= 12; i++) tables[`T${i}`] = (await call('POST', `${M}/tables`, { name: `T${i}`, zone: 'Terrasse', seats: 4 }, T)).id;
tables['Salon privé'] = (await call('POST', `${M}/tables`, { name: 'Salon privé', zone: 'Étage', seats: 10, vip: true, minSpend: 50000, notes: 'Sur réservation' }, T)).id;

// Staff records + accounts
const accounts = [
  ['Grâce Malonga', 'gerante@lembongui.test', 'manager', 'manager'],
  ['Christ Nganga', 'caisse@lembongui.test', 'cashier', 'cashier'],
  ['Merveille Okemba', 'serveuse@lembongui.test', 'waiter', 'server'],
  ['Prince Mabiala', 'serveur@lembongui.test', 'waiter', 'server'],
  ['Maman Pauline Bouesso', 'cuisine@lembongui.test', 'kitchen', 'cook'],
];
for (const [name, email, role, fn] of accounts) {
  await call('POST', '/api/members', { name, email, role, password: PASS }, T);
  await call('POST', `${M}/staff`, { name, role: fn, phone: '', email, active: true }, T);
}

// Demo venue: free trial for a year, so it never locks during tests.
const c = store.getCompany(cid);
store.saveCompany({ ...c, plan: 'trial', trialEndsAt: new Date(Date.now() + 365 * 864e5).toISOString() });
console.log('Le Mbongui est prêt. Connexion : proprietaire@lembongui.test / Mbongui2026');
console.log('Autres comptes (même mot de passe) : gerante@, caisse@, serveuse@, serveur@, cuisine@lembongui.test');
await new Promise((r) => server.close(r));
store.close();
