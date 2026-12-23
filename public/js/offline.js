// Offline mode, app side. The service worker (sw.js) opens the app and the latest data without
// network; this module:
//  - shows a bar at the top while offline (with the time of the data shown);
//  - keeps on the till (localStorage) the orders taken AND the payments taken without network,
//    and sends them when the network comes back, oldest first. Each one carries its own key:
//    sent twice, the server keeps it once (no dish added twice, no payment counted twice).
//    A payment of an order taken offline waits for that order to reach the server first.
import { post, state, t, fmtTime, fmtMoney } from './core.js';
import { h, toast, openModal } from './ui.js';

const OUTBOX = 'sika_outbox';
const SENT_IDS = 'sika_outbox_ids'; // key of an order taken offline -> its id on the server
let offline = !navigator.onLine;
let savedAt = null;
let flushing = false;

const read = () => { try { return JSON.parse(localStorage.getItem(OUTBOX) || '[]'); } catch { return []; } };
const write = (list) => { localStorage.setItem(OUTBOX, JSON.stringify(list)); render(); };
const sentIds = () => { try { return JSON.parse(localStorage.getItem(SENT_IDS) || '{}'); } catch { return {}; } };
const mine = (e) => e.userId === state.meta?.user?.id && e.companyId === state.meta?.company?.id;
const newKey = () => [...crypto.getRandomValues(new Uint8Array(18))].map((b) => b.toString(16).padStart(2, '0')).join('');
const isPay = (e) => e.kind === 'pay';

/** Orders of this account still on the till (for one table, or the takeaways with null). */
export const pendingOrders = (tableId) => read().filter((e) => !isPay(e) && mine(e)
  && (tableId === undefined || (e.body.tableId ?? null) === tableId) && (tableId !== null || e.body.type !== 'delivery'));

/** Payments still on the till for an order (server id, or key of an order taken offline). */
export const pendingPayments = (ref) => read().filter((e) => isPay(e) && mine(e) && (e.orderId === ref || e.orderKey === ref));
export const pendingPaid = (ref) => pendingPayments(ref).reduce((s, e) => s + (e.applied || 0), 0);

/** Keeps an order taken without network; it leaves as soon as the server answers again. Returns its key. */
export function keepOrder(modId, body, place, lines = [], total = 0) {
  const key = newKey();
  write([...read(), {
    key, modId, body: { ...body, takenAt: new Date().toISOString() }, place, lines, total,
    userId: state.meta?.user?.id, companyId: state.meta?.company?.id, at: new Date().toISOString(),
  }]);
  return key;
}

/**
 * Keeps a payment taken without network. `ref` is { orderId } (order known by the server) or
 * { orderKey } (order taken offline too). `applied` is what it settles on the order (change left out).
 */
export function keepPayment(modId, ref, payments, customer, { place, number, applied, sign }) {
  const key = newKey();
  write([...read(), {
    kind: 'pay', key, modId, orderId: ref.orderId || null, orderKey: ref.orderKey || null,
    body: { payments, customer, takenAt: new Date().toISOString(), ...(sign ? { sign } : {}) }, place, number, applied,
    userId: state.meta?.user?.id, companyId: state.meta?.company?.id, at: new Date().toISOString(),
  }]);
  return key;
}

/** Sends what was kept, oldest first. Stops at the first network failure. */
export async function sendKept() {
  if (flushing || !state.token || !navigator.onLine) return;
  const todo = read().filter(mine);
  if (!todo.length) return;
  flushing = true;
  let sent = 0;
  let paid = 0;
  const refused = [];
  const drop = (e) => write(read().filter((x) => x.key !== e.key));
  try {
    for (const e of todo) {
      try {
        if (isPay(e)) {
          const orderId = e.orderId || sentIds()[e.orderKey];
          if (!orderId) {
            // Its order never reached the server (refused): the money has to be given back or the order taken again.
            refused.push({ e, err: new Error(t('La commande de ce paiement a été refusée.', 'The order of this payment was refused.')) });
            drop(e);
            continue;
          }
          await post(`/api/m/${e.modId}/orders/${orderId}/pay`, { ...e.body, clientKey: e.key });
          paid++;
        } else {
          const order = await post(`/api/m/${e.modId}/orders`, { ...e.body, clientKey: e.key });
          localStorage.setItem(SENT_IDS, JSON.stringify({ ...Object.fromEntries(Object.entries(sentIds()).slice(-100)), [e.key]: order.id }));
          sent++;
        }
        drop(e);
      } catch (err) {
        if (err.code === 'network') break;
        // Refused by the server (dish no longer available, order already paid…): told once, then dropped.
        refused.push({ e, err });
        drop(e);
      }
    }
  } finally { flushing = false; }
  if (sent) toast(t(`${sent} commande(s) prise(s) hors ligne envoyée(s) en cuisine.`, `${sent} order(s) taken offline sent to the kitchen.`));
  if (paid) toast(t(`${paid} paiement(s) pris hors ligne enregistré(s), factures émises.`, `${paid} payment(s) taken offline recorded, invoices issued.`));
  if (refused.length) showRefused(refused);
  if (sent || paid) window.dispatchEvent(new CustomEvent('sika:outbox-sent'));
}

function showRefused(list) {
  openModal({
    title: t('Envois non acceptés', 'Not accepted'),
    body: h('div', { class: 'stack' },
      h('p', {}, t('Ces opérations faites sans réseau ont été refusées par le serveur. Reprenez-les à la main :', 'These operations done offline were refused by the server. Redo them by hand:')),
      ...list.map(({ e, err }) => h('div', { class: 'notice' }, h('span', {},
        isPay(e)
          ? [h('b', {}, `${t('Paiement', 'Payment')} · ${e.place || ''} ${e.number || ''} · ${fmtTime(e.at)} — `),
            e.body.payments.map((p) => fmtMoney(p.amount)).join(' + ')]
          : [h('b', {}, `${e.place} · ${fmtTime(e.at)} — `), (e.lines || []).map((i) => `${i.qty} × ${i.name}`).join(', ')],
        h('br'), h('small', {}, err.message))))),
  });
}

/* ---- the bar at the top ---- */
function render() {
  let bar = document.getElementById('offline-bar');
  const kept = state.meta ? read().filter(mine) : [];
  const waiting = kept.filter((e) => !isPay(e)).length;
  const payments = kept.length - waiting;
  if (!offline && !kept.length) { bar?.remove(); document.body.classList.remove('is-offline'); return; }
  if (!bar) { bar = h('div', { id: 'offline-bar', class: 'offline-bar', role: 'status' }); document.body.prepend(bar); }
  document.body.classList.toggle('is-offline', offline);
  bar.classList.toggle('sending', !offline);
  const parts = [];
  if (offline) parts.push(savedAt ? t(`Hors ligne · données de ${fmtTime(savedAt)}`, `Offline · data from ${fmtTime(savedAt)}`) : t('Hors ligne', 'Offline'));
  if (waiting) parts.push(offline
    ? t(`${waiting} commande(s) en attente d'envoi`, `${waiting} order(s) waiting to be sent`)
    : t(`Envoi de ${waiting} commande(s)…`, `Sending ${waiting} order(s)…`));
  if (payments) parts.push(offline
    ? t(`${payments} paiement(s) gardé(s) sur la caisse`, `${payments} payment(s) kept on the till`)
    : t(`Envoi de ${payments} paiement(s)…`, `Sending ${payments} payment(s)…`));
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
