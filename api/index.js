// Vercel entry point: runs the same app as server.js on a serverless function.
// The database lives in /tmp (ephemeral): it is seeded with demo data on cold start.
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/db.js';
import { createApp } from '../src/app.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbFile = process.env.SIKA_DB || '/tmp/sika-suite.db';
const demoEmail = (process.env.SEED_EMAIL || 'franckadams206@gmail.com').toLowerCase();

const store = new Store(dbFile);
if (!store.getUserByEmail(demoEmail)) {
  store.close();
  execFileSync(process.execPath, [path.join(root, 'src', 'seed.js')], { env: { ...process.env, SIKA_DB: dbFile }, stdio: 'ignore' });
} else {
  store.close();
}
const store2 = new Store(dbFile);
store2.purgeExpiredSessions();

const handler = createApp({ store: store2, publicDir: path.join(root, 'public') });
export default function vercelHandler(req, res) { return handler(req, res); }
