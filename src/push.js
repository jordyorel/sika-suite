// Web Push (level 2 alerts): real notifications on the staff's phones, even when the app is closed
// or the phone is locked. Standard Web Push, no dependency:
//  - VAPID (RFC 8292): the server signs each request with its own P-256 key, kept in the database
//    (or given by VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY);
//  - payload encryption aes128gcm (RFC 8291 + RFC 8188) with the phone's keys.
// Each phone (browser) that accepts notifications is one subscription, filed under the venue and the
// signed-in user. Who gets what follows the role, as for the in-app alerts (public/js/alerts.js).
import crypto from 'node:crypto';
import { permsFor, can } from './roles.js';

const PLATFORM = 'platform';
const KEYS = 'push_keys';
const SUBS = 'push_subs';

// Push services of the browsers. Only these may be called: a subscription is an address the server
// posts to, so anything else (an internal address…) is refused.
const PUSH_HOST = /^(fcm\.googleapis\.com|android\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/i;

// Events per role (the owner/manager follow the money and the venue, the staff their own job).
const ROLE_EVENTS = {
  owner: ['qr', 'momo', 'toCollect', 'lowStock', 'review', 'unsigned', 'cancelled', 'late', 'report'],
  admin: ['qr', 'momo', 'toCollect', 'lowStock', 'review', 'unsigned', 'cancelled', 'late', 'report'],
  manager: ['qr', 'momo', 'toCollect', 'lowStock', 'review', 'unsigned', 'cancelled', 'late', 'report'],
  cashier: ['qr', 'momo', 'toCollect'],
  waiter: ['ready', 'qr'],
  kitchen: ['toCook'],
  barman: ['toCook', 'ready', 'qr', 'momo', 'toCollect'],
  driver: ['run'],
};
// …and only for a module the user works in.
const AREA = {
  toCook: ['kitchen', 'bar'], ready: ['serve', 'pos', 'cash'], qr: ['read', 'pos', 'serve', 'cash', 'desk'],
  momo: ['cash'], toCollect: ['cash'], lowStock: ['read'], unsigned: ['read'], review: ['read'], run: ['deliver'],
  cancelled: ['read'], late: ['read'], report: ['read'],
};
// What each manager may turn on or off for themselves (the bell of the supervision), and whether it is on at first.
export const ALERT_CHOICES = { cancelled: true, late: true, lowStock: true, report: false };
export const wantsAlert = (user, type) => user.alerts?.[type] ?? ALERT_CHOICES[type] ?? true;

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const unb64u = (s) => Buffer.from(String(s), 'base64url');

/** The server's VAPID key pair: from the environment, else created once and kept in the database. */
export function vapidKeys(store) {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    const pub = unb64u(process.env.VAPID_PUBLIC_KEY);
    return { publicKey: process.env.VAPID_PUBLIC_KEY, jwk: { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)), d: process.env.VAPID_PRIVATE_KEY } };
  }
  let rec = store.find(KEYS, PLATFORM, 'vapid');
  if (!rec) {
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = privateKey.export({ format: 'jwk' });
    const publicKey = b64u(Buffer.concat([Buffer.from([4]), unb64u(jwk.x), unb64u(jwk.y)]));
    rec = store.save(KEYS, { id: 'vapid', companyId: PLATFORM, publicKey, jwk });
  }
  return { publicKey: rec.publicKey, jwk: rec.jwk };
}

export function validEndpoint(endpoint) {
  try {
    const u = new URL(String(endpoint));
    return u.protocol === 'https:' && PUSH_HOST.test(u.hostname) && !u.port && String(endpoint).length <= 1000;
  } catch { return false; }
}

/** The browser's subscription, checked: { endpoint, keys, lang }, or null. */
export function validSubscription(body) {
  const endpoint = String(body?.endpoint || '');
  const p256dh = String(body?.keys?.p256dh || '');
  const auth = String(body?.keys?.auth || '');
  if (!validEndpoint(endpoint) || unb64u(p256dh).length !== 65 || unb64u(auth).length !== 16) return null;
  return { endpoint, keys: { p256dh, auth }, lang: body?.lang === 'en' ? 'en' : 'fr' };
}

/** Saves this phone's subscription for the signed-in user (one record per phone). */
export function subscribe(store, user, body) {
  const sub = validSubscription(body);
  if (!sub) return null;
  const { endpoint } = sub;
  const id = crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 40);
  // A phone signed in with another account now belongs to the latest one.
  const old = store._get('record', SUBS, id);
  if (old && old.companyId !== user.companyId) store.remove(SUBS, old.companyId, id);
  return store.save(SUBS, {
    id, companyId: user.companyId, userId: user.id, ...sub, createdAt: old?.createdAt || new Date().toISOString(),
  });
}

