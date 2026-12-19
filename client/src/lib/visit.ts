// On site or from home: the printed QR gives the phone a pass, kept a few hours (src/visit.js).
// Same storage keys as the current page.
import { readJson, removeKey, writeJson } from './core';

interface Visit { table: string; pass: string; until: string; link?: string }
const visitKey = (cid: string) => `sika-visit:${cid}`;
const SCAN = 'sika-scan';
let scanned: string | null = null;
export function setScan(v: string | null) {
  scanned = v;
  try { if (v) sessionStorage.setItem(SCAN, v); else sessionStorage.removeItem(SCAN); } catch { /* private mode */ }
}
export function hasScan(path: string) {
  try { return (scanned || sessionStorage.getItem(SCAN)) === path; } catch { return scanned === path; }
}
export const tableScanned = (path: string) => setScan(path.split('/').slice(0, 3).join('/'));

const memory: Record<string, Visit> = {}; // when the browser keeps nothing
export function saveVisit(cid: string, v: Visit) { memory[cid] = v; writeJson(visitKey(cid), v); }
export const visitOf = (cid: string): Visit | null => memory[cid] || readJson<Visit | null>(visitKey(cid), null);
// A random number for this phone's browser (nothing personal): one phone counts at one table only.
const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join('');
export const PAGE_ID = randomId();
let phone = '';
export function phoneId() {
  if (!phone) { phone = readJson<string>('sika-phone', '') || randomId(); writeJson('sika-phone', phone); }
  return phone;
}
/**
 * The address carries a token good for a few minutes: the camera's own viewer hands only the address
 * over to Safari or Chrome, where the guest is then still at the table. Without it, a plain link.
 */
export function writeLink(link = '') {
  const [path, q = ''] = location.hash.split('?');
  const params = new URLSearchParams(q);
  if (link) params.set('s', link); else params.delete('s');
  const query = params.toString();
  const next = `${path}${query ? `?${query}` : ''}`;
  if (next !== location.hash) history.replaceState(history.state, '', next);
}
export function visitPass(cid: string, tableId: string) {
  const v = memory[cid] || readJson<Visit | null>(visitKey(cid), null);
  return v?.table === tableId && Date.parse(v.until) > Date.now() ? v.pass : null;
}
export function forgetVisit(cid: string) { delete memory[cid]; removeKey(visitKey(cid)); }
