// Creates two demo venues with realistic data: a restaurant and a lounge bar.
// Usage: npm run seed   (env: SIKA_DB, SEED_EMAIL, SEED_PASSWORD)
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from './db.js';
import { hashPassword } from './security.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dbFile = process.env.SIKA_DB || path.join(root, 'data', 'sika-suite.db');
const email = (process.env.SEED_EMAIL || 'franckadams206@gmail.com').toLowerCase();
const password = process.env.SEED_PASSWORD || 'Demo12345';

const store = openStore(dbFile); // Turso if TURSO_DATABASE_URL is set
if (store.getUserByEmail(email)) {
  console.log(`Demo account already exists: ${email}`);
  store.close();
  process.exit(0);
}

const company = store.insertCompany({
  name: 'Maison Sika (démo)', currency: 'XOF', taxRate: 18, language: 'fr', plan: 'demo',
  establishmentType: 'restaurant', modules: ['restaurant'], counters: {}, address: 'Cotonou, Bénin', phone: '+229 00 00 00 00',
  description: 'Cuisine africaine, grillades et cocktails.', hours: 'Tous les jours, 11h – 23h',
});
const cid = company.id;
const owner = store.insertUser({
  companyId: cid, name: 'Awa Mensah', email, role: 'owner', passwordHash: hashPassword(password), active: true,
});
store.insertUser({ companyId: cid, name: 'Koffi Serveur', email: `serveur.${cid.slice(0, 6)}@sikasuite.test`, role: 'waiter', passwordHash: hashPassword(password), active: true });
store.insertUser({ companyId: cid, name: 'Yao Cuisine', email: `cuisine.${cid.slice(0, 6)}@sikasuite.test`, role: 'kitchen', passwordHash: hashPassword(password), active: true });

// ---- Restaurant ---------------------------------------------------------------
const R = (c) => `restaurant_${c}`;
const cats = {};
for (const [name, sortOrder] of [['Entrées', 1], ['Plats', 2], ['Grillades', 3], ['Desserts', 4]]) {
  cats[name] = store.insert(R('categories'), { companyId: cid, name, sortOrder }).id;
}
const stockRest = {};
for (const [name, unit, qty, minQty, unitCost] of [
  ['Poulet fermier', 'kg', 25, 5, 2500], ['Riz parfumé', 'kg', 40, 8, 600], ['Poisson capitaine', 'kg', 12, 3, 3200], ['Huile', 'l', 15, 4, 1100],
]) {
  stockRest[name] = store.insert(R('stock'), { companyId: cid, name, unit, qty, minQty, unitCost }).id;
}
const prod = (coll, name, categoryId, price, kind, stockItemId = null, qtyPerUnit = null) =>
  store.insert(coll, { companyId: cid, name, categoryId, price, kind, stockItemId, qtyPerUnit, available: true, description: '' });
prod(R('products'), 'Salade composée', cats['Entrées'], 2500, 'food');
prod(R('products'), 'Soupe du jour', cats['Entrées'], 2000, 'food');
prod(R('products'), 'Riz sauce arachide & poulet', cats['Plats'], 4500, 'food', stockRest['Poulet fermier'], 0.25);
prod(R('products'), 'Poisson capitaine braisé', cats['Grillades'], 6500, 'food', stockRest['Poisson capitaine'], 0.3);
prod(R('products'), 'Poulet braisé (demi)', cats['Grillades'], 5000, 'food', stockRest['Poulet fermier'], 0.5);
prod(R('products'), 'Ananas frais', cats['Desserts'], 1500, 'dessert');
const tables = [];
for (let i = 1; i <= 8; i++) {
  tables.push(store.insert(R('tables'), { companyId: cid, name: `T${i}`, zone: i <= 4 ? 'Salle' : 'Terrasse', seats: i % 2 ? 4 : 2, vip: false, minSpend: 0 }));
}
store.insert(R('staff'), { companyId: cid, name: 'Koffi Serveur', role: 'server', phone: '', active: true });
store.insert(R('staff'), { companyId: cid, name: 'Akosua Caisse', role: 'cashier', phone: '', active: true });

