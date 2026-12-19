// Test venues (owner's address ending in ".test") get every feature, with no end date in practice.
// Real accounts are never touched. Works while the server runs.
// Usage: node scripts/open-test-venues.js
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../src/db.js';
import { setSubscription } from '../src/billing.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const store = openStore(path.join(root, 'data', 'sika-suite.db'));
for (const c of store.listCompanies().filter((x) => !x.demo && !x.internal)) {
  const owner = store.listUsers(c.id).find((u) => u.role === 'owner');
  if (!/\.test$/.test(owner?.email || '')) continue;
  setSubscription(store, c.id, { plan: 'premium', status: 'active', until: '2036-12-31', note: 'Compte de test' }, 'open-test-venues');
  console.log(`${c.name} : toutes les fonctions ouvertes (${owner.email})`);
}
store.close();
