// Builds (or refreshes for today) the public demo venue "La Terrasse du Fleuve" in the Turso database.
// On Netlify the demo is not rebuilt automatically: run this from time to time so the last days are not empty.
// Usage: TURSO_DATABASE_URL=… TURSO_AUTH_TOKEN=… npm run demo:turso
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../src/db.js';
import { buildDemo } from '../src/demo.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!process.env.TURSO_DATABASE_URL) {
  console.error('Définissez TURSO_DATABASE_URL et TURSO_AUTH_TOKEN (voir README, section Netlify + Turso).');
  process.exit(1);
}
const store = openStore();
buildDemo(store, { imgDir: path.join(root, 'scripts', 'demo-img') });
store.close();
