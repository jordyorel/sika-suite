// Till receipts for small thermal printers (58 or 80 mm, USB or Bluetooth).
// In the Sika Caisse Android app (Sunmi with built-in printer), tickets print at once on the
// built-in printer, without any window (printer.js). Everywhere else printing goes through the
// browser's own print dialog, so any printer the computer or tablet knows works without a
// specific driver. It never opens by itself on a device without a receipt printer (a phone):
// there the till offers to print, to send the receipt by WhatsApp or SMS, or to go without.
// With the print window, the receipt is laid out in a hidden frame sized to the paper roll, then
// printed; the main page is never disturbed.
import { t, lbl, fmtMoney, fmtDateTime, fmtTime, placeOf, atCounter, METHOD_LABEL } from './core.js';
import { hasDevice, hasPrinter, printLines, openDrawer, logoForPrinter } from './printer.js';
import { receiptLines, kitchenLines, stationTitle, receiptText, whatsappNumber } from './ticket-text.js';
import { cutLabel, ticketLines, ticketCut } from './discount.js';
import { h, icon, openModal, toast } from './ui.js';
import { isIOS } from './platform.js';

const PROVIDER = { mtn: 'MTN MoMo', airtel: 'Airtel Money' };
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const receiptSettings = (company) => ({
  width: company?.receipt?.width === '58' ? '58' : '80',
  auto: company?.receipt?.auto !== false,
  footer: company?.receipt?.footer ?? t('Merci de votre visite !', 'Thank you for your visit!'),
  kitchen: company?.receipt?.kitchen === true,
  drawer: company?.receipt?.drawer !== false,
});

const payLabel = (p) => p.provider ? (PROVIDER[p.provider] || p.provider) : `${lbl(METHOD_LABEL[p.method]) || p.method}${p.room ? ` ${p.room}` : ''}`;

/** Receipt data from a full invoice (order paid in full). */
export function invoiceReceipt(inv) {
  return {
    title: t('Ticket de caisse', 'Receipt'),
    number: inv.number,
    date: inv.issuedAt,
    place: placeOf(inv), counter: atCounter(inv),
    order: inv.orderNumber,
    customer: inv.customer?.name || inv.customName || '',
    lines: ticketLines(inv.lines || []), ...ticketCut(inv),
    subtotal: inv.subtotal, tax: inv.tax, taxRate: inv.taxRate, total: inv.total,
    payments: (inv.payments || []).map((p) => ({ label: payLabel(p), amount: p.amount, reference: p.reference })),
    change: inv.change || 0,
    // A hotel's: what the guest had at its restaurant, invoiced there and paid here.
    ...(inv.venues?.length ? { also: inv.venues.map((x) => ({ label: `${x.name} ${x.number}`, amount: x.amount })), toPay: inv.toPay } : {}),
  };
}

/** Receipt for a mobile money payment the till has just confirmed (one guest order sent by QR). */
export function momoReceipt(order, batch) {
  const items = (order.items || []).filter((i) => i.batchId === batch.id && i.status !== 'cancelled');
  return {
    title: t('Reçu de paiement', 'Payment receipt'),
    number: batch.momo.reference,
    date: new Date().toISOString(),
    place: placeOf(order), counter: atCounter(order),
    order: order.number,
    customer: batch.customerName || '',
    lines: ticketLines(items),
    total: batch.momo.amount,
    payments: [{ label: PROVIDER[batch.momo.provider] || batch.momo.provider, amount: batch.momo.amount, reference: batch.momo.reference }],
    change: 0,
  };
}

/** Refund slip: the venue cancelled a paid order and sent the money back by mobile money. */
export function refundReceipt(order) {
  const r = order.refund;
  const why = { dish_unavailable: t('Plat indisponible', 'Dish unavailable'), no_rider: t('Pas de livreur', 'No rider'), unreachable: t('Client injoignable', 'Guest unreachable') }[r.reason] || r.note || '';
  return {
    title: t('Remboursement', 'Refund'),
    number: r.reference || order.number,
    date: r.at,
    place: placeOf(order), counter: atCounter(order),
    order: order.number,
    customer: order.customerName || '',
    lines: why ? [{ name: `${t('Motif', 'Reason')} : ${why}`, qty: 1, total: -r.amount }] : [],
    total: -r.amount,
    payments: [{ label: r.method === 'cash' ? lbl(METHOD_LABEL.cash) : PROVIDER[r.provider] || 'Mobile Money', amount: -r.amount, reference: r.reference }],
    change: 0,
  };
}

