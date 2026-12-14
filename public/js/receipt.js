// Till receipts for small thermal printers (58 or 80 mm, USB or Bluetooth).
// Printing goes through the browser's own print dialog, so any printer the computer or tablet
// knows works without a specific driver. The receipt is laid out in a hidden frame sized to
// the paper roll, then printed; the main page is never disturbed.
import { t, lbl, fmtMoney, fmtDateTime, METHOD_LABEL } from './core.js';

const PROVIDER = { mtn: 'MTN MoMo', airtel: 'Airtel Money' };
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const receiptSettings = (company) => ({
  width: company?.receipt?.width === '58' ? '58' : '80',
  auto: company?.receipt?.auto !== false,
  footer: company?.receipt?.footer ?? t('Merci de votre visite !', 'Thank you for your visit!'),
});

const payLabel = (p) => p.provider ? (PROVIDER[p.provider] || p.provider) : lbl(METHOD_LABEL[p.method]) || p.method;

/** Receipt data from a full invoice (order paid in full). */
export function invoiceReceipt(inv) {
  return {
    title: t('Ticket de caisse', 'Receipt'),
    number: inv.number,
    date: inv.issuedAt,
    place: inv.tableName || t('À emporter', 'Takeaway'),
    order: inv.orderNumber,
    customer: inv.customer?.name || inv.customName || '',
    lines: (inv.lines || []).map((l) => ({ name: l.name, qty: l.qty, total: l.total })),
    subtotal: inv.subtotal, tax: inv.tax, taxRate: inv.taxRate, total: inv.total,
    payments: (inv.payments || []).map((p) => ({ label: payLabel(p), amount: p.amount, reference: p.reference })),
    change: inv.change || 0,
  };
}

/** Receipt for a mobile money payment the till has just confirmed (one guest order sent by QR). */
export function momoReceipt(order, batch) {
  const items = (order.items || []).filter((i) => i.batchId === batch.id && i.status !== 'cancelled');
  return {
    title: t('Reçu de paiement', 'Payment receipt'),
    number: batch.momo.reference,
    date: new Date().toISOString(),
    place: order.tableName || t('À emporter', 'Takeaway'),
    order: order.number,
    customer: batch.customerName || '',
    lines: items.map((i) => ({ name: i.name, qty: i.qty, total: i.qty * i.unitPrice })),
    total: batch.momo.amount,
    payments: [{ label: PROVIDER[batch.momo.provider] || batch.momo.provider, amount: batch.momo.amount, reference: batch.momo.reference }],
    change: 0,
  };
}

/** Receipt for a partial payment (deposit) on an order that stays open. */
export function partialReceipt(order, payments, remaining) {
  return {
    title: t('Reçu d’acompte', 'Deposit receipt'),
    number: order.number,
    date: new Date().toISOString(),
    place: order.tableName || t('À emporter', 'Takeaway'),
    order: order.number,
    lines: [],
    total: payments.reduce((s, p) => s + (Number(p.amount) || 0), 0),
    payments: payments.map((p) => ({ label: lbl(METHOD_LABEL[p.method]) || p.method, amount: p.amount })),
    remaining,
    change: 0,
  };
}

/** A sample ticket, to check the printer from the settings page. */
export function sampleReceipt() {
  return {
    title: t('Ticket de test', 'Test receipt'), number: 'TEST', date: new Date().toISOString(),
    place: 'T1', order: 'CMD-000000',
    lines: [{ name: t('Poulet braisé', 'Grilled chicken'), qty: 2, total: 9000 }, { name: t('Jus de bissap', 'Hibiscus juice'), qty: 2, total: 2000 }],
    total: 11000, payments: [{ label: lbl(METHOD_LABEL.cash), amount: 11000 }], change: 0,
  };
}

