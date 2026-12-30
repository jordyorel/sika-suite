import { createHash, randomBytes } from 'node:crypto';
import { onlineOf, parseOnline } from './online.js';
import { createGeo } from './geo.js';
import { approved, venueProfile, venueType } from './venue.js';
import { createSandboxes, isSandbox, sandboxEndsAt, DEMO_ROLES, DEMO_KINDS, HISTORY_DAYS, MAX_SANDBOXES } from './sandbox.js';
import { MOBILE_MONEY, mobileMoneyOf } from './payments.js';
import { FEATURES, PLANS, PLAN_ORDER, TRIAL_DAYS, planFor, subscriptionOf, hasFeature, isKnown } from './plans.js';
import { registerPlatformRoutes, createInvoice, invoicesOf, tellTeam } from './platform.js';
import { registerAdRoutes } from './ads.js';
import { followedOrders } from './guest-push.js';
import { registerDirectoryRoutes } from './directory.js';
import { registerVideoRoutes } from './videos.js';
import { PROVIDERS, PAYMENTS, platformSettings, savePlatformSettings, paymentInstructions, reportPayment, setSubscription, decidePayment, paymentReference } from './billing.js';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { HttpError, NOT_APPROVED, Reply, RawReply, StreamReply, Router, readJson, readRaw, sendError, sendJson, sendRaw, decodeImage } from './http.js';
import { hashPassword, verifyPassword, newToken, sha256, newId, rateLimiter, SECURITY_HEADERS } from './security.js';
import { ROLES, permsFor, can } from './roles.js';
import { vapidKeys, subscribe, unsubscribe, subscriptionsOf, anySubscriber, notify } from './push.js';
import { alertChoices, saveAlertChoices, createWatch, guestLateOf } from './supervision.js';
import { validate, storageKey, summarise, newestFirst } from './collections.js';
import {
  SCREENS, SCREEN_MODES, screenUser, screenView, screenIdleOf, installScreen, removeScreen, checkSign,
} from './screens.js';
import { PREFIX, invoicePrefixOf } from './invoice-number.js';
import { accountPhone, phoneKey, findAccount, isRetired, ACCOUNT_ROLES } from './accounts.js';
import { restaurant } from './modules/restaurant.js';
import { bar } from './modules/bar.js';
import { hotel } from './modules/hotel.js';
import { rental } from './modules/rental.js';

export const MODULES = { restaurant, bar, hotel, rental };

/** Changes whenever the code of the management pages does. */
function pageVersion(publicDir) {
  const hash = createHash('sha256');
  const add = (rel) => {
    const file = path.join(publicDir, rel);
    if (!fs.existsSync(file)) return;
    if (fs.statSync(file).isDirectory()) for (const name of fs.readdirSync(file).sort()) add(path.join(rel, name));
    else hash.update(rel).update(fs.readFileSync(file));
  };
  ['index.html', 'css', 'js'].forEach(add);
  return hash.digest('hex').slice(0, 12);
}

// SIKA SUITE is for places people go out to. The owner picks the kind of establishment when
// signing up; it decides which engine runs it (restaurants have a kitchen, the others have
// bottles, VIP tables and events).
export const ESTABLISHMENT_TYPES = {
  restaurant: { module: 'restaurant', label: { fr: 'Restaurant', en: 'Restaurant' } },
  bar: { module: 'bar', label: { fr: 'Bar', en: 'Bar' } },
  lounge: { module: 'bar', label: { fr: 'Lounge bar', en: 'Lounge bar' } },
  nightclub: { module: 'bar', label: { fr: 'Boîte de nuit', en: 'Nightclub' } },
  hotel: { module: 'hotel', label: { fr: 'Hôtel', en: 'Hotel' } },
  // `feature`: still tried in the test venues only (src/plans.js).
  rental: { module: 'rental', label: { fr: 'Location de véhicules', en: 'Vehicle rental' }, feature: 'rental' },
};
/** Can this venue be, or open, a place of this type? */
const typeOpen = (company, type) => !!ESTABLISHMENT_TYPES[type] && isKnown(company, ESTABLISHMENT_TYPES[type].feature);
/** Type of a company; older companies only had a module list. */
export const establishmentType = (c) => (ESTABLISHMENT_TYPES[c.establishmentType] ? c.establishmentType
  : (c.modules || []).includes('restaurant') ? 'restaurant' : 'bar');
const modulesFor = (type) => [ESTABLISHMENT_TYPES[type].module];
const CURRENCIES = ['XOF', 'XAF', 'GNF', 'CDF', 'MAD', 'NGN', 'GHS', 'KES', 'ZAR', 'EUR', 'USD'];
const SESSION_MS = 7 * 24 * 3600 * 1000;
const ONLINE_MS = 10 * 60 * 1000;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2',
};
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** What a visitor cannot do in their demo copy: things that would reach the outside world or the Sika team. */
function sandboxBlocked(method, pathname) {
  if (pathname === '/api/auth/password') return { fr: 'le mot de passe du compte démo ne se change pas', en: 'the demo account password cannot be changed' };
  if (pathname.startsWith('/api/subscription')) return { fr: 'les abonnements et paiements Sika ne sont pas disponibles', en: 'Sika subscriptions and payments are not available' };
  if (pathname === '/api/sites' || pathname.startsWith('/api/sites/')) return { fr: 'ajouter un autre établissement n’est pas disponible', en: 'adding another venue is not available' };
  if (pathname === '/api/push/test') return { fr: 'les notifications sur téléphone ne sont pas envoyées', en: 'phone notifications are not sent' };
  if (pathname.startsWith('/api/platform/')) return { fr: 'cette page n’est pas disponible', en: 'this page is not available' };
  return null;
}

export const publicUser = (u) => ({
  id: u.id, name: u.name, phone: u.phone || '', email: u.email || '', role: u.role, companyId: u.companyId,
  active: u.active !== false, lastSeenAt: u.lastSeenAt || null, mustChangePassword: !!u.mustChangePassword,
});

export const publicCompany = (c) => ({
  id: c.id, name: c.name, currency: c.currency, taxRate: c.taxRate || 0, language: c.language || 'fr',
  modules: enabledModules(c).map((m) => m.id), establishmentType: establishmentType(c),
  address: c.address || '', phone: c.phone || '', invoicePrefix: invoicePrefixOf(c),
  plan: c.plan || 'trial', trialEndsAt: c.trialEndsAt || null, trialExpired: trialExpired(c),
  subscription: subscriptionOf(c),
  // Guest page (QR ordering): ordering from the table is on unless explicitly turned off.
  qrOrdering: c.qrOrdering !== false,
  appVisible: c.appVisible !== false,
  // Waiting for the Sika team, or refused (and why): not in the app. null: nothing in the way.
  appReview: approved(c) ? null : { status: c.appReview.status, reason: c.appReview.reason || '' },
  remotePrices: c.remotePrices !== false,
  accentColor: c.accentColor || '', description: c.description || '', hours: c.hours || '',
  publicUrl: siteAddress(c.publicUrl), hasLogo: !!c.logo, hasCover: !!c.cover,
  qrStyle: qrStyleOf(c),
  theme: themeOf(c),
  mobileMoney: mobileMoneyOf(c),
  receipt: receiptOf(c),
  online: onlineOf(c),
  // What this kind of venue does (src/venue.js): kitchen, delivery, online orders.
  profile: venueProfile(c),
  screenIdle: screenIdleOf(c),
  guestLate: guestLateOf(c),
  rentalVerified: !!c.rentalVerified, // vehicle rental: papers checked by the Sika team (src/platform.js)
  hotelId: c.hotelId || null, // the hotel this restaurant or bar belongs to (src/hotel-bill.js)
  demo: !!c.demo,
  // Interactive demo: this visitor's private copy of the demo venue (src/sandbox.js).
  sandbox: !!c.sandbox,
});

/** Look of the guest page: colours, title font, corners, background pattern. */
export const THEME_FONTS = ['system', 'inter', 'playfair', 'lora', 'poppins', 'montserrat', 'dmserif', 'grotesk', 'pacifico'];
export const THEME_RADII = ['sharp', 'soft', 'round'];
export const THEME_PATTERNS = ['none', 'dots', 'grid', 'diagonal', 'waves'];
/**
 * Default looks, used until the manager picks one in "Apparence" (same values as the first two
 * presets of public/js/theme.js): "Sika épuré" (off-white, ink, deep green), and "Nuit" for nightclubs.
 */
export const THEME_DEFAULTS = {
  epure: { preset: 'epure', primary: '#171717', secondary: '#1F4A3C', background: '#F4F4F1' },
  nuit: { preset: 'nuit', primary: '#F5F3EE', secondary: '#3FA37A', background: '#24262D' },
};
export const themeOf = (c) => {
  const th = c.theme || {};
  const base = THEME_DEFAULTS[venueType(c) === 'nightclub' ? 'nuit' : 'epure'];
  const chosen = !!(th.primary || c.accentColor);
  return {
    preset: th.preset || (chosen ? 'custom' : base.preset),
    primary: th.primary || c.accentColor || base.primary,
    secondary: th.secondary || (chosen ? '#f59e0b' : base.secondary),
    background: th.background || (chosen ? '#f6f5f9' : base.background),
    font: THEME_FONTS.includes(th.font) ? th.font : 'system',
    radius: THEME_RADII.includes(th.radius) ? th.radius : 'soft',
    pattern: THEME_PATTERNS.includes(th.pattern) ? th.pattern : 'none',
  };
};

/** Till receipts on a thermal printer: paper width and automatic printing when a payment is taken. */
export const receiptOf = (c) => ({
  width: c.receipt?.width === '58' ? '58' : '80',
  auto: c.receipt?.auto !== false,
  footer: c.receipt?.footer ?? 'Merci de votre visite !',
  kitchen: c.receipt?.kitchen === true,
  drawer: c.receipt?.drawer !== false,
});

/** Look of the printed table QR codes. */
export const QR_DOTS = ['rounded', 'square', 'dots'];
export const QR_CORNERS = ['rounded', 'square', 'circle'];
export const QR_TEMPLATES = ['card', 'tent', 'sticker', 'a6'];
export const qrStyleOf = (c) => ({
  color: c.qrStyle?.color || '#1b0b3d', frame: c.qrStyle?.frame || c.accentColor || '#6d28d9',
  text: c.qrStyle?.text ?? 'Scannez pour voir la carte et commander', logo: c.qrStyle?.logo !== false,
  dots: QR_DOTS.includes(c.qrStyle?.dots) ? c.qrStyle.dots : 'rounded',
  corners: QR_CORNERS.includes(c.qrStyle?.corners) ? c.qrStyle.corners : 'rounded',
  gradient: !!c.qrStyle?.gradient, color2: c.qrStyle?.color2 || '#6d28d9',
  template: QR_TEMPLATES.includes(c.qrStyle?.template) ? c.qrStyle.template : 'card',
});

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const MAX_BRAND_IMAGE = 700 * 1024;

export { TRIAL_DAYS };
export const trialExpired = (c) => ['expired', 'suspended'].includes(subscriptionOf(c).status);

function enabledModules(company) {
  const type = establishmentType(company);
  return typeOpen(company, type) ? Object.values(MODULES).filter((m) => m.id === ESTABLISHMENT_TYPES[type].module) : [];
}

/**
 * The visitor's address. Behind a tunnel or a host's proxy (Cloudflare, Render…) every request
 * comes from the proxy itself, so the limits against abuse would hit all visitors at once:
 * the proxy's own header is trusted, but only when the request really comes from a proxy
 * (local or private address), never from the open internet where anyone can forge it.
 */
