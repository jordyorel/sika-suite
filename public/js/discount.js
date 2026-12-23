// How a discount or an offered item is written, the same on every screen and ticket
// (amounts are worked out by the server, src/discounts.js).
import { t } from './core.js';

/** "Offert", "1 offert", "Remise 10 %", "Remise". `qty`: the quantity of the line. */
export function cutLabel(d, qty = 0) {
  if (!d) return '';
  if (d.kind === 'offer') return d.qty < qty ? t(`${d.qty} offert${d.qty > 1 ? 's' : ''}`, `${d.qty} free`) : t('Offert', 'Free');
  return d.kind === 'percent' ? t(`Remise ${d.value} %`, `${d.value}% off`) : t('Remise', 'Discount');
}

/** An order's or an invoice's lines as receipts show them: full price, then what is taken off. */
export const ticketLines = (items) => items.map((i) => ({
  name: i.name, qty: i.qty, total: i.total ?? i.qty * i.unitPrice,
  ...(i.off ? { cut: { label: cutLabel(i.discount, i.qty), amount: i.off } } : {}),
}));
/** The discount on the whole order, for a receipt. */
export const ticketCut = (o) => (o.discount?.amount ? { cut: { label: cutLabel(o.discount), amount: o.discount.amount } } : {});
