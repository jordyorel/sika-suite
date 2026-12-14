// Copies the local database (data/sika-suite.db, or SIKA_DB) into the Turso database.
// Usage: TURSO_DATABASE_URL=… TURSO_AUTH_TOKEN=… npm run turso:import
// Documents already in Turso with the same id are replaced; sessions are not copied
// (everyone simply signs in again).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/db.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = process.env.SIKA_DB || path.join(root, 'data', 'sika-suite.db');
if (!process.env.TURSO_DATABASE_URL) {
  console.error('Définissez TURSO_DATABASE_URL et TURSO_AUTH_TOKEN (voir README, section Netlify + Turso).');
  process.exit(1);
}

const local = new Store(file);
const remote = new Store({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });
const rows = local.backend.all("SELECT kind, collection, id, company_id, data FROM docs WHERE kind <> 'session'");
console.log(`${rows.length} documents à copier depuis ${file}…`);
const started = Date.now();
remote.transaction(() => {
  for (const r of rows) {
    remote.run(`INSERT INTO docs (kind, collection, id, company_id, data) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (kind, collection, id) DO UPDATE SET data = excluded.data, company_id = excluded.company_id`,
    [r.kind, r.collection, r.id, r.company_id, r.data]);
  }
});
const count = remote.backend.get('SELECT count(*) AS n FROM docs').n;
console.log(`Terminé en ${Math.round((Date.now() - started) / 1000)} s. Turso contient maintenant ${count} documents.`);
local.close();
remote.close();
