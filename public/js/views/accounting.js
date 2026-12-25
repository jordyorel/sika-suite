// The accounting space (src/accounting.js): what was sold, collected and counted, to read; the
// expenses, to write down; everything as an Excel file. The accountant's account opens this alone.
import { get, post, put, del, state, t, lbl, fmtMoney, fmtDate, fmtDateTime, fmtTime, isoDay, serviceDay, METHOD_LABEL, ROLE_LABEL } from '../core.js';
import { h, icon, pageHead, dateRange, cardHead, listRows, tile, badge, empty, loading, toast, toastError, clear, table, openModal, confirmDialog, download, filePick, fieldControl, readFileField, readImageField } from '../ui.js';
import { isIOS } from '../platform.js';
import { jobName } from './team.js';
import { printInvoice } from './hospitality.js';
import { ledgerPage } from './ledger.js';
import { hero, columns, splitBar, payMethods, daysBetween, dayMonth, longDay, monthName } from './figures.js';

const PROVIDER = { mtn: 'MTN MoMo', airtel: 'Airtel Money' };
const methodName = (x) => PROVIDER[x.provider] || lbl(METHOD_LABEL[x.method]) || x.method;
const PAID_WITH = ['cash', 'mobile', 'transfer', 'card'];
const gapText = (gap) => (gap === 0 ? t('Juste', 'Exact') : gap > 0 ? `+ ${fmtMoney(gap)}` : `− ${fmtMoney(-gap)}`);
const gapTone = (gap) => (gap === 0 ? 'ok' : gap < 0 ? 'danger' : 'warn');

/* ---------- The period: kept from one page of the space to the next ---------- */
const monthOf = (back) => {
  const [y, m] = serviceDay().split('-').map(Number);
  const day = (d) => d.toISOString().slice(0, 10);
  return [day(new Date(Date.UTC(y, m - 1 - back, 1))), back ? day(new Date(Date.UTC(y, m - back, 0))) : serviceDay()];
};
const PRESETS = [
  ['month', () => t('Ce mois', 'This month'), () => monthOf(0)],
  ['last', () => t('Mois dernier', 'Last month'), () => monthOf(1)],
  ['year', () => t('Cette année', 'This year'), () => [`${serviceDay().slice(0, 4)}-01-01`, serviceDay()]],
];
let chosen = { key: 'month' };
/** Salaries go by the month, on their own page. */
let month = null;
const monthDays = (m) => { const [y, n] = m.split('-').map(Number); return [`${m}-01`, new Date(Date.UTC(y, n, 0)).toISOString().slice(0, 10)]; };
const range = () => (chosen.key ? PRESETS.find(([k]) => k === chosen.key)[2]() : [chosen.from, chosen.to]);
const query = ([from, to] = range()) => { return `from=${from}&to=${to}`; };

function periodBar(onChange) {
  const from = h('input', { type: 'date', 'aria-label': t('Du', 'From') });
  const to = h('input', { type: 'date', 'aria-label': t('Au', 'To') });
  const quick = h('div', { class: 'segmented' });
  const draw = () => {
    [from.value, to.value] = range();
    pick.update();
    clear(quick).append(...PRESETS.map(([key, label]) => h('button', { type: 'button', class: `seg${chosen.key === key ? ' on' : ''}`, 'aria-pressed': String(chosen.key === key), onclick: () => { chosen = { key }; draw(); onChange(); } }, label())));
  };
  const pick = dateRange(from, to, () => {
    if (!from.value || !to.value) return;
    if (from.value > to.value) return toast(t('La date de début est après la date de fin.', 'The start date is after the end date.'), 'err');
    chosen = { from: from.value, to: to.value };
    draw();
    onChange();
  });
  draw();
  return h('div', { class: 'toolbar' }, quick, pick);
}

/* ---------- Excel ---------- */
async function exportExcel(base, btn, days = range(), ohada = false) {
  btn.disabled = true;
  try {
    const res = await fetch(`${base}/accounting/${ohada ? 'ledger/' : ''}export?${query(days)}`, { headers: { Authorization: `Bearer ${state.token}` } });
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error?.message || t('Export impossible', 'Export failed'));
    const [from, to] = days;
    const name = `${ohada ? 'ohada' : t('comptabilite', 'accounts')}-${from}_${to}.xlsx`;
    const file = new File([await res.blob()], name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    // iPhone and iPad: the share sheet (Files, Mail, WhatsApp…); an installed app has no downloads there.
    if (isIOS && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (err) { if (err.name === 'AbortError') return; }
    }
    download(name, file);
    toast(t('Fichier Excel téléchargé', 'Excel file downloaded'));
  } catch (err) { toastError(err); } finally { btn.disabled = false; }
}

/* ---------- Pages ---------- */
const PAGES = {
  acc: { title: () => t('Résumé', 'Summary'), draw: summary },
  'acc-sales': { title: () => t('Journal des ventes', 'Sales journal'), draw: sales },
  'acc-payments': { title: () => t('Encaissements', 'Payments'), draw: payments },
  'acc-closings': { title: () => t('Clôtures de caisse', 'Till closings'), draw: closings },
  'acc-invoices': { title: () => t('Factures émises', 'Invoices issued'), draw: invoices },
  'acc-expenses': { title: () => t('Dépenses', 'Expenses'), draw: expenses },
  'acc-salaries': { title: () => t('Salaires', 'Salaries'), draw: salaries },
  'acc-ohada': { title: () => t('Livres OHADA', 'OHADA books'), draw: (c) => ledgerPage({ ...c, query: query() }) },
};

