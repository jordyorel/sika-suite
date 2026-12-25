// End of service, person by person: the cash each one received and hands over (till), and what each
// one sold. Two different things: the waiter takes the order, the till receives the money.
import { put, state, t, lbl, fmtMoney, fmtTime, METHOD_LABEL } from '../core.js';
import { h, clear, icon, openModal, toast, tile } from '../ui.js';

const nobody = (p) => p.name || t('Sans serveur', 'No server');
const collector = (p) => p.name || t('Non signé', 'Not signed');
const face = (name) => tile(name.slice(0, 1).toUpperCase(), 'round');
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
const signedMoney = (n) => (n > 0 ? `+ ${fmtMoney(n)}` : n < 0 ? `− ${fmtMoney(-n)}` : fmtMoney(0));
const gapText = (gap) => (gap === 0 ? t('Caisse juste', 'Exact') : gap < 0 ? t(`Il manque ${fmtMoney(-gap)}`, `${fmtMoney(-gap)} missing`) : t(`${fmtMoney(gap)} en trop`, `${fmtMoney(gap)} over`));
const gapTone = (gap) => (gap === 0 ? 'ok' : gap < 0 ? 'short' : 'over');

/** Cash taken (or given back) after the count: not missing, only not counted yet. */
const sinceText = (n) => (n > 0 ? t(`${fmtMoney(n)} encaissés depuis`, `${fmtMoney(n)} taken since`) : t(`${fmtMoney(-n)} rendus depuis`, `${fmtMoney(-n)} given back since`));

/** The till: cash expected, counted, difference, per person. `onCounted` redraws the day. */
export function tillList(base, date, people, onCounted) {
  if (!people.length) return h('p', { class: 'muted' }, t('Personne n’a encaissé ce jour-là.', 'Nobody collected that day.'));
  return h('div', { class: 'pp-list' }, ...people.map((p) => {
    const others = Object.entries(p.byMethod).filter(([m, v]) => m !== 'cash' && v);
    const c = p.count;
    return h('div', { class: 'pp-row' }, face(collector(p)),
      h('div', { class: 'pp-who' }, h('b', {}, collector(p)),
        others.length ? h('small', {}, `+ ${others.map(([m, v]) => `${lbl(METHOD_LABEL[m]) || m} ${fmtMoney(v)}`).join(' · ')}`) : null,
        c ? h('small', {}, t(`Compté à ${fmtTime(c.at)}`, `Counted at ${fmtTime(c.at)}`)) : null),
      h('div', { class: 'pp-sum' }, h('b', {}, fmtMoney(p.expected)),
        c ? h('small', { class: `gap-${gapTone(c.gap)}` }, gapText(c.gap)) : h('small', {}, t('à compter', 'to count')),
        c?.since ? h('small', { class: 'pp-since' }, sinceText(c.since)) : null),
      h('button', { class: `btn ${c && !c.since ? '' : 'btn-soft'}`, type: 'button', onclick: () => countCash(base, date, p, onCounted) }, c ? t('Recompter', 'Count again') : t('Compter', 'Count')));
  }));
}

function countCash(base, date, p, onCounted) {
  const input = h('input', { type: 'number', inputmode: 'numeric', min: Math.min(0, p.expected), step: 'any', 'aria-label': t('Montant compté', 'Amount counted') });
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
  // The amount is never filled in from the count before: orders may have been paid since.
  const c = p.count;
  const all = h('button', { class: 'btn btn-soft pp-all', type: 'button', onclick: () => { input.value = p.expected; draw(); save.focus(); } }, icon('check'), t('Le compte y est', 'It is all there'));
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
    h('div', { class: 'pp-expected' }, h('span', {}, t('Espèces attendues', 'Cash expected')), h('b', {}, fmtMoney(p.expected)),
      c ? h('small', {}, [t(`Compté à ${fmtTime(c.at)} : ${fmtMoney(c.counted)}`, `Counted at ${fmtTime(c.at)}: ${fmtMoney(c.counted)}`), c.since ? sinceText(c.since) : null].filter(Boolean).join(' · ')) : null),
    all,
    h('label', { class: 'field' }, h('span', { class: 'lbl' }, t('Ou tapez ce que vous avez compté', 'Or type what you counted')),
      h('span', { class: 'with-unit' }, input, h('i', {}, fmtMoney(0).replace(/[\d\s.,]/g, ''))),
      h('small', { class: 'muted' }, t('Sans le fond de caisse du début de service.', 'Without the float from the start of the service.'))),
    gap, error),
    actions: [save],
  });
  if (!matchMedia('(pointer: coarse)').matches) input.focus();
}

/** What each person sold (one day next to the closing, or a period in the reports). */
export function salesList({ people, fees }) {
  if (!people.length) return h('p', { class: 'muted' }, t('Aucune vente ce jour-là.', 'No sales that day.'));
  const top = Math.max(1, ...people.map((p) => p.sold));
  return h('div', { class: 'pp-list' }, ...people.map((p) => h('div', { class: 'pp-row' }, face(nobody(p)),
    h('div', { class: 'pp-who' }, h('b', {}, nobody(p)), h('small', {}, [
      state.meta?.company?.profile?.type === 'rental' ? t(plural(p.orders, 'location', 'locations'), plural(p.orders, 'rental', 'rentals')) : state.meta?.company?.profile?.type === 'hotel' ? t(plural(p.orders, 'séjour', 'séjours'), plural(p.orders, 'stay', 'stays')) : t(plural(p.orders, 'commande', 'commandes'), plural(p.orders, 'order', 'orders')),
      p.cancelled ? `${t(plural(p.cancelled, 'annulation', 'annulations'), plural(p.cancelled, 'cancellation', 'cancellations'))} (${fmtMoney(p.cancelledAmount)})` : null,
      p.discounts ? `${t('remises', 'discounts')} ${fmtMoney(p.discounts)}` : null,
      p.offered ? `${t('offerts', 'free items')} ${fmtMoney(p.offered)}` : null].filter(Boolean).join(' · '))),
    h('div', { class: 'pp-sum' }, h('b', {}, fmtMoney(p.sold))),
    h('span', { class: 'fig-gauge' }, h('i', { style: { width: `${(p.sold / top) * 100}%` } })))), feesLine(fees));
}
const feesLine = (fees) => (fees ? h('p', { class: 'muted small' }, t(`Frais de livraison, comptés à part : ${fmtMoney(fees)}`, `Delivery fees, counted apart: ${fmtMoney(fees)}`)) : null);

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
      till.map((p) => [collector(p), fmtMoney(p.expected), p.count ? fmtMoney(p.count.counted) : '—', !p.count ? '—' : p.count.since ? t('à recompter', 'count again') : signedMoney(p.count.gap)])),
    ...sheet(t('Ventes par serveur', 'Sales per server'), ['', t('Commandes', 'Orders'), t('Vendu', 'Sold')], sales.people.map((p) => [nobody(p), p.orders, fmtMoney(p.sold)])),
  ];
}
