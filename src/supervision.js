// Remote supervision ("Supervision à distance"): what the owner or the manager looks at from afar, on a
// phone or a computer. The day's takings, what needs attention, every table, the team, the last moves;
// and the alerts they choose to receive on their phone.
import { storageKey } from './collections.js';
import { onlineOf, openState } from './online.js';
import { notify, wantsAlert, ALERT_CHOICES } from './push.js';
import { atCounter, counterLabel, nightOf } from './venue.js';

/** An order nobody has started after this long is late. */
export const LATE_MS = 15 * 60e3;
/** An order sent by a guest from their table has no waiter watching it: late much sooner. The manager chooses. */
export const GUEST_LATE_DEFAULT = 3;
export const guestLateOf = (c) => Math.min(15, Math.max(1, Math.round(Number(c?.guestLate)) || GUEST_LATE_DEFAULT));
const DAY_MS = 864e5;
const SEEN_MS = 12 * 3600e3; // the team "right now": who did something in the last half day
const MOVES_MS = 24 * 3600e3;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const byName = (a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true });
const alive = (o) => o.items.filter((i) => i.status !== 'cancelled');
const sumOf = (items) => round2(items.reduce((t, i) => t + i.qty * i.unitPrice, 0));
const placeOf = (o) => ({ type: o.type || 'dine_in', table: o.tableName || '', from: o.fromTable || '', name: o.delivery?.name || (atCounter(o) ? String(o.counter?.name || o.counter?.no || '') : o.customerName) || '' });

/** Sent from the table with the QR code (paid at the till: a payment to check first starts later). */
const fromGuest = (o, i) => i.source === 'qr' || (i.source === 'online' && !!o.fromTable && !(o.batches || []).some((b) => b.momo));
// (an order for later is not waiting before the time to begin it)
const waited = (o, awaitingPayment, now, limit) => (awaitingPayment(o) ? null
  : o.items.filter((i) => i.status === 'new' && i.createdAt).map((i) => ({ i, at: o.scheduled?.start > i.createdAt ? o.scheduled.start : i.createdAt }))
    .filter(({ i, at }) => now - Date.parse(at) >= limit(i)).map(({ at }) => at).sort()[0] || null);
/** When the oldest dish nobody has started was ordered, if that is too long ago. */
export function lateSince(order, company, awaitingPayment, now = Date.now()) {
  return waited(order, awaitingPayment, now, (i) => (fromGuest(order, i) ? guestLateOf(company) * 60e3 : LATE_MS));
}
/** The same, for what the guests sent from their table only. */
export function guestLateSince(order, company, awaitingPayment, now = Date.now()) {
  return waited(order, awaitingPayment, now, (i) => (fromGuest(order, i) ? guestLateOf(company) * 60e3 : Infinity));
}

/** Takings of the day, as on the dashboard, and those of the same day last week up to the same time. */
function takings(orders, now) {
  const paid = orders.filter((o) => o.status === 'paid' && o.closedAt);
  const upTo = (at) => paid.filter((o) => nightOf(o.closedAt) === nightOf(at) && o.closedAt <= at);
  const last = upTo(new Date(now - 7 * DAY_MS).toISOString());
  const day = nightOf(new Date(now).toISOString());
  const total = (list) => round2(list.reduce((t, o) => t + o.total, 0));
  const mine = paid.filter((o) => nightOf(o.closedAt) === day);
  // Hour by hour, in the order of the service: it starts at 6 a.m. and ends after midnight.
  const byHour = new Map();
  for (const o of mine) { const h = new Date(o.closedAt).getHours(); byHour.set(h, round2((byHour.get(h) || 0) + o.total)); }
  const hours = Array.from({ length: 24 }, (_, i) => (i + 6) % 24).map((hour) => ({ hour, total: byHour.get(hour) || 0 }));
  return { today: total(mine), count: mine.length, hours, lastWeek: last.length ? total(last) : null };
}

/**
 * The activity log says who did what; the guests' own orders come from the orders themselves.
 * Only what counts from afar is kept: money, orders, cancellations, codes. Not the sign-ins nor each dish.
 */
