// Test venues (owner's address ending in ".test"): every item of the menu gets a followed stock, filled
// by category, and every drink kept in stock is on the menu. Nothing is removed and no quantity goes down.
// Real accounts are never touched. Works while the server runs; run again to refill.
// Usage: node scripts/stock-test-venues.js        (SIKA_DB: another database)
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../src/db.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const store = openStore(process.env.SIKA_DB || path.join(root, 'data', 'sika-suite.db'));
const FILL = { bottle: 50, spirit: 50, wine: 50, cocktail: 70, beer: 80, soft: 80, food: 50 };
const BEERS = { name: 'Bières & softs', sortOrder: 3 };
// Drinks that were in stock but no longer on the menu: stock item → [name, category, kind, price, stock per sale, description].
const BACK = {
  'Le Mbongui': {
    'Bière Ngok 65 cl': ['Ngok 65 cl', 'Boissons', 'beer', 1000, 1, 'Bière blonde congolaise, bien fraîche.'],
    'Turbo King 65 cl': ['Turbo King 65 cl', 'Boissons', 'beer', 1200, 1, 'Bière brune.'],
    'Coca-Cola 33 cl': ['Coca-Cola 33 cl', 'Boissons', 'soft', 700, 1, null],
    'Eau minérale 1,5 L': ['Eau minérale 1,5 L', 'Boissons', 'soft', 1000, 1, null],
    'Vin rouge 75 cl': ['Vin rouge (verre)', 'Boissons', 'wine', 3000, 0.2, 'Verre de 15 cl.'],
  },
  'Le Lounge 242': {
    'Ngok 65 cl': ['Ngok 65 cl', 'Bières & softs', 'beer', 1500, 1, null],
    'Hennessy VS 70 cl': ['Hennessy VS', 'Bouteilles', 'bottle', 70000, 1, null],
  },
  'VIP Club Brazza': {
    'Hennessy VS 70 cl': ['Hennessy VS', 'Bouteilles', 'bottle', 90000, 1, null],
    'Heineken 33 cl': ['Heineken 33 cl', 'Bières & softs', 'beer', 2500, 1, null],
  },
};

for (const c of store.listCompanies().filter((x) => !x.demo && !x.internal)) {
  const owner = store.listUsers(c.id).find((u) => u.role === 'owner');
  if (!/\.test$/.test(owner?.email || '')) continue;
  console.log(`\n${c.name}`);
  for (const mod of c.modules) {
    const [P, K, T] = ['products', 'categories', 'stock'].map((x) => `${mod}_${x}`);
    const stockNamed = (name) => store.list(T, c.id, (s) => s.name === name)[0];
    for (const [item, [name, category, kind, price, qtyPerUnit, description]] of Object.entries(BACK[c.name] || {})) {
      const s = stockNamed(item);
      if (!s || store.list(P, c.id, (p) => p.stockItemId === s.id || p.name === name).length) continue;
      const cat = store.list(K, c.id, (x) => x.name === category)[0] || store.insert(K, { companyId: c.id, ...BEERS, name: category });
      store.insert(P, { companyId: c.id, name, categoryId: cat.id, price, kind, stockItemId: s.id, qtyPerUnit, available: true, description });
      console.log(`  + ${name} sur la carte (${category})`);
    }
    for (const p of store.list(P, c.id)) {
      const target = FILL[p.kind] ?? 50;
      const s = p.stockItemId ? store.find(T, c.id, p.stockItemId) : null;
      if (!s) {
        const unit = ['food', 'cocktail'].includes(p.kind) ? 'unit' : 'bottle';
        const made = store.insert(T, { companyId: c.id, name: p.name, unit, qty: target, minQty: 10, unitCost: p.cost ?? null, supplier: null });
        store.save(P, { ...p, stockItemId: made.id, qtyPerUnit: 1 });
        console.log(`  ${p.name} : ${target} (stock créé)`);
      } else if (p.kind !== 'food' && s.qty < target) {
        store.save(T, { ...s, qty: target });
        console.log(`  ${p.name} : ${s.qty} → ${target}`);
      } else console.log(`  ${p.name} : ${s.qty} (gardé)`);
    }
  }
}
store.close();