const PRIVATE_PEER = /^(::1|127\.|::ffff:127\.|10\.|::ffff:10\.|192\.168\.|::ffff:192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::ffff:172\.(1[6-9]|2\d|3[01])\.|f[cd][0-9a-f]{2}:)/i;
export function clientIp(req) {
  const peer = req.socket?.remoteAddress || 'unknown';
  if (!PRIVATE_PEER.test(peer)) return peer;
  const h = req.headers || {};
  const cf = String(h['cf-connecting-ip'] || '').trim();
  if (cf) return cf.slice(0, 64);
  // Each proxy adds the address it saw at the end: the last one was written by ours.
  const fwd = String(h['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (fwd.length) return fwd[fwd.length - 1].slice(0, 64);
  return peer;
}

/**
 * The address the QR codes start with. A venue easily pastes its whole public link here
 * (…/r/le-mbongui): only the site is kept, or the codes would open nothing.
 */
const siteAddress = (v) => String(v || '').trim().replace(/[?#].*$/, '').replace(/\/(r|t)(\/.*)?$/, '').replace(/\/+$/, '');

export function createApp({ store, publicDir, publicUrl = '', superAdmins = [], testCode = '', demo = null, geo = createGeo(), mediaDir = path.resolve('data/videos'), convert, openSignup = false }) {
  const superEmails = new Set(superAdmins.map((e) => String(e).trim().toLowerCase()).filter(Boolean));
  // Sika team (platform super-administrators): a flag on the account, or an e-mail listed in SIKA_SUPERADMINS.
  const isSuperAdmin = (u) => !!u && (u.superAdmin === true || superEmails.has(String(u.email).toLowerCase()));
  // Test access of the Sika app: with this code (env SIKA_TEST_CODE), the app also shows the test
  // venues hidden from the public. The code lives on the server only, never in the app.
  const plainCode = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const testHash = plainCode(testCode).length >= 12 ? sha256(plainCode(testCode)) : null;
  const isTester = (req) => !!testHash && !!req.headers['x-sika-test'] && sha256(plainCode(req.headers['x-sika-test'])) === testHash;
  const version = pageVersion(publicDir);
  const router = new Router();
  const limits = {
    login: rateLimiter({ max: 10, windowMs: 15 * 60e3 }),
    register: rateLimiter({ max: 5, windowMs: 60 * 60e3 }),
    test: rateLimiter({ max: 10, windowMs: 15 * 60e3 }),
    qr: rateLimiter({ max: 30, windowMs: 10 * 60e3 }),
    demo: rateLimiter({ max: 30, windowMs: 10 * 60e3 }),
    sandbox: rateLimiter({ max: 8, windowMs: 60 * 60e3 }),
    geo: rateLimiter({ max: 60, windowMs: 60e3 }),
  };

  const issueSession = (user) => {
    const token = newToken();
    store.createSession({
      id: sha256(token), userId: user.id, companyId: user.companyId,
      createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + SESSION_MS).toISOString(),
    });
    return token;
  };

  const requireCompany = (company) => {
    if (!company) throw new HttpError(401, 'unauthenticated', 'Session invalide / Invalid session');
    return company;
  };

  // =========================================================================
  // Auth
  // =========================================================================
  /** The number of an account, free or already of `self`. */
  const phoneFor = (value, self = null) => {
    const phone = accountPhone(value);
    if (!phone) throw new HttpError(400, 'validation', 'Numéro de téléphone invalide / Invalid phone number', { fields: { phone: 'phone' } });
    const other = store.getUserByPhone(phoneKey(phone));
    if (other && other.id !== self?.id) throw new HttpError(409, 'phone_taken', 'Ce numéro a déjà un compte / This number already has an account', { fields: { phone: 'duplicate' } });
    return { phone, phoneKey: phoneKey(phone) };
  };
  /** Creates a venue and its owner account (sign-up, or the Sika team creating a client). */
  const createVenue = (b, { byTeam = false } = {}) => {
    const errors = {};
    const companyName = String(b.companyName || '').trim();
    const name = String(b.name || '').trim();
    const email = String(b.email || '').trim().toLowerCase();
    const password = String(b.password || '');
    const type = String(b.establishmentType || '');
    if (companyName.length < 2 || companyName.length > 120) errors.companyName = 'required';
    if (name.length < 2 || name.length > 120) errors.name = 'required';
    // Accounts open with a phone number; an e-mail alone is still accepted from our own scripts.
    if (email ? !EMAIL.test(email) : !accountPhone(b.phone)) errors[email ? 'email' : 'phone'] = email ? 'email' : 'phone';
    if (password.length < 8 || password.length > 200) errors.password = 'min:8';
    // A kind of place still being tried: only the Sika team opens one, as a test venue.
    const tried = !!ESTABLISHMENT_TYPES[type] && !typeOpen(null, type);
    if (!ESTABLISHMENT_TYPES[type] || (tried && !byTeam)) errors.establishmentType = 'required';
    if (Object.keys(errors).length) throw new HttpError(400, 'validation', 'Champs invalides / Invalid fields', { fields: errors });
    if (email && store.getUserByEmail(email)) throw new HttpError(409, 'email_taken', 'Cet e-mail est déjà utilisé / Email already used');
    const login = { ...(email ? { email } : {}), ...(!email || accountPhone(b.phone) ? phoneFor(b.phone) : {}) };
    const trialDays = Math.min(90, Math.max(1, Math.round(Number(b.trialDays) || TRIAL_DAYS)));
    const company = store.insertCompany({
      name: companyName,
      currency: CURRENCIES.includes(b.currency) ? b.currency : 'XOF',
      taxRate: 0,
      plan: 'trial',
      trialEndsAt: new Date(Date.now() + trialDays * 864e5).toISOString(),
      language: b.language === 'en' ? 'en' : 'fr',
      establishmentType: type,
      modules: modulesFor(type),
      counters: {},
      ...(tried ? { testVenue: true } : {}),
      ...(byTeam ? {} : { appReview: { status: 'pending' } }), // shown in the app once the team approves it
    });
    const user = store.insertUser({
      companyId: company.id, name, ...login, role: 'owner', passwordHash: hashPassword(password), active: true,
      lastSeenAt: new Date().toISOString(),
    });
    store.audit({ companyId: company.id, userId: user.id, userName: user.name, action: 'company.created', detail: company.name });
    return { company, user };
  };

  // Before the launch, only the Sika team opens accounts (its setting, src/billing.js). `openSignup`: our own scripts.
  const signupOpen = () => openSignup || platformSettings(store).signup === 'open';
  const ownAccount = (fr, en) => (signupOpen() ? [`Créez votre compte gratuit pour ${fr}.`, `Create your free account to ${en}.`] : [`Contactez l’équipe SIKA pour ${fr}.`, `Contact the SIKA team to ${en}.`]);
  // Visitors get the WhatsApp numbers of the team and nothing else of its settings.
  router.add('GET', '/api/public/signup', () => {
    const { whatsapp, whatsapp2 } = platformSettings(store).contact;
    return { open: signupOpen(), whatsapp: [...new Set([whatsapp, whatsapp2].map(accountPhone).filter(Boolean))] };
  }, { public: true });

  router.add('POST', '/api/auth/register', (ctx) => {
    if (!signupOpen()) throw new HttpError(403, 'signup_on_request', 'Les inscriptions se font sur demande : contactez l’équipe SIKA / Sign-ups are on request: contact the SIKA team');
    if (!limits.register(ctx.ip)) throw new HttpError(429, 'rate_limited', 'Trop de tentatives / Too many attempts');
    const b = ctx.body || {};
    const { company, user } = createVenue({ ...b, trialDays: TRIAL_DAYS });
    tellTeam(store, isSuperAdmin, company);
    return new Reply(201, { token: issueSession(user), user: publicUser(user), company: publicCompany(company) });
  }, { public: true });

  // Everyone can change their own password; a temporary one (set by the Sika team) must be changed.
  router.add('POST', '/api/auth/password', (ctx) => {
    const b = ctx.body || {};
    const next = String(b.password || '');
    if (!ctx.user.mustChangePassword && !verifyPassword(String(b.current || ''), ctx.user.passwordHash)) {
      throw new HttpError(400, 'validation', 'Mot de passe actuel incorrect / Wrong current password', { fields: { current: 'invalid' } });
    }
    if (next.length < 8 || next.length > 200) throw new HttpError(400, 'validation', 'Au moins 8 caractères / At least 8 characters', { fields: { password: 'min:8' } });
    if (verifyPassword(next, ctx.user.passwordHash)) throw new HttpError(400, 'validation', 'Choisissez un mot de passe différent / Choose a different password', { fields: { password: 'same' } });
    ctx.user.passwordHash = hashPassword(next);
    ctx.user.mustChangePassword = false;
    store.saveUser(ctx.user);
    // Anyone who knew the old password is signed out everywhere else.
    store.deleteOtherSessions(ctx.user.id, ctx.tokenHash);
    ctx.log = { action: 'auth.password', detail: '' };
    return { user: publicUser(ctx.user) };
  });

  // Interactive demo: each visitor gets a private copy of the fictional "La Terrasse du Fleuve"
  // (src/sandbox.js) and can use every feature without signing up. A visitor who comes back
  // with the session of a copy that still exists gets that copy again.
  const sandboxes = demo ? createSandboxes({ store, ensureTemplate: demo.ensure }) : null;
  const demoOff = () => new HttpError(404, 'demo_off', 'Démo indisponible / Demo unavailable');
  const sessionOf = (req) => {
    const token = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
    const session = token && store.getSession(sha256(token));
    if (!session || new Date(session.expiresAt) < new Date()) return null;
    const user = store.getUser(session.userId);
    return user ? { token, user } : null;
  };
  const newSandbox = (ctx, kind) => {
    if (!limits.sandbox(ctx.ip)) throw new HttpError(429, 'rate_limited', 'Vous avez lancé beaucoup de démos : réessayez dans une heure. / Too many demos started: try again in an hour.');
    const left = sandboxes.sweep({ force: true });
    if (left >= MAX_SANDBOXES) throw new HttpError(503, 'demo_busy', 'Beaucoup de visiteurs essaient la démo en ce moment : réessayez dans quelques minutes. / The demo is very busy: try again in a few minutes.');
    const { company, owner } = sandboxes.create(kind);
    store.audit({ companyId: company.id, userId: owner.id, userName: owner.name, role: 'owner', action: 'demo.started', detail: '' });
    return { token: issueSession(owner), user: publicUser(owner), company: publicCompany(company) };
  };
  router.add('POST', '/api/demo/start', (ctx) => {
    if (!sandboxes) throw demoOff();
    if (!limits.demo(ctx.ip)) throw new HttpError(429, 'rate_limited', 'Trop de tentatives / Too many attempts');
    const mine = sessionOf(ctx.req);
    const current = mine && store.getCompany(mine.user.companyId);
    // Restaurant, lounge bar or nightclub: the visitor's copy is reused only for the same choice.
    const kind = DEMO_KINDS.includes(ctx.body?.kind) ? ctx.body.kind : 'restaurant';
    if (isSandbox(current) && (current.sandbox.kind || 'restaurant') === kind && sandboxEndsAt(store, current) > new Date()) {
      return { token: mine.token, user: publicUser(mine.user), company: publicCompany(current) };
    }
    return newSandbox(ctx, kind);
  }, { public: true });

  const needSandbox = (ctx) => {
    if (!sandboxes || !isSandbox(ctx.company)) throw new HttpError(404, 'not_demo', 'Réservé à la démo / Demo only');
  };
  // Where the visitor's copy stands: when it will be deleted, and the screens they can switch to.
  router.add('GET', '/api/demo/status', (ctx) => {
    needSandbox(ctx);
    const users = store.listUsers(ctx.company.id).filter((u) => u.demoRole);
    return {
      endsAt: sandboxEndsAt(store, ctx.company).toISOString(),
      historyDays: HISTORY_DAYS,
      kind: ctx.company.sandbox.kind || 'restaurant',
      role: ctx.user.role,
      roles: DEMO_ROLES.filter(([role]) => users.some((u) => u.role === role)).map(([role]) => ({ role, label: ROLES[role]?.label || { fr: role, en: role }, name: users.find((u) => u.role === role).name })),
    };
  });
  // One tap to see the app as the waiter, the kitchen, the cashier, the rider…
  router.add('POST', '/api/demo/role', (ctx) => {
    needSandbox(ctx);
    const role = String(ctx.body?.role || '');
    const user = store.listUsers(ctx.company.id).find((u) => u.demoRole && u.role === role && u.active !== false);
    if (!user) throw new HttpError(404, 'not_found', 'Rôle introuvable / Role not found');
    return { token: issueSession(user), user: publicUser(user), company: publicCompany(ctx.company) };
  });
  // "Sur un autre appareil": a short-lived code that opens this same copy on another phone or
  // computer, as one member of the team (owner at the till, waiter, kitchen…). Kept in memory:
  // a server restart only means scanning a new code.
  const joinCodes = new Map(); // code -> { cid, role, exp }
  router.add('POST', '/api/demo/share', (ctx) => {
    needSandbox(ctx);
    const role = String(ctx.body?.role || ctx.user.role);
    if (!store.listUsers(ctx.company.id).some((u) => u.demoRole && u.role === role && u.active !== false) && role !== ctx.user.role) {
      throw new HttpError(404, 'not_found', 'Rôle introuvable / Role not found');
    }
    for (const [k, v] of joinCodes) if (v.exp < Date.now()) joinCodes.delete(k);
    const code = randomBytes(9).toString('base64url');
    const exp = Date.now() + 30 * 60e3;
    joinCodes.set(code, { cid: ctx.company.id, role, exp });
    return { code, path: `/d/${code}`, expiresAt: new Date(exp).toISOString() };
  });
  router.add('POST', '/api/demo/join', (ctx) => {
    const j = joinCodes.get(String(ctx.body?.code || ''));
    const company = j && j.exp > Date.now() ? store.getCompany(j.cid) : null;
    if (!company || !isSandbox(company)) throw new HttpError(410, 'demo_ended', 'Ce code a expiré : affichez-en un nouveau / This code has expired: show a new one');
    const users = store.listUsers(company.id).filter((u) => u.active !== false);
    const user = users.find((u) => u.demoRole && u.role === j.role) || users.find((u) => u.role === j.role) || users.find((u) => u.role === 'owner');
    return { token: issueSession(user), user: publicUser(user), company: publicCompany(company) };
  }, { public: true });

  // "Recommencer la démo": a fresh copy, the old one is deleted at once.
  router.add('POST', '/api/demo/reset', (ctx) => {
    needSandbox(ctx);
    const out = newSandbox(ctx, ctx.company.sandbox.kind || 'restaurant');
    sandboxes.remove(ctx.company.id);
    return out;
  });

  // Figures of the demo venue shown on the home page (history, orders, reviews, last 7 days).
  // Computed at most every 10 minutes: the demo holds thousands of orders.
  let demoPreview = null;
  router.add('GET', '/api/demo/preview', () => {
    if (!demo) throw new HttpError(404, 'demo_off', 'Démo indisponible / Demo unavailable');
    if (demoPreview && Date.now() - demoPreview.at < 10 * 60e3) return demoPreview.data;
    const cid = demo.ensure('restaurant');
    const company = store.getCompany(cid);
    const mod = (company.modules || [])[0] || 'restaurant';
    // What each visitor's copy holds: the last HISTORY_DAYS days (src/sandbox.js).
    const cutoff = new Date(Date.now() - HISTORY_DAYS * 864e5).toISOString();
    const paid = store.list(storageKey(mod, 'orders'), cid, (o) => o.status === 'paid' && o.closedAt && o.createdAt >= cutoff);
    const reviews = store.list(storageKey(mod, 'reviews'), cid).length;
    const months = Math.max(1, Math.round(HISTORY_DAYS / 30.44));
    // The 7 days up to yesterday: today has only just begun.
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
    const days = [...Array(7)].map((_, i) => ({ date: day(7 - i), revenue: 0, sales: 0 }));
    const byDate = new Map(days.map((d) => [d.date, d]));
    for (const o of paid) {
      const d = byDate.get(o.closedAt.slice(0, 10));
      if (d) { d.revenue += Number(o.total) || 0; d.sales += 1; }
    }
    const data = { name: company.name, city: 'Brazzaville · Congo', currency: company.currency, months, orders: paid.length, reviews, days };
    demoPreview = { at: Date.now(), data };
    return data;
  }, { public: true });

  router.add('POST', '/api/auth/login', (ctx) => {
    const login = String(ctx.body?.phone || ctx.body?.email || '').trim().toLowerCase();
    if (!limits.login(`${ctx.ip}:${phoneKey(login) || login}`)) throw new HttpError(429, 'rate_limited', 'Trop de tentatives, réessayez plus tard / Too many attempts, try later');
    const user = findAccount(store, login);
    const known = user && verifyPassword(String(ctx.body?.password || ''), user.passwordHash);
    if (known && user.active === false && isRetired(user)) {
      throw new HttpError(403, 'account_closed', 'Votre fonction n’a plus de compte : utilisez l’écran de service avec votre nom et votre code / Your job no longer has an account: use the service screen with your name and code');
    }
    if (!known || user.active === false) throw new HttpError(401, 'invalid_credentials', 'Identifiant ou mot de passe incorrect / Wrong login or password');
    const company = store.getCompany(user.companyId);
    user.lastSeenAt = new Date().toISOString();
    store.saveUser(user);
    store.audit({ companyId: user.companyId, userId: user.id, userName: user.name, action: 'auth.login', detail: '' });
    return { token: issueSession(user), user: publicUser(user), company: publicCompany(company) };
  }, { public: true });

  router.add('POST', '/api/auth/logout', (ctx) => {
    if (ctx.screen) throw new HttpError(403, 'sign_required', 'Code du gérant demandé / Manager code required');
    // The phone stops receiving this account's notifications.
    if (ctx.body?.pushEndpoint) unsubscribe(store, ctx.user, ctx.body.pushEndpoint);
    store.deleteSession(ctx.tokenHash);
    return { ok: true };
  });

  // =========================================================================
  // Push notifications (phone locked or app closed): see src/push.js
  // =========================================================================
  router.add('GET', '/api/push', (ctx) => ({
    publicKey: vapidKeys(store).publicKey,
    devices: subscriptionsOf(store, ctx.user).length,
  }));
  router.add('POST', '/api/push/subscribe', (ctx) => {
    requireCompany(ctx.company);
    if (!subscribe(store, ctx.user, ctx.body)) throw new HttpError(400, 'invalid_subscription', 'Abonnement invalide / Invalid subscription');
    ctx.log = { action: 'push.enabled', detail: '' };
    return { ok: true };
  });
  router.add('POST', '/api/push/unsubscribe', (ctx) => {
    unsubscribe(store, ctx.user, ctx.body?.endpoint);
    return { ok: true };
  });
  router.add('POST', '/api/push/test', (ctx) => {
    if (!subscriptionsOf(store, ctx.user).length) throw new HttpError(409, 'no_device', 'Aucun téléphone abonné / No subscribed phone');
    notify(store, {
      companyId: ctx.user.companyId, userId: ctx.user.id, type: 'test', url: '/#/app',
      title: { fr: 'Notifications activées ✅', en: 'Notifications on ✅' },
      body: { fr: 'Vous serez prévenu ici, même téléphone verrouillé.', en: 'You will be alerted here, even with the phone locked.' },
    });
    return { ok: true };
  });

  router.add('GET', '/api/auth/me', (ctx) => ({ user: publicUser(ctx.user), company: publicCompany(requireCompany(ctx.company)) }));

  // =========================================================================
  // Meta: everything the front-end needs to build screens for this user
  // =========================================================================
  // Public page of a venue at a fixed address (/r/<slug>): which engine and which venue it is.
  // The Sika app checks the test code someone typed.
  router.add('GET', '/api/public/test-access', (ctx) => {
    if (!limits.test(ctx.ip)) throw new HttpError(429, 'rate_limited', 'Trop de tentatives, réessayez plus tard / Too many attempts, try later');
    if (!isTester(ctx.req)) throw new HttpError(403, 'wrong_code', 'Code de test incorrect / Wrong test code');
    return { ok: true };
  }, { public: true });

  router.add('GET', '/api/public/venue/:slug', (ctx) => {
    const slug = String(ctx.params.slug || '').toLowerCase();
    const c = store.listCompanies().find((x) => x.online?.slug === slug && x.online?.enabled && (!x.demo || isSandbox(x)));
    const mod = c && enabledModules(c)[0];
    if (!mod) throw new HttpError(404, 'venue_not_found', 'Établissement introuvable ou commande en ligne fermée / Venue not found or online ordering closed');
    if (!ctx.approved(c)) throw new HttpError(404, 'not_approved', NOT_APPROVED);
    return { module: mod.id, companyId: c.id, slug };
  }, { public: true });

  // Delivery addresses on the guest's map (src/geo.js): the place under the pin, and the search bar.
  const coord = (v, max) => {
    const n = Number(v);
    return v !== undefined && v !== '' && Number.isFinite(n) && Math.abs(n) <= max ? n : null;
  };
  const geoCall = async (ctx, fn) => {
    if (!limits.geo(ctx.ip)) throw new HttpError(429, 'rate_limited', 'Trop de requêtes / Too many requests');
    try { return await fn(); } catch { throw new HttpError(503, 'geo_unavailable', 'Recherche d’adresse indisponible pour le moment / Address lookup unavailable right now'); }
  };
  router.add('GET', '/api/public/geo/reverse', (ctx) => {
    const lat = coord(ctx.query.lat, 90);
    const lng = coord(ctx.query.lng, 180);
    if (lat === null || lng === null) throw new HttpError(400, 'validation', 'Position invalide / Invalid location');
    return geoCall(ctx, async () => ({ lat, lng, ...(await geo.reverse(lat, lng)) }));
  }, { public: true });
  router.add('GET', '/api/public/geo/nearby', (ctx) => {
    const lat = coord(ctx.query.lat, 90);
    const lng = coord(ctx.query.lng, 180);
    if (lat === null || lng === null) throw new HttpError(400, 'validation', 'Position invalide / Invalid location');
    return geoCall(ctx, async () => ({ lat, lng, places: await geo.nearby(lat, lng) }));
  }, { public: true });
  router.add('GET', '/api/public/geo/search', (ctx) => {
    const q = String(ctx.query.q || '').trim().slice(0, 100);
    if (q.length < 3) return { results: [] };
    const lat = coord(ctx.query.lat, 90);
    const lng = coord(ctx.query.lng, 180);
    return geoCall(ctx, async () => ({ results: await geo.search(q, lat !== null && lng !== null ? { lat, lng } : null) }));
  }, { public: true });

  router.add('GET', '/api/health', (ctx) => { ctx.store.ping(); return new Reply(200, { ok: true }); }, { public: true });
  router.add('GET', '/api/meta', (ctx) => {
    const company = requireCompany(ctx.company);
    const perms = permsFor(ctx.user.role);
    // Sika team account: its venue only holds the account, so it opens the platform space alone.
    const teamOnly = !!company.sikaTeam && isSuperAdmin(ctx.user);
    return {
      company: publicCompany(company),
      // Base URL printed in the QR codes when the company has not set its own (env PUBLIC_URL).
      publicUrl: (typeof publicUrl === 'function' ? publicUrl() : publicUrl) || '',
      user: { ...publicUser(ctx.user), perms, superAdmin: isSuperAdmin(ctx.user), teamOnly },
      screen: ctx.screen ? screenView(ctx.screen) : null,
      roles: Object.entries(ROLES).map(([id, r]) => ({ id, label: r.label, assignable: r.assignable })),
      establishmentTypes: Object.entries(ESTABLISHMENT_TYPES).filter(([id]) => typeOpen(company, id)).map(([id, x]) => ({ id, label: x.label })),
      planFor: Object.fromEntries(Object.keys(FEATURES).filter((k) => isKnown(company, k)).map((k) => [k, planFor(k)])),
      sites: ctx.user.role === 'owner' ? sitesOf(ctx.user).map((c) => siteView(c, company.id)) : [],
      modules: (teamOnly ? [] : enabledModules(company)).map((m) => ({
        id: m.id, name: ESTABLISHMENT_TYPES[establishmentType(company)].label, icon: m.icon, color: m.color,
        collections: Object.fromEntries(Object.entries(m.collections).filter(([, def]) => isKnown(company, def.feature)).map(([key, def]) => {
          const read = Array.isArray(def.read) ? def.read : [def.read];
          return [key, {
            label: def.label, list: def.list || [], fields: def.fields,
            canRead: can(perms, read), canWrite: !!def.write && can(perms, def.write),
            locked: def.feature && !hasFeature(company, def.feature) ? { feature: def.feature, plan: planFor(def.feature) } : null,
          }];
        })),
      })),
    };
  });

  // =========================================================================
  // Company settings
  // =========================================================================
  router.add('GET', '/api/company', (ctx) => publicCompany(requireCompany(ctx.company)));

  router.add('PUT', '/api/company', (ctx) => {
    ctx.need('core.settings');
    const b = ctx.body || {};
    // Fresh copy: the company may have changed (e.g. invoice counters) since authentication.
    const company = store.getCompany(ctx.company.id);
    ctx.company = company;
    const shown = invoicePrefixOf(company);
    if (b.name !== undefined) {
      const name = String(b.name).trim();
      if (name.length < 2 || name.length > 120) throw new HttpError(400, 'validation', 'Nom invalide / Invalid name', { fields: { name: 'required' } });
      // Once invoices are out, a new name does not change their letters.
      if (!company.invoicePrefix && name !== company.name && Object.entries(company.counters || {}).some(([k, n]) => k.endsWith('_invoice') && n)) company.invoicePrefix = shown;
      company.name = name;
    }
    if (b.invoicePrefix !== undefined) {
      const own = String(b.invoicePrefix).trim().toUpperCase();
      if (own && !PREFIX.test(own)) throw new HttpError(400, 'validation', 'Initiales des factures : 2 à 6 lettres ou chiffres, sans accent / Invoice initials: 2 to 6 letters or digits', { fields: { invoicePrefix: 'option' } });
      if (own !== shown) company.invoicePrefix = own; // left as it was: it still follows the name
    }
    if (b.currency !== undefined) {
      if (!CURRENCIES.includes(b.currency)) throw new HttpError(400, 'validation', 'Devise invalide / Invalid currency', { fields: { currency: 'option' } });
      company.currency = b.currency;
    }
    if (b.taxRate !== undefined) {
      const t = Number(b.taxRate);
      if (!Number.isFinite(t) || t < 0 || t > 30) throw new HttpError(400, 'validation', 'TVA invalide / Invalid tax rate', { fields: { taxRate: 'min:0' } });
      company.taxRate = t;
    }
    if (b.language !== undefined) company.language = b.language === 'en' ? 'en' : 'fr';
    if (b.address !== undefined) company.address = String(b.address).slice(0, 300);
    if (b.phone !== undefined) company.phone = String(b.phone).slice(0, 40);
    if (b.qrOrdering !== undefined) company.qrOrdering = b.qrOrdering !== false && b.qrOrdering !== 'false';
    if (b.appVisible !== undefined) company.appVisible = b.appVisible !== false && b.appVisible !== 'false';
    if (b.remotePrices !== undefined) company.remotePrices = b.remotePrices !== false && b.remotePrices !== 'false';
    if (b.description !== undefined) company.description = String(b.description).slice(0, 400);
    if (b.hours !== undefined) company.hours = String(b.hours).slice(0, 200);
    if (b.accentColor !== undefined) {
      if (b.accentColor && !HEX_COLOR.test(b.accentColor)) throw new HttpError(400, 'validation', 'Couleur invalide / Invalid color', { fields: { accentColor: 'option' } });
      company.accentColor = b.accentColor || '';
      if (company.theme) company.theme.primary = company.accentColor || '#6d28d9'; // one main colour everywhere
    }
    if (b.publicUrl !== undefined) {
      const u = siteAddress(b.publicUrl);
      if (u && !/^https?:\/\/[^\s/]+(\/[^\s]*)?$/.test(u)) throw new HttpError(400, 'validation', 'Adresse invalide / Invalid URL', { fields: { publicUrl: 'option' } });
      company.publicUrl = u;
    }
    if (b.qrStyle !== undefined) {
      const q = b.qrStyle || {};
      for (const k of ['color', 'frame', 'color2']) {
        if (q[k] && !HEX_COLOR.test(q[k])) throw new HttpError(400, 'validation', 'Couleur invalide / Invalid color', { fields: { [`qr_${k}`]: 'option' } });
      }
      const prev = company.qrStyle || {};
      const pick = (v, list, old) => (v === undefined ? old : list.includes(v) ? v : (() => { throw new HttpError(400, 'validation', 'Option invalide / Invalid option'); })());
      company.qrStyle = {
        color: q.color === undefined ? prev.color || '' : q.color || '', frame: q.frame === undefined ? prev.frame || '' : q.frame || '',
        text: q.text === undefined ? prev.text : String(q.text ?? '').slice(0, 80),
        logo: q.logo === undefined ? prev.logo !== false : q.logo !== false,
        dots: pick(q.dots, QR_DOTS, prev.dots), corners: pick(q.corners, QR_CORNERS, prev.corners),
        gradient: q.gradient === undefined ? !!prev.gradient : !!q.gradient, color2: q.color2 || prev.color2 || '',
        template: pick(q.template, QR_TEMPLATES, prev.template),
      };
    }
    if (b.theme !== undefined) {
      const th = b.theme || {};
      for (const k of ['primary', 'secondary', 'background']) {
        if (th[k] && !HEX_COLOR.test(th[k])) throw new HttpError(400, 'validation', 'Couleur invalide / Invalid color', { fields: { [`theme_${k}`]: 'option' } });
      }
      const opt = (v, list, def) => (v === undefined || v === '' ? def : list.includes(v) ? v : (() => { throw new HttpError(400, 'validation', 'Option invalide / Invalid option'); })());
      const cur = themeOf(company);
      company.theme = {
        preset: String(th.preset || 'custom').replace(/[^a-z0-9-]/gi, '').slice(0, 30),
        primary: th.primary || cur.primary, secondary: th.secondary || cur.secondary, background: th.background || cur.background,
        font: opt(th.font, THEME_FONTS, cur.font), radius: opt(th.radius, THEME_RADII, cur.radius), pattern: opt(th.pattern, THEME_PATTERNS, cur.pattern),
      };
      // The main colour also drives receipts, QR frames and older screens.
      company.accentColor = company.theme.primary;
    }
    if (b.receipt !== undefined) {
      const r = b.receipt || {};
      if (r.width !== undefined && !['58', '80'].includes(String(r.width))) throw new HttpError(400, 'validation', 'Largeur de papier invalide / Invalid paper width', { fields: { receipt_width: 'option' } });
      company.receipt = {
        width: String(r.width ?? company.receipt?.width ?? '80'),
        auto: r.auto === undefined ? company.receipt?.auto !== false : r.auto !== false && r.auto !== 'false',
        footer: String(r.footer ?? company.receipt?.footer ?? 'Merci de votre visite !').slice(0, 120),
        kitchen: r.kitchen === undefined ? company.receipt?.kitchen === true : r.kitchen === true || r.kitchen === 'true',
        drawer: r.drawer === undefined ? company.receipt?.drawer !== false : r.drawer !== false && r.drawer !== 'false',
      };
    }
    if (b.mobileMoney !== undefined) {
      const next = { ...(company.mobileMoney || {}) };
      for (const k of Object.keys(MOBILE_MONEY)) {
        const m = b.mobileMoney?.[k];
        if (m === undefined) continue;
        const merchant = String(m?.merchant || '').trim();
        const ussd = String(m?.ussd || '').replace(/\s+/g, '');
        if (merchant && !/^[0-9A-Za-z +-]{3,30}$/.test(merchant)) throw new HttpError(400, 'validation', 'Numéro ou code marchand invalide / Invalid merchant number', { fields: { [`${k}_merchant`]: 'option' } });
        if (ussd && !/^[*#0-9]{3,30}$/.test(ussd)) throw new HttpError(400, 'validation', 'Code USSD invalide (chiffres, * et #) / Invalid USSD code', { fields: { [`${k}_ussd`]: 'option' } });
        if (m?.enabled && !merchant) throw new HttpError(400, 'validation', 'Renseignez le numéro marchand / Merchant number required', { fields: { [`${k}_merchant`]: 'required' } });
        next[k] = { enabled: !!m?.enabled, merchant, name: String(m?.name || '').trim().slice(0, 80), ussd };
      }
      company.mobileMoney = next;
    }
    if (b.online !== undefined) {
      company.online = parseOnline(b.online, company, store.listCompanies());
      if (company.online.enabled && !venueProfile(company).online) throw new HttpError(400, 'validation', venueProfile(company).type === 'hotel' ? 'Un hôtel ne vend pas de commandes en ligne : ses chambres se réservent dans l’appli Sika. / A hotel takes no online orders: its rooms are booked in the Sika app.' : venueProfile(company).type === 'rental' ? 'Un loueur ne vend pas de commandes en ligne : ses véhicules se réservent dans l’appli Sika. / A rental company takes no online orders: its vehicles are booked in the Sika app.' : 'Pas de commande en ligne pour une boîte de nuit : vos clients commandent depuis leur table (QR code). / No online ordering for a nightclub: guests order from their table (QR code).', { fields: { enabled: 'option' } });
    }
    if (b.screenIdle !== undefined) company.screenIdle = screenIdleOf({ screenIdle: b.screenIdle });
    if (b.guestLate !== undefined) company.guestLate = guestLateOf({ guestLate: b.guestLate });
    // Lounge or bar: does it have a kitchen?
    if (b.kitchen !== undefined) company.kitchen = !!b.kitchen;
    for (const key of ['logo', 'cover']) {
      if (b[key] === undefined) continue;
      if (b[key] === null || b[key] === '') { delete company[key]; continue; }
      const img = decodeImage(b[key]);
      if (!img) throw new HttpError(400, 'validation', 'Image invalide (PNG, JPEG, WebP) / Invalid image', { fields: { [key]: 'file' } });
      if (img.buffer.length > MAX_BRAND_IMAGE) throw new HttpError(400, 'validation', 'Image trop lourde / Image too large', { fields: { [key]: 'file_size' } });
      company[key] = b[key];
    }
    if (b.establishmentType !== undefined) {
      if (!typeOpen(company, b.establishmentType)) throw new HttpError(400, 'validation', 'Type d’établissement invalide / Invalid establishment type', { fields: { establishmentType: 'option' } });
      // Changing type switches the engine; the data of the other one is kept, just hidden.
      company.establishmentType = b.establishmentType;
      company.modules = modulesFor(b.establishmentType);
      // A nightclub takes no online orders: guests order from their table.
      if (!venueProfile(company).online && company.online?.enabled) company.online = { ...company.online, enabled: false };
    }
    store.saveCompany(company);
    ctx.log = { action: 'company.updated', detail: company.name };
    return publicCompany(company);
  });

  // =========================================================================
  // Subscription: offers and the owner's choice (payment of the subscription comes later)
  // =========================================================================
  router.add('GET', '/api/plans', (ctx) => {
    const pay = paymentInstructions(store, requireCompany(ctx.company));
    return {
      current: subscriptionOf(ctx.company),
      plans: PLAN_ORDER.map((id) => ({ id, ...PLANS[id], features: PLANS[id].features.filter((f) => isKnown(ctx.company, f)), price: pay.prices[id] ?? null })),
      features: Object.fromEntries(Object.entries(FEATURES).filter(([f]) => isKnown(ctx.company, f))),
      payment: pay,
      reports: ['owner', 'admin'].includes(ctx.user.role)
        ? store.list(PAYMENTS, ctx.company.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20) : [],
    };
  });

  // The venue says it paid (MoMo, transfer or cash); the Sika team checks and activates.
  router.add('POST', '/api/subscription/payment-report', (ctx) => {
    if (!['owner', 'admin'].includes(ctx.user.role)) throw new HttpError(403, 'forbidden', 'Seul le propriétaire règle l’abonnement / Only the owner pays the subscription');
    const rec = reportPayment(store, store.getCompany(ctx.company.id), ctx.user, ctx.body);
    ctx.log = { action: 'subscription.payment_reported', detail: `${rec.amount} · ${rec.method}` };
    return new Reply(201, rec);
  });

  // =========================================================================
  // Sika platform space (super-administrators only)
  // =========================================================================
  const needSuper = (ctx) => { if (!isSuperAdmin(ctx.user)) throw new HttpError(403, 'forbidden', 'Réservé à l’équipe Sika / Sika team only'); };

  router.add('GET', '/api/platform/companies', (ctx) => {
    needSuper(ctx);
    const payments = store.list(PAYMENTS, undefined);
    return store.listCompanies().filter((c) => !c.internal).map((c) => {
      const owner = store.listUsers(c.id).find((u) => u.role === 'owner');
      const users = store.listUsers(c.id);
      const lastSeen = users.map((u) => u.lastSeenAt || '').sort().pop() || null;
      return {
        id: c.id, name: c.name, establishmentType: establishmentType(c), createdAt: c.createdAt, groupId: c.groupId || null, testVenue: !!c.testVenue, appReview: approved(c) ? null : c.appReview.status,
        owner: owner ? { name: owner.name, phone: owner.phone || '', email: owner.email || '' } : null, phone: c.phone || '',
        subscription: subscriptionOf(c), reference: paymentReference(c), staff: users.length, lastSeenAt: lastSeen,
        pendingPayments: payments.filter((p) => p.companyId === c.id && p.status === 'reported').length,
      };
    }).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  });

  router.add('GET', '/api/platform/payments', (ctx) => {
    needSuper(ctx);
    return store.list(PAYMENTS, undefined).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 300);
  });

  router.add('POST', '/api/platform/payments/:pid', (ctx) => {
    needSuper(ctx);
    const p = decidePayment(store, ctx.params.pid, ctx.body?.decision, ctx.user.name);
    ctx.log = { action: `platform.payment_${p.status}`, detail: `${p.companyName} · ${p.amount}` };
    return p;
  });

  router.add('PUT', '/api/platform/companies/:cid/subscription', (ctx) => {
    needSuper(ctx);
    const b = ctx.body || {};
    const before = store.getCompany(ctx.params.cid);
    const prevUntil = before?.subscription?.status === 'active' && before.subscription.paidUntil > new Date().toISOString().slice(0, 10)
      ? before.subscription.paidUntil : new Date().toISOString().slice(0, 10);
    const payment = b.paymentId ? store.list(PAYMENTS, undefined, (x) => x.id === b.paymentId)[0] : null;
    const amount = payment ? payment.amount : Number(b.amount) || 0;
    if (b.status === 'active' && b.amount !== undefined && b.amount !== '' && !(Number(b.amount) > 0)) throw new HttpError(400, 'validation', 'Montant invalide / Invalid amount', { fields: { amount: 'number' } });
    const c = setSubscription(store, ctx.params.cid, b, ctx.user.name);
    if (b.paymentId) decidePayment(store, b.paymentId, 'confirmed', ctx.user.name);
    // Money received: a numbered, paid invoice is issued for the period.
    let invoice = null;
    if (b.status === 'active' && amount > 0) {
      const months = payment?.months || Math.max(1, Math.round((Date.parse(b.until) - Date.parse(prevUntil)) / (30.44 * 864e5)));
      invoice = createInvoice(store, c, { plan: b.plan, months, amount, method: payment?.method || b.method, from: prevUntil, to: b.until, paymentId: payment?.id, note: b.note }, ctx.user.name);
    }
    store.audit({ companyId: c.id, userId: ctx.user.id, userName: ctx.user.name, action: 'platform.subscription', detail: `${c.subscription?.status} · ${c.plan}${c.subscription?.paidUntil ? ` · ${c.subscription.paidUntil}` : ''}${invoice ? ` · ${invoice.number}` : ''}` });
    ctx.log = { action: 'platform.subscription', detail: `${c.name} · ${c.subscription?.status} · ${c.plan}` };
    return { id: c.id, name: c.name, subscription: subscriptionOf(c), invoice };
  });

  registerPlatformRoutes(router, { store, needSuper, hashPassword, createVenue });
  registerAdRoutes(router, { store, needSuper });
  // The venues, their nights and their dishes, as the Sika app for guests (Expo) lists them.
  registerDirectoryRoutes(router, { store, enabledModules, blocked: trialExpired, themeOf, establishmentType });
  const videos = registerVideoRoutes(router, { store, needSuper, enabledModules, blocked: trialExpired, dir: mediaDir, origin: () => (typeof publicUrl === 'function' ? publicUrl() : publicUrl), ...(convert ? { convert } : {}) });

  // A venue's own subscription invoices (owner / admin), for "Mon abonnement".
  router.add('GET', '/api/subscription/invoices', (ctx) => {
    if (!['owner', 'admin'].includes(ctx.user.role)) throw new HttpError(403, 'forbidden', 'Accès refusé / Forbidden');
    const ids = new Set([ctx.company.id]);
    if (ctx.company.groupId) store.listCompanies().filter((x) => (x.groupId || x.id) === ctx.company.groupId).forEach((x) => ids.add(x.id));
    return [...ids].flatMap((id) => invoicesOf(store, id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  });

  router.add('GET', '/api/platform/settings', (ctx) => {
    needSuper(ctx);
    return { ...platformSettings(store), providers: PROVIDERS };
  });

  router.add('PUT', '/api/platform/settings', (ctx) => {
    needSuper(ctx);
    const saved = savePlatformSettings(store, ctx.body);
    ctx.log = { action: 'platform.settings', detail: `paiement / tarifs · inscriptions ${saved.signup === 'open' ? 'ouvertes' : 'sur demande'}` };
    return { ...saved, providers: PROVIDERS };
  });

  router.add('PUT', '/api/subscription', (ctx) => {
    if (!['owner', 'admin'].includes(ctx.user.role)) throw new HttpError(403, 'forbidden', 'Seul le propriétaire choisit l’offre / Only the owner picks the plan');
    const plan = String(ctx.body?.plan || '');
    if (!PLANS[plan]) throw new HttpError(400, 'validation', 'Offre inconnue / Unknown plan', { fields: { plan: 'option' } });
    const company = store.getCompany(ctx.company.id);
    const limit = PLANS[plan].staffLimit;
    const staff = store.listUsers(company.id).filter((u) => u.role !== 'owner' && u.active !== false).length;
    if (limit != null && staff > limit) {
      throw new HttpError(409, 'too_many_staff', `Vous avez ${staff} comptes personnel actifs ; l’offre ${PLANS[plan].label} en permet ${limit}. Désactivez-en d’abord. / Too many active staff accounts for this plan.`, { staff, limit });
    }
    const current = subscriptionOf(company);
    if (current.status === 'active' && company.plan !== 'trial') {
      // Already paid: the paid period is kept. The new offer is noted for the Sika team,
      // who switch it when the difference is paid (otherwise: Essentiel paid, Premium used).
      if (plan === company.plan) return publicCompany(company);
      company.subscription = { ...company.subscription, requestedPlan: plan, requestedAt: new Date().toISOString(), requestedBy: ctx.user.id };
    } else {
      // Not paid yet: open until the end of the trial plus the grace days, counted from the
      // FIRST choice. Choosing again (or another offer) does not start a new grace period.
      const prev = company.subscription || {};
      const firstChosenAt = prev.status === 'payment_pending' || prev.status === 'expired' || company.graceUsedAt
        ? (prev.chosenAt || company.graceUsedAt) : new Date().toISOString();
      company.plan = plan;
      company.graceUsedAt ||= firstChosenAt;
      company.subscription = { status: 'payment_pending', chosenAt: firstChosenAt, chosenBy: ctx.user.id };
    }
    store.saveCompany(company);
    // One subscription for all the owner's venues.
    for (const site of sitesOf(ctx.user)) {
      if (site.id === company.id) continue;
      site.plan = plan;
      site.subscription = { ...company.subscription };
      store.saveCompany(site);
    }
    ctx.log = { action: 'subscription.chosen', detail: PLANS[plan].label };
    return { ...publicCompany(company), requestedPlan: company.subscription.requestedPlan && company.plan !== plan ? plan : null };
  });

  // =========================================================================
  // Several venues on one account (Premium): the owner switches between sites
  // =========================================================================
  function sitesOf(user) {
    const ids = [...new Set([user.companyId, ...(user.siteIds || [])])];
    return ids.map((id) => store.getCompany(id)).filter(Boolean);
  }
  const siteView = (c, current) => ({
    id: c.id, name: c.name, establishmentType: establishmentType(c), address: c.address || '', current: c.id === current,
    module: enabledModules(c)[0]?.id, hotelId: c.hotelId || null, hasLogo: !!c.logo, hasCover: !!c.cover,
  });
  const needOwner = (ctx) => {
    if (ctx.user.role !== 'owner') throw new HttpError(403, 'forbidden', 'Réservé au propriétaire / Owner only');
  };

  router.add('GET', '/api/sites', (ctx) => {
    if (ctx.user.role !== 'owner') return { sites: [siteView(ctx.company, ctx.company.id)], canAdd: false };
    return { sites: sitesOf(ctx.user).map((c) => siteView(c, ctx.company.id)), canAdd: hasFeature(ctx.company, 'multi_site') };
  });

  router.add('POST', '/api/sites', (ctx) => {
    needOwner(ctx);
    ctx.feature('multi_site');
    const b = ctx.body || {};
    const name = String(b.name || '').trim();
    const type = String(b.establishmentType || '');
    const errors = {};
    if (name.length < 2 || name.length > 120) errors.name = 'required';
    if (!typeOpen(ctx.company, type)) errors.establishmentType = 'required';
    if (Object.keys(errors).length) throw new HttpError(400, 'validation', 'Champs invalides / Invalid fields', { fields: errors });
    if (sitesOf(ctx.user).length >= 20) throw new HttpError(409, 'too_many_sites', 'Maximum 20 établissements / At most 20 venues');
    // Opened from a hotel: its restaurant or its bar, whose bills can go on the guests' rooms.
    const ofHotel = b.ofHotel === true;
    if (ofHotel && (venueProfile(ctx.company).type !== 'hotel' || ['hotel', 'rental'].includes(type))) throw new HttpError(409, 'not_a_hotel', 'Ouvrez d’abord l’hôtel / Open the hotel first');
    const head = store.getCompany(ctx.company.id);
    head.groupId ||= head.id;
    store.saveCompany(head);
    const site = store.insertCompany({
      name, currency: head.currency, taxRate: head.taxRate || 0, language: head.language || 'fr',
      plan: head.plan || 'trial', trialEndsAt: head.trialEndsAt || null, subscription: head.subscription ? { ...head.subscription } : undefined,
      establishmentType: type, modules: modulesFor(type), counters: {}, groupId: head.groupId,
      ...(typeOpen(null, type) ? {} : { testVenue: true }), // still being tried
      ...(isSuperAdmin(ctx.user) ? {} : { appReview: { status: 'pending' } }), // as at sign-up
      address: String(b.address || '').trim().slice(0, 300) || (ofHotel ? head.address || '' : ''), // Under the same roof: the same place on the map.
      ...(ofHotel ? { hotelId: head.id, ...(onlineOf(head).origin ? { online: { origin: onlineOf(head).origin } } : {}) } : {}),
    });
    const user = store.getUser(ctx.user.id);
    user.siteIds = [...new Set([user.companyId, ...(user.siteIds || []), site.id])];
    store.saveUser(user);
    if (site.appReview) tellTeam(store, isSuperAdmin, site);
    ctx.log = { action: 'site.created', detail: site.name };
    return new Reply(201, siteView(site, ctx.company.id));
  });

  // A restaurant or a bar the owner already has, attached to the hotel that is open, or detached from it.
  router.add('PUT', '/api/sites/:sid/hotel', (ctx) => {
    needOwner(ctx);
    if (venueProfile(ctx.company).type !== 'hotel') throw new HttpError(409, 'not_a_hotel', 'Ouvrez d’abord l’hôtel / Open the hotel first');
    const site = sitesOf(ctx.user).find((c) => c.id === ctx.params.sid && !['hotel', 'rental'].includes(venueProfile(c).type));
    if (!site) throw new HttpError(404, 'not_found', 'Établissement introuvable / Venue not found');
    const hotel = store.getCompany(ctx.company.id);
    if (ctx.body?.linked === true) {
      if (!hotel.groupId) { hotel.groupId = site.groupId || hotel.id; store.saveCompany(hotel); }
      Object.assign(site, { hotelId: hotel.id, groupId: hotel.groupId });
    } else if (site.hotelId === hotel.id) delete site.hotelId;
    store.saveCompany(site);
    ctx.log = { action: 'site.hotel', detail: `${site.name} · ${site.hotelId ? hotel.name : '—'}` };
    return siteView(site, ctx.company.id);
  });

  router.add('POST', '/api/sites/:sid/switch', (ctx) => {
    needOwner(ctx);
    const target = sitesOf(ctx.user).find((c) => c.id === ctx.params.sid);
    if (!target) throw new HttpError(404, 'not_found', 'Établissement introuvable / Venue not found');
    const user = store.getUser(ctx.user.id);
    user.siteIds = [...new Set([user.companyId, ...(user.siteIds || [])])];
    user.companyId = target.id;
    store.saveUser(user);
    store.audit({ companyId: target.id, userId: user.id, userName: user.name, action: 'site.switched', detail: target.name });
    return { company: publicCompany(target) };
  });

  // Side-by-side figures of every venue over the same period.
  router.add('GET', '/api/sites/compare', (ctx) => {
    needOwner(ctx);
    ctx.feature('advanced_charts');
    const from = ctx.query.from || new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10);
    const to = ctx.query.to || new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new HttpError(400, 'invalid_date', 'Dates invalides / Invalid dates');
    return {
      from, to,
      sites: sitesOf(ctx.user).filter((c) => enabledModules(c).length).map((c) => {
        const m = enabledModules(c)[0];
        const r = m.salesReport(store, c.id, from, to);
        return { ...siteView(c, ctx.company.id), revenue: r.revenue, orders: r.orders, avgTicket: r.avgTicket, cancelled: r.cancelled, byDay: r.byDay, top: r.topProducts[0]?.name || null };
      }),
    };
  });

  // =========================================================================
  // Members, roles and access
  // =========================================================================
  const memberView = (u) => ({ ...publicUser(u), online: !!u.lastSeenAt && Date.now() - new Date(u.lastSeenAt) < ONLINE_MS });

  // A manager runs the floor team, never the people of their rank or above: otherwise they could
  // give themselves an administrator account, or take over the owner's by changing its password.
  const ABOVE_MANAGER = ['owner', 'admin', 'manager', 'accountant'];
  const outOfReach = (ctx, role) => !ctx.can('*') && ABOVE_MANAGER.includes(role);

  router.add('GET', '/api/members', (ctx) => {
    ctx.need('core.users');
    return store.listUsers(ctx.company.id).sort((a, b) => a.name.localeCompare(b.name)).map(memberView);
  });

  router.add('POST', '/api/members', (ctx) => {
    ctx.need('core.users');
    const b = ctx.body || {};
    const name = String(b.name || '').trim();
    const errors = {};
    if (name.length < 2) errors.name = 'required';
    if (!accountPhone(b.phone)) errors.phone = 'phone';
    if (String(b.password || '').length < 8) errors.password = 'min:8';
    if (!ACCOUNT_ROLES.includes(b.role) || outOfReach(ctx, b.role)) errors.role = 'option';
    if (Object.keys(errors).length) throw new HttpError(400, 'validation', 'Champs invalides / Invalid fields', { fields: errors });
    // Demo: no real number is kept or taken.
    const login = isSandbox(ctx.company) ? {} : phoneFor(b.phone);
    const limit = subscriptionOf(ctx.company).staffLimit;
    if (limit != null && store.listUsers(ctx.company.id).filter((u) => u.role !== 'owner' && u.active !== false).length >= limit) {
      throw new HttpError(402, 'plan_limit', `L’offre Essentiel comprend ${limit} comptes personnel. Passez à Pro pour une équipe illimitée. / The Essentiel plan includes ${limit} staff accounts: upgrade to Pro for an unlimited team.`, { feature: 'unlimited_staff', plan: 'pro', limit });
    }
    const u = store.insertUser({
      companyId: ctx.company.id, name, ...login, role: b.role, passwordHash: hashPassword(String(b.password)), active: true, mustChangePassword: true,
    });
    ctx.log = { action: 'member.created', detail: `${u.name} (${b.role})` };
    return new Reply(201, memberView(u));
  });

  router.add('PUT', '/api/members/:uid', (ctx) => {
    ctx.need('core.users');
    const target = store.listUsers(ctx.company.id).find((u) => u.id === ctx.params.uid);
    if (!target) throw new HttpError(404, 'not_found', 'Membre introuvable / Member not found');
    const b = ctx.body || {};
    const self = target.id === ctx.user.id;
    if (target.role === 'owner' && ctx.user.role !== 'owner') throw new HttpError(403, 'forbidden', 'Accès refusé / Forbidden');
    if (!self && outOfReach(ctx, target.role)) throw new HttpError(403, 'forbidden', 'Seul le propriétaire ou un administrateur peut modifier ce compte / Only the owner or an administrator can change this account');
    if (b.role !== undefined) {
      if (self) throw new HttpError(409, 'self_role', 'Vous ne pouvez pas changer votre propre rôle / You cannot change your own role');
      if (!ACCOUNT_ROLES.includes(b.role)) throw new HttpError(400, 'validation', 'Rôle invalide / Invalid role', { fields: { role: 'option' } });
      if (outOfReach(ctx, b.role)) throw new HttpError(403, 'forbidden', 'Seul le propriétaire ou un administrateur peut donner ce rôle / Only the owner or an administrator can give this role');
      target.role = b.role;
    }
    if (b.active !== undefined) {
      if (self || target.role === 'owner') throw new HttpError(409, 'protected', 'Action non autorisée / Not allowed');
      if (b.active && isRetired(target)) throw new HttpError(409, 'account_closed', 'Cette fonction n’a plus de compte : elle utilise les écrans de service / This job no longer has an account: it uses the service screens');
      if (b.active && target.active === false && target.role !== 'owner') {
        const limit = subscriptionOf(ctx.company).staffLimit;
        if (limit != null && store.listUsers(ctx.company.id).filter((u) => u.role !== 'owner' && u.active !== false).length >= limit) {
          throw new HttpError(402, 'plan_limit', `L’offre Essentiel comprend ${limit} comptes personnel. / The Essentiel plan includes ${limit} staff accounts.`, { feature: 'unlimited_staff', plan: 'pro', limit });
        }
      }
      target.active = !!b.active;
      if (!target.active) store.deleteUserSessions(target.id);
    }
    if (b.name !== undefined) target.name = String(b.name).trim().slice(0, 120) || target.name;
    if (b.phone !== undefined && !isSandbox(ctx.company)) Object.assign(target, phoneFor(b.phone, target));
    if (b.password) {
      if (String(b.password).length < 8 || String(b.password).length > 200) throw new HttpError(400, 'validation', 'Mot de passe trop court / Password too short', { fields: { password: 'min:8' } });
      target.passwordHash = hashPassword(String(b.password));
      // A new password set by the boss signs the person out everywhere (lost phone, someone else knew it).
      if (!self) { store.deleteUserSessions(target.id); target.mustChangePassword = true; }
    }
    store.saveUser(target);
    ctx.log = { action: 'member.updated', detail: `${target.name} → ${target.role}${target.active ? '' : ' (désactivé)'}` };
    return memberView(target);
  });

  // =========================================================================
  // Shared screens of the venue (src/screens.js)
  // =========================================================================
  const SCREEN_NAMES = { floor: 'POS serveurs', bar: 'Bar / caisse', kitchen: 'Cuisine', desk: 'Réception', housekeeping: 'Ménage' };
  /** Modes that make sense here: no kitchen screen in a venue without a kitchen. */
  const modesOf = (company) => Object.keys(SCREEN_MODES).filter((m) => (SCREEN_MODES[m].module || '') === (['hotel', 'rental'].includes(venueProfile(company).type) ? venueProfile(company).type : '') && (m !== 'kitchen' || venueProfile(company).kitchen));
  const screenMode = (company, mode) => {
    if (!modesOf(company).includes(mode)) throw new HttpError(400, 'validation', 'Mode d’écran invalide / Invalid screen mode', { fields: { mode: 'option' } });
    return mode;
  };
  const managed = (ctx) => {
    ctx.need('core.settings');
    if (!ctx.params.sid) return null;
    const s = store.find(SCREENS, ctx.company.id, ctx.params.sid);
    if (!s) throw new HttpError(404, 'not_found', 'Écran introuvable / Screen not found');
    return s;
  };
  const screenLabel = (s) => `${s.name} (${SCREEN_MODES[s.mode].label.fr})`;

  router.add('GET', '/api/screens', (ctx) => {
    managed(ctx);
    return {
      modes: modesOf(ctx.company).map((id) => ({ id, label: SCREEN_MODES[id].label })),
      screens: store.list(SCREENS, ctx.company.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(screenView),
    };
  });
  // On the device itself, signed in with the manager's account: it becomes a screen, locked by the
  // manager's code, and the account is signed out of it.
  router.add('POST', '/api/screens', (ctx) => {
    managed(ctx);
    const mode = screenMode(ctx.company, ctx.body?.mode);
    if (store.list(SCREENS, ctx.company.id).length >= 50) throw new HttpError(409, 'too_many_screens', 'Trop d’écrans : retirez ceux qui ne servent plus / Too many screens: remove unused ones');
    ctx.staff = checkSign(ctx, enabledModules(ctx.company)[0].id, ctx.body?.sign, 'manager');
    const { token, screen } = installScreen(store, ctx.company.id, String(ctx.body?.name || '').trim().slice(0, 60) || SCREEN_NAMES[mode], mode);
    if (ctx.body?.pushEndpoint) unsubscribe(store, ctx.user, ctx.body.pushEndpoint);
    store.deleteSession(ctx.tokenHash);
    ctx.log = { action: 'screen.created', detail: screenLabel(screen) };
    return new Reply(201, { token, screen: screenView(screen) });
  });
  router.add('PUT', '/api/screens/:sid', (ctx) => {
    const s = managed(ctx);
    if (ctx.body?.mode !== undefined) s.mode = screenMode(ctx.company, ctx.body.mode);
    if (ctx.body?.name !== undefined) s.name = String(ctx.body.name).trim().slice(0, 60) || s.name;
    store.save(SCREENS, s);
    ctx.log = { action: 'screen.updated', detail: screenLabel(s) };
    return screenView(s);
  });
  router.add('DELETE', '/api/screens/:sid', (ctx) => {
    const s = managed(ctx);
    removeScreen(store, s);
    ctx.log = { action: 'screen.removed', detail: screenLabel(s) };
    return { ok: true };
  });

  // On the device itself.
  const onScreen = (ctx) => {
    if (!ctx.screen) throw new HttpError(404, 'not_a_screen', 'Cet appareil n’est pas un écran partagé / This device is not a shared screen');
    return ctx.screen;
  };
  // Asked now and then by the device: the manager may have changed its mode from their own.
  router.add('GET', '/api/screen', (ctx) => screenView(onScreen(ctx)));
  router.add('POST', '/api/screen/mode', (ctx) => {
    const s = onScreen(ctx);
    const mode = screenMode(ctx.company, ctx.body?.mode);
    ctx.staff = checkSign(ctx, enabledModules(ctx.company)[0].id, ctx.body?.sign, 'manager');
    s.mode = mode;
    store.save(SCREENS, s);
    ctx.log = { action: 'screen.updated', detail: screenLabel(s) };
    return screenView(s);
  });
  router.add('POST', '/api/screen/leave', (ctx) => {
    const s = onScreen(ctx);
    ctx.staff = checkSign(ctx, enabledModules(ctx.company)[0].id, ctx.body?.sign, 'manager');
    removeScreen(store, s);
    ctx.log = { action: 'screen.removed', detail: screenLabel(s) };
    return { ok: true };
  });

  // =========================================================================
  // Remote supervision: the venue seen from afar (src/supervision.js)
  // =========================================================================
  router.add('GET', '/api/supervision', (ctx) => {
    ctx.need('core.supervise');
    ctx.feature('supervision');
    const company = ctx.company;
    const modules = enabledModules(company).map((m) => ({
      id: m.id, name: company.name, type: ESTABLISHMENT_TYPES[establishmentType(company)].label, color: m.color, icon: m.icon,
      ...(({ kpis, occupiedTables }) => ({ kpis, occupiedTables }))(m.summary(store, company)),
    }));
    return {
      generatedAt: new Date().toISOString(),
      modules,
      ...enabledModules(company)[0].live(store, company),
      alerts: alertChoices(ctx.user),
    };
  });
  router.add('PUT', '/api/supervision/alerts', (ctx) => {
    ctx.need('core.supervise');
    ctx.feature('supervision');
    const alerts = saveAlertChoices(store, ctx.user, ctx.body);
    ctx.log = { action: 'supervision.alerts', detail: '' };
    return alerts;
  });

  // Module-specific routes (orders, kitchen, reports, ...) and public QR ordering.
  // Registered before the generic CRUD routes so that e.g. "orders" or "plan" are not
  // mistaken for collections.
  for (const m of Object.values(MODULES)) {
    m.routes?.(router);
    m.publicRoutes?.(router, limits.qr);
  }
  // After the request that saved it; a notification never makes that request fail. The orders changed
  // together are looked at together, and only those a phone follows (a demo writes thousands).
  const changed = new Map(); // venue → 'module:order' of each
  store.on('change', (e) => {
    const m = Object.values(MODULES).find((x) => x.orderChanged && x.storageKey('orders') === e.collection);
    if (!m) return;
    if (!changed.size) setImmediate(tellFollowers);
    if (!changed.has(e.companyId)) changed.set(e.companyId, new Set());
    changed.get(e.companyId).add(`${m.id}:${e.id}`);
  });
  function tellFollowers() {
    const now = [...changed];
    changed.clear();
    for (const [companyId, orders] of now) {
      try {
        for (const f of followedOrders(store, companyId)) {
          if (!orders.has(`${f.module}:${f.orderId}`)) continue;
          try { MODULES[f.module].orderChanged(store, companyId, f.orderId); } catch (err) { console.error('[sika-suite] guest push:', err.message); }
        }
      } catch (err) { console.error('[sika-suite] guest push:', err.message); }
    }
  }

  // While a run is on the way, time alone moves it: the phones following it are updated each minute.
  const guestTimer = setInterval(() => {
    for (const c of store.listCompanies()) for (const f of followedOrders(store, c.id)) {
      try { MODULES[f.module]?.orderChanged?.(store, c.id, f.orderId); } catch (err) { console.error('[sika-suite] guest push:', err.message); }
    }
  }, 60e3);
  guestTimer.unref?.();

  // =========================================================================
  // Module collections: generic, schema-driven CRUD
  // =========================================================================
  const collectionDef = (ctx) => {
    const cols = MODULES[ctx.params.mod]?.collections;
    const def = cols && Object.hasOwn(cols, ctx.params.coll) ? cols[ctx.params.coll] : null;
    if (!def) throw new HttpError(404, 'collection_not_found', 'Ressource introuvable / Resource not found');
    if (def.feature) ctx.feature(def.feature);
    return def;
  };
  const label = (rec) => rec.name || rec.title || rec.label || rec.number || rec.id;

  router.add('GET', '/api/m/:mod/:coll', (ctx) => {
    const def = collectionDef(ctx);
    ctx.need(def.read);
    const q = String(ctx.query.q || '').trim().toLowerCase();
    return store.list(storageKey(ctx.params.mod, ctx.params.coll), ctx.company.id)
      .filter((r) => !q || Object.values(r).some((v) => typeof v === 'string' && v.toLowerCase().includes(q)))
      .sort(newestFirst)
      .map((r) => summarise(def, r))
      .map(def.present ? def.present(store, ctx.company) : (r) => r);
  });

  router.add('POST', '/api/m/:mod/:coll', (ctx) => {
    const def = collectionDef(ctx);
    if (!def.write) throw new HttpError(405, 'read_only', 'Lecture seule / Read only');
    ctx.need(def.write);
    const mod = ctx.params.mod;
    let data = validate(def, ctx.body, { store, companyId: ctx.company.id, moduleId: mod });
    data = { ...data, companyId: ctx.company.id, createdBy: ctx.user.id };
    if (def.beforeSave) data = def.beforeSave(store, ctx.company, data, true);
    const rec = store.insert(storageKey(mod, ctx.params.coll), data);
    ctx.log = { action: 'record.created', detail: `${def.label.fr} · ${label(rec)}` };
    return new Reply(201, summarise(def, rec));
  });

  router.add('GET', '/api/m/:mod/:coll/:id', (ctx) => {
    const def = collectionDef(ctx);
    ctx.need(def.read);
    const rec = store.find(storageKey(ctx.params.mod, ctx.params.coll), ctx.company.id, ctx.params.id);
    if (!rec) throw new HttpError(404, 'not_found', 'Introuvable / Not found');
    return rec;
  });

  router.add('PUT', '/api/m/:mod/:coll/:id', (ctx) => {
    const def = collectionDef(ctx);
    if (!def.write) throw new HttpError(405, 'read_only', 'Lecture seule / Read only');
    ctx.need(def.write);
    const key = storageKey(ctx.params.mod, ctx.params.coll);
    const existing = store.find(key, ctx.company.id, ctx.params.id);
    if (!existing) throw new HttpError(404, 'not_found', 'Introuvable / Not found');
    const patch = validate(def, ctx.body, { partial: true, store, companyId: ctx.company.id, moduleId: ctx.params.mod });
    let merged = { ...existing, ...patch };
    if (def.beforeSave) merged = def.beforeSave(store, ctx.company, merged, false);
    store.save(key, merged);
    ctx.log = { action: 'record.updated', detail: `${def.label.fr} · ${label(merged)}` };
    return summarise(def, merged);
  });

  router.add('DELETE', '/api/m/:mod/:coll/:id', (ctx) => {
    const def = collectionDef(ctx);
    if (!def.write) throw new HttpError(405, 'read_only', 'Lecture seule / Read only');
    ctx.need(def.write);
    const key = storageKey(ctx.params.mod, ctx.params.coll);
    const rec = store.find(key, ctx.company.id, ctx.params.id);
    if (!rec) throw new HttpError(404, 'not_found', 'Introuvable / Not found');
    if (def.beforeDelete) def.beforeDelete(store, ctx.company, rec);
    store.remove(key, ctx.company.id, rec.id);
    ctx.log = { action: 'record.deleted', detail: `${def.label.fr} · ${label(rec)}` };
    return { ok: true };
  });

  // =========================================================================
  // HTTP entry point
  // =========================================================================
  function authenticate(req, ctx) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) throw new HttpError(401, 'unauthenticated', 'Connexion requise / Login required');
    const hash = sha256(token);
    const session = store.getSession(hash);
    if (!session || new Date(session.expiresAt) < new Date()) {
      throw new HttpError(401, 'unauthenticated', 'Session expirée / Session expired');
    }
    // A shared screen: no person behind it, only the rights of its mode (read each time: it can change).
    const screen = session.screenId ? store.find(SCREENS, session.companyId, session.screenId) : null;
    if (session.screenId && !screen) throw new HttpError(401, 'screen_removed', 'Cet écran a été retiré par le gérant / This screen was removed by the manager');
    const user = screen ? screenUser(screen) : store.getUser(session.userId);
    if (!user || user.active === false) throw new HttpError(401, 'unauthenticated', 'Compte désactivé / Account disabled');
    ctx.tokenHash = hash;
    ctx.user = user;
    ctx.screen = screen;
    ctx.company = store.getCompany(user.companyId);
    if (!ctx.company) throw new HttpError(401, 'unauthenticated', 'Établissement introuvable / Venue not found');
    const pathname = new URL(req.url, 'http://local').pathname;
    // The shared demo venue (template of the copies) is read-only; a visitor's copy is theirs to use,
    // apart from what would reach the outside world or the Sika team.
    if (isSandbox(ctx.company) && req.method !== 'GET' && req.method !== 'HEAD') {
      const why = sandboxBlocked(req.method, pathname);
      if (why) throw new HttpError(403, 'demo_unavailable', `Démo : ${why.fr}. ${ownAccount('le faire avec votre établissement', 'do it with your venue')[0]} / Demo: ${why.en}. ${ownAccount('le faire avec votre établissement', 'do it with your venue')[1]}`);
    }
    if (ctx.company.demo && !isSandbox(ctx.company) && req.method !== 'GET' && req.method !== 'HEAD' && pathname !== '/api/auth/logout') {
      throw new HttpError(403, 'demo_readonly', `Mode démo : rien n’est enregistré. ${ownAccount('essayer avec votre établissement', 'try with your venue')[0]} / Demo mode: nothing is saved. ${ownAccount('essayer avec votre établissement', 'try with your venue')[1]}`);
    }
    const allowed = pathname === '/api/auth/logout' || pathname === '/api/auth/password' || pathname.startsWith('/api/subscription') || (pathname.startsWith('/api/platform/') && isSuperAdmin(user));
    if (req.method !== 'GET' && req.method !== 'HEAD' && !allowed && trialExpired(ctx.company)) {
      const st = subscriptionOf(ctx.company).status;
      if (st === 'suspended') throw new HttpError(402, 'subscription_suspended', 'Votre abonnement est suspendu : contactez l’équipe Sika ou réglez-le dans « Mon abonnement ». / Your subscription is suspended.');
      throw new HttpError(402, 'trial_expired', 'Votre essai ou votre abonnement est terminé. Choisissez ou réglez une offre dans « Mon abonnement » pour continuer. / Your trial or subscription has ended: choose or pay a plan in “My subscription” to continue.');
    }
    if (screen) {
      if (!screen.lastSeenAt || Date.now() - new Date(screen.lastSeenAt) > 60e3) {
        screen.lastSeenAt = new Date().toISOString();
        store.save(SCREENS, screen);
      }
    } else if (!user.lastSeenAt || Date.now() - new Date(user.lastSeenAt) > 60e3) {
      user.lastSeenAt = new Date().toISOString();
      store.saveUser(user);
    }
  }

  // One compressed copy of each file, made again when the file changes.
  const zipped = new Map();
  function gzipped(file, etag, done) {
    const kept = zipped.get(file);
    if (kept?.etag === etag) return done(null, kept.body);
    fs.readFile(file, (err, data) => {
      if (err) return done(err);
      zlib.gzip(data, (failed, body) => {
        if (!failed) zipped.set(file, { etag, body });
        done(failed, body);
      });
    });
  }

  function serveStatic(req, res, pathname) {
    let rel;
    try { rel = pathname === '/' ? '/index.html' : decodeURIComponent(pathname); } catch { rel = null; }
    if (rel === null || rel.includes('\0')) return sendError(res, new HttpError(400, 'bad_path', 'Adresse invalide / Invalid address'));
    const file = path.normalize(path.join(publicDir, rel));
    const root = path.resolve(publicDir) + path.sep;
    if (!file.startsWith(root)) return sendError(res, new HttpError(403, 'forbidden', 'Interdit / Forbidden'));
    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
        return res.end('Not found');
      }
      // Pictures and libraries are kept a day by the phone. Pages and code are checked each time, and
      // sent again only if they changed (304 otherwise): an update shows at once, at little cost.
      // "private": without it Cloudflare tells phones to keep them four hours, and an old menu stays
      // beside new pages ("No screen is open to your role").
      const etag = `"${stat.size.toString(36)}-${Math.round(stat.mtimeMs).toString(36)}"`;
      const cache = { 'Cache-Control': /^\/(img|icons|vendor)\//.test(rel) ? 'public, max-age=86400' : 'private, no-cache', ETag: etag };
      if (String(req.headers['if-none-match'] || '').split(',').some((x) => x.trim().replace(/^W\//, '') === etag)) {
        res.writeHead(304, { ...cache, ...SECURITY_HEADERS });
        return res.end();
      }
      const head = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', ...cache, ...SECURITY_HEADERS };
      // Pages and code travel compressed (four times smaller): it counts on a slow connection.
      if (/\.(html|js|css|svg|json|webmanifest)$/.test(file) && stat.size > 1024) {
        head.Vary = 'Accept-Encoding';
        if (/\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
          return gzipped(file, etag, (error, body) => {
            if (error) return sendError(res, error);
            res.writeHead(200, { ...head, 'Content-Encoding': 'gzip', 'Content-Length': body.length });
            res.end(body);
          });
        }
      }
      res.writeHead(200, { ...head, 'Content-Length': stat.size });
      fs.createReadStream(file).pipe(res);
    });
  }

  // Late orders and the day's report, on the managers' phones: server.js calls it every half minute.
  const watchVenues = createWatch({ store, modulesOf: enabledModules, allowed: (c) => hasFeature(c, 'supervision'), subscribed: (cid) => anySubscriber(store, cid) });
  handle.watch = () => {
    // First the riders: their screen shows the run even when no phone takes notifications.
    for (const c of store.listCompanies()) if (hasFeature(c, 'delivery')) enabledModules(c)[0]?.callRiders?.(store, c);
    watchVenues();
  };
  handle.videosReady = videos.idle;
  return handle;
  async function handle(req, res) {
    try {
      const url = new URL(req.url, 'http://localhost');
      const pathname = url.pathname;
      if (!pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') return sendError(res, new HttpError(405, 'method_not_allowed', 'Méthode interdite'));
        // Short address shared by the venue: /r/le-mbongui opens its public page.
        const short = /^\/r\/([a-z0-9-]{3,40})\/?$/i.exec(pathname);
        if (short) { res.writeHead(302, { Location: `/#/r/${short[1].toLowerCase()}`, ...SECURITY_HEADERS }); return res.end(); }
        // A video shared from the Sika app (src/videos.js).
        const video = /^\/v\/([0-9a-f-]{36})\/?$/.exec(pathname);
        if (video) {
          const { status, html } = videos.page(video[1], req);
          res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(html), 'Cache-Control': 'private, no-cache', ...SECURITY_HEADERS });
          return res.end(req.method === 'HEAD' ? undefined : html);
        }
        // Table QR codes carry a plain path (no "#"): some pages in between (link warnings, scanner
        // apps) drop what follows "#", and the guest would land on the home page instead of the menu.
        const table = /^\/t\/([a-z]+)\/([0-9a-f-]{36})\/([A-Za-z0-9_-]{8,100})\/?$/i.exec(pathname);
        // The page itself reads this address: it is how it knows the code was scanned (src/visit.js).
        if (table) return serveStatic(req, res, '/');
        // Codes already printed after the public link instead of the site: /r/le-mbongui/t/….
        const under = /^\/r\/[a-z0-9-]{3,40}(\/t\/[a-z]+\/[0-9a-f-]{36}\/[A-Za-z0-9_-]{8,100})\/?$/i.exec(pathname);
        if (under) { res.writeHead(302, { Location: under[1], ...SECURITY_HEADERS }); return res.end(); }
        // Joining a demo copy from another device (code shown as a QR in the demo banner).
        const join = /^\/d\/([A-Za-z0-9_-]{8,40})\/?$/.exec(pathname);
        if (join) { res.writeHead(302, { Location: `/#/demo/rejoindre/${join[1]}`, ...SECURITY_HEADERS }); return res.end(); }
        // The guest journey in React (source in client/, built into public/app/).
        if (pathname === '/app' || pathname === '/app/') return serveStatic(req, res, '/app/index.html');
        // The help site (source in docs-site/, built into public/docs/): its addresses have no ".html".
        if (pathname === '/docs') { res.writeHead(302, { Location: '/docs/', ...SECURITY_HEADERS }); return res.end(); }
        if (pathname === '/docs/') return serveStatic(req, res, '/docs/index.html');
        if (/^\/docs\/[a-z0-9/-]+$/.test(pathname)) return serveStatic(req, res, `${pathname.replace(/\/+$/, '')}.html`);
        return serveStatic(req, res, pathname);
      }

      // A page left open during an update sees that it is an old one, and loads the new one (core.js).
      res.setHeader('X-Sika-Version', version);
      // Copies of the demo are deleted once over (src/sandbox.js): checked every few minutes.
      sandboxes?.sweep();
      // Guests cannot order, pay or review in the shared demo venue; a visitor's copy takes orders.
      const pub = /^\/api\/public\/[^/]+\/([^/]+)\//.exec(pathname);
      const pubCo = pub && req.method !== 'GET' ? store.getCompany(pub[1]) : null;
      if (pubCo?.demo && !isSandbox(pubCo)) {
        return sendError(res, new HttpError(403, 'demo_readonly', 'Restaurant de démonstration : la commande n’est pas envoyée. / Demo restaurant: the order is not sent.'));
      }
      const { route, params, pathMatched } = router.match(req.method, pathname);
      if (!route) {
        return sendError(res, pathMatched
          ? new HttpError(405, 'method_not_allowed', 'Méthode interdite / Method not allowed')
          : new HttpError(404, 'not_found', 'Route introuvable / Route not found'));
      }

      const ctx = {
        req, params, query: Object.fromEntries(url.searchParams), store,
        ip: clientIp(req),
        user: null, company: null, screen: null, staff: null, tokenHash: null, log: null, body: null,
        // Is this venue shown in the Sika app to whoever asks? Hidden test venues are, with the test code.
        inApp(c) { return (approved(c) && c.appVisible !== false) || (!!c.testVenue && isTester(req)); },
        // May its page be opened from afar? Its own team looks at it before the Sika team approves it.
        approved(c) {
          if (approved(c) || (!!c.testVenue && isTester(req))) return true;
          const viewer = sessionOf(req)?.user;
          return !!viewer && viewer.active !== false && (viewer.companyId === c.id || (viewer.siteIds || []).includes(c.id) || isSuperAdmin(viewer));
        },
        can(p) { return !!this.user && can(permsFor(this.user.role), p); },
        need(p) { if (!this.can(p)) throw new HttpError(403, 'forbidden', 'Accès refusé / Access denied'); },
        // Offer check: the feature must be part of the venue's subscription.
        feature(key) {
          if (!this.company || hasFeature(this.company, key)) return;
          if (!isKnown(this.company, key)) throw new HttpError(404, 'not_found', 'Page introuvable / Not found');
          const plan = planFor(key);
          throw new HttpError(402, 'plan_required', `Disponible avec l’offre ${PLANS[plan].label} / Available with the ${PLANS[plan].label} plan`, { feature: key, plan });
        },
      };
      if (!route.opts.public) authenticate(req, ctx);
      if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') ctx.body = await (route.opts.raw ? readRaw(req, route.opts.raw) : readJson(req));

      // Module routes are only reachable when the module is enabled for the company.
      const routeMod = params.mod || (pathname.match(/^\/api\/m\/([^/]+)\//) || [])[1];
      if (routeMod && ctx.company && !enabledModules(ctx.company).some((m) => m.id === routeMod)) {
        throw new HttpError(404, 'module_disabled', 'Module non activé / Module not enabled');
      }
      if (params.mod && !ctx.company && !route.opts.public) throw new HttpError(401, 'unauthenticated', 'Connexion requise');

      const result = await route.handler(ctx);
      if (result instanceof RawReply) return sendRaw(res, result);
      if (result instanceof StreamReply) return result.start(req, res);
      const status = result instanceof Reply ? result.status : 200;
      const body = result instanceof Reply ? result.body : result;

      if (ctx.user && req.method !== 'GET' && status < 400 && !route.opts.public && !ctx.quiet) {
        store.audit({
          companyId: ctx.user.companyId, userId: (ctx.staff || ctx.user).id, userName: (ctx.staff || ctx.user).name, role: (ctx.staff || ctx.user).role,
          ...(ctx.staff ? { screen: ctx.user.name } : {}),
          action: ctx.log?.action || `${req.method} ${pathname}`, detail: ctx.log?.detail || '', module: params.mod || routeMod || null, ...(ctx.log?.extra || {}),
        });
      }
      return sendJson(res, status, body);
    } catch (err) {
      if (err instanceof HttpError) return sendError(res, err);
      if (err?.type === 'entity.parse.failed') return sendError(res, new HttpError(400, 'invalid_json', 'JSON invalide / Invalid JSON'));
      console.error('[sika-suite] unexpected error:', err);
      return sendError(res, new HttpError(500, 'internal_error', 'Erreur interne'));
    }
  }
}

