// Tickets laid out as plain text lines for a thermal printer driven directly (Sunmi built-in
// printer through the Sika Caisse Android app). No DOM here: the same layout runs in the app and
// in the tests. A ticket is a list of steps the app prints in order:
//   { text, align: 'left'|'center'|'right', bold, big }   one line (big = double size, half the columns)
//   { image: 'data:image/png;base64,…' }                  the venue logo
//   { feed: n }   blank lines          { cut: true }   cut the paper (when the printer has a cutter)
//
// Columns: 48 characters on 80 mm paper, 32 on 58 mm (normal font of ESC/POS and Sunmi printers).

export const columnsFor = (width) => (String(width) === '58' ? 32 : 48);

/** Characters thermal fonts often lack, turned into plain ones (money uses narrow spaces). */
export function plain(v) {
  return String(v ?? '')
    .replace(/[    ]/g, ' ')
    .replace(/[‘’ʼ]/g, "'").replace(/[“”«»]/g, '"')
    .replace(/[–—−]/g, '-').replace(/…/g, '...').replace(/×/g, 'x')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^ -ɏ€]/g, '');
}

/** Cuts a text into lines of at most `cols` characters, on spaces when possible. */
export function wrap(text, cols) {
  const words = plain(text).trim().split(/ +/).filter(Boolean);
  const out = [];
  let line = '';
  for (let w of words) {
    while (w.length > cols) { if (line) { out.push(line); line = ''; } out.push(w.slice(0, cols)); w = w.slice(cols); }
    if (!w) continue;
    if (!line) line = w;
    else if (line.length + 1 + w.length <= cols) line += ` ${w}`;
    else { out.push(line); line = w; }
  }
  if (line) out.push(line);
  return out.length ? out : [''];
}

/** Left text and right text on one line; a long left part goes on lines above the amount. */
export function row(left, right, cols) {
  const r = plain(right);
  // A long right part (a place name, a reference) goes on its own lines, pushed to the right.
  if (r.length > cols - 9) return [...wrap(left, cols), ...wrap(r, cols).map((x) => x.padStart(cols))];
  const room = cols - r.length - 1;
  const lines = wrap(left, Math.max(8, room));
  const last = lines.pop();
  return [...lines, `${last}${' '.repeat(Math.max(1, cols - last.length - r.length))}${r}`];
}

const L = (text, o = {}) => ({ text, align: 'left', ...o });

/**
 * Till receipt, deposit, mobile money receipt or refund slip (same data as receipt.js).
 * fmt: { t(fr, en), money(n), dateTime(iso) }
 */
export function receiptLines(r, company, { width = '80', footer = '', logo = null, fmt }) {
  const cols = columnsFor(width);
  const { t, money, dateTime } = fmt;
  const out = [];
  const rows = (a, b, o) => row(a, b, cols).forEach((x) => out.push(L(x, o)));
  const hr = () => out.push(L('-'.repeat(cols)));
  if (logo) out.push({ image: logo });
  wrap(company.name, cols / 2).forEach((x) => out.push(L(x, { align: 'center', bold: true, big: true })));
  if (company.address) wrap(company.address, cols).forEach((x) => out.push(L(x, { align: 'center' })));
  if (company.phone) out.push(L(plain(`${t('Tél.', 'Tel.')} ${company.phone}`), { align: 'center' }));
  out.push({ feed: 1 });
  out.push(L(plain(r.title).toUpperCase(), { align: 'center', bold: true }));
  if (r.offline) out.push(L(t('Hors ligne : facture émise au retour du réseau', 'Offline: invoice issued when back online'), { align: 'center' }));
  rows(t('N°', 'No.'), r.number);
  rows(t('Date', 'Date'), dateTime(r.date));
  rows(r.counter ? t('Lieu', 'Place') : t('Table', 'Table'), r.place);
  if (r.order && r.order !== r.number) rows(t('Commande', 'Order'), r.order);
  if (r.customer) rows(t('Client', 'Guest'), r.customer);
  if (r.lines?.length) {
    hr();
    for (const l of r.lines) {
      rows(`${l.qty} x ${l.name}`, money(l.total));
      if (l.cut) rows(`  ${l.cut.label}`, `-${money(l.cut.amount)}`);
    }
  }
  hr();
  if (r.cut) rows(r.cut.label, `-${money(r.cut.amount)}`);
  if (r.subtotal !== undefined && r.tax) {
    rows(t('Sous-total HT', 'Subtotal'), money(r.subtotal));
    rows(`${t('TVA', 'Tax')} ${r.taxRate || 0} %`, money(r.tax));
  }
  row(r.remaining !== undefined ? t('PAYÉ', 'PAID') : 'TOTAL', money(r.total), cols / 2).forEach((x) => out.push(L(x, { bold: true, big: true })));
  for (const x of r.also || []) rows(x.label, money(x.amount));
  if (r.also) rows(t('À payer', 'To pay'), money(r.toPay), { bold: true });
  for (const p of r.payments || []) {
    rows(p.label, money(p.amount));
    if (p.reference) rows(t('Réf.', 'Ref.'), p.reference);
  }
  if (r.change > 0) rows(t('Rendu monnaie', 'Change'), money(r.change), { bold: true });
  if (r.remaining !== undefined) rows(t('Reste à payer', 'Balance due'), money(r.remaining), { bold: true });
  hr();
  if (footer) wrap(footer, cols).forEach((x) => out.push(L(x, { align: 'center', bold: true })));
  out.push(L('SIKA SUITE', { align: 'center' }));
  out.push({ feed: 3 }, { cut: true });
  return out;
}

