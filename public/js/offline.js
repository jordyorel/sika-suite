// Offline mode, app side. The service worker (sw.js) opens the app and the latest data without
// network; this module:
//  - shows a bar at the top while offline (with the time of the data shown);
//  - keeps the orders taken without network on the phone (localStorage) and sends them when the
//    network comes back. Each order carries its own key: sent twice, the server keeps it once.
import { post, state, t, fmtTime } from './core.js';
import { h, toast, openModal } from './ui.js';

const OUTBOX = 'sika_outbox';
let offline = !navigator.onLine;
let savedAt = null;
let flushing = false;

const read = () => { try { return JSON.parse(localStorage.getItem(OUTBOX) || '[]'); } catch { return []; } };
const write = (list) => { localStorage.setItem(OUTBOX, JSON.stringify(list)); render(); };
const mine = (e) => e.userId === state.meta?.user?.id && e.companyId === state.meta?.company?.id;
const newKey = () => [...crypto.getRandomValues(new Uint8Array(18))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Orders of this account still on the phone (for one table, if given). */
export const pendingOrders = (tableId) => read().filter((e) => mine(e) && (tableId === undefined || e.body.tableId === tableId));

/** Keeps an order taken without network; it leaves as soon as the server answers again. */
export function keepOrder(modId, body, place, lines = []) {
  write([...read(), {
    key: newKey(), modId, body: { ...body, takenAt: new Date().toISOString() }, place, lines,
    userId: state.meta?.user?.id, companyId: state.meta?.company?.id, at: new Date().toISOString(),
  }]);
}

/** Sends the kept orders, oldest first. Stops at the first network failure. */
export async function sendKept() {
  if (flushing || !state.token || !navigator.onLine) return;
  const todo = read().filter(mine);
  if (!todo.length) return;
  flushing = true;
  let sent = 0;
  const refused = [];
  try {
    for (const e of todo) {
      try {
        await post(`/api/m/${e.modId}/orders`, { ...e.body, clientKey: e.key });
        sent++;
        write(read().filter((x) => x.key !== e.key));
      } catch (err) {
        if (err.code === 'network') break;
        // Refused by the server (dish no longer available, stock…): told once, then dropped.
        refused.push({ e, err });
        write(read().filter((x) => x.key !== e.key));
      }
    }
  } finally { flushing = false; }
  if (sent) toast(t(`${sent} commande(s) prise(s) hors ligne envoyée(s) en cuisine.`, `${sent} order(s) taken offline sent to the kitchen.`));
  if (refused.length) showRefused(refused);
  if (sent) window.dispatchEvent(new CustomEvent('sika:outbox-sent'));
}

function showRefused(list) {
  openModal({
    title: t('Commandes non acceptées', 'Orders not accepted'),
    body: h('div', { class: 'stack' },
      h('p', {}, t('Ces commandes prises sans réseau ont été refusées par le serveur. Reprenez-les à la main :', 'These orders taken offline were refused by the server. Take them again by hand:')),
      ...list.map(({ e, err }) => h('div', { class: 'notice' }, h('span', {},
        h('b', {}, `${e.place} · ${fmtTime(e.at)} — `), (e.lines || []).map((i) => `${i.qty} × ${i.name}`).join(', '),
        h('br'), h('small', {}, err.message))))),
  });
}

/* ---- the bar at the top ---- */
function render() {
  let bar = document.getElementById('offline-bar');
  const waiting = state.meta ? pendingOrders().length : 0;
  if (!offline && !waiting) { bar?.remove(); document.body.classList.remove('is-offline'); return; }
  if (!bar) { bar = h('div', { id: 'offline-bar', class: 'offline-bar', role: 'status' }); document.body.prepend(bar); }
  document.body.classList.toggle('is-offline', offline);
  bar.classList.toggle('sending', !offline);
  const parts = [];
  if (offline) parts.push(savedAt ? t(`Hors ligne · données de ${fmtTime(savedAt)}`, `Offline · data from ${fmtTime(savedAt)}`) : t('Hors ligne', 'Offline'));
  if (waiting) parts.push(offline
    ? t(`${waiting} commande(s) en attente d'envoi`, `${waiting} order(s) waiting to be sent`)
    : t(`Envoi de ${waiting} commande(s)…`, `Sending ${waiting} order(s)…`));
  bar.textContent = parts.join(' · ');
}

function setOffline(value, at = null) {
  const was = offline;
  offline = value;
  if (value && at) savedAt = at;
  if (!value) savedAt = null;
  render();
  if (was && !value) sendKept();
}

window.addEventListener('sika:network', (e) => setOffline(!e.detail.online, e.detail.savedAt));
window.addEventListener('offline', () => setOffline(true));
window.addEventListener('online', () => { setOffline(false); sendKept(); });
setInterval(() => { if (navigator.onLine) sendKept(); }, 30000);
// While offline, a light check every 8 s notices the network coming back without waiting for a screen to refresh.
setInterval(() => {
  if (!offline || !navigator.onLine) return;
  fetch('/api/health', { cache: 'no-store' }).then((r) => { if (r.ok && !r.headers.get('X-Sika-Offline')) setOffline(false); }).catch(() => {});
}, 8000);

/** Called on every screen: shows the bar and sends what is waiting. */
export function startOffline() { render(); sendKept(); }

/** Sign-out: the saved copy of the data belongs to the account that leaves. */
export function forgetData() {
  navigator.serviceWorker?.controller?.postMessage({ type: 'forget-data' });
  caches?.delete?.('sika-api-v1').catch(() => {});
}