/** Receipt for a partial payment (deposit) on an order that stays open. */
export function partialReceipt(order, payments, remaining) {
  return {
    title: remaining > 0 ? t('Reçu d’acompte', 'Deposit receipt') : t('Reçu de paiement', 'Payment receipt'),
    number: order.number,
    date: new Date().toISOString(),
    place: placeOf(order), counter: atCounter(order),
    order: order.number,
    lines: [],
    total: payments.reduce((s, p) => s + (Number(p.amount) || 0), 0),
    payments: payments.map((p) => ({ label: lbl(METHOD_LABEL[p.method]) || p.method, amount: p.amount })),
    ...(remaining > 0 ? { remaining } : {}),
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

/**
 * Ticket printed for a payment taken without network. The numbered invoice is issued by the
 * server when the payment is sent; this ticket says so.
 */
export function offlineReceipt({ key, place, counter, order, lines, total, discount }, payments, change, remaining) {
  return {
    title: t('Ticket de caisse', 'Receipt'), offline: true,
    number: `HL-${String(key).slice(0, 6).toUpperCase()}`,
    date: new Date().toISOString(), place, counter, order: order || '',
    lines: (lines || []).map((l) => ({ name: l.name, qty: l.qty, total: l.total ?? l.qty * (l.price ?? l.unitPrice ?? 0), ...(l.off ? { cut: { label: cutLabel(l.discount, l.qty), amount: l.off } } : {}) })),
    ...ticketCut({ discount }),
    total: remaining > 0 ? payments.reduce((s, p) => s + p.amount, 0) : total,
    payments: payments.map((p) => ({ label: lbl(METHOD_LABEL[p.method]) || p.method, amount: p.amount })),
    change: change || 0,
    ...(remaining > 0 ? { remaining } : {}),
  };
}

export function receiptHtml(r, company, { logoUrl } = {}) {
  const { width, footer } = receiptSettings(company);
  const mm = Number(width);
  const row = (a, b, cls = '') => `<div class="row ${cls}"><span>${a}</span><span>${b}</span></div>`;
  const cut = (x) => (x.cut ? row(esc(x.cut.label), `- ${esc(fmtMoney(x.cut.amount))}`, 'small') : '');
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
<div class="title">${esc(r.title)}</div>
${r.offline ? `<div class="small">${t('Hors ligne : facture émise au retour du réseau', 'Offline: invoice issued when back online')}</div>` : ''}</div>
${row(t('N°', 'No.'), `<b>${esc(r.number)}</b>`, 'small')}
${row(t('Date', 'Date'), esc(fmtDateTime(r.date)), 'small')}
${row(r.counter ? t('Lieu', 'Place') : t('Table', 'Table'), esc(r.place), 'small')}
${r.order && r.order !== r.number ? row(t('Commande', 'Order'), esc(r.order), 'small') : ''}
${r.customer ? row(t('Client', 'Guest'), esc(r.customer), 'small') : ''}
${r.lines.length ? `<hr>${r.lines.map((l) => `<div class="row line"><span><span class="q">${esc(l.qty)}×</span>${esc(l.name)}</span><span>${esc(fmtMoney(l.total))}</span></div>${cut(l)}`).join('')}` : ''}
<hr>
${cut(r)}${r.subtotal !== undefined && r.tax ? row(t('Sous-total HT', 'Subtotal'), esc(fmtMoney(r.subtotal)), 'small') + row(`${t('TVA', 'Tax')} ${esc(r.taxRate || 0)} %`, esc(fmtMoney(r.tax)), 'small') : ''}
${row(r.remaining !== undefined ? t('Payé', 'Paid') : t('TOTAL', 'TOTAL'), esc(fmtMoney(r.total)), 'total')}
${(r.also || []).map((x) => row(esc(x.label), esc(fmtMoney(x.amount)))).join('')}${r.also ? row(t('À payer', 'To pay'), `<b>${esc(fmtMoney(r.toPay))}</b>`) : ''}
${r.payments.map((p) => row(esc(p.label), esc(fmtMoney(p.amount)), 'small') + (p.reference ? row(t('Réf.', 'Ref.'), `<span class="ref">${esc(p.reference)}</span>`, 'small') : '')).join('')}
${r.change > 0 ? row(t('Rendu monnaie', 'Change'), esc(fmtMoney(r.change)), 'small') : ''}
${r.remaining !== undefined ? row(t('Reste à payer', 'Balance due'), `<b>${esc(fmtMoney(r.remaining))}</b>`) : ''}
<hr>
${footer ? `<div class="foot">${esc(footer)}</div>` : ''}
<div class="c small" style="margin-top:2mm">SIKA SUITE</div>
</body></html>`;
}

const fmt = { t, money: fmtMoney, dateTime: fmtDateTime, time: fmtTime };

/** Print a receipt: directly on the till's printer when there is one, else in the print window. */
export async function printReceipt(r, company, opts = {}) {
  if (hasDevice()) {
    const { width, footer } = receiptSettings(company);
    try {
      const logo = await logoForPrinter(opts.logoUrl);
      await printLines(receiptLines(r, company, { width, footer, logo, fmt }));
      return;
    } catch (err) { return printerTrouble(err); }
  }
  printInFrame(receiptHtml(r, company, opts));
}

/**
 * "How should the guest get the receipt?": shown after a payment on a device without a printer.
 * Returns the block to put in the page; `done` closes the window it sits in.
 */
export function receiptChoice(r, company, { logoUrl, phone = '', done } = {}) {
  const text = receiptText(r, company, { footer: receiptSettings(company).footer, fmt });
  const to = h('input', { type: 'tel', inputmode: 'tel', value: phone, placeholder: t('Numéro du client (facultatif)', 'Guest’s number (optional)'), 'aria-label': t('Numéro du client', 'Guest’s number') });
  const link = (label, ico, href) => {
    const a = h('a', { class: 'btn', target: '_blank', rel: 'noopener', href: '#', onclick: () => { a.href = href(to.value); } }, icon(ico), label);
    return a;
  };
  return h('div', { class: 'receipt-choice no-print' },
    h('b', {}, t('Donner le ticket au client ?', 'Give the guest a receipt?')),
    // The Sika Caisse app has no print window: nothing to offer there without a printer.
    hasDevice() ? null : h('button', { class: 'btn btn-soft', type: 'button', onclick: () => printReceipt(r, company, { logoUrl }) }, icon('print'), t('Imprimer', 'Print')),
    h('div', { class: 'receipt-send' }, to,
      link('WhatsApp', 'chat', (v) => `https://wa.me/${whatsappNumber(v)}?text=${encodeURIComponent(text)}`),
      link('SMS', 'mobile', (v) => `sms:${String(v).replace(/[^\d+]/g, '')}${isIOS ? '&' : '?'}body=${encodeURIComponent(text)}`)),
    h('button', { class: 'btn btn-primary', type: 'button', onclick: () => done?.() }, t('Pas de ticket', 'No receipt')));
}

