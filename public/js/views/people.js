// End of service, person by person: the cash each one received and hands over (till), and what each
// one sold. Two different things: the waiter takes the order, the till receives the money.
import { put, t, lbl, fmtMoney, fmtTime, METHOD_LABEL } from '../core.js';
import { h, clear, openModal, toast, table } from '../ui.js';

const nobody = (p) => p.name || t('Sans serveur', 'No server');
const collector = (p) => p.name || t('Non signé', 'Not signed');
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
const signedMoney = (n) => (n > 0 ? `+ ${fmtMoney(n)}` : n < 0 ? `− ${fmtMoney(-n)}` : fmtMoney(0));
const gapText = (gap) => (gap === 0 ? t('Caisse juste', 'Exact') : gap < 0 ? t(`Il manque ${fmtMoney(-gap)}`, `${fmtMoney(-gap)} missing`) : t(`${fmtMoney(gap)} en trop`, `${fmtMoney(gap)} over`));
const gapTone = (gap) => (gap === 0 ? 'ok' : gap < 0 ? 'short' : 'over');

/** The till: cash expected, counted, difference, per person. `onCounted` redraws the day. */
export function tillList(base, date, people, onCounted) {
  if (!people.length) return h('p', { class: 'muted' }, t('Personne n’a encaissé ce jour-là.', 'Nobody collected that day.'));
  return h('div', { class: 'pp-list' }, ...people.map((p) => {
    const others = Object.entries(p.byMethod).filter(([m, v]) => m !== 'cash' && v);
    const c = p.count;
    return h('div', { class: 'pp-row' },
      h('div', { class: 'pp-head' }, h('b', {}, collector(p)),
        h('button', { class: `btn btn-sm ${c ? 'btn-ghost' : 'btn-soft'}`, type: 'button', onclick: () => countCash(base, date, p, onCounted) }, c ? t('Recompter', 'Count again') : t('Compter', 'Count'))),
      h('dl', { class: 'pp-figures' },
        h('div', {}, h('dt', {}, t('Attendu', 'Expected')), h('dd', {}, fmtMoney(p.expected))),
        h('div', {}, h('dt', {}, t('Compté', 'Counted')), h('dd', {}, c ? fmtMoney(c.counted) : '—')),
        h('div', {}, h('dt', {}, t('Écart', 'Difference')), h('dd', { class: c ? `gap-${gapTone(c.gap)}` : '' }, c ? signedMoney(c.gap) : '—'))),
      others.length ? h('small', {}, `${t('Hors espèces', 'Not in cash')} : ${others.map(([m, v]) => `${lbl(METHOD_LABEL[m]) || m} ${fmtMoney(v)}`).join(' · ')}`) : null,
      c ? h('small', {}, t(`Compté à ${fmtTime(c.at)} par ${c.by}`, `Counted at ${fmtTime(c.at)} by ${c.by}`)) : null,
      c && c.expected !== p.expected ? h('small', { class: 'gap-short' }, t('Des espèces ont été encaissées ou rendues depuis : recomptez.', 'Cash was taken or given back since: count again.')) : null);
  }));
}

function countCash(base, date, p, onCounted) {
  const input = h('input', { type: 'number', inputmode: 'numeric', min: 0, step: 'any', value: p.count?.counted ?? '', 'aria-label': t('Montant compté', 'Amount counted') });
  const gap = h('p', { class: 'pp-gap', role: 'status' });
  const save = h('button', { class: 'btn btn-primary', type: 'submit', form: 'pp-count' }, t('Enregistrer', 'Save'));
  const draw = () => {
    const n = input.value === '' ? null : Number(input.value) - p.expected;
    save.disabled = n === null;
    clear(gap).append(n === null ? '' : gapText(n));
    gap.className = `pp-gap${n === null ? '' : ` gap-${gapTone(n)}`}`;
  };
  input.addEventListener('input', draw);
  draw();
  const error = h('div', { class: 'alert hidden', role: 'alert' });
  const m = openModal({
    title: t(`Caisse de ${collector(p)}`, `${collector(p)}’s till`),
    body: h('form', { id: 'pp-count', class: 'stack', onsubmit: async (e) => {
      e.preventDefault();
      if (save.disabled) return;
      save.disabled = true;
      try {
        await put(`${base}/closing/count`, { date, personId: p.id, counted: Number(input.value) });
        m.close();
        toast(t('Comptage enregistré', 'Count saved'));
        onCounted();
      } catch (err) { error.textContent = err.message; error.classList.remove('hidden'); save.disabled = false; }
    } },
    h('div', { class: 'pp-expected' }, h('span', {}, t('Espèces attendues', 'Cash expected')), h('b', {}, fmtMoney(p.expected))),
    h('label', { class: 'field' }, h('span', { class: 'lbl' }, t('Espèces comptées', 'Cash counted')), input,
      h('small', { class: 'muted' }, t('Sans le fond de caisse du début de service.', 'Without the float from the start of the service.'))),
    gap, error),
    actions: [save],
  });
  input.focus();
}

