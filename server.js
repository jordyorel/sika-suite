// SIKA SUITE — HTTP server entry point.
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from './src/db.js';
import { createApp } from './src/app.js';
import { closeRetiredAccounts } from './src/accounts.js';
import { buildDemo } from './src/demo.js';
import { buildNightDemo } from './src/demo-night.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '0.0.0.0';
const dbFile = process.env.SIKA_DB || path.join(root, 'data', 'sika-suite.db');

const store = openStore(dbFile);
store.purgeExpiredSessions();

/** Wi-Fi / Ethernet address of this computer right now (skips VPN, VM and bridge interfaces). */
function lanAddress() {
  const ifaces = os.networkInterfaces();
  const skip = /^(lo|utun|bridge|vmnet|vboxnet|docker|veth|awdl|llw|anpi|ap\d|gif|stf|tailscale|zt|wg)/i;
  const candidates = Object.entries(ifaces)
    .filter(([name]) => !skip.test(name))
    .flatMap(([name, list]) => (list || []).filter((i) => i.family === 'IPv4' && !i.internal).map((i) => ({ name, address: i.address })));
  const score = (c) => (/^(en|eth|wlan|wl)/i.test(c.name) ? 0 : 1) + (/^192\.168\./.test(c.address) ? 0 : /^10\./.test(c.address) ? 0.2 : 0.5);
  return candidates.sort((a, b) => score(a) - score(b))[0]?.address || null;
}

// QR codes need an address a phone can open. PUBLIC_URL pins one (production); otherwise the
// current local-network address is used and follows the computer when it changes Wi-Fi.
// On Render, RENDER_EXTERNAL_URL (set automatically) is the site's public address.
const fixedUrl = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
const publicUrl = fixedUrl && fixedUrl !== 'auto' ? fixedUrl : () => {
  const ip = lanAddress();
  return ip ? `http://${ip}:${port}` : '';
};
// Sika team accounts (comma-separated e-mails), on top of accounts flagged with `npm run superadmin`.
const superAdmins = (process.env.SIKA_SUPERADMINS || '').split(',').map((e) => e.trim()).filter(Boolean);
// Public demo venue (home page « Essayer la démo »), rebuilt once a day. SIKA_DEMO=off disables it.
const demoOn = process.env.SIKA_DEMO !== 'off';
const demoImg = path.join(root, 'scripts', 'demo-img');
// Three demos: the restaurant (src/demo.js), the lounge bar and the nightclub (src/demo-night.js).
const ensureDemo = (kind = 'restaurant') => (kind === 'restaurant' ? buildDemo(store, { imgDir: demoImg }) : buildNightDemo(store, { imgDir: demoImg, kind }));
if (demoOn) { for (const kind of ['restaurant', 'lounge', 'nightclub']) { try { ensureDemo(kind); } catch (err) { console.error(`Démo ${kind} non créée :`, err.message); } } }
const closed = closeRetiredAccounts(store);
if (closed) console.log(`${closed} ancien(s) compte(s) de salle fermé(s) : ces métiers utilisent les écrans de service.`);
const handler = createApp({ store, publicDir: path.join(root, 'public'), publicUrl, superAdmins, demo: demoOn ? { ensure: ensureDemo } : null });
setInterval(() => { try { handler.watch(); } catch (err) { console.error('[sika-suite] alertes:', err.message); } }, 30_000).unref();
const server = http.createServer((req, res) => { handler(req, res); });
server.requestTimeout = 30_000;
server.headersTimeout = 35_000;

server.listen(port, host, () => {
  console.log(`SIKA SUITE listening on http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  console.log(`Database: ${process.env.TURSO_DATABASE_URL ? `Turso (${process.env.TURSO_DATABASE_URL})` : process.env.SIKA_DB || dbFile}`);
  // Addresses reachable from a phone on the same Wi-Fi (useful to test QR ordering).
  const lan = Object.values(os.networkInterfaces()).flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => `http://${i.address}:${port}`);
  if (host === '0.0.0.0' && lan.length) console.log(`Réseau local / Local network: ${lan.join('  ')}`);
  console.log(`QR codes: ${typeof publicUrl === 'function' ? `${publicUrl() || '(aucun réseau)'} (suit l’adresse de cet ordinateur)` : publicUrl}`);
});

const shutdown = () => {
  server.close(() => {
    store.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
