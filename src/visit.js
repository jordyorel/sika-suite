// On site, or from home? Scanning a table's printed QR (/t/…) gives the phone a pass, signed here
// and valid for a few hours. The address shown afterwards (/#/table/…) does not carry it: copied, sent
// to a friend or opened again the next day, it is no longer "at the table".
import crypto from 'node:crypto';
import { newToken } from './security.js';

export const VISIT_MS = 6 * 3600e3; // a long evening
const COLL = 'visit_keys';
const PLATFORM = 'platform';
const secrets = new WeakMap();

function secretOf(store) {
  let s = secrets.get(store);
  if (!s) {
    const rec = store.find(COLL, PLATFORM, 'visit') || store.save(COLL, { id: 'visit', companyId: PLATFORM, secret: newToken() });
    s = rec.secret;
    secrets.set(store, s);
  }
  return s;
}
const sign = (store, cid, tableKey, until) => crypto.createHmac('sha256', secretOf(store)).update(`${cid}|${tableKey}|${until}`).digest('base64url');

export function issueVisit(store, cid, tableKey, now = Date.now()) {
  const until = now + VISIT_MS;
  return { pass: `${until}.${sign(store, cid, tableKey, until)}`, until: new Date(until).toISOString() };
}

export function visitValid(store, cid, tableKey, pass, now = Date.now()) {
  const m = /^(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(String(pass || ''));
  if (!m || Number(m[1]) < now) return false;
  return crypto.timingSafeEqual(Buffer.from(m[2]), Buffer.from(sign(store, cid, tableKey, Number(m[1]))));
}