const cancelledText = (p) => (p.cancelled ? `${p.cancelled} (${fmtMoney(p.cancelledAmount)})` : '0');

/** What each person sold, as a short list (one day, next to the closing). */
export function salesList({ people, fees }) {
  if (!people.length) return h('p', { class: 'muted' }, t('Aucune vente ce jour-là.', 'No sales that day.'));
  return h('div', { class: 'pp-list' }, ...people.map((p) => h('div', { class: 'pp-row' },
    h('div', { class: 'pp-head' }, h('b', {}, nobody(p)), h('b', {}, fmtMoney(p.sold))),
    h('small', {}, [
      t(plural(p.orders, 'commande', 'commandes'), plural(p.orders, 'order', 'orders')),
      p.cancelled ? `${t(plural(p.cancelled, 'annulation', 'annulations'), plural(p.cancelled, 'cancellation', 'cancellations'))} (${fmtMoney(p.cancelledAmount)})` : null,
      p.discounts ? `${t('remises', 'discounts')} ${fmtMoney(p.discounts)}` : null,
      p.offered ? `${t('offerts', 'free items')} ${fmtMoney(p.offered)}` : null].filter(Boolean).join(' · ')))), feesLine(fees));
}
const feesLine = (fees) => (fees ? h('p', { class: 'muted small' }, t(`Frais de livraison, comptés à part : ${fmtMoney(fees)}`, `Delivery fees, counted apart: ${fmtMoney(fees)}`)) : null);

/** The same over a period, as a table (reports). */
export function salesTable({ people, fees }) {
  const right = (label, render) => ({ label, className: 'right', render });
  return h('div', { class: 'pp-table' }, table([
    { label: t('Serveur', 'Server'), render: nobody },
    right(t('Commandes', 'Orders'), (p) => p.orders),
    right(t('Vendu', 'Sold'), (p) => h('b', {}, fmtMoney(p.sold))),
    right(t('Annulations', 'Cancellations'), cancelledText),
    right(t('Remises', 'Discounts'), (p) => fmtMoney(p.discounts)),
    right(t('Offerts', 'Free items'), (p) => fmtMoney(p.offered)),
  ], people), feesLine(fees));
}
/** Rows for the CSV export, the title row first. */
export const salesRows = ({ people }) => [
  [t('Serveur', 'Server'), t('Commandes', 'Orders'), t('Vendu', 'Sold'), t('Annulations', 'Cancellations'), t('Montant annulé', 'Amount cancelled'), t('Remises', 'Discounts'), t('Offerts', 'Free items')],
  ...people.map((p) => [nobody(p), p.orders, p.sold, p.cancelled, p.cancelledAmount, p.discounts, p.offered]),
];

/** Both, on the printed closing. */
export function closingTables({ till, sales }) {
  const sheet = (title, head, rows) => (rows.length ? [h('h4', {}, title), h('table', {}, h('thead', {}, h('tr', {}, ...head.map((x, i) => h('th', { class: i ? 'right' : '' }, x)))),
    h('tbody', {}, ...rows.map((r) => h('tr', {}, ...r.map((x, i) => h('td', { class: i ? 'right' : '' }, x))))))] : []);
  return [
    ...sheet(t('Espèces par personne à la caisse', 'Cash per person at the till'), ['', t('Attendu', 'Expected'), t('Compté', 'Counted'), t('Écart', 'Difference')],
      till.map((p) => [collector(p), fmtMoney(p.expected), p.count ? fmtMoney(p.count.counted) : '—', p.count ? signedMoney(p.count.gap) : '—'])),
    ...sheet(t('Ventes par serveur', 'Sales per server'), ['', t('Commandes', 'Orders'), t('Vendu', 'Sold')], sales.people.map((p) => [nobody(p), p.orders, fmtMoney(p.sold)])),
  ];
}