export async function accountingPage(ctx) {
  const page = PAGES[ctx.page];
  const base = `/api/m/${ctx.mod.id}`;
  const host = h('div', { class: 'stack acc' });
  let turn = 0;
  const load = async () => {
    const mine = turn += 1;
    clear(host).append(loading());
    try {
      const nodes = await page.draw({ ctx, base, load });
      if (mine === turn) clear(host).append(...nodes.filter(Boolean));
    } catch (err) { if (mine === turn) clear(host).append(empty(err.message)); }
  };
  ctx.content.append(
    pageHead(page.title(),
      h('button', { class: 'btn', type: 'button', onclick: (e) => exportExcel(base, e.currentTarget, ctx.page === 'acc-salaries' ? monthDays(month) : range(), ctx.page === 'acc-ohada') }, icon('download'), t('Export Excel', 'Excel export')),
      ctx.page === 'acc-expenses' ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => expenseForm(base, null, load) }, icon('plus'), t('Ajouter une dépense', 'Add an expense')) : null),
    ctx.page === 'acc-salaries' ? monthBar(load) : periodBar(load), host);
  await load();
}

const card = (title, iconName, ...body) => h('div', { class: 'card' }, title ? cardHead(iconName, title) : null, ...body);
const shownOnly = (rows, count) => (count > rows.length ? h('p', { class: 'muted small' }, t(`Les ${rows.length} plus récents sur ${count}. L’export Excel les contient tous.`, `The latest ${rows.length} of ${count}. The Excel export has them all.`)) : null);
const money = (label, get_) => ({ label, className: 'right', render: (r) => fmtMoney(get_(r)) });

/** Day by day; month by month when the period is long. lists: one per series, [{ date, total }]. */
function perPeriod(lists) {
  const [from, to] = range();
  const days = daysBetween(from, to);
  const long = days.length > 62;
  const key = (d) => (long ? d.slice(0, 7) : d);
  const sums = lists.map((list) => { const m = new Map(); for (const x of list) m.set(key(x.date), (m.get(key(x.date)) || 0) + x.total); return m; });
  return [...new Set(days.map(key))].map((k) => ({
    label: long ? new Date(`${k}-15T12:00:00`).toLocaleDateString(state.lang === 'en' ? 'en-GB' : 'fr-FR', { month: 'short' }).replace('.', '') : dayMonth(k),
    title: long ? monthName(k) : longDay(k), values: sums.map((m) => m.get(k) || 0) }));
}
const byMethod = (p) => payMethods(p.totals.filter((x) => x.total > 0).map((x) => ({ key: x.provider || x.method, value: x.total, note: [t(`${x.payments} ${x.payments > 1 ? 'paiements' : 'paiement'}`, `${x.payments} ${x.payments > 1 ? 'payments' : 'payment'}`), x.refunded ? `${t('remboursé', 'refunded')} ${fmtMoney(x.refunded)}` : null].filter(Boolean).join(' · ') })));

async function summary({ ctx, base, load }) {
  const [s, p, e] = await Promise.all(['sales', 'payments', 'expenses'].map((x) => get(`${base}/accounting/${x}?${query()}`)));
  const go = (page) => `#/app/${ctx.mod.id}/${page}`;
  return [
    hero({
      label: t('Reste après dépenses', 'Left after expenses'), value: fmtMoney(p.total - e.paidOut),
      side: [
        { label: t('Vendu', 'Sold'), value: fmtMoney(s.totals.total), href: go('acc-sales') },
        { label: t('Encaissé', 'Received'), value: fmtMoney(p.total), href: go('acc-payments') },
        { label: t('Dépenses payées', 'Expenses paid'), value: fmtMoney(e.paidOut), href: go('acc-expenses') }],
    }),
    card(t('Entrées et sorties d’argent', 'Money in and out'), 'chart',
      p.total || e.paidOut ? columns(perPeriod([p.days, e.paidDays]), { series: [{ name: t('Encaissé', 'Received') }, { name: t('Dépenses', 'Expenses') }], height: 210 }) : empty(t('Rien sur cette période.', 'Nothing in this period.'), 'chart')),
    e.due.length ? dueCard(base, e, load) : null,
    h('div', { class: 'acc-two' },
      card(t('Entrées par moyen de paiement', 'Money in, by payment method'), 'wallet', p.totals.length ? byMethod(p) : empty(t('Aucun encaissement.', 'No payments.'), 'cash')),
      card(t('Dépenses par catégorie', 'Expenses by category'), 'tag', e.kinds.length ? bars(e.kinds.map((x) => [lbl(e.labels[x.kind]), x.total])) : (() => {
        const none = empty(t('Aucune dépense.', 'No expenses.'), 'wallet');
        none.append(h('button', { class: 'btn', type: 'button', onclick: () => expenseForm(base, null, load) }, icon('plus'), t('Ajouter une dépense', 'Add an expense')));
        return none;
      })())),
  ];
}
function bars(rows) {
  const total = rows.reduce((n, [, v]) => n + v, 0) || 1;
  return h('div', { class: 'acc-bars' }, ...rows.map(([label, v]) => h('div', {}, h('span', {}, label), h('span', { class: 'pay-sum' }, h('b', {}, fmtMoney(v)), h('small', {}, `${Math.round((v / total) * 100)} %`)), h('i', {}, h('span', { style: { width: `${(v / total) * 100}%` } })))));
}

