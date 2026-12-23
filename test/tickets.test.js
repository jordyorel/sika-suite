// Tickets laid out for the till's built-in printer (Sunmi, through the Sika Caisse app).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { receiptLines, kitchenLines, receiptText, whatsappNumber, row, wrap, plain, columnsFor } from '../public/js/ticket-text.js';

const fmt = {
  t: (fr) => fr,
  money: (n) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'XAF', maximumFractionDigits: 0 }).format(n),
  dateTime: () => '16 déc. 2026 · 09:00',
  time: () => '09:00',
};
const texts = (lines) => lines.filter((l) => l.text !== undefined);

test('a line never runs past the paper width', () => {
  for (const width of ['58', '80']) {
    const cols = columnsFor(width);
    const r = {
      title: 'Ticket de caisse', number: 'RES-2026-000123', date: '', place: 'Terrasse VIP près de la piscine',
      order: 'CMD-000045', customer: 'Awa Mabiala',
      lines: [{ name: 'Poulet braisé à la mode de Brazzaville avec bananes plantains', qty: 2, total: 9000 }, { name: 'Jus de bissap', qty: 12, total: 12000 }],
      subtotal: 21000, tax: 0, total: 21000, payments: [{ label: 'Espèces', amount: 25000 }], change: 4000,
    };
    const lines = receiptLines(r, { name: 'Chez Mama Ngounga', address: 'Avenue de la Paix, Moungali', phone: '+242 06 000 00 00' }, { width, footer: 'Merci de votre visite !', fmt });
    for (const l of texts(lines)) assert.ok(l.text.length <= (l.big ? cols / 2 : cols), `${width} mm: "${l.text}" is ${l.text.length} long`);
    assert.ok(lines.some((l) => l.cut), 'the paper is cut at the end');
    assert.ok(texts(lines).some((l) => l.text.startsWith('Rendu monnaie') && l.text.endsWith('4 000 FCFA')), 'change printed');
  }
});

test('money amounts are printable: no narrow spaces, sums aligned on the right', () => {
  const [line] = row('2 x Poulet', fmt.money(9000), 48);
  assert.equal(line.length, 48);
  assert.ok(line.endsWith('9 000 FCFA'));
  assert.ok(!/[  ]/.test(line));
  assert.equal(plain('L’addition — 2 × 3'), "L'addition - 2 x 3");
  assert.deepEqual(wrap('un deux trois', 7), ['un deux', 'trois']);
});

test('offline receipt says the invoice comes later; kitchen ticket has no prices', () => {
  const r = { title: 'Ticket de caisse', offline: true, number: 'HL-ABC123', date: '', place: 'T3', lines: [], total: 5000, payments: [{ label: 'Espèces', amount: 5000 }], change: 0 };
  const lines = texts(receiptLines(r, { name: 'Bar' }, { width: '80', fmt }));
  assert.ok(lines.some((l) => l.text.includes('Hors ligne')));
  const k = texts(kitchenLines({ place: 'Table 4', order: 'CMD-000046', at: '', by: 'Junior', offline: true, lines: [{ qty: 2, name: 'Saka-saka', note: 'sans piment' }] }, { width: '58', fmt }));
  assert.ok(k.some((l) => l.big && l.text === '2 x Saka-saka'));
  assert.ok(k.some((l) => l.text.includes('> sans piment')));
  assert.ok(!k.some((l) => /FCFA/.test(l.text)));
  for (const l of k) assert.ok(l.text.length <= (l.big ? 16 : 32));
  const top = (station) => texts(kitchenLines({ station, place: 'T1', at: '', lines: [] }, { width: '80', fmt }))[0].text;
  assert.deepEqual([top('bar'), top('kitchen'), top()], ['BAR', 'CUISINE', 'CUISINE']);
});

test('the receipt as a message: lines, total, change, and a WhatsApp number with its country code', () => {
  const text = receiptText({
    title: 'Ticket de caisse', number: 'RES-1', date: '', place: 'T1', lines: [{ name: 'Alloco', qty: 2, total: 3000 }],
    total: 3000, payments: [{ label: 'Espèces', amount: 5000 }], change: 2000,
  }, { name: 'Le Mbongui' }, { footer: 'Merci !', fmt });
  assert.match(text, /^Le Mbongui\nTicket de caisse RES-1\n/);
  assert.match(text, /2 × Alloco : 3 000 FCFA/);
  assert.match(text, /Rendu monnaie : 2 000 FCFA\n\nMerci !$/);
  assert.equal(whatsappNumber('06 644 22 11 '), '242066442211');
  assert.equal(whatsappNumber('+242 06 644 22 11'), '242066442211');
  assert.equal(whatsappNumber(''), '');
});
