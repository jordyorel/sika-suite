// A clean copy of the local database, to put online: without sign-in sessions, phone notification
// subscriptions (tied to the old address) and the visitors' private demo copies. The database
// itself is only read.   node scripts/export-db.js <new file>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = process.env.SIKA_DB || path.join(root, 'data', 'sika-suite.db');
const out = process.argv[2];
if (!out || fs.existsSync(out)) { console.error('Usage : node scripts/export-db.js <fichier à créer>'); process.exit(1); }
const src = new DatabaseSync(file, { readOnly: true });
src.prepare('VACUUM INTO ?').run(out);
src.close();
const db = new DatabaseSync(out);
const companies = db.prepare("SELECT id, data FROM docs WHERE kind = 'company'").all().map((r) => ({ id: r.id, ...JSON.parse(r.data) }));
db.exec('BEGIN');
for (const c of companies.filter((x) => x.demo && x.sandbox)) db.prepare('DELETE FROM docs WHERE company_id = ?').run(c.id);
db.exec("DELETE FROM docs WHERE kind = 'session' OR collection = 'push_subs'");
db.exec('COMMIT');
db.exec('VACUUM');
for (const c of companies.filter((x) => !x.demo)) {
  console.log(`  ${c.name} : ${db.prepare('SELECT count(*) n FROM docs WHERE company_id = ?').get(c.id).n} éléments`);
}
// Accounts of the rehearsals: their passwords are written in the project's files.
const test = db.prepare("SELECT data FROM docs WHERE kind = 'user'").all().map((r) => JSON.parse(r.data)).filter((u) => /\.test$/.test(u.email) && u.active !== false);
if (test.length) console.log(`\nATTENTION : ${test.length} comptes de test (adresses en .test) sont dans cette copie. Changez leurs mots de passe avant d'ouvrir le site au public.`);
db.close();
