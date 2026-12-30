// Shared screens: the account belongs to the screen, the PIN to the person.
//
// Waiters, bartenders and cashiers have no e-mail or password. The manager adds them by first name
// (collection "staff" of the module) and the system gives each one a 4-digit code. The devices of the
// venue are set up once, on the device itself, each in one mode, and stay signed in as a screen: a session of its own that
// only has the rights of its mode. On a shared screen, whoever sends an order or takes a payment signs
// it with their name and code; what could lose money asks for a manager's.
import crypto from 'node:crypto';
import { HttpError } from './http.js';
import { hashPassword, verifyPassword, newId, newToken, sha256 } from './security.js';
import { storageKey } from './collections.js';

/** What a screen of each mode may do. The names of the perms are those of src/roles.js. */
export const SCREEN_MODES = {
  floor: { label: { fr: 'Serveurs', en: 'Waiters' }, areas: ['pos', 'serve', 'watch'] },
  // `order`: takes orders, and nothing else of what `pos` opens (no delivery, no booking).
  bar: { label: { fr: 'Bar / caisse', en: 'Bar / till' }, areas: ['bar', 'serve', 'cash', 'order'] },
  kitchen: { label: { fr: 'Cuisine', en: 'Kitchen' }, areas: ['kitchen'] },
  desk: { label: { fr: 'Réception', en: 'Front desk' }, areas: ['desk', 'cash'], module: 'hotel' },
  housekeeping: { label: { fr: 'Ménage', en: 'Housekeeping' }, areas: ['clean'], module: 'hotel' },
  counter: { label: { fr: 'Comptoir', en: 'Rental desk' }, areas: ['desk', 'cash'], module: 'rental' },
};
export const screenPerms = (mode) => (SCREEN_MODES[mode]?.areas || []).flatMap((a) => (SCREEN_MODES[mode].module ? [`${SCREEN_MODES[mode].module}.${a}`] : [`restaurant.${a}`, `bar.${a}`]));

export const SCREENS = 'screens';
const SESSION_MS = 10 * 365 * 864e5; // a screen stays signed in until the manager removes it
export const IDLE_DEFAULT = 120;
/** Seconds without a touch before an order started but never sent is cleared. */
export const screenIdleOf = (c) => Math.min(900, Math.max(30, Number(c.screenIdle) || IDLE_DEFAULT));

/* ---------- PIN codes ---------- */
export const PIN_TRIES = 5;
export const PIN_BLOCK_MS = 5 * 60e3;
/** Who may sign what: anyone of the floor team sends an order, the till takes the money, a manager the rest. */
const SIGNERS = {
  order: ['server', 'barman', 'cashier', 'receptionist', 'agent', 'manager'],
  cash: ['barman', 'cashier', 'receptionist', 'agent', 'manager'],
  manager: ['manager'],
};
export const PIN_ROLES = SIGNERS.order;
const pinKey = (mod) => storageKey(mod, 'pins');
const staffKey = (mod) => storageKey(mod, 'staff');
const blocked = (rec) => !!rec?.blockedUntil && Date.parse(rec.blockedUntil) > Date.now();
const onDuty = (s) => s.active !== false;

/** Codes anyone would try first are never given: 0000, 1234, 4321… */
function newPin() {
  for (;;) {
    const pin = String(crypto.randomInt(0, 10000)).padStart(4, '0');
    const steps = [...pin].slice(1).map((d, i) => Number(d) - Number(pin[i]));
    if (!steps.every((s) => s === steps[0] && Math.abs(s) <= 1)) return pin;
  }
}

/** Gives this person a new code (the old one stops working). The code itself is only known now. */
export function givePin(store, mod, staff) {
  const pin = newPin();
  store.save(pinKey(mod), { id: staff.id, companyId: staff.companyId, hash: hashPassword(pin), fails: 0, blockedUntil: null, createdAt: new Date().toISOString() });
  return pin;
}
export const dropPin = (store, mod, staff) => store.remove(pinKey(mod), staff.companyId, staff.id);
export function unblockPin(store, mod, staff) {
  const rec = store.find(pinKey(mod), staff.companyId, staff.id);
  if (rec) store.save(pinKey(mod), { ...rec, fails: 0, blockedUntil: null });
}
/** What the manager sees of the codes: whether there is one and whether it is blocked, never the code. */
export function pinStates(store, mod, cid) {
  return new Map(store.list(pinKey(mod), cid).map((r) => [r.id, { hasPin: true, blockedUntil: blocked(r) ? r.blockedUntil : null }]));
}

/** The names shown on a shared screen for this kind of signature. */
export function signersFor(store, mod, cid, purpose) {
  const pins = pinStates(store, mod, cid);
  return store.list(staffKey(mod), cid, (s) => onDuty(s) && SIGNERS[purpose].includes(s.role) && pins.has(s.id))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
    .map((s) => ({ id: s.id, name: s.name, role: s.role, blockedUntil: pins.get(s.id).blockedUntil }));
}

/**
 * Checks a signature { staffId, pin } and returns the person. Five wrong codes in a row block this
 * person's code for five minutes, on every screen; the others keep working.
 */