/** The same receipt as a short message, to send to the guest by WhatsApp or SMS. */
export function receiptText(r, company, { footer = '', fmt }) {
  const { t, money, dateTime } = fmt;
  const out = [company.name, `${r.title} ${r.number}`, `${dateTime(r.date)} · ${r.place}`];
  if (r.offline) out.push(t('Hors ligne : facture émise au retour du réseau', 'Offline: invoice issued when back online'));
  out.push('');
  if (r.lines.length) out.push(...r.lines.map((l) => `${l.qty} × ${l.name} : ${money(l.total)}${l.cut ? ` (${l.cut.label} −${money(l.cut.amount)})` : ''}`), '');
  if (r.cut) out.push(`${r.cut.label} : −${money(r.cut.amount)}`);
  if (r.tax) out.push(`${t('dont TVA', 'incl. VAT')} : ${money(r.tax)}`);
  out.push(`${r.remaining !== undefined ? t('Payé', 'Paid') : t('Total', 'Total')} : ${money(r.total)}`);
  for (const x of r.also || []) out.push(`${x.label} : ${money(x.amount)}`);
  if (r.also) out.push(`${t('À payer', 'To pay')} : ${money(r.toPay)}`);
  for (const p of r.payments) out.push(`${p.label} : ${money(p.amount)}${p.reference ? ` (${t('réf.', 'ref.')} ${p.reference})` : ''}`);
  if (r.change > 0) out.push(`${t('Rendu monnaie', 'Change')} : ${money(r.change)}`);
  if (r.remaining !== undefined) out.push(`${t('Reste à payer', 'Balance due')} : ${money(r.remaining)}`);
  if (footer) out.push('', footer);
  return out.join('\n').replace(/[\u202f\u00a0]/g, ' ');
}

/** Number for a wa.me link: digits with the country code; a local Congo number (06…) gets 242. */
export function whatsappNumber(phone) {
  const raw = String(phone || '').trim();
  const digits = raw.replace(/\D/g, '');
  return !raw.startsWith('+') && /^0\d{8}$/.test(digits) ? `242${digits}` : digits.replace(/^00/, '');
}

/**
 * Kitchen ticket: what to cook, big and without prices.
 * k: { place, order, at, by, lines: [{ qty, name, note }], offline }
 */
/** Which station a ticket is for, as written at its top. Taken without network, it may be for both. */
export const stationTitle = (k, t) => (k.station === 'bar' ? t('BAR', 'BAR') : k.station === 'both' ? t('CUISINE / BAR', 'KITCHEN / BAR') : t('CUISINE', 'KITCHEN'));
export function kitchenLines(k, { width = '80', fmt }) {
  const cols = columnsFor(width);
  const half = cols / 2;
  const { t, time } = fmt;
  const out = [];
  out.push(L(stationTitle(k, t), { align: 'center', bold: true }));
  wrap(k.place, half).forEach((x) => out.push(L(x, { align: 'center', bold: true, big: true })));
  out.push(...row(k.order || '', time(k.at), cols).map((x) => L(x)));
  if (k.by) out.push(L(plain(`${t('Par', 'By')} ${k.by}`)));
  if (k.offline) out.push(L(t('Prise hors ligne', 'Taken offline'), { bold: true }));
  out.push(L('='.repeat(cols)));
  for (const l of k.lines) {
    const head = `${l.qty} x `;
    wrap(l.name, half - head.length).forEach((x, i) => out.push(L(`${i ? ' '.repeat(head.length) : head}${x}`, { bold: true, big: true })));
    if (l.note) wrap(`> ${l.note}`, cols - 2).forEach((x) => out.push(L(`  ${x}`)));
  }
  out.push(L('='.repeat(cols)));
  out.push({ feed: 3 }, { cut: true });
  return out;
}
