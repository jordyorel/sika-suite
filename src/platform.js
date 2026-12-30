// Sika platform administration (super-administrators): client files, accounts and passwords,
// subscription invoices, renewals to follow up, reminders and the revenue dashboard.
//
// Reminders are prepared here and sent by hand from the admin's phone or mailbox
// (WhatsApp / SMS / e-mail links). Automatic sending can be plugged in later: it only has to
// record the same reminder with status "sent".
import { HttpError, Reply } from './http.js';
import { PLANS, hasFeature, subscriptionOf } from './plans.js';
import { PLATFORM, PAYMENTS, platformSettings, paymentReference } from './billing.js';
import { storageKey } from './collections.js';
import { notify, subscribers } from './push.js';
import { approved, venueProfile } from './venue.js';
import { onlineOf } from './online.js';
import { VIDEOS } from './videos.js';

export const INVOICES = 'platform_invoices';
export const REMINDERS = 'platform_reminders';
const CLIENTS = 'platform_clients';
const COUNTERS = 'platform_counters';
export const REMINDER_CHANNELS = ['whatsapp', 'sms', 'email', 'call'];

const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const day = (iso) => (iso ? String(iso).slice(0, 10) : null);
const daysUntil = (d) => (d ? Math.ceil((Date.parse(d.length === 10 ? `${d}T23:59:59Z` : d) - Date.now()) / 864e5) : null);
const monthKey = (iso) => String(iso).slice(0, 7);
const lastMonths = (n) => {
  const out = [];
  const d = new Date();
  d.setUTCDate(1);
  for (let i = n - 1; i >= 0; i -= 1) {
    const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1));
    out.push(x.toISOString().slice(0, 7));
  }
  return out;
};

/** Next invoice number for the year: SIKA-2026-0001. */
function nextInvoiceNumber(store) {
  const year = new Date().getUTCFullYear();
  const c = store.find(COUNTERS, PLATFORM, 'invoices') || { id: 'invoices', companyId: PLATFORM, year, seq: 0 };
  if (c.year !== year) { c.year = year; c.seq = 0; }
  c.seq += 1;
  store._put('record', COUNTERS, c, PLATFORM);
  return `SIKA-${year}-${String(c.seq).padStart(4, '0')}`;
}

/** Subscription invoice, issued when money for an offer is received (paid invoice = receipt). */
// `ad` (a paid banner on the home page) replaces the plan: { title } of the banner.
export function createInvoice(store, company, { plan, months, amount, method, from, to, paymentId, note, ad }, by) {
  const s = platformSettings(store);
  const amt = Math.round(Number(amount));
  if (!(amt > 0)) throw new HttpError(400, 'validation', 'Montant invalide / Invalid amount', { fields: { amount: 'number' } });
  if (!ad && !PLANS[plan]) throw new HttpError(400, 'validation', 'Offre inconnue / Unknown plan', { fields: { plan: 'option' } });
  const owner = store.listUsers(company.id).find((u) => u.role === 'owner');
  const client = store.find(CLIENTS, PLATFORM, company.id) || {};
  return store.insert(INVOICES, {
    companyId: company.id, number: nextInvoiceNumber(store), status: 'paid',
    client: {
      name: company.name, address: company.address || client.city || '', phone: client.phone || company.phone || '',
      email: client.email || owner?.email || '', contact: client.contactName || owner?.name || '', reference: paymentReference(company),
    },
    ...(ad ? { kind: 'ad', plan: 'ad', planLabel: str(ad.title, 80), adId: ad.id } : { plan, planLabel: PLANS[plan].label }),
    months: Math.max(1, Math.round(Number(months) || 1)),
    periodFrom: day(from) || day(new Date().toISOString()), periodTo: day(to) || null,
    amount: amt, currency: s.currency, method: str(method, 20) || 'cash', paymentId: paymentId || null,
    note: str(note, 300), issuedBy: by,
    issuer: { name: 'Sika Suite', phone: s.contact.phone, email: s.contact.email, whatsapp: s.contact.whatsapp },
  });
}

