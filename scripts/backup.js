// Hot backup of the local SQLite database: a complete, compact copy, made while the app runs.
//   node scripts/backup.js               one backup
//   node scripts/backup.js --every 24    one each time the last is 24 hours old (the server's backup container)
// SIKA_DB: the database. SIKA_BACKUPS: the folder (default data/backups). SIKA_BACKUPS_KEEP: how many days (14).
// Kept: every backup of the latest day, and the last one of each earlier day.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = process.env.SIKA_DB || path.join(root, 'data', 'sika-suite.db');
const dir = process.env.SIKA_BACKUPS || path.join(root, 'data', 'backups');
const keep = Math.max(1, Number(process.env.SIKA_BACKUPS_KEEP) || 14);
const NAME = /^sika-\d{4}-\d{2}-\d{2}-\d{6}\.db$/; // only the files made here are ever deleted

const list = () => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => NAME.test(f)).sort() : []);

function backup() {
  if (!fs.existsSync(file)) throw new Error(`Base introuvable : ${file}`);
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 19).replace('T', '-').replaceAll(':', '');
  const out = path.join(dir, `sika-${stamp}.db`);
  const part = `${out}.part`;
  fs.rmSync(part, { force: true });
  const db = new DatabaseSync(file, { readOnly: true });
  try { db.exec('PRAGMA busy_timeout = 10000'); db.prepare('VACUUM INTO ?').run(part); } finally { db.close(); }
  const copy = new DatabaseSync(part, { readOnly: true });
  try {
    const check = Object.values(copy.prepare('PRAGMA quick_check').get())[0];
    if (check !== 'ok') throw new Error(`Copie abîmée : ${check}`);
  } finally { copy.close(); }
  fs.renameSync(part, out);
  const all = list();
  const day = (f) => f.slice(5, 15);
  const days = [...new Set(all.map(day))].slice(-keep);
  const last = new Map(all.map((f) => [day(f), f]));
  for (const f of all) if (!days.includes(day(f)) || (day(f) !== days.at(-1) && last.get(day(f)) !== f)) fs.rmSync(path.join(dir, f));
  console.log(`Sauvegarde : ${out} (${(fs.statSync(out).size / 1e6).toFixed(1)} Mo)`);
}

const i = process.argv.indexOf('--every');
if (i < 0) backup();
else {
  const hours = Math.max(1, Number(process.argv[i + 1]) || 24);
  const run = () => {
    try {
      const last = list().at(-1);
      if (!last || Date.now() - fs.statSync(path.join(dir, last)).mtimeMs >= hours * 3600e3) backup();
    } catch (err) { console.error('Sauvegarde échouée :', err.message); }
  };
  run();
  setInterval(run, 10 * 60e3); // looked at often: a restart neither skips a backup nor adds one
}