async function sales({ base }) {
  const s = await get(`${base}/accounting/sales?${query()}`);
  if (!s.days.length) return [empty(t('Aucune vente sur cette période.', 'No sales in this period.'), 'chart')];
  return [
    hero({ label: t('Total des ventes TTC', 'Total sales incl. tax'), value: fmtMoney(s.totals.total), side: [
      { label: t('Total HT', 'Total before tax'), value: fmtMoney(s.totals.net) }, { label: t('TVA', 'Tax'), value: fmtMoney(s.totals.tax) },
      { label: t('Remises et offerts', 'Discounts and offered'), value: fmtMoney(s.totals.discounts) }, { label: t('Factures', 'Invoices'), value: s.totals.invoices }],
    chart: columns(perPeriod([s.days]), { light: true, height: 150 }) }),
    card(t('Par journée', 'By day'), 'calendar', table([
      { label: t('Journée', 'Day'), render: (r) => fmtDate(r.date) },
      { label: t('Factures', 'Invoices'), className: 'right', render: (r) => r.invoices },
      money(t('HT', 'Before tax'), (r) => r.net), money(t('TVA', 'Tax'), (r) => r.tax), money(t('TTC', 'Incl. tax'), (r) => r.total), money(t('Remises', 'Discounts'), (r) => r.discounts),
    ], [...s.days].reverse(), { line: (r) => ({ title: fmtDate(r.date), sub: [t(`${r.invoices} ${r.invoices > 1 ? 'factures' : 'facture'}`, `${r.invoices} ${r.invoices > 1 ? 'invoices' : 'invoice'}`), `${t('TVA', 'Tax')} ${fmtMoney(r.tax)}`].join(' · '), value: fmtMoney(r.total), note: r.discounts ? `− ${fmtMoney(r.discounts)}` : null }) })),
  ];
}

async function payments({ base }) {
  const p = await get(`${base}/accounting/payments?${query()}`);
  if (!p.rows.length) return [empty(t('Aucun encaissement sur cette période.', 'No payments in this period.'), 'cash')];
  return [
    hero({ label: t('Total encaissé', 'Total received'), value: fmtMoney(p.total), side: [
      { label: t('Paiements', 'Payments'), value: p.count }, { label: t('Remboursé', 'Refunded'), value: fmtMoney(p.totals.reduce((n, x) => n + x.refunded, 0)) }],
    chart: columns(perPeriod([p.days]), { light: true, height: 150 }) }),
    card(t('Par moyen de paiement', 'By payment method'), 'wallet', byMethod(p)),
    card(t('Détail', 'Details'), 'cash', shownOnly(p.rows, p.count), table([
      { label: t('Date', 'Date'), render: (r) => fmtDateTime(r.at) },
      { label: t('Commande', 'Order'), render: (r) => `${r.order} · ${r.place}` },
      { label: t('Moyen', 'Method'), render: (r) => methodName(r) },
      { label: t('Référence', 'Reference'), render: (r) => r.reference || '—' },
      { label: t('Reçu par', 'Received by'), render: (r) => r.by || '—' },
      { label: t('Montant', 'Amount'), className: 'right', render: (r) => (r.refund ? h('span', { class: 'gap-short' }, `− ${fmtMoney(-r.amount)}`) : fmtMoney(r.amount)) },
    ], p.rows, { line: (r) => ({ title: r.place || r.order, sub: [r.order, methodName(r), r.reference].filter(Boolean).join(' · '), tags: [h('small', {}, [fmtDateTime(r.at), r.by].filter(Boolean).join(' · '))], value: r.refund ? h('span', { class: 'gap-short' }, `− ${fmtMoney(-r.amount)}`) : fmtMoney(r.amount) }) })),
  ];
}