export function unsubscribe(store, user, endpoint) {
  const id = crypto.createHash('sha256').update(String(endpoint || '')).digest('hex').slice(0, 40);
  const rec = store.find(SUBS, user.companyId, id);
  if (rec && rec.userId === user.id) store.remove(SUBS, user.companyId, id);
}

/** Does any phone of this venue receive notifications? */
export const anySubscriber = (store, companyId) => store.list(SUBS, companyId).length > 0;
/** The accounts with at least one phone that receives notifications, whatever their venue. */
export const subscribers = (store) => [...new Set(store.list(SUBS, undefined).map((s) => s.userId))].map((id) => store.getUser(id)).filter((u) => u && u.active !== false);
export const subscriptionsOf = (store, user) => store.list(SUBS, user.companyId, (s) => s.userId === user.id);

// Notifications on their way: a serverless host (Netlify) waits for them before freezing the function.
const inFlight = new Set();
export const pushesInFlight = () => Promise.allSettled([...inFlight]);

/**
 * Sends an event to every phone concerned. Never throws and never waits: the request that caused
 * the event answers at once, the notifications leave right after.
 * event: { companyId, module, type, title:{fr,en}, body:{fr,en}, url, tag, except (user id), userId (only this user),
 *   ttl (seconds a phone that is off may still receive it: an hour, longer for a booking) }
 */
export function notify(store, event) {
  try {
    const company = store.getCompany(event.companyId);
    if (!company || company.demo) return;
    const subs = store.list(SUBS, event.companyId);
    if (!subs.length) return;
    const users = new Map();
    const targets = subs.filter((s) => {
      if (s.userId === event.except) return false;
      if (event.userId) return s.userId === event.userId;
      if (!users.has(s.userId)) users.set(s.userId, store.getUser(s.userId));
      const u = users.get(s.userId);
      if (!u || u.active === false || u.companyId !== event.companyId) return false;
      if (!(ROLE_EVENTS[u.role] || []).includes(event.type) || !wantsAlert(u, event.type)) return false;
      // event.area narrows it (the dishes to the kitchen, the drinks to the bar).
      return can(permsFor(u.role), (event.area || AREA[event.type] || []).map((a) => `${event.module}.${a}`));
    });
    if (!targets.length) return;
    const keys = vapidKeys(store);
    for (const s of targets) {
      const L = s.lang === 'en' ? 'en' : 'fr';
      const payload = JSON.stringify({
        title: event.title[L] || event.title.fr, body: event.body?.[L] ?? event.body?.fr ?? '',
        url: event.url || '/#/app', tag: event.tag || event.type, urgent: event.type !== 'lowStock' && event.type !== 'review',
      });
      const sending = deliver(s, payload, keys, event.ttl).then((status) => {
        // Gone (uninstalled, permission withdrawn): forget this phone.
        if (status === 404 || status === 410) store.remove(SUBS, s.companyId, s.id);
        else if (status >= 400) console.error(`[sika-suite] push refused: ${status} (${new URL(s.endpoint).hostname})`);
      }).catch(() => {}).finally(() => inFlight.delete(sending));
      inFlight.add(sending);
    }
  } catch (err) {
    console.error('[sika-suite] push:', err.message);
  }
}

/** Posts one encrypted notification to the phone's push service. Resolves with the HTTP status. */
export async function deliver(sub, payload, keys = null, ttl = 3600) {
  if (!validEndpoint(sub.endpoint)) return 400;
  const body = encrypt(Buffer.from(payload), unb64u(sub.keys.p256dh), unb64u(sub.keys.auth));
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: vapidHeader(sub.endpoint, keys),
      'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
      TTL: String(ttl), Urgency: 'high',
    },
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  return res.status;
}

/** VAPID authorization: a JWT signed with the server key, for the push service's origin. */
export function vapidHeader(endpoint, keys) {
  const aud = new URL(endpoint).origin;
  const subject = process.env.VAPID_SUBJECT || 'mailto:notifications@sika-suite.app';
  const header = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
  const key = crypto.createPrivateKey({ key: keys.jwk, format: 'jwk' });
  const sig = crypto.sign('sha256', Buffer.from(`${header}.${claims}`), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${keys.publicKey}`;
}

const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

/**
 * RFC 8291 encryption (aes128gcm, one record). `salt` and `ephemeral` are only given by the tests,
 * to check the result against the RFC example.
 */
export function encrypt(plaintext, uaPublic, authSecret, { salt = crypto.randomBytes(16), ephemeral = null } = {}) {
  const ecdh = crypto.createECDH('prime256v1');
  if (ephemeral) ecdh.setPrivateKey(ephemeral); else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(uaPublic);
  const prkKey = hmac(authSecret, secret);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01', 'binary')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01', 'binary')).subarray(0, 12);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, ct]);
}