const KEPT = {
  'order.created': 'order', 'order.items_added': 'added', 'invoice.issued': 'paid', 'order.partial_payment': 'partial',
  'order.mobile_money_confirmed': 'momo', 'order.cancelled': 'cancelled', 'order.item_cancelled': 'itemCancelled',
  'order.refunded': 'refunded', 'order.discount': 'discount', 'order.offered': 'offered', 'order.discount_removed': 'discountRemoved', 'order.handed_over': 'handedOver', 'pin.blocked': 'pinBlocked', 'pin.unverified': 'unverified',
};
function movesOf(audit, orders, now) {
  const recent = (at) => now - Date.parse(at) < MOVES_MS;
  const byNumber = new Map(orders.map((o) => [o.number, o]));
  const near = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) < 5000;
  const out = [];
  for (const a of audit) {
    const type = KEPT[a.action];
    if (!type || !recent(a.at)) continue;
    const [number, more = ''] = String(a.detail || '').split(' · ');
    const o = byNumber.get(number);
    if (!o && type !== 'pinBlocked') continue;
    let amount = null;
    // Signed by a manager: the log itself keeps the item and the amount.
    if (a.keep) amount = type === 'handedOver' ? null : a.amount;
    else if (type === 'order' || type === 'added') amount = sumOf(o.items.filter((i) => i.createdAt && near(i.createdAt, a.at)));
    else if (type === 'paid') amount = o.total;
    else if (type === 'partial' || type === 'momo') amount = (o.paid || []).filter((p) => p.at && near(p.at, a.at)).reduce((t, p) => t + p.amount, 0);
    else if (type === 'cancelled') amount = sumOf(o.items);
    else if (type === 'itemCancelled') amount = sumOf(o.items.filter((i) => i.name === more && i.status === 'cancelled').slice(-1));
    else if (type === 'refunded') amount = o.refund?.amount;
    out.push({ id: a.id, at: a.at, by: a.userName || '', item: a.keep ? (a.to ? `${a.from || '—'} → ${a.to}` : a.item || '') : type === 'itemCancelled' ? more : '', amount: amount || null, kind: type, ...(o ? placeOf(o) : {}) });
  }
  for (const o of orders) {
    for (const b of o.batches || []) {
      if (!b.createdAt || !recent(b.createdAt)) continue;
      out.push({ id: b.id, at: b.createdAt, by: '', item: '', amount: sumOf(o.items.filter((i) => i.batchId === b.id)) || null, kind: 'guest', ...placeOf(o) });
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 40);
}

/** The helpers `h` are those of the module (src/modules/hospitality.js): what is open, who is seated… */
export function liveOf(store, company, id, h, now = Date.now()) {
  const cid = company.id;
  const S = (c) => storageKey(id, c);
  const active = h.activeOrdersOf(store, cid);
  const orders = store.list(S('orders'), cid);
  const guests = h.guestTables(store, cid);
  const due = (o) => round2(Math.max(0, o.total - (o.paidAmount || 0)));
  const orderView = (o) => ({
    id: o.id, number: o.number, openedAt: o.openedAt || o.createdAt, by: o.staffName || '', open: o.status === 'open',
    items: alive(o).map((i) => ({ name: i.name, qty: i.qty, total: round2(i.qty * i.unitPrice), status: i.status })),
    ...(o.discountTotal ? { discount: o.discountTotal } : {}), total: o.total, paid: round2(o.paidAmount || 0), due: o.status === 'open' ? due(o) : 0,
  });

  const tables = store.list(S('tables'), cid).sort(byName).map((tb) => {
    const mine = active.filter((o) => o.tableId === tb.id);
    const open = mine.find((o) => o.status === 'open') || null;
    const since = mine.map((o) => lateSince(o, company, h.awaitingPayment, now)).filter(Boolean).sort()[0] || null;
    const state = since ? 'late' : open ? (h.allServed(open) ? 'pay' : 'busy') : mine.length ? 'paid' : guests.has(tb.id) ? 'guest' : 'free';
    return { id: tb.id, name: tb.name, vip: !!tb.vip, state, since, waiting: since ? mine.flatMap((o) => o.items).filter((i) => i.status === 'new').reduce((n, i) => n + i.qty, 0) : 0,
      due: open ? due(open) : 0, orders: mine.map(orderView) };
  });
  // The open tabs of the counter, the oldest first.
  const tabs = active.filter((o) => o.status === 'open' && atCounter(o)).sort((a, b) => a.openedAt.localeCompare(b.openedAt))
    .map((o) => ({ ...placeOf(o), due: due(o), order: orderView(o) }));
  // Counter, takeaway and delivery orders nobody has started.
  const away = active.filter((o) => !o.tableId).map((o) => ({ o, since: lateSince(o, company, h.awaitingPayment, now) })).filter((x) => x.since)
    .sort((a, b) => a.since.localeCompare(b.since)).map(({ o, since }) => ({ ...placeOf(o), since, order: orderView(o) }));
  const momo = active.flatMap((o) => (o.batches || []).filter((b) => b.momo?.status === 'pending')
    .map((b) => ({ id: b.id, ...placeOf(o), amount: b.momo.amount, reference: b.momo.reference || '' })));

  const audit = store.recentAudit(cid, 500);
  const lastBy = new Map();
  for (const a of audit) if (a.userId && !lastBy.has(a.userId)) lastBy.set(a.userId, a.at);
  const people = [
    ...store.list(S('staff'), cid, (s) => s.active !== false).map((s) => ({ id: s.id, name: s.name, role: s.role, seenAt: lastBy.get(s.id) || null })),
    ...store.listUsers(cid).filter((u) => u.active !== false).map((u) => ({ id: u.id, name: u.name, role: u.role, seenAt: u.lastSeenAt || null })),
  ];
  return {
    takings: { ...takings(orders, now), onTables: round2(tables.reduce((t, x) => t + x.due, 0)), onCounter: round2(tabs.reduce((t, x) => t + x.due, 0)) },
    tables, tabs, away, momo,
    lowStock: store.list(S('stock'), cid, h.isLow).sort(byName).map((s) => ({ id: s.id, name: s.name, qty: s.qty, minQty: s.minQty || 0, unit: s.unit || '' })),
    team: people.filter((p) => p.seenAt && now - Date.parse(p.seenAt) < SEEN_MS).sort((a, b) => b.seenAt.localeCompare(a.seenAt)),
    moves: movesOf(audit, orders, now),
  };
}