// ---- Lounge bar (second demo venue, its own owner account) -----------------------
const loungeEmail = `lounge.${email}`;
const lounge = store.insertCompany({
  name: 'Le Rooftop (démo)', currency: 'XOF', taxRate: 18, language: 'fr', plan: 'demo',
  establishmentType: 'lounge', modules: ['bar'], counters: {}, address: 'Cotonou, Bénin', phone: '+229 00 00 00 01',
  description: 'Cocktails, bouteilles et DJ tous les week-ends.', hours: 'Du jeudi au dimanche, 18h – 3h',
});
store.insertUser({ companyId: lounge.id, name: 'Awa Mensah', email: loungeEmail, role: 'owner', passwordHash: hashPassword(password), active: true });
const B = (c) => `bar_${c}`;
{
const cid = lounge.id;
const barCats = {};
for (const [name, sortOrder] of [['Bières', 1], ['Cocktails', 2], ['Bouteilles', 3]]) {
  barCats[name] = store.insert(B('categories'), { companyId: cid, name, sortOrder }).id;
}
const stockBar = {};
for (const [name, unit, qty, minQty, unitCost] of [
  ['Whisky 70cl', 'bottle', 6, 2, 12000], ['Rhum blanc 70cl', 'bottle', 4, 2, 7500], ['Bière locale 65cl', 'bottle', 60, 24, 700],
]) {
  stockBar[name] = store.insert(B('stock'), { companyId: cid, name, unit, qty, minQty, unitCost }).id;
}
store.insert(B('products'), { companyId: cid, name: 'Bière locale', categoryId: barCats['Bières'], price: 1000, kind: 'beer', stockItemId: stockBar['Bière locale 65cl'], qtyPerUnit: 1, available: true, description: '' });
store.insert(B('products'), { companyId: cid, name: 'Whisky (verre 4cl)', categoryId: barCats['Bouteilles'], price: 3000, kind: 'spirit', stockItemId: stockBar['Whisky 70cl'], qtyPerUnit: 0.057, available: true, description: '' });
store.insert(B('products'), { companyId: cid, name: 'Mojito', categoryId: barCats['Cocktails'], price: 3500, kind: 'cocktail', available: true, description: '' });
store.insert(B('products'), { companyId: cid, name: 'Bouteille de rhum', categoryId: barCats['Bouteilles'], price: 25000, kind: 'bottle', stockItemId: stockBar['Rhum blanc 70cl'], qtyPerUnit: 1, available: true, description: '' });
store.insert(B('tables'), { companyId: cid, name: 'VIP 1', zone: 'Loge', seats: 6, vip: true, minSpend: 100000 });
store.insert(B('tables'), { companyId: cid, name: 'Bar 1', zone: 'Comptoir', seats: 2, vip: false, minSpend: 0 });
store.insert(B('staff'), { companyId: cid, name: 'Yao Barman', role: 'barman', phone: '', active: true });
store.insert(B('glasses'), { companyId: cid, name: 'Verres highball', type: 'highball', qty: 120, broken: 3, notes: '' });
store.insert(B('glasses'), { companyId: cid, name: 'Coupes cocktail', type: 'cocktail', qty: 60, broken: 1, notes: '' });
store.insert(B('events'), { companyId: cid, name: 'Soirée Afrobeat', date: new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10), status: 'planned', ticketPrice: 2000, capacity: 150, vipOnly: false, description: '' });

}

console.log(`Demo company created: ${company.name}`);
console.log(`Login: ${email} / ${password}  (owner)`);
console.log(`Also created: waiter + kitchen accounts (same password).`);
console.log(`Lounge bar demo: ${loungeEmail} / ${password}  (owner of ${lounge.name})`);
void owner;
store.close();