async function closings({ base }) {
  const days = await get(`${base}/accounting/closings?${query()}`);
  if (!days.length) return [empty(t('Aucune journée sur cette période.', 'No day in this period.'), 'lock')];
  const loc = state.lang === 'en' ? 'en-GB' : 'fr-FR';
  const top = Math.max(1, ...days.map((d) => d.total));
  const waiting = days.filter((d) => d.waiting).length;
  const gaps = days.filter((d) => d.gap !== null).reduce((n, d) => n + d.gap, 0);
  const row = (r) => {
    const d = new Date(`${r.date}T12:00:00`);
    return h(r.people.length ? 'button' : 'div', { class: 'day-row', type: r.people.length ? 'button' : null, onclick: r.people.length ? () => closingDetail(r) : null },
      h('span', { class: 'day-date' }, h('b', {}, String(d.getDate())), h('small', {}, d.toLocaleDateString(loc, { weekday: 'short' }).replace('.', ''))),
      h('span', { class: 'day-main' },
        h('span', { class: 'day-bar', style: { width: `${(r.total / top) * 100}%` }, 'aria-hidden': 'true' }, h('i', { style: { flexGrow: String(Math.max(0, r.cash)) } }), h('i', { class: 'rest', style: { flexGrow: String(Math.max(0, r.total - r.cash)) } })),
        h('small', {}, `${t('Espèces', 'Cash')} ${fmtMoney(r.cash)}`)),
      h('span', { class: 'day-end' }, h('b', {}, fmtMoney(r.total)), r.waiting ? h('small', { class: 'day-state' }, t('À compter', 'Not counted')) : r.gap !== null ? h('small', { class: `day-state ${gapTone(r.gap)}` }, gapText(r.gap)) : null),
      r.people.length ? icon('next', 'mg-row-go') : h('span', {}));
  };
  // Month by month when the period is long.
  const months = new Map();
  for (const d of days) { const k = d.date.slice(0, 7); months.set(k, [...(months.get(k) || []), d]); }
  return [
    hero({ label: t('Encaissé', 'Received'), value: fmtMoney(days.reduce((n, d) => n + d.total, 0)), side: [
      { label: t('En espèces', 'In cash'), value: fmtMoney(days.reduce((n, d) => n + d.cash, 0)) },
      { label: t('Écarts de caisse', 'Till differences'), value: gaps ? gapText(gaps) : fmtMoney(0) },
      { label: t('Journées à compter', 'Days to count'), value: waiting }] }),
    h('div', { class: 'day-key' }, h('span', {}, h('i', {}), t('Espèces', 'Cash')), h('span', {}, h('i', { class: 'rest' }), t('Autres paiements', 'Other payments'))),
    ...[...months].map(([m, list]) => h('section', { class: 'card day-list' }, months.size > 1 ? h('h3', {}, monthName(m)) : null, ...list.map(row)))];
}
function closingDetail(d) {
  openModal({ title: t(`Clôture du ${fmtDate(d.date)}`, `Closing of ${fmtDate(d.date)}`), wide: true, body: h('div', { class: 'stack' }, table([
    { label: t('Personne', 'Person'), render: (r) => h('b', {}, r.name || t('Non signé', 'Not signed')) },
    money(t('Attendu', 'Expected'), (r) => r.expected),
    { label: t('Compté', 'Counted'), className: 'right', render: (r) => (r.counted === null ? '—' : fmtMoney(r.counted)) },
    { label: t('Écart', 'Difference'), className: 'right', render: (r) => (r.gap === null ? '—' : badge(gapText(r.gap), gapTone(r.gap))) },
    ...(d.people.some((r) => r.since) ? [money(t('Encaissé depuis', 'Taken since'), (r) => r.since)] : []),
    { label: t('Compté par', 'Counted by'), render: (r) => (r.countedAt ? `${r.countedBy} · ${fmtTime(r.countedAt)}` : '—') },
  ], d.people, { line: (r) => ({ title: r.name || t('Non signé', 'Not signed'), sub: `${t('Attendu', 'Expected')} ${fmtMoney(r.expected)}`, tags: r.countedAt ? [h('small', {}, `${r.countedBy} · ${fmtTime(r.countedAt)}`)] : null, value: r.counted === null ? '—' : fmtMoney(r.counted), note: r.gap === null ? null : badge(gapText(r.gap), gapTone(r.gap)) }) })) });
}

async function invoices({ ctx, base }) {
  const r = await get(`${base}/accounting/invoices?${query()}`);
  if (!r.rows.length) return [empty(t('Aucune facture sur cette période.', 'No invoices in this period.'), 'invoice')];
  return [card(null, null, shownOnly(r.rows, r.count), table([
    { label: t('Numéro', 'Number'), render: (x) => h('b', {}, x.number) },
    { label: t('Date', 'Date'), render: (x) => fmtDateTime(x.at) },
    { label: t('Client', 'Customer'), render: (x) => x.customer || t('Comptoir', 'Walk-in') },
    money(t('HT', 'Before tax'), (x) => x.net), money(t('TVA', 'Tax'), (x) => x.tax), money(t('TTC', 'Incl. tax'), (x) => x.total),
    { label: '', className: 'right', render: (x) => h('button', { class: 'btn btn-sm', type: 'button', onclick: () => printInvoice(ctx, x.id) }, icon('eye'), t('Voir', 'View')) },
  ], r.rows, { line: (x) => ({ title: x.number, sub: `${x.customer || t('Comptoir', 'Walk-in')} · ${fmtDateTime(x.at)}`, value: fmtMoney(x.total), note: x.tax ? `${t('TVA', 'Tax')} ${fmtMoney(x.tax)}` : null, onclick: () => printInvoice(ctx, x.id) }) }))];
}

/* ---------- Expenses ---------- */
const late = (e) => e.left > 0 && e.dueDate && e.dueDate < isoDay();
const stateOf = (e) => (e.left <= 0 ? badge(t('Payée', 'Paid'), 'ok') : badge(e.paid > 0 ? t(`Reste ${fmtMoney(e.left)}`, `${fmtMoney(e.left)} left`) : t('À payer', 'To pay'), late(e) ? 'danger' : 'warn'));