export function receiptHtml(r, company, { logoUrl } = {}) {
  const { width, footer } = receiptSettings(company);
  const mm = Number(width);
  const row = (a, b, cls = '') => `<div class="row ${cls}"><span>${a}</span><span>${b}</span></div>`;
  return `<!DOCTYPE html><html lang="${t('fr', 'en')}"><head><meta charset="utf-8"><title>${esc(r.title)}</title><style>
@page { size: ${mm}mm auto; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; }
body { width: ${mm}mm; padding: 3mm ${mm === 58 ? 2 : 4}mm 6mm; font: ${mm === 58 ? 11 : 12.5}px/1.35 "Helvetica Neue", Arial, sans-serif; -webkit-print-color-adjust: exact; }
.c { text-align: center; }
.logo { display: block; margin: 0 auto 2mm; max-width: 22mm; max-height: 22mm; object-fit: contain; filter: grayscale(1); }
h1 { font-size: 1.35em; margin: 0; letter-spacing: .02em; }
.sub { font-size: .9em; margin-top: .5mm; }
.title { margin: 3mm 0 1mm; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; font-size: .92em; }
hr { border: 0; border-top: 1px dashed #000; margin: 2mm 0; }
.row { display: flex; justify-content: space-between; gap: 2mm; }
.row span:last-child { white-space: nowrap; text-align: right; }
.line { margin: .8mm 0; }
.line .q { font-weight: 700; margin-right: 1mm; }
.total { font-size: 1.3em; font-weight: 800; margin: 1mm 0; }
.small { font-size: .88em; }
.foot { margin-top: 4mm; text-align: center; font-weight: 600; }
.ref { font-family: "Courier New", monospace; font-weight: 700; letter-spacing: .05em; }
</style></head><body>
${logoUrl ? `<img class="logo" src="${esc(logoUrl)}" alt="">` : ''}
<div class="c"><h1>${esc(company.name)}</h1>
${company.address ? `<div class="sub">${esc(company.address)}</div>` : ''}
${company.phone ? `<div class="sub">${t('Tél.', 'Tel.')} ${esc(company.phone)}</div>` : ''}
<div class="title">${esc(r.title)}</div></div>
${row(t('N°', 'No.'), `<b>${esc(r.number)}</b>`, 'small')}
${row(t('Date', 'Date'), esc(fmtDateTime(r.date)), 'small')}
${row(t('Table', 'Table'), esc(r.place), 'small')}
${r.order && r.order !== r.number ? row(t('Commande', 'Order'), esc(r.order), 'small') : ''}
${r.customer ? row(t('Client', 'Guest'), esc(r.customer), 'small') : ''}
${r.lines.length ? `<hr>${r.lines.map((l) => `<div class="row line"><span><span class="q">${esc(l.qty)}×</span>${esc(l.name)}</span><span>${esc(fmtMoney(l.total))}</span></div>`).join('')}` : ''}
<hr>
${r.subtotal !== undefined && r.tax ? row(t('Sous-total HT', 'Subtotal'), esc(fmtMoney(r.subtotal)), 'small') + row(`${t('TVA', 'Tax')} ${esc(r.taxRate || 0)} %`, esc(fmtMoney(r.tax)), 'small') : ''}
${row(r.remaining !== undefined ? t('Payé', 'Paid') : t('TOTAL', 'TOTAL'), esc(fmtMoney(r.total)), 'total')}
${r.payments.map((p) => row(esc(p.label), esc(fmtMoney(p.amount)), 'small') + (p.reference ? row(t('Réf.', 'Ref.'), `<span class="ref">${esc(p.reference)}</span>`, 'small') : '')).join('')}
${r.change > 0 ? row(t('Rendu monnaie', 'Change'), esc(fmtMoney(r.change)), 'small') : ''}
${r.remaining !== undefined ? row(t('Reste à payer', 'Balance due'), `<b>${esc(fmtMoney(r.remaining))}</b>`) : ''}
<hr>
${footer ? `<div class="foot">${esc(footer)}</div>` : ''}
<div class="c small" style="margin-top:2mm">SIKA SUITE</div>
</body></html>`;
}

/** Print a receipt through a hidden frame sized to the paper roll. */
export function printReceipt(r, company, opts = {}) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
  frame.srcdoc = receiptHtml(r, company, opts);
  frame.onload = () => {
    try {
      frame.contentWindow.focus();
      frame.contentWindow.print();
    } finally {
      setTimeout(() => frame.remove(), 60000);
    }
  };
  document.body.append(frame);
}

/** Logo URL of the venue for the receipt header (public image route), or null. */
export const receiptLogo = (company, modId) => (company?.hasLogo ? `/api/public/${modId}/${company.id}/image/brand/logo` : null);
