// Discounts, offered dishes and the reasons asked for the actions a manager signs.
// The amounts live on the order: whoever displays or adds up money reads them from here.
import { HttpError } from './http.js';

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
export const lineGross = (i) => round2(i.qty * i.unitPrice);
/** What a line really brings in: its price, less its own discount and its share of the order's. */
export const lineNet = (i) => i.net ?? lineGross(i);

/** Amount taken off `gross`. Whole prices (FCFA) stay whole: 15 % of 2 550 is 383, not 382,5. */
function cutOf(d, gross, unitPrice) {
  if (!d) return 0;
  const raw = d.kind === 'offer' ? d.qty * unitPrice : d.kind === 'percent' ? (gross * d.value) / 100 : d.value;
  return Math.min(gross, Number.isInteger(gross) && d.kind === 'percent' ? Math.round(raw) : round2(raw));
}

/**
 * Works out every discount of the order and returns the amount left before tax. Writes, on each line,
 * `off` (its own discount) and `net` (what it brings in), and on the order `discount.amount` and
 * `discountTotal`. The nets always add up to the subtotal, so sales per dish match the takings.
 */
export function applyDiscounts(order) {
  const live = [];
  for (const i of order.items) {
    delete i.off;
    delete i.net;
    if (i.status !== 'cancelled') live.push(i);
  }
  delete order.discountTotal;
  const gross = round2(live.reduce((s, i) => s + lineGross(i), 0));
  if (!order.discount && !live.some((i) => i.discount)) return gross;
  for (const i of live) {
    const off = cutOf(i.discount, lineGross(i), i.unitPrice);
    if (off) i.off = off;
    i.net = round2(lineGross(i) - off);
  }
  const before = round2(live.reduce((s, i) => s + i.net, 0));
  const cut = cutOf(order.discount, before);
  if (order.discount) order.discount.amount = cut;
  // The order's discount is spread over the lines, the last one paid taking the rounding.
  let left = cut;
  const paying = live.filter((i) => i.net > 0);
  paying.forEach((i, n) => {
    const share = n === paying.length - 1 ? left : Math.min(left, Math.floor((cut * i.net) / before));
    i.net = round2(i.net - share);
    left = round2(left - share);
  });
  order.discountTotal = round2(gross - before + cut);
  return round2(before - cut);
}

/** The discount asked for, checked. `item`: the line it is for, or null for the whole order. */
export function readDiscount(b, item) {
  const kind = String(b?.kind || '');
  const bad = (fr, en) => new HttpError(400, 'invalid_discount', `${fr} / ${en}`);
  if (kind === 'offer') {
    if (!item) throw bad('Choisissez l’article à offrir', 'Choose the item to offer');
    const qty = b.qty == null ? item.qty : Number(b.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > item.qty) throw bad(`Quantité offerte : de 1 à ${item.qty}`, `Offered quantity: 1 to ${item.qty}`);
    return { kind, qty };
  }
  const value = round2(Number(b?.value));
  if (!Number.isFinite(value) || value <= 0) throw bad('Indiquez la remise', 'Enter the discount');
  if (kind === 'percent') {
    if (value > 100) throw bad('Une remise va jusqu’à 100 %', 'A discount goes up to 100%');
    return { kind, value };
  }
  if (kind === 'amount') return { kind, value };
  throw bad('Remise inconnue', 'Unknown discount');
}
/** The part of a discount a guest may see (never who gave it, nor why). */
export const publicDiscount = (d) => (d ? { kind: d.kind, ...(d.kind === 'offer' ? { qty: d.qty } : { value: d.value }) } : null);

const REASONS = {
  cancel: ['changed_mind', 'mistake', 'unavailable', 'quality', 'guest_left', 'other'],
  discount: ['gesture', 'regular', 'wait', 'quality', 'house_guest', 'other'],
  transfer: ['end_of_shift', 'too_many_tables', 'mistake', 'other'],
};
/** Why a manager's action is done: one of the reasons listed, with a few words for "other". */
export function readReason(b, type) {
  const reason = String(b?.reason || '');
  const note = String(b?.note || '').trim().slice(0, 200);
  if (!REASONS[type].includes(reason)) throw new HttpError(400, 'reason_required', 'Choisissez un motif / Choose a reason');
  if (reason === 'other' && note.length < 3) throw new HttpError(400, 'reason_required', 'Précisez le motif / Give the reason in a few words');
  return { reason, ...(note ? { note } : {}) };
}
