// On site or from home: the printed QR gives the phone a pass, kept a few hours (src/visit.js).
// Same storage keys as the current page.
import { readJson, removeKey, writeJson } from './core';

interface Visit { table: string; pass: string; until: string }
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
export function visitPass(cid: string, tableId: string) {
  const v = memory[cid] || readJson<Visit | null>(visitKey(cid), null);
  return v?.table === tableId && Date.parse(v.until) > Date.now() ? v.pass : null;
}
export function forgetVisit(cid: string) { delete memory[cid]; removeKey(visitKey(cid)); }