/* ---------- Alerts chosen by each manager ---------- */
export const alertChoices = (user) => Object.fromEntries(Object.keys(ALERT_CHOICES).map((k) => [k, wantsAlert(user, k)]));
/** Keeps the known choices of the body; the others stay as they were. */
export function saveAlertChoices(store, user, body) {
  const next = { ...alertChoices(user) };
  for (const k of Object.keys(ALERT_CHOICES)) if (typeof body?.[k] === 'boolean') next[k] = body[k];
  store.saveUser({ ...store.getUser(user.id), alerts: next });
  return next;
}

const URL = '/#/admin/supervision';
const francs = (company, n) => `${Math.round(n).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ')} ${['XAF', 'XOF'].includes(company.currency) ? 'FCFA' : (company.currency || '')}`.trim();
const where = (o) => o.tableName || (atCounter(o) ? `${counterLabel(o)} / ${counterLabel(o, 'en')}` : o.type === 'delivery' ? 'Livraison / Delivery' : `À emporter${o.fromTable ? ` (${o.fromTable})` : ''} / Takeaway${o.fromTable ? ` (${o.fromTable})` : ''}`);
const part = (text, i) => { const p = text.split(' / '); return p[i] ?? p[0]; };

/**
 * Looks at every venue twice a minute (server.js): the orders that have just become late, and the
 * day's report when the venue closes. Nothing is read for a venue where no phone listens. Without the
 * supervision in its offer, a venue is still told about its guests' QR orders.
 */
export function createWatch({ store, modulesOf, allowed, subscribed }) {
  const told = new Map(); // order already announced -> when
  const wasOpen = new Map();
  return function tick(now = Date.now()) {
    for (const [k, at] of told) if (now - at > DAY_MS) told.delete(k);
    for (const company of store.listCompanies()) {
      if (company.demo || !subscribed(company.id)) continue;
      const full = allowed(company);
      const mod = modulesOf(company)[0];
      if (!mod) continue;
      const S = (c) => storageKey(mod.id, c);
      for (const o of mod.waitingOrders(store, company.id)) {
        const since = (full ? lateSince : guestLateSince)(o, company, mod.awaitingPayment, now);
        const key = `${o.id}:${since}`;
        // Late for more than 5 minutes when first seen: the server has just restarted, it was announced before.
        if (!since || told.has(key) || now - Date.parse(since) > LATE_MS + 5 * 60e3) continue;
        told.set(key, now);
        const min = Math.floor((now - Date.parse(since)) / 60e3);
        const n = o.items.filter((i) => i.status === 'new').reduce((t, i) => t + i.qty, 0);
        notify(store, { companyId: company.id, module: mod.id, type: 'late', url: full ? URL : `/#/app/${mod.id}/plan`, tag: `late-${o.id}`,
          title: { fr: `${part(where(o), 0)} attend depuis ${min} min`, en: `${part(where(o), 1)} has waited ${min} min` },
          body: { fr: `${n} article${n > 1 ? 's' : ''} pas encore commencé${n > 1 ? 's' : ''}`, en: `${n} item${n > 1 ? 's' : ''} not started yet` } });
      }
      if (!full) continue;
      const open = openState(onlineOf(company), new Date(now)).open;
      if (wasOpen.get(company.id) && !open) {
        const from = new Date(now - 16 * 3600e3).toISOString(); // one service, also past midnight
        const paid = store.list(S('orders'), company.id, (o) => o.status === 'paid' && o.closedAt >= from);
        const total = paid.reduce((t, o) => t + o.total, 0);
        notify(store, { companyId: company.id, module: mod.id, type: 'report', url: URL, tag: 'report',
          title: { fr: `Bilan du jour · ${company.name}`, en: `Today’s report · ${company.name}` },
          body: { fr: `${francs(company, total)} encaissés, ${paid.length} facture${paid.length > 1 ? 's' : ''}`, en: `${francs(company, total)} collected, ${paid.length} invoice${paid.length > 1 ? 's' : ''}` } });
      }
      wasOpen.set(company.id, open);
    }
  };
}
