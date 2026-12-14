// Gives an account access to the Sika platform space (venues, subscriptions, payments).
//   npm run superadmin -- email@exemple.com                 flag an existing account
//   npm run superadmin -- email@exemple.com "MotDePasse" "Nom"   create a Sika team account
//   npm run superadmin -- --remove email@exemple.com         take the access away
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../src/db.js';
import { hashPassword } from '../src/security.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const store = openStore(path.join(root, 'data', 'sika-suite.db')); // Turso if TURSO_DATABASE_URL is set
const args = process.argv.slice(2);
const remove = args[0] === '--remove';
if (remove) args.shift();
const [emailArg, password, name] = args;
const email = String(emailArg || '').trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage : npm run superadmin -- email [motdepasse] [nom]  |  npm run superadmin -- --remove email');
  process.exit(1);
}
let user = store.getUserByEmail(email);
if (remove) {
  if (!user) { console.error('Compte introuvable.'); process.exit(1); }
  user.superAdmin = false;
  store.saveUser(user);
  console.log(`Accès plateforme retiré : ${email}`);
} else if (user) {
  user.superAdmin = true;
  store.saveUser(user);
  console.log(`Accès plateforme donné à ${email}. Reconnectez-vous : le lien « Espace plateforme » apparaît dans le menu.`);
} else {
  if (!password || password.length < 8) { console.error('Nouveau compte : indiquez un mot de passe de 8 caractères minimum.'); process.exit(1); }
  // Team accounts live in an internal venue that never shows in the platform lists.
  let team = store.listCompanies().find((c) => c.internal);
  if (!team) {
    team = store.insertCompany({
      name: 'Équipe Sika', internal: true, currency: 'XAF', taxRate: 0, language: 'fr',
      plan: 'premium', subscription: { status: 'active', paidUntil: '2099-12-31' },
      establishmentType: 'restaurant', modules: ['restaurant'], counters: {},
    });
  }
  user = store.insertUser({
    companyId: team.id, name: name || 'Équipe Sika', email, role: 'owner', passwordHash: hashPassword(password),
    active: true, superAdmin: true,
  });
  console.log(`Compte équipe Sika créé : ${email}. Connectez-vous puis ouvrez « Espace plateforme ».`);
}
store.close();
