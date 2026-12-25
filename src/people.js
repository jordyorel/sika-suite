// What each person sold and collected (end of service, reports). The two are kept apart: the waiter
// takes the order, the till receives the money.
//
// Sold: orders paid in the period, each item under the name of whoever added it; an item ordered by
// a guest (QR) goes to the server of the table. The sums add up to the revenue of the same period.
import { lineNet } from './discounts.js';
import { nightOf } from './venue.js';

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const CANCELLED = ['order.cancelled', 'order.item_cancelled', 'order.refunded'];

/** One line per person, created on demand; the current name of the team wins over the one written then. */
function lines(staff, empty) {
  const names = new Map(staff.map((s) => [s.id, s.name]));
  const ids = new Map(staff.map((s) => [s.name, s.id]));
  const out = new Map();
  return {
    all: () => [...out.values()],
    of(id, name) {
      const key = id || ids.get(name) || name || '';
      if (!out.has(key)) out.set(key, { id: key, name: names.get(key) || name || '', ...empty() });
      return out.get(key);
    },
  };
}

/**
 * @param orders  paid orders of the period
 * @param journal what the managers signed in the period (Store.keptAudit)
 * @returns { people: [{ id, name, orders, sold, cancelled, cancelledAmount, discounts, offered }], fees }
 *          an empty name: online orders and guests at a table without a server. `fees`: delivery fees.
 */
export function salesByPerson(orders, journal, staff) {
  const people = lines(staff, () => ({ orders: 0, sold: 0, cancelled: 0, cancelledAmount: 0, discounts: 0, offered: 0 }));
  let fees = 0;
  for (const o of orders) {
    const fee = o.delivery?.fee || 0;
    fees = round2(fees + fee);
    const net = new Map();
    for (const i of o.items) {
      if (i.status === 'cancelled') continue;
      const p = i.byId ? people.of(i.byId, i.by) : people.of(o.staffId, o.staffName);
      net.set(p, (net.get(p) || 0) + lineNet(i));
      if (i.discount?.kind === 'offer') p.offered = round2(p.offered + (i.off || 0));
      else p.discounts = round2(p.discounts + (i.off || 0));
    }
    // The discount on the whole order and the tax are shared out like the items; the last one takes
    // the rounding, so that the lines add up to what the guest paid.
    const total = round2(o.total - fee);
    const all = [...net.values()].reduce((s, n) => s + n, 0);
    let left = total;
    [...net].forEach(([p, n], k) => {
      const part = k === net.size - 1 ? left : round2(all ? (total * n) / all : 0);
      left = round2(left - part);
      p.orders += 1;
      p.sold = round2(p.sold + part);
    });
    if (o.discount?.amount) {
      const p = people.of(o.staffId, o.staffName);
      p.discounts = round2(p.discounts + o.discount.amount);
    }
  }
  for (const a of journal) {
    if (!CANCELLED.includes(a.action)) continue;
    const p = people.of(a.serverId, a.server);
    p.cancelled += 1;
    p.cancelledAmount = round2(p.cancelledAmount + (a.amount || 0));
  }
  return { people: people.all().sort((a, b) => !a.name - !b.name || b.sold - a.sold || a.name.localeCompare(b.name, 'fr')), fees };
}

/**
 * The till, person by person, for one day: what each one received, by payment method, and the cash
 * they should have in hand (cash given back included). `counts`: what the manager counted.
 * The gap is the one of the moment of the count: cash taken since then is not missing, it is `since`,
 * still to be counted.
 * The deposits of rented vehicles are in the drawer without being sales: `deposits`, their cash that day.
 */
export function tillByPerson(orders, date, counts, staff) {
  const people = lines(staff, () => ({ total: 0, payments: 0, byMethod: {} }));
  for (const o of orders) {
    for (const p of o.paid || []) {
      if (!p.at || nightOf(p.at) !== date) continue;
      const who = people.of(p.byId, p.by);
      who.total = round2(who.total + p.amount);
      who.payments += 1;
      who.byMethod[p.method] = round2((who.byMethod[p.method] || 0) + p.amount);
    }
    for (const p of o.deposit?.moves || []) {
      if (p.method !== 'cash' || nightOf(p.at) !== date) continue;
      const who = people.of(p.byId, p.by);
      who.deposits = round2((who.deposits || 0) + p.amount);
    }
  }
  for (const c of counts) people.of(c.personId, c.name); // counted, then the payment was moved or the day changed
  const done = new Map(counts.map((c) => [c.personId, c]));
  return people.all().map((p) => {
    const expected = round2((p.byMethod.cash || 0) + (p.deposits || 0));
    const c = done.get(p.id);
    return { ...p, expected, count: c ? { counted: c.counted, expected: c.expected, gap: round2(c.counted - c.expected), since: round2(expected - c.expected), by: c.by, at: c.at } : null };
  }).sort((a, b) => !a.name - !b.name || b.total - a.total);
}

/** Deposits of rented vehicles: received and given back that day, by payment method, and what is held now. */
export function depositsOn(orders, date) {
  const out = { received: {}, returned: {}, held: 0 };
  for (const { deposit } of orders) {
    if (deposit.status === 'held') out.held = round2(out.held + deposit.amount);
    for (const p of deposit.moves) {
      if (nightOf(p.at) !== date) continue;
      const side = p.amount < 0 ? out.returned : out.received;
      side[p.method] = round2((side[p.method] || 0) + Math.abs(p.amount));
    }
  }
  return out;
}