export const invoicesOf = (store, companyId) => store.list(INVOICES, companyId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

/** One line per venue in a renewal situation, most urgent first. */
function dueList(store) {
  const reminders = store.list(REMINDERS, undefined);
  const lastReminder = (cid) => reminders.filter((r) => r.companyId === cid).map((r) => r.createdAt).sort().pop() || null;
  const out = [];
  for (const c of store.listCompanies().filter((x) => !x.internal)) {
    const s = subscriptionOf(c);
    let kind = null;
    let endsAt = null;
    if (s.status === 'trial') { endsAt = s.trialEndsAt; if (daysUntil(endsAt) <= 7) kind = 'trial_ending'; }
    else if (s.status === 'active') { endsAt = s.paidUntil; if (daysUntil(endsAt) <= 15) kind = 'renewal'; }
    else if (s.status === 'payment_pending') { endsAt = s.graceUntil; kind = 'pending'; }
    else if (s.status === 'expired') { endsAt = s.paidUntil || s.graceUntil || s.trialEndsAt; kind = 'expired'; }
    else if (s.status === 'suspended') { endsAt = s.paidUntil; kind = 'suspended'; }
    if (!kind) continue;
    const owner = store.listUsers(c.id).find((u) => u.role === 'owner');
    const client = store.find(CLIENTS, PLATFORM, c.id) || {};
    out.push({
      companyId: c.id, name: c.name, kind, plan: s.plan, status: s.status, endsAt: endsAt || null, daysLeft: daysUntil(endsAt),
      contact: client.contactName || owner?.name || '', phone: client.whatsapp || client.phone || c.phone || '', email: client.email || owner?.email || '',
      reference: paymentReference(c), lastReminderAt: lastReminder(c.id),
    });
  }
  const rank = { expired: 0, pending: 1, trial_ending: 2, renewal: 3, suspended: 4 };
  return out.sort((a, b) => rank[a.kind] - rank[b.kind] || (a.daysLeft ?? 0) - (b.daysLeft ?? 0));
}

function overview(store) {
  const companies = store.listCompanies().filter((c) => !c.internal);
  const subs = companies.map((c) => ({ c, s: subscriptionOf(c) }));
  const prices = platformSettings(store).prices;
  const count = (st) => subs.filter((x) => x.s.status === st).length;
  // One subscription per owner group: multi-site venues are counted once.
  const groups = new Map();
  for (const x of subs) { const k = x.c.groupId || x.c.id; if (!groups.has(k)) groups.set(x.c.groupId || x.c.id, x); }
  const mrr = [...groups.values()].filter((x) => x.s.status === 'active').reduce((sum, x) => sum + (prices[x.s.plan] || 0), 0);
  const invoices = store.list(INVOICES, undefined);
  const months = lastMonths(12);
  const thisMonth = months[months.length - 1];
  const revenueByMonth = months.map((m) => ({ month: m, amount: invoices.filter((i) => monthKey(i.createdAt) === m).reduce((s, i) => s + i.amount, 0) }));
  const signupsByMonth = months.map((m) => ({ month: m, count: companies.filter((c) => monthKey(c.createdAt || '') === m).length }));
  // Conversion: venues that paid at least once, among those whose trial is over or who paid.
  const paidOnce = new Set(invoices.map((i) => i.companyId));
  for (const x of subs) if (x.c.subscription?.activatedAt) paidOnce.add(x.c.id);
  const decided = subs.filter((x) => paidOnce.has(x.c.id) || x.s.status !== 'trial').length;
  const byPlan = Object.fromEntries(['trial', ...Object.keys(PLANS)].map((p) => [p, subs.filter((x) => x.s.plan === p && !['expired', 'suspended'].includes(x.s.status)).length]));
  const due = dueList(store);
  return {
    currency: platformSettings(store).currency,
    kpis: {
      venues: companies.length, trials: count('trial'), active: count('active'), pending: count('payment_pending'),
      expired: count('expired'), suspended: count('suspended'), mrr,
      revenueThisMonth: revenueByMonth.at(-1).amount, revenueLastMonth: revenueByMonth.at(-2).amount,
      revenueTotal: invoices.reduce((s, i) => s + i.amount, 0),
      conversionRate: decided ? Math.round((paidOnce.size / decided) * 100) : null, converted: paidOnce.size,
      newThisMonth: signupsByMonth.at(-1).count, pendingPayments: store.list(PAYMENTS, undefined, (p) => p.status === 'reported').length,
      dueSoon: due.filter((d) => d.kind === 'trial_ending' || d.kind === 'renewal').length,
    },
    byPlan, revenueByMonth, signupsByMonth, thisMonth,
    due: due.slice(0, 50),
    pricesSet: Object.values(prices).some((p) => p != null),
  };
}

function activityOf(store, c) {
  const since = Date.now() - 30 * 864e5;
  let orders = 0, sales = 0, last = null;
  for (const mod of c.modules || []) {
    for (const inv of store.list(storageKey(mod, 'invoices'), c.id)) {
      if (!last || inv.createdAt > last) last = inv.createdAt;
      if (Date.parse(inv.createdAt) >= since) { orders += 1; sales += Number(inv.total) || 0; }
    }
  }
  return { invoices30: orders, sales30: Math.round(sales), lastSaleAt: last, currency: c.currency };
}

const userView = (u) => ({
  id: u.id, name: u.name, phone: u.phone || '', email: u.email || '', role: u.role, active: u.active !== false, lastSeenAt: u.lastSeenAt || null,
  createdAt: u.createdAt, mustChangePassword: !!u.mustChangePassword, superAdmin: !!u.superAdmin,
});

/** Readable temporary password, e.g. Sika-7KQ2-M9XH. */
export function tempPassword() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const s = [...bytes].map((b) => abc[b % abc.length]).join('');
  return `Sika-${s.slice(0, 4)}-${s.slice(4)}`;
}