/**
 * Receipt of something just paid or refunded outside the payment window: printed at once where
 * there is a printer (when the venue wants it), else offered in a small window.
 */
export async function giveReceipt(r, company, { title, always = false, ...opts } = {}) {
  if (await hasPrinter()) {
    if (always || receiptSettings(company).auto) printReceipt(r, company, opts);
    return;
  }
  const m = openModal({ title: title || r.title, body: receiptChoice(r, company, { ...opts, done: () => m.close() }) });
}

/**
 * Ticket of the bar or the kitchen, without prices. Without `force`, only when the venue asked for
 * them in "My venue" and this device has a printer. Says whether it came out.
 * k: { station, place, order, at, by, lines: [{ qty, name, note }], offline }
 */
export async function printKitchen(k, company, { force = false } = {}) {
  const { width, kitchen } = receiptSettings(company);
  if (!force && (!kitchen || !(await hasPrinter()))) return false;
  if (hasDevice()) {
    try { await printLines(kitchenLines(k, { width, fmt })); return true; } catch (err) { printerTrouble(err); return false; }
  }
  await printInFrame(kitchenHtml(k, width));
  return true;
}

/** Opens the cash drawer after a cash payment (Sika Caisse app only; setting in "My venue"). */
export async function cashDrawer(company, payments, { force = false } = {}) {
  if (!hasDevice()) return;
  if (!force && (!receiptSettings(company).drawer || !payments.some((p) => p.method === 'cash' && Number(p.amount) > 0))) return;
  try { await openDrawer(); } catch (err) { printerTrouble(err, true); }
}