async function expenses({ base, load }) {
  const e = await get(`${base}/accounting/expenses?${query()}`);
  if (!e.rows.length) return [e.due.length ? dueCard(base, e, load) : null, h('div', { class: 'card' }, empty(t('Aucune dépense sur cette période.', 'No expenses in this period.'), 'wallet'))];
  const left = e.rows.reduce((n, r) => n + r.left, 0);
  const days = new Map();
  for (const r of e.rows) days.set(r.date, [...(days.get(r.date) || []), r]);
  return [
    hero({ label: t('Dépenses de la période', 'Expenses of the period'), value: fmtMoney(e.total), side: [
      { label: t('Payé', 'Paid'), value: fmtMoney(e.total - left) }, { label: t('Reste à payer', 'Left to pay'), value: fmtMoney(left) }, { label: t('Dépenses', 'Expenses'), value: e.rows.length }] }),
    e.due.length ? dueCard(base, e, load) : null,
    card(t('Où part l’argent', 'Where the money goes'), 'tag', splitBar(e.kinds.map((x) => ({ name: lbl(e.labels[x.kind]), value: x.total })))),
    h('div', { class: 'exp-days' }, ...[...days].map(([d, rows]) => h('section', {}, h('div', { class: 'mg-group-head' }, h('h3', {}, longDay(d)), rows.length > 1 ? h('span', {}, fmtMoney(rows.reduce((n, r) => n + r.amount, 0))) : null),
      listRows(rows.map((r) => ({
        lead: tile(icon(KIND_ICON[r.kind] || 'receipt')), title: r.supplier || r.label || lbl(e.labels[r.kind]), sub: [lbl(e.labels[r.kind]), r.supplier ? r.label : ''].filter(Boolean).join(' · '),
        value: fmtMoney(r.amount), note: r.left > 0 ? stateOf(r) : null, onclick: () => expenseForm(base, r, load, e),
        actions: r.proof ? [h('button', { class: 'icon-btn', type: 'button', title: t('Justificatif', 'Receipt'), 'aria-label': t('Justificatif', 'Receipt'), onclick: () => showProof(base, r) }, icon('image'))] : null,
      })))))),
  ];
}
const KIND_ICON = { goods: 'box', rent: 'home', utilities: 'flame', phone: 'mobile', transport: 'scooter', repairs: 'gear', equipment: 'briefcase', salaries: 'users', taxes: 'building', fees: 'doc', other: 'receipt' };
/** What is owed, one card per supplier, the most urgent first. */
function dueCard(base, e, load) {
  return h('section', { class: 'owe' }, h('div', { class: 'till-title' }, h('h3', {}, t('À payer', 'To pay')), h('span', { class: 'till-due' }, fmtMoney(e.dueTotal))),
    h('div', { class: 'due-grid' }, ...e.due.map((r) => h('article', { class: `due${late(r) ? ' late' : ''}` },
      h('div', { class: 'due-top' }, icon(KIND_ICON[r.kind] || 'receipt'), h('b', {}, r.supplier || r.label || lbl(e.labels[r.kind]))),
      h('div', { class: 'due-sum' }, h('b', {}, fmtMoney(r.left)), h('small', {}, r.dueDate ? `${t(`Avant le ${fmtDate(r.dueDate)}`, `By ${fmtDate(r.dueDate)}`)}${late(r) ? t(' · en retard', ' · late') : ''}` : lbl(e.labels[r.kind]))),
      h('button', { class: 'btn btn-soft', type: 'button', onclick: () => payForm(base, r, load) }, t('Payer', 'Pay'))))));
}

/** Two or more choices side by side; returns the node and the current value. */
function choice(options, value, onChange) {
  const el = h('div', { class: `segmented acc-choice n${options.length}` });
  const draw = () => clear(el).append(...options.map(([v, label]) => h('button', { type: 'button', class: `seg${v === value ? ' on' : ''}`, 'aria-pressed': String(v === value), onclick: () => { value = v; draw(); onChange?.(); } }, label)));
  draw();
  return { el, value: () => value };
}
const field = (label, el, wide) => h('label', { class: `field${wide ? ' wide' : ''}` }, h('span', { class: 'lbl' }, label), el);
const group = (label, el) => h('div', { class: 'field wide', role: 'group', 'aria-label': label }, h('span', { class: 'lbl' }, label), el);
const amountInput = (value) => h('input', { type: 'number', inputmode: 'decimal', min: 0, step: 'any', value: value ?? '' });
const methods = () => PAID_WITH.map((m) => [m, m === 'card' ? t('Carte', 'Card') : lbl(METHOD_LABEL[m])]);
const FIELD = { amount: () => t('Vérifiez le montant.', 'Check the amount.'), date: () => t('Choisissez la date.', 'Choose the date.'), kind: () => t('Choisissez la catégorie.', 'Choose the category.'), tax: () => t('La TVA doit être plus petite que le montant.', 'The tax must be below the amount.'), dueDate: () => t('Vérifiez la date limite.', 'Check the due date.'), proof: () => t('Le justificatif doit être une photo ou un PDF de 1,5 Mo au plus.', 'The receipt must be a picture or a PDF of 1.5 MB at most.') };
const explain = (err) => { const f = Object.keys(err.details?.fields || {})[0]; toast(FIELD[f]?.() || err.message, 'err'); };