/** What a guest would miss on the page of this venue: read by the Sika team before it says yes. */
export function missingOf(store, c) {
  const { type, online } = venueProfile(c);
  const some = (collection, keep) => (c.modules || []).some((m) => store.list(storageKey(m, collection), c.id, keep).length > 0);
  const [collection, fr, en] = { hotel: ['roomtypes', 'Chambres', 'Rooms'], rental: ['vehicles', 'Véhicules', 'Vehicles'] }[type] || ['products', 'Menu', 'Menu'];
  return [
    [c.phone, 'Téléphone', 'Phone'], [c.address, 'Adresse', 'Address'], [onlineOf(c).origin, 'Position sur la carte', 'Position on the map'],
    [c.logo, 'Logo', 'Logo'], [c.cover, 'Photo de couverture', 'Cover photo'], [c.description, 'Présentation', 'Description'], [c.hours || (online && onlineOf(c).enabled) || type === 'hotel' || type === 'rental', 'Horaires', 'Opening hours'],
    [some(collection), fr, en], [!online || onlineOf(c).enabled, 'Commande en ligne', 'Online ordering'],
    [type !== 'rental' || c.rentalVerified, 'Contrôle du loueur', 'Company check'],
  ].filter(([there]) => !there).map(([, a, b]) => ({ fr: a, en: b }));
}

/** A venue signed up: the phones of the Sika team hear about it. */
export function tellTeam(store, isTeam, c) {
  for (const u of subscribers(store).filter(isTeam)) {
    notify(store, {
      companyId: u.companyId, userId: u.id, type: 'approval', url: '/#/admin/platform?tab=approvals', tag: `approval-${c.id}`, ttl: 86400,
      title: { fr: 'Établissement à valider', en: 'Venue to approve' }, body: { fr: c.name, en: c.name },
    });
  }
}

const waitsForTeam = (c) => !c.internal && !c.demo && c.appReview?.status === 'pending';

