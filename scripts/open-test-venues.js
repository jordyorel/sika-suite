// Test venues (owner's address ending in ".test") get every feature, with no end date in practice,
// and need no approval to show in the Sika app (src/venue.js, approved).
// Real accounts are never touched. Works while the server runs.
// Usage: node scripts/open-test-venues.js
import { openStore } from '../src/db.js';
import { setSubscription } from '../src/billing.js';

const store = openStore();
for (const c of store.listCompanies().filter((x) => !x.demo && !x.internal)) {
  const owner = store.listUsers(c.id).find((u) => u.role === 'owner');
  if (!/\.test$/.test(owner?.email || '')) continue;
  setSubscription(store, c.id, { plan: 'premium', status: 'active', until: '2036-12-31', note: 'Compte de test' }, 'open-test-venues');
  const { appReview, ...open } = store.getCompany(c.id);
  if (appReview) store.saveCompany(open);
  console.log(`${c.name} : toutes les fonctions ouvertes (${owner.email})`);
}
store.close();