export function checkSign(ctx, mod, sign, purpose) {
  const { store, company } = ctx;
  if (!sign?.staffId || !sign?.pin) throw new HttpError(403, 'sign_required', purpose === 'manager' ? 'Code du gérant demandé / Manager code required' : 'Nom et code demandés / Name and code required');
  const staff = store.find(staffKey(mod), company.id, String(sign.staffId));
  const rec = staff && store.find(pinKey(mod), company.id, staff.id);
  if (!staff || !rec || !onDuty(staff) || !SIGNERS[purpose].includes(staff.role)) {
    throw new HttpError(403, 'pin_refused', 'Cette personne ne peut pas valider ici / This person cannot sign here');
  }
  if (blocked(rec)) throw new HttpError(403, 'pin_blocked', `Code de ${staff.name} bloqué quelques minutes. Le gérant peut le débloquer. / ${staff.name}’s code is blocked for a few minutes. The manager can unblock it.`, { blockedUntil: rec.blockedUntil });
  if (!/^\d{4}$/.test(String(sign.pin)) || !verifyPassword(String(sign.pin), rec.hash)) {
    // An earlier block that is over starts a new count.
    const fails = (rec.blockedUntil ? 0 : rec.fails || 0) + 1;
    const block = fails >= PIN_TRIES;
    store.save(pinKey(mod), { ...rec, fails, blockedUntil: block ? new Date(Date.now() + PIN_BLOCK_MS).toISOString() : null });
    store.audit({ companyId: company.id, userId: staff.id, userName: staff.name, action: block ? 'pin.blocked' : 'pin.failed', detail: ctx.user?.name || '', module: mod });
    if (block) throw new HttpError(403, 'pin_blocked', `Code de ${staff.name} bloqué 5 minutes après ${PIN_TRIES} erreurs. / ${staff.name}’s code is blocked for 5 minutes after ${PIN_TRIES} errors.`);
    const left = PIN_TRIES - fails;
    throw new HttpError(403, 'pin_wrong', `Code faux. Encore ${left} essai${left > 1 ? 's' : ''}. / Wrong code. ${left} ${left > 1 ? 'tries' : 'try'} left.`, { left });
  }
  if (rec.fails || rec.blockedUntil) store.save(pinKey(mod), { ...rec, fails: 0, blockedUntil: null });
  return { id: staff.id, name: staff.name, role: staff.role };
}

/**
 * On a shared screen, asks for the signature carried by the request and keeps the person as ctx.staff
 * (what they do is recorded under their name). With an account, the account itself is the signature.
 *
 * `late`: the request was kept on the screen during a network cut. The dishes are cooked or the money
 * taken already, so a wrong code does not lose it: it is recorded under the name chosen, marked
 * unverified, and ctx.unsigned tells the caller to warn the manager.
 */
export function requireSign(ctx, mod, purpose, { late = false } = {}) {
  if (!ctx.screen) return null;
  const sign = ctx.body?.sign;
  try {
    ctx.staff = checkSign(ctx, mod, sign, purpose);
  } catch (err) {
    const staff = late && ['pin_wrong', 'pin_blocked', 'pin_refused'].includes(err.code)
      ? ctx.store.find(staffKey(mod), ctx.company.id, String(sign?.staffId || '')) : null;
    if (!staff) throw err;
    ctx.staff = { id: staff.id, name: staff.name, role: staff.role, unverified: true };
    ctx.unsigned = true;
  }
  return ctx.staff;
}
/** Who did it, as written on the order: the person who signed, else the account. */
export const authorOf = (ctx) => {
  const who = ctx.staff || ctx.user;
  return who ? { byId: who.id, by: who.name, ...(who.unverified ? { unverified: true } : {}) } : {};
};

/* ---------- Screens ---------- */
/** The account a screen works under: no person, only the rights of its mode. */
export const screenUser = (s) => ({ id: s.id, name: s.name, email: '', role: `screen_${s.mode}`, companyId: s.companyId, active: true, screen: true });

const ONLINE_MS = 3 * 60e3;
export const screenView = (s) => ({
  id: s.id, name: s.name, mode: s.mode, createdAt: s.createdAt, pairedAt: s.pairedAt || null, lastSeenAt: s.lastSeenAt || null,
  online: !!s.pairedAt && !!s.lastSeenAt && Date.now() - Date.parse(s.lastSeenAt) < ONLINE_MS,
});

/**
 * This device becomes a screen of the venue, for good: a session of its own that never expires.
 * The caller (src/app.js) has checked the manager's account and code.
 */
export function installScreen(store, companyId, name, mode) {
  const now = new Date().toISOString();
  const screen = store.insert(SCREENS, { id: newId(), companyId, name, mode, pairedAt: now, lastSeenAt: now });
  const token = newToken();
  store.createSession({ id: sha256(token), userId: screen.id, companyId, screenId: screen.id, createdAt: now, expiresAt: new Date(Date.now() + SESSION_MS).toISOString() });
  return { token, screen };
}

export function removeScreen(store, screen) {
  store.deleteUserSessions(screen.id);
  store.remove(SCREENS, screen.companyId, screen.id);
}

/** Does the venue have a bar screen in use? Then the drinks are followed there. */
export const hasBarScreen = (store, cid) => store.list(SCREENS, cid, (s) => s.mode === 'bar' && s.pairedAt).length > 0;
