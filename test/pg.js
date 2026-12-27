// A store of its own for each test file: an empty schema in the local PostgreSQL, dropped at the end.
// Start the database first: npm run db. TEST_DATABASE_URL: another database.
import { randomBytes } from 'node:crypto';
import { savePlatformSettings } from '../src/billing.js';
import { LOCAL_DATABASE, Store } from '../src/db.js';

/** Says yes to a venue that has just signed up, as the Sika team does: it shows in the app (test/approval.test.js). */
export function approve(store, cid) {
  const { appReview, ...c } = store.getCompany(cid);
  store.saveCompany(c);
}

export function testStore() {
  const schema = `test_${process.pid}_${randomBytes(4).toString('hex')}`;
  let store;
  try { store = new Store(process.env.TEST_DATABASE_URL || LOCAL_DATABASE, { schema, startMs: 0 }); } catch (err) {
    if (/ECONNREFUSED/.test(err.message)) err.message += '\nLes tests ont besoin de la base locale : npm run db';
    throw err;
  }
  savePlatformSettings(store, { signup: 'open' }); // the tests open their own venues; the rule itself: test/signup.test.js
  const close = store.close.bind(store);
  store.close = () => { try { store.backend.run(`DROP SCHEMA ${schema} CASCADE`); } finally { close(); } };
  return store;
}
