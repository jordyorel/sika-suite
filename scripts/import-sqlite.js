// Moves the old database (a SQLite file, used until December 2026) into PostgreSQL, everything
// included, then reads it all back and compares each document. The file is only read. Used once.
//   node scripts/import-sqlite.js [file]            default: data/sika-suite.db; refuses a database that is not empty
//   node scripts/import-sqlite.js [file] --replace  empties the PostgreSQL database first
// Stop the app before: what it writes during the copy would be left behind.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { cleanJson, databaseName, openStore } from '../src/db.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const replace = args.includes('--replace');
const file = args.find((a) => !a.startsWith('--')) || path.join(root, 'data', 'sika-suite.db');
if (!fs.existsSync(file)) { console.error(`Fichier introuvable : ${file}`); process.exit(1); }

const old = new DatabaseSync(file, { readOnly: true });
const store = openStore();
const fail = (msg) => { console.error(msg); store.close(); old.close(); process.exit(1); };
const key = (r) => JSON.stringify([r.kind, r.collection, r.id, r.company_id]);
const sha = (t) => createHash('sha256').update(t).digest('hex');

const already = store.query('SELECT count(*) AS n FROM docs')[0].n;
if (already && !replace) fail(`${databaseName()} contient déjà ${already} documents. Pour les remplacer : --replace`);

const started = Date.now();
const expected = []; // in order of creation
let cleaned = 0;
store.transaction(() => {
  if (already) store.run('DELETE FROM docs');
  for (const r of old.prepare('SELECT kind, collection, id, company_id, data FROM docs ORDER BY rowid').iterate()) {
    const text = cleanJson(r.data);
    if (text !== r.data) cleaned += 1;
    store.putText(r.kind, r.collection, r.id, r.company_id, text);
    expected.push([key(r), sha(text)]);
  }
});
store.backend.run('ANALYZE docs');

// Read back, by slices: same documents, same text, same order.
let i = 0;
let after = 0;
for (;;) {
  const rows = store.query('SELECT kind, collection, id, company_id, data, seq FROM docs WHERE seq > $1 ORDER BY seq LIMIT 2000', [after]);
  if (!rows.length) break;
  for (const r of rows) {
    const [k, h] = expected[i] || [];
    if (k !== key(r) || h !== sha(r.data)) fail(`DIFFÉRENCE au document ${i + 1} : ${key(r)}. Ne pas utiliser cette copie.`);
    i += 1;
  }
  after = rows.at(-1).seq;
}
if (i !== expected.length) fail(`Il manque ${expected.length - i} documents. Ne pas utiliser cette copie.`);
console.log(`${i} documents copiés dans ${databaseName()} et relus un par un, tous identiques (${Math.round((Date.now() - started) / 1000)} s).`);
if (cleaned) console.log(`${cleaned} contenaient des caractères illisibles, retirés.`);
store.close();
old.close();