const newKey = () => crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}-expense`;
async function expenseForm(base, e, load, known) {
  let info = known;
  try { info ||= await get(`${base}/accounting/expenses?${query()}`); } catch (err) { return toastError(err); }
  const clientKey = newKey();
  const amount = amountInput(e?.amount);
  const date = h('input', { type: 'date', value: e?.date || isoDay() });
  const kind = fieldControl({ name: 'kind', type: 'select', required: true, options: Object.entries(info.labels).map(([v, l]) => ({ v, ...l })) }, e?.kind || 'goods');
  const supplier = h('input', { value: e?.supplier || '', maxlength: 120, list: 'acc-suppliers', autocomplete: 'off', placeholder: t('Ex. Brasseries du Congo', 'E.g. City Brewery') });
  const label = h('input', { value: e?.label || '', maxlength: 200, autocomplete: 'off', placeholder: t('Ex. 20 casiers de bière', 'E.g. 20 crates of beer') });
  const reference = h('input', { value: e?.reference || '', maxlength: 80, autocomplete: 'off' });
  const tax = amountInput(e?.tax || '');
  const due = h('input', { type: 'date', value: e?.dueDate || '' });
  const file = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,application/pdf' });
  let removed = false;
  file.addEventListener('change', () => { removed = false; });
  const how = choice(methods(), 'cash');
  const paid = choice([['yes', t('Déjà payée', 'Already paid')], ['no', t('À payer plus tard', 'To pay later')]], 'yes', () => draw());
  const howRow = group(t('Payée avec', 'Paid with'), how.el);
  const dueRow = field(t('À payer avant le (facultatif)', 'Due by (optional)'), due, true);
  const draw = () => { howRow.hidden = paid.value() !== 'yes'; dueRow.hidden = paid.value() === 'yes'; };
  if (e) { howRow.hidden = true; dueRow.hidden = e.left <= 0; } else draw();
  const save = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
    save.disabled = true;
    try {
      const f = file.files[0];
      const proof = f ? (f.type === 'application/pdf' ? await readFileField(file) : await readImageField(file, { maxSide: 1600 })) : null;
      const body = { amount: amount.value, date: date.value, kind: kind.value, supplier: supplier.value, label: label.value, reference: reference.value, tax: tax.value, dueDate: dueRow.hidden ? null : due.value || null, ...(proof ? { proof } : removed ? { proof: null } : {}) };
      if (e) await put(`${base}/accounting/expenses/${e.id}`, body);
      else await post(`${base}/accounting/expenses`, { ...body, clientKey, ...(paid.value() === 'yes' ? { payment: { method: how.value() } } : {}) });
      modal.close();
      toast(t('Dépense enregistrée', 'Expense saved'));
      load();
    } catch (err) { explain(err); save.disabled = false; }
  } }, t('Enregistrer', 'Save'));
  const remove = e ? h('button', { class: 'btn btn-ghost mg-delete', type: 'button', onclick: async () => {
    if (!await confirmDialog(t('Supprimer cette dépense ? Elle ne comptera plus dans les totaux.', 'Delete this expense? It will no longer count in the totals.'), { okLabel: t('Supprimer', 'Delete') })) return;
    try { await del(`${base}/accounting/expenses/${e.id}`); modal.close(); toast(t('Dépense supprimée', 'Expense deleted')); load(); } catch (err) { toastError(err); }
  } }, icon('trash'), t('Supprimer', 'Delete')) : null;
  const modal = openModal({
    title: e ? t('Modifier la dépense', 'Edit the expense') : t('Ajouter une dépense', 'Add an expense'), wide: true,
    body: h('div', { class: 'form-grid' },
      field(`${t('Montant payé ou à payer', 'Amount paid or to pay')} *`, amount), field(`${t('Date', 'Date')} *`, date),
      field(`${t('Catégorie', 'Category')} *`, kind), field(t('Fournisseur ou personne', 'Supplier or person'), supplier),
      field(t('Détail', 'Details'), label, true),
      e ? null : group(t('Paiement', 'Payment'), paid.el), howRow, dueRow,
      h('label', { class: 'field wide' }, h('span', { class: 'lbl' }, t('Photo ou PDF du justificatif', 'Picture or PDF of the receipt')),
        filePick(file, { wide: true, hint: t('Photo ou PDF, 1,5 Mo au plus', 'Picture or PDF, 1.5 MB at most'), name: e?.proof?.name || '', onRemove: e?.proof ? () => { removed = true; } : null })),
      field(t('Numéro de la facture (facultatif)', 'Bill number (optional)'), reference), field(t('dont TVA (facultatif)', 'including tax (optional)'), tax),
      h('datalist', { id: 'acc-suppliers' }, ...info.suppliers.map((s) => h('option', { value: s })))),
    actions: [remove, h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, t('Annuler', 'Cancel')), save].filter(Boolean),
  });
  if (!e) amount.focus();
}

/* ---------- Salaries ---------- */
function monthBar(onChange) {
  month ||= serviceDay().slice(0, 7);
  const label = h('b', { 'aria-live': 'polite' }, monthName(month));
  const move = (n) => () => {
    const [y, m] = month.split('-').map(Number);
    month = new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
    label.textContent = monthName(month);
    onChange();
  };
  return h('div', { class: 'toolbar acc-month' },
    h('button', { class: 'btn', type: 'button', 'aria-label': t('Mois précédent', 'Previous month'), onclick: move(-1) }, icon('arrowLeft')), label,
    h('button', { class: 'btn acc-next', type: 'button', 'aria-label': t('Mois suivant', 'Next month'), onclick: move(1) }, icon('arrowLeft')));
}
const jobOf = (p) => (['owner', 'accountant', 'driver', 'manager'].includes(p.job) ? lbl(ROLE_LABEL[p.job]) : p.job ? jobName(p.job) : t('N’est plus dans l’équipe', 'No longer in the team'));

async function salaries({ base, load }) {
  const owner = state.meta.user.perms.includes('*');
  const s = await get(`${base}/accounting/salaries?month=${month}`);
  // The owner's own salary: only if they want one. Nobody else sees this choice.
  const mine = s.me && s.rows.find((p) => p.id === s.me.id && p.salary);
  const own = s.me && !mine ? h('div', { class: 'card acc-own' }, tile(icon('wallet')), h('div', {}, h('b', {}, t('Votre salaire', 'Your salary')), h('p', { class: 'muted small' }, t('Facultatif', 'Optional'))),
    h('button', { class: 'btn', type: 'button', onclick: () => salaryForm(base, { ...s.me, own: true }, load) }, t('Me verser un salaire', 'Pay myself a salary'))) : null;
  if (!s.rows.length) return [own, empty(t('Personne dans l’équipe. Le propriétaire ajoute l’équipe dans « Équipe & codes PIN ».', 'Nobody in the team. The owner adds the team in “Team & PIN codes”.'), 'users')];
  const missing = s.rows.filter((p) => !p.salary && p.active && !p.owner).length;
  return [
    hero({ label: t(`Reste à payer, ${monthName(month).toLowerCase()}`, `Left to pay, ${monthName(month)}`), value: fmtMoney(s.totals.left), side: [
      { label: t('Salaires du mois', 'Salaries of the month'), value: fmtMoney(s.totals.salary) }, { label: t('Déjà payé', 'Already paid'), value: fmtMoney(s.totals.paid) }, { label: t('Primes', 'Bonuses'), value: fmtMoney(s.totals.bonus) }],
    chart: s.totals.salary ? h('span', { class: 'fig-gauge light' }, h('i', { style: { width: `${Math.min(100, (s.totals.paid / s.totals.salary) * 100)}%` } })) : null }),
    missing && !owner ? h('div', { class: 'notice' }, icon('users'), h('span', {}, t(`${missing} ${missing > 1 ? 'personnes n’ont' : 'personne n’a'} pas encore de salaire. Le propriétaire doit le fixer depuis son compte.`, `${missing} without a salary yet. The owner sets it from their account.`))) : null,
    h('div', { class: 'team-grid' }, ...s.rows.map((p) => h('article', { class: `card team-card pay-card${p.active ? '' : ' off'}` },
      h('div', { class: 'team-top' }, tile(p.name.slice(0, 1).toUpperCase(), 'round'), h('div', { class: 'team-info' }, h('b', {}, p.name), h('small', {}, jobOf(p))),
        p.salary && !p.left ? badge(t('Payé', 'Paid'), 'ok') : null),
      p.salary ? h('div', { class: 'pay-line' }, h('b', {}, fmtMoney(p.salary)), h('small', {}, p.left ? t(`Reste ${fmtMoney(p.left)}`, `${fmtMoney(p.left)} left`) : ''),
        h('span', { class: 'fig-gauge' }, h('i', { style: { width: `${Math.min(100, ((p.salary - p.left) / p.salary) * 100)}%` } }))) : h('div', { class: 'pay-line none' }, h('small', {}, t('Salaire à fixer', 'Salary not set'))),
      p.payments.length ? h('div', { class: 'pay-done' }, ...p.payments.map((x) => h('small', {}, h('span', {}, `${x.bonus ? t('Prime', 'Bonus') : t('Payé', 'Paid')} · ${fmtDate(x.date)}`), h('span', {}, fmtMoney(x.amount))))) : null,
      p.active ? h('div', { class: 'team-actions' },
        p.left ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => salaryPay(base, p, load) }, t('Payer', 'Pay')) : null,
        owner ? h('button', { class: `btn${p.salary ? '' : ' btn-soft'}`, type: 'button', onclick: () => salaryForm(base, { ...p, own: p.id === s.me?.id }, load) }, p.salary ? t('Changer', 'Change') : t('Fixer le salaire', 'Set the salary')) : null,
        p.left ? null : h('button', { class: 'btn', type: 'button', onclick: () => salaryPay(base, p, load) }, t('Prime', 'Bonus'))) : null))),
    own,
  ];
}
function salaryForm(base, p, load) {
  const amount = amountInput(p.salary || '');
  const send = async (value, done) => {
    save.disabled = true;
    try { await put(`${base}/accounting/salaries/${p.id}`, { amount: value, month }); modal.close(); toast(done); load(); } catch (err) { explain(err); save.disabled = false; }
  };
  const save = h('button', { class: 'btn btn-primary', type: 'button', onclick: () => send(amount.value, t('Salaire enregistré', 'Salary saved')) }, t('Enregistrer', 'Save'));
  const stop = p.own && p.salary ? h('button', { class: 'btn', type: 'button', onclick: () => send(0, t('Vous n’avez plus de salaire à partir de ce mois', 'No more salary for you from this month')) }, t('Ne plus me verser de salaire', 'Stop paying myself')) : null;
  const modal = openModal({ title: p.own ? t('Votre salaire', 'Your salary') : t(`Salaire de ${p.name}`, `${p.name}’s salary`), body: h('div', { class: 'stack' }, field(t('Salaire par mois', 'Salary per month'), amount),
    h('p', { class: 'muted small' }, t(`Compte à partir de ${monthName(month).toLowerCase()}. Les mois d’avant ne changent pas.`, `Counts from ${monthName(month)}. The months before do not change.`)), stop),
  actions: [h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, t('Annuler', 'Cancel')), save] });
  amount.focus();
}
function salaryPay(base, p, load) {
  const clientKey = newKey();
  const amount = amountInput(p.left || '');
  const date = h('input', { type: 'date', value: isoDay() });
  const how = choice(methods(), 'cash');
  const note = h('p', { class: 'muted wide' });
  const what = choice([['salary', t('Salaire ou avance', 'Salary or advance')], ['bonus', t('Prime', 'Bonus')]], p.left ? 'salary' : 'bonus', () => { amount.value = what.value() === 'salary' ? p.left : ''; draw(); });
  const draw = () => { note.textContent = what.value() === 'salary' ? t(`Reste à payer pour ${monthName(month).toLowerCase()} : ${fmtMoney(p.left)}. Pour une avance, tapez un montant plus petit.`, `Left to pay for ${monthName(month)}: ${fmtMoney(p.left)}. For an advance, type a smaller amount.`) : t('Une prime s’ajoute au salaire : elle ne change pas le reste à payer.', 'A bonus comes on top of the salary: what is left to pay does not change.'); };
  draw();
  const save = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
    save.disabled = true;
    try {
      await post(`${base}/accounting/salaries/${p.id}/pay`, { amount: amount.value, date: date.value, method: how.value(), month, bonus: what.value() === 'bonus', clientKey });
      modal.close(); toast(t('Paiement enregistré', 'Payment saved')); load();
    } catch (err) { explain(err); save.disabled = false; }
  } }, t('Enregistrer le paiement', 'Save the payment'));
  const modal = openModal({ title: t(`Payer ${p.name}`, `Pay ${p.name}`), body: h('div', { class: 'form-grid' },
    p.left ? group(t('Type', 'Type'), what.el) : null, note, field(t('Montant payé', 'Amount paid'), amount), field(t('Date', 'Date'), date), group(t('Payé avec', 'Paid with'), how.el)),
  actions: [h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, t('Annuler', 'Cancel')), save] });
}

function payForm(base, e, load) {
  const amount = amountInput(e.left);
  const date = h('input', { type: 'date', value: isoDay() });
  const how = choice(methods(), 'cash');
  const save = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
    save.disabled = true;
    try {
      await post(`${base}/accounting/expenses/${e.id}/pay`, { amount: amount.value, date: date.value, method: how.value() });
      modal.close();
      toast(t('Paiement enregistré', 'Payment saved'));
      load();
    } catch (err) { explain(err); save.disabled = false; }
  } }, t('Enregistrer le paiement', 'Save the payment'));
  const modal = openModal({
    title: e.supplier || e.label || t('Payer', 'Pay'),
    body: h('div', { class: 'form-grid' },
      h('p', { class: 'muted wide' }, t(`Reste à payer : ${fmtMoney(e.left)}. Vous pouvez payer une partie seulement.`, `Left to pay: ${fmtMoney(e.left)}. You can pay only a part.`)),
      field(t('Montant payé', 'Amount paid'), amount), field(t('Date', 'Date'), date), group(t('Payé avec', 'Paid with'), how.el)),
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, t('Annuler', 'Cancel')), save],
  });
}

async function showProof(base, e) {
  try {
    const p = await get(`${base}/accounting/expenses/${e.id}/proof`);
    const [head, code] = p.data.split(',');
    const blob = () => new Blob([Uint8Array.from(atob(code), (c) => c.charCodeAt(0))], { type: head.slice(5).split(';')[0] });
    if (!p.data.startsWith('data:image/')) return download(p.name, blob());
    openModal({
      title: e.supplier || e.label || t('Justificatif', 'Receipt'), wide: true,
      body: h('img', { class: 'acc-proof', src: p.data, alt: t('Justificatif', 'Receipt') }),
      actions: [h('button', { class: 'btn', type: 'button', onclick: () => download(p.name, blob()) }, icon('download'), t('Télécharger', 'Download'))],
    });
  } catch (err) { toastError(err); }
}