function printerTrouble(err, drawer = false) {
  const msg = {
    'no-paper': t('Plus de papier dans l’imprimante.', 'The printer is out of paper.'),
    'cover-open': t('Le capot de l’imprimante est ouvert.', 'The printer cover is open.'),
    'overheat': t('L’imprimante chauffe : attendez un instant.', 'The printer is too hot: wait a moment.'),
    'no-printer': t('Aucune imprimante intégrée trouvée sur cet appareil.', 'No built-in printer found on this device.'),
    'no-drawer': t('Ce modèle n’a pas de prise pour tiroir-caisse.', 'This model has no cash drawer port.'),
  }[err?.message];
  toast(msg || (drawer ? t('Le tiroir-caisse ne s’est pas ouvert.', 'The cash drawer did not open.') : t('Le ticket n’a pas pu être imprimé.', 'The ticket could not be printed.')), 'err');
}

function kitchenHtml(k, width) {
  const mm = Number(width);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${stationTitle(k, t)}</title><style>
@page { size: ${mm}mm auto; margin: 0; }
html, body { margin: 0; background: #fff; color: #000; }
body { width: ${mm}mm; padding: 3mm ${mm === 58 ? 2 : 4}mm 6mm; box-sizing: border-box; font: ${mm === 58 ? 12 : 14}px/1.35 Arial, sans-serif; }
.c { text-align: center; } h1 { font-size: 1.7em; margin: 1mm 0; } hr { border: 0; border-top: 2px solid #000; margin: 2mm 0; }
.row { display: flex; justify-content: space-between; } .it { font-size: 1.35em; font-weight: 800; margin: 1.5mm 0; } .note { font-style: italic; margin-left: 4mm; }
</style></head><body>
<div class="c"><b>${stationTitle(k, t)}</b><h1>${esc(k.place)}</h1></div>
<div class="row"><span>${esc(k.order || '')}</span><span>${esc(fmtTime(k.at))}</span></div>
${k.by ? `<div>${t('Par', 'By')} ${esc(k.by)}</div>` : ''}${k.offline ? `<b>${t('Prise hors ligne', 'Taken offline')}</b>` : ''}
<hr>${k.lines.map((l) => `<div class="it">${esc(l.qty)} × ${esc(l.name)}</div>${l.note ? `<div class="note">&gt; ${esc(l.note)}</div>` : ''}`).join('')}<hr>
</body></html>`;
}

/** Print a page through a hidden frame sized to the paper roll; done once the print window has it. */
function printInFrame(html) {
  // iPhone / iPad Safari ignores print() in a hidden frame: open the ticket in its own tab and
  // print from there (the guest can also share it as a PDF from that tab).
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios) {
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    const w = window.open(url, '_blank');
    if (w) { w.addEventListener('load', () => { try { w.print(); } catch { /* the tab stays open to print by hand */ } }); setTimeout(() => URL.revokeObjectURL(url), 60000); return; }
  }
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
  frame.srcdoc = html;
  const printed = new Promise((resolve) => { frame.onload = () => {
    try {
      frame.contentWindow.focus();
      frame.contentWindow.print();
    } finally {
      setTimeout(() => frame.remove(), 60000);
      resolve();
    }
  }; });
  document.body.append(frame);
  return printed;
}

/** Logo URL of the venue for the receipt header (public image route), or null. */
export const receiptLogo = (company, modId) => (company?.hasLogo ? `/api/public/${modId}/${company.id}/image/brand/logo` : null);