export function registerPlatformRoutes(router, { store, needSuper, hashPassword, createVenue }) {
  router.add('GET', '/api/platform/overview', (ctx) => { needSuper(ctx); return overview(store); });

  // ---- client file -------------------------------------------------------
  router.add('GET', '/api/platform/companies/:cid', (ctx) => {
    needSuper(ctx);
    const c = store.getCompany(ctx.params.cid);
    if (!c || c.internal) throw new HttpError(404, 'not_found', 'Établissement introuvable / Venue not found');
    const group = c.groupId ? store.listCompanies().filter((x) => (x.groupId || x.id) === c.groupId && x.id !== c.id).map((x) => ({ id: x.id, name: x.name })) : [];
    return {
      id: c.id, name: c.name, establishmentType: c.establishmentType, address: c.address || '', phone: c.phone || '', currency: c.currency,
      testVenue: !!c.testVenue, appReview: approved(c) ? null : c.appReview, missing: missingOf(store, c), rentalVerified: c.rentalVerified || null, createdAt: c.createdAt, reference: paymentReference(c), subscription: subscriptionOf(c), sites: group,
      profile: store.find(CLIENTS, PLATFORM, c.id) || {},
      users: store.listUsers(c.id).map(userView).sort((a, b) => (a.role === 'owner' ? -1 : b.role === 'owner' ? 1 : a.name.localeCompare(b.name))),
      invoices: invoicesOf(store, c.id),
      payments: store.list(PAYMENTS, c.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      reminders: store.list(REMINDERS, c.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      activity: activityOf(store, c),
      history: store.recentAudit(c.id, 200).filter((a) => /^(company|platform|subscription|auth\.password)/.test(a.action)).slice(0, 20),
    };
  });

  router.add('PUT', '/api/platform/companies/:cid/profile', (ctx) => {
    needSuper(ctx);
    const c = store.getCompany(ctx.params.cid);
    if (!c) throw new HttpError(404, 'not_found', 'Établissement introuvable / Venue not found');
    const b = ctx.body || {};
    const cur = store.find(CLIENTS, PLATFORM, c.id) || { id: c.id, companyId: PLATFORM };
    const next = { ...cur };
    for (const [k, max] of [['contactName', 120], ['phone', 30], ['whatsapp', 30], ['email', 120], ['city', 120], ['notes', 3000], ['source', 120]]) {
      if (b[k] !== undefined) next[k] = str(b[k], max);
    }
    if (next.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next.email)) throw new HttpError(400, 'validation', 'E-mail invalide / Invalid email', { fields: { email: 'email' } });
    next.updatedAt = new Date().toISOString();
    next.updatedBy = ctx.user.name;
    store._put('record', CLIENTS, next, PLATFORM);
    store.audit({ companyId: c.id, userId: ctx.user.id, userName: ctx.user.name, action: 'platform.profile', detail: 'fiche client' });
    return next;
  });

  // Test venue: the new features start there, before the others see them (src/plans.js).
  router.add('PUT', '/api/platform/companies/:cid/test', (ctx) => {
    needSuper(ctx);
    const c = store.getCompany(ctx.params.cid);
    if (!c || c.internal) throw new HttpError(404, 'not_found', 'Établissement introuvable / Venue not found');
    if (typeof ctx.body?.test !== 'boolean') throw new HttpError(400, 'validation', 'Réglage invalide / Invalid setting', { fields: { test: 'option' } });
    if (ctx.body.test) c.testVenue = true; else delete c.testVenue;
    store.saveCompany(c);
    store.audit({ companyId: c.id, userId: ctx.user.id, userName: ctx.user.name, action: 'platform.test_venue', detail: c.testVenue ? 'oui' : 'non' });
    return { id: c.id, testVenue: !!c.testVenue };
  });

  // ---- new venues ----------------------------------------------------------
  // Whoever signs up stays out of the Sika app until the team approves it (src/venue.js, approved).
  router.add('GET', '/api/platform/approvals', (ctx) => {
    needSuper(ctx);
    return store.listCompanies().filter((c) => !c.internal && !c.demo && !approved(c)).map((c) => {
      const owner = store.listUsers(c.id).find((u) => u.role === 'owner');
      return {
        id: c.id, name: c.name, establishmentType: c.establishmentType, createdAt: c.createdAt, city: store.find(CLIENTS, PLATFORM, c.id)?.city || c.address || '',
        status: c.appReview.status, reason: c.appReview.reason || '', owner: owner ? { name: owner.name, phone: owner.phone || '', email: owner.email || '' } : null, missing: missingOf(store, c),
      };
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  });
  // The numbers on the tabs: what waits for a yes or a no.
  router.add('GET', '/api/platform/waiting', (ctx) => {
    needSuper(ctx);
    const all = store.listCompanies();
    return {
      approvals: all.filter(waitsForTeam).length,
      videos: all.filter((c) => hasFeature(c, 'videos')).reduce((sum, c) => sum + store.list(VIDEOS, c.id, (v) => v.status === 'pending').length, 0),
    };
  });
  // Yes: guests see it. No, before or after it was in the app: the owner reads why, when a reason is given.
  router.add('PUT', '/api/platform/companies/:cid/app-review', (ctx) => {
    needSuper(ctx);
    const c = store.getCompany(ctx.params.cid);
    if (!c || c.internal || c.demo) throw new HttpError(404, 'not_found', 'Établissement introuvable / Venue not found');
    if (typeof ctx.body?.publish !== 'boolean') throw new HttpError(400, 'validation', 'Réglage invalide / Invalid setting', { fields: { publish: 'option' } });
    const ok = ctx.body.publish;
    const reason = ok ? '' : str(ctx.body.reason, 300);
    c.appReview = { status: ok ? 'approved' : 'refused', at: new Date().toISOString(), by: ctx.user.name, ...(reason ? { reason } : {}) };
    store.saveCompany(c);
    store.audit({ companyId: c.id, userId: ctx.user.id, userName: ctx.user.name, action: ok ? 'platform.app_approved' : 'platform.app_refused', detail: reason });
    const owner = store.listUsers(c.id).find((u) => u.role === 'owner');
    if (owner) {
      notify(store, {
        companyId: c.id, userId: owner.id, type: 'approval', url: '/#/admin/settings', tag: 'approval', ttl: 86400,
        title: ok ? { fr: 'Établissement validé', en: 'Venue approved' } : { fr: 'Établissement masqué dans l’app SIKA', en: 'Venue hidden from the SIKA app' },
        body: ok ? { fr: `${c.name} peut maintenant apparaître dans l’app SIKA`, en: `${c.name} can now show in the SIKA app` } : { fr: reason || c.name, en: reason || c.name },
      });
    }
    return { id: c.id, appReview: c.appReview };
  });

  // A vehicle rental company shows in the Sika app once the team has checked it: a real, registered
  // business, with vehicles insured to be rented out.
  router.add('PUT', '/api/platform/companies/:cid/rental-verified', (ctx) => {
    needSuper(ctx);
    const c = store.getCompany(ctx.params.cid);
    if (!c || c.internal || c.establishmentType !== 'rental') throw new HttpError(404, 'not_found', 'Loueur introuvable / Rental company not found');
    if (typeof ctx.body?.verified !== 'boolean') throw new HttpError(400, 'validation', 'Réglage invalide / Invalid setting', { fields: { verified: 'option' } });
    if (ctx.body.verified) c.rentalVerified = { at: new Date().toISOString(), by: ctx.user.name }; else delete c.rentalVerified;
    store.saveCompany(c);
    store.audit({ companyId: c.id, userId: ctx.user.id, userName: ctx.user.name, action: 'platform.rental_verified', detail: c.rentalVerified ? 'oui' : 'non' });
    return { id: c.id, rentalVerified: c.rentalVerified || null };
  });

  // ---- accounts ------------------------------------------------------------
  router.add('POST', '/api/platform/companies', (ctx) => {
    needSuper(ctx);
    const b = ctx.body || {};
    const password = b.password ? String(b.password) : tempPassword();
    const { company, user } = createVenue({
      companyName: b.companyName, name: b.ownerName, phone: b.phone, email: b.ownerEmail, password, establishmentType: b.establishmentType,
      currency: b.currency, trialDays: b.trialDays,
    }, { byTeam: true });
    user.mustChangePassword = true;
    store.saveUser(user);
    const profile = { id: company.id, companyId: PLATFORM, contactName: str(b.ownerName, 120), phone: str(b.phone, 30), whatsapp: str(b.whatsapp || b.phone, 30),
      email: str(b.ownerEmail, 120), city: str(b.city, 120), notes: str(b.notes, 3000), source: 'Créé par l’équipe Sika', createdAt: new Date().toISOString() };
    store._put('record', CLIENTS, profile, PLATFORM);
    if (b.phone) { company.phone = str(b.phone, 30); store.saveCompany(company); }
    store.audit({ companyId: company.id, userId: ctx.user.id, userName: ctx.user.name, action: 'platform.company_created', detail: `${company.name} · ${user.phone || user.email}` });
    return new Reply(201, { id: company.id, name: company.name, owner: userView(user), password });
  });

  router.add('POST', '/api/platform/users/:uid/reset-password', (ctx) => {
    needSuper(ctx);
    const u = store.getUser(ctx.params.uid);
    if (!u) throw new HttpError(404, 'not_found', 'Compte introuvable / Account not found');
    if (u.id === ctx.user.id) throw new HttpError(409, 'self', 'Changez votre propre mot de passe depuis votre profil / Change your own password from your profile');
    const password = ctx.body?.password ? String(ctx.body.password) : tempPassword();
    if (password.length < 8) throw new HttpError(400, 'validation', 'Mot de passe trop court / Password too short', { fields: { password: 'min:8' } });
    u.passwordHash = hashPassword(password);
    u.mustChangePassword = true;
    store.saveUser(u);
    store.deleteUserSessions(u.id); // old sessions stop working
    store.audit({ companyId: u.companyId, userId: ctx.user.id, userName: ctx.user.name, action: 'platform.password_reset', detail: u.phone || u.email });
    return { user: userView(u), password };
  });

  router.add('PUT', '/api/platform/users/:uid', (ctx) => {
    needSuper(ctx);
    const u = store.getUser(ctx.params.uid);
    if (!u) throw new HttpError(404, 'not_found', 'Compte introuvable / Account not found');
    if (u.id === ctx.user.id) throw new HttpError(409, 'self', 'Action non autorisée sur votre propre compte / Not allowed on your own account');
    const b = ctx.body || {};
    if (b.active !== undefined) {
      u.active = !!b.active;
      if (!u.active) store.deleteUserSessions(u.id);
    }
    if (b.email !== undefined) {
      const email = String(b.email).trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'validation', 'E-mail invalide / Invalid email', { fields: { email: 'email' } });
      const other = store.getUserByEmail(email);
      if (other && other.id !== u.id) throw new HttpError(409, 'email_taken', 'Cet e-mail est déjà utilisé / Email already used');
      u.email = email;
    }
    store.saveUser(u);
    store.audit({ companyId: u.companyId, userId: ctx.user.id, userName: ctx.user.name, action: 'platform.user', detail: `${u.phone || u.email}${u.active === false ? ' (bloqué)' : ''}` });
    return userView(u);
  });

  // ---- invoices --------------------------------------------------------------
  router.add('GET', '/api/platform/invoices', (ctx) => {
    needSuper(ctx);
    return store.list(INVOICES, undefined).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 500);
  });

  router.add('POST', '/api/platform/companies/:cid/invoices', (ctx) => {
    needSuper(ctx);
    const c = store.getCompany(ctx.params.cid);
    if (!c) throw new HttpError(404, 'not_found', 'Établissement introuvable / Venue not found');
    const b = ctx.body || {};
    const inv = createInvoice(store, c, { plan: b.plan || c.plan, months: b.months, amount: b.amount, method: b.method, from: b.from, to: b.to, note: b.note }, ctx.user.name);
    store.audit({ companyId: c.id, userId: ctx.user.id, userName: ctx.user.name, action: 'platform.invoice', detail: `${inv.number} · ${inv.amount}` });
    return new Reply(201, inv);
  });

  // ---- reminders ---------------------------------------------------------------
  router.add('GET', '/api/platform/reminders', (ctx) => {
    needSuper(ctx);
    return store.list(REMINDERS, undefined).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 300);
  });

  router.add('POST', '/api/platform/companies/:cid/reminders', (ctx) => {
    needSuper(ctx);
    const c = store.getCompany(ctx.params.cid);
    if (!c) throw new HttpError(404, 'not_found', 'Établissement introuvable / Venue not found');
    const b = ctx.body || {};
    if (!REMINDER_CHANNELS.includes(b.channel)) throw new HttpError(400, 'validation', 'Canal invalide / Invalid channel', { fields: { channel: 'option' } });
    const message = str(b.message, 2000);
    if (!message && b.channel !== 'call') throw new HttpError(400, 'validation', 'Message requis / Message required', { fields: { message: 'required' } });
    const r = store.insert(REMINDERS, {
      companyId: c.id, companyName: c.name, channel: b.channel, to: str(b.to, 120), message, kind: str(b.kind, 30),
      // Sent by hand from the admin's phone or mailbox; an automatic sender would record "sent".
      status: 'sent_manually', outcome: str(b.outcome, 300), by: ctx.user.name,
    });
    store.audit({ companyId: c.id, userId: ctx.user.id, userName: ctx.user.name, action: 'platform.reminder', detail: `${b.channel} · ${r.kind || ''}` });
    return new Reply(201, r);
  });
}
