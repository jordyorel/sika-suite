// The OHADA books (src/ledger.js): journal, ledger, trial balance, income statement and accounts used.
// Everything is written by itself from the sales, the payments and the expenses; what Sika does not
// know is added by hand, and a finished month can be closed.
import { get, post, put, del, t, lbl, fmtMoney, fmtNum, fmtDate, serviceDay } from '../core.js';
import { h, icon, cardHead, table, badge, empty, clear, openModal, confirmDialog, toast, toastError } from '../ui.js';
import { hero, monthName } from './figures.js';

const VIEWS = [
  ['journal', () => t('Journal', 'Journal'), journal],
  ['ledger', () => t('Grand livre', 'Ledger'), ledger],
  ['balance', () => t('Balance', 'Trial balance'), balance],
  ['result', () => t('Résultat', 'Result'), result],
  ['accounts', () => t('Comptes', 'Accounts'), accounts],
];
let view = 'journal'; // kept when the period changes
const nameOf = (d, acc) => d.names[acc] || d.names[acc.slice(0, 3)] || '';
const bookOf = (d, b) => t(d.books[b][0], d.books[b][1]);
const cellMoney = (n) => (n ? fmtNum(n) : '');
const right = (label, get_) => ({ label, className: 'right', render: (r) => cellMoney(get_(r)) });
/** A balance is said with its side: what is owed to the venue or owned (débiteur), what it owes (créditeur). */
const side = (n) => (n ? `${fmtNum(Math.abs(n))} ${n > 0 ? 'D' : 'C'}` : '0');

export async function ledgerPage({ base, load, query }) {
  const d = await get(`${base}/accounting/ledger?${query}`);
  const c = { d, base, load, query };
  const body = h('div', { class: 'stack' });
  const tabs = h('div', { class: 'segmented led-tabs' });
  const draw = () => {
    clear(tabs).append(...VIEWS.map(([key, label]) => h('button', { type: 'button', class: `seg${view === key ? ' on' : ''}`, 'aria-pressed': String(view === key), onclick: () => { view = key; draw(); } }, label())));
    clear(body).append(...VIEWS.find(([key]) => key === view)[2](c).filter(Boolean));
  };
  draw();
  return [tabs, body];
}

/* ---------- Journal ---------- */
function journal(c) {
  const { d } = c;
  const months = d.toClose;
  return [
    h('div', { class: 'led-bar' },
      h('button', { class: 'btn btn-primary', type: 'button', onclick: () => entryForm(c) }, icon('plus'), t('Ajouter une écriture', 'Add an entry')),
      months.length ? h('button', { class: 'btn', type: 'button', onclick: () => closeForm(c) }, icon('lock'), t('Clôturer un mois', 'Close a month')) : null,
      d.closedTo ? badge(t(`Clôturé jusqu’à ${monthName(d.closedTo).toLowerCase()}`, `Closed to ${monthName(d.closedTo)}`), 'ok') : null),
    d.entries.length ? h('div', { class: 'card led-journal' }, ...d.entries.map((e) => h('section', { class: 'led-entry' },
      h('header', {}, h('span', { class: 'led-n' }, `N° ${e.n}`), h('div', {}, h('b', {}, e.label), h('small', {}, [fmtDate(e.date), bookOf(d, e.book), e.piece].filter(Boolean).join(' · '))),
        e.closed ? h('span', { class: 'led-lock', title: t('Clôturée', 'Closed') }, icon('lock')) : e.id ? h('button', { class: 'icon-btn', type: 'button', 'aria-label': t(`Supprimer l’écriture ${e.n}`, `Delete entry ${e.n}`), onclick: () => removeEntry(c, e) }, icon('trash')) : null),
      lines(d, e.lines))),
    d.count > d.entries.length ? h('p', { class: 'muted small' }, t(`Les ${d.entries.length} plus récentes sur ${d.count}. L’export Excel les contient toutes.`, `The latest ${d.entries.length} of ${d.count}. The Excel export has them all.`)) : null)
      : empty(t('Aucune écriture sur cette période.', 'No entries in this period.'), 'layers'),
  ];
}
const lines = (d, list) => h('div', { class: 'led-lines', role: 'table' }, ...[...list].sort((a, b) => !a.debit - !b.debit).map((l) => h('div', { class: l.debit ? '' : 'credit', role: 'row' },
  h('span', { class: 'led-acc', role: 'cell' }, l.acc), h('span', { role: 'cell' }, nameOf(d, l.acc)), h('span', { class: 'led-sum', role: 'cell' }, cellMoney(l.debit)), h('span', { class: 'led-sum', role: 'cell' }, cellMoney(l.credit)))));

async function removeEntry({ base, load }, e) {
  if (!await confirmDialog(t(`Supprimer l’écriture « ${e.label} » ?`, `Delete the entry “${e.label}”?`), { okLabel: t('Supprimer', 'Delete') })) return;
  try { await del(`${base}/accounting/ledger/entries/${e.id}`); toast(t('Écriture supprimée', 'Entry deleted')); load(); } catch (err) { toastError(err); }
}

function closeForm({ d, base, load }) {
  const pick = h('select', { 'aria-label': t('Mois', 'Month') }, ...d.toClose.map((m) => h('option', { value: m }, monthName(m))));
  const ok = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
    ok.disabled = true;
    try { await post(`${base}/accounting/ledger/close`, { month: pick.value }); modal.close(); toast(t('Mois clôturé', 'Month closed')); load(); } catch (err) { toastError(err); ok.disabled = false; }
  } }, icon('lock'), t('Clôturer', 'Close it'));
  const modal = openModal({ title: t('Clôturer un mois', 'Close a month'), body: h('div', { class: 'stack' },
    h('label', { class: 'field' }, h('span', { class: 'lbl' }, t('Jusqu’à la fin de', 'To the end of')), pick),
    h('p', { style: { margin: 0 } }, t('Les écritures jusqu’à ce mois ne pourront plus être changées. Cette action est définitive.', 'Entries up to this month can no longer be changed. This cannot be undone.'))),
  actions: [h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, t('Annuler', 'Cancel')), ok] });
}

/** Known accounts, offered while typing a number or a name. */
const accountList = (d) => h('datalist', { id: 'led-accounts' }, ...Object.entries(d.names).sort(([a], [b]) => a.localeCompare(b)).map(([acc, name]) => h('option', { value: acc }, `${acc} ${name}`)));
const accountInput = (value = '') => h('input', { class: 'led-acc-in', value, inputmode: 'numeric', maxlength: 8, list: 'led-accounts', autocomplete: 'off', placeholder: t('Compte', 'Account'), 'aria-label': t('Numéro de compte', 'Account number') });

function entryForm({ d, base, load }) {
  const clientKey = crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}-entry-key`;
  const date = h('input', { type: 'date', value: serviceDay(), max: serviceDay() });
  const label = h('input', { maxlength: 200, autocomplete: 'off', placeholder: t('Ex. Dépôt à la banque', 'E.g. Cash taken to the bank') });
  const piece = h('input', { maxlength: 80, autocomplete: 'off' });
  const rows = [];
  const host = h('div', { class: 'led-form' });
  const state_ = h('p', { class: 'led-left', role: 'status' });
  const sum = (k) => rows.reduce((n, r) => n + (Number(r[k].value) || 0), 0);
  const check = () => {
    const gap = Math.round((sum('debit') - sum('credit')) * 100) / 100;
    state_.textContent = gap ? t(`Écart : ${fmtMoney(Math.abs(gap))}`, `Difference: ${fmtMoney(Math.abs(gap))}`) : sum('debit') ? t(`Équilibrée : ${fmtMoney(sum('debit'))}`, `Balanced: ${fmtMoney(sum('debit'))}`) : '';
    state_.classList.toggle('off', !!gap);
    save.disabled = !!gap || !sum('debit');
  };
  const addRow = () => {
    const acc = accountInput();
    const name = h('input', { class: 'led-name-in', maxlength: 120, autocomplete: 'off', placeholder: t('Intitulé du compte', 'Account name'), 'aria-label': t('Intitulé du compte', 'Account name') });
    const amount = (what) => h('input', { type: 'number', inputmode: 'decimal', min: 0, step: 'any', placeholder: what, 'aria-label': what });
    const r = { acc, name, debit: amount(t('Débit', 'Debit')), credit: amount(t('Crédit', 'Credit')) };
    // A known account gives its name; a new one asks for it.
    const known = () => { const x = d.names[acc.value.trim()]; if (x) name.value = x; else if (name.readOnly) name.value = ''; name.readOnly = !!x; };
    acc.addEventListener('input', known);
    r.debit.addEventListener('input', () => { if (r.debit.value) r.credit.value = ''; check(); });
    r.credit.addEventListener('input', () => { if (r.credit.value) r.debit.value = ''; check(); });
    rows.push(r);
    host.append(h('div', { class: 'led-row' }, acc, name, r.debit, r.credit));
  };
  const save = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
    save.disabled = true;
    try {
      await post(`${base}/accounting/ledger/entries`, { clientKey, date: date.value, label: label.value, piece: piece.value, lines: rows.filter((r) => r.acc.value.trim() || r.debit.value || r.credit.value).map((r) => ({ acc: r.acc.value.trim(), name: r.name.value, debit: r.debit.value, credit: r.credit.value })) });
      modal.close(); toast(t('Écriture ajoutée', 'Entry added')); load();
    } catch (err) { toastError(err); save.disabled = false; }
  } }, t('Enregistrer', 'Save'));
  addRow(); addRow(); check();
  const modal = openModal({ title: t('Ajouter une écriture', 'Add an entry'), wide: true, body: h('div', { class: 'stack' },
    h('div', { class: 'form-grid' }, h('label', { class: 'field' }, h('span', { class: 'lbl' }, t('Date', 'Date')), date), h('label', { class: 'field' }, h('span', { class: 'lbl' }, t('N° de pièce (facultatif)', 'Document no. (optional)')), piece),
      h('label', { class: 'field wide' }, h('span', { class: 'lbl' }, t('Libellé', 'Label')), label)),
    host, accountList(d), h('div', { class: 'led-form-foot' }, h('button', { class: 'btn', type: 'button', onclick: addRow }, icon('plus'), t('Ajouter une ligne', 'Add a line')), state_)),
  actions: [h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, t('Annuler', 'Cancel')), save] });
}

/* ---------- Ledger: one line per account, its movements at a touch ---------- */
function ledger(c) {
  const { d } = c;
  if (!d.balance.length) return [empty(t('Aucun mouvement sur cette période.', 'No movements in this period.'), 'layers')];
  const CLASSES = { 1: t('Capitaux', 'Capital'), 2: t('Immobilisations', 'Fixed assets'), 3: t('Stocks', 'Stocks'), 4: t('Tiers', 'Third parties'), 5: t('Trésorerie', 'Cash and bank'), 6: t('Charges', 'Expenses'), 7: t('Produits', 'Income'), 8: t('Autres charges et produits', 'Other expenses and income') };
  return Object.entries(CLASSES).map(([k, title]) => {
    const list = d.balance.filter((x) => x.acc[0] === k);
    return list.length ? h('section', { class: 'mg-group' }, h('div', { class: 'mg-group-head' }, h('h3', {}, `${k}. ${title}`)), h('div', { class: 'card led-list' }, ...list.map((x) => h('button', { type: 'button', onclick: () => showAccount(c, x) },
      h('span', { class: 'led-acc' }, x.acc), h('span', { class: 'led-what' }, x.name), h('b', {}, side(x.end)), icon('next'))))) : null;
  });
}
async function showAccount({ base, query }, x) {
  try {
    const a = await get(`${base}/accounting/ledger/account/${x.acc}?${query}`);
    openModal({ title: `${a.acc} ${a.name}`, wide: true, body: h('div', { class: 'stack' },
      h('p', { class: 'led-open' }, h('span', {}, t('Solde au début', 'Opening balance')), h('b', {}, side(a.open))),
      a.count > a.rows.length ? h('p', { class: 'muted small' }, t(`Les ${a.rows.length} derniers mouvements sur ${a.count}.`, `The latest ${a.rows.length} of ${a.count} movements.`)) : null,
      a.rows.length ? table([
        { label: t('Date', 'Date'), render: (r) => fmtDate(r.date) }, { label: 'N°', render: (r) => r.n }, { label: t('Libellé', 'Label'), render: (r) => r.label },
        right(t('Débit', 'Debit'), (r) => r.debit), right(t('Crédit', 'Credit'), (r) => r.credit), { label: t('Solde', 'Balance'), className: 'right', render: (r) => side(r.left) },
      ], a.rows, { line: (r) => ({ title: r.label, sub: `${fmtDate(r.date)} · N° ${r.n}`, value: r.debit ? `${fmtNum(r.debit)} D` : `${fmtNum(r.credit)} C`, note: `${t('Solde', 'Balance')} ${side(r.left)}` }) }) : null,
      h('p', { class: 'acc-total' }, h('span', {}, t('Solde à la fin', 'Closing balance')), h('b', {}, side(a.end)))) });
  } catch (err) { toastError(err); }
}

/* ---------- Trial balance ---------- */
function balance({ d }) {
  if (!d.balance.length) return [empty(t('Aucun mouvement sur cette période.', 'No movements in this period.'), 'layers')];
  const pos = (n) => Math.max(0, n);
  const cols = [(x) => pos(x.open), (x) => pos(-x.open), (x) => x.debit, (x) => x.credit, (x) => pos(x.end), (x) => pos(-x.end)];
  const total = cols.map((c) => Math.round(d.balance.reduce((n, x) => n + c(x), 0) * 100) / 100);
  const D = t('Débit', 'Debit'); const C = t('Crédit', 'Credit');
  const row = (cls, first, values) => h('tr', { class: cls }, first, ...values.map((v) => h('td', { class: 'right' }, cellMoney(v))));
  return [
    h('div', { class: 'card only-wide' }, h('div', { class: 'table-wrap' }, h('table', { class: 'data led-balance' },
      h('thead', {}, h('tr', {}, h('th', { rowspan: 2 }, t('Compte', 'Account')), h('th', { colspan: 2 }, t('Solde au début', 'Opening')), h('th', { colspan: 2 }, t('Mouvements', 'Movements')), h('th', { colspan: 2 }, t('Solde à la fin', 'Closing'))),
        h('tr', {}, ...[D, C, D, C, D, C].map((x) => h('th', { class: 'right' }, x)))),
      h('tbody', {}, ...d.balance.map((x) => row('', h('td', {}, h('b', { class: 'led-acc' }, x.acc), ' ', x.name), cols.map((c) => c(x)))), row('led-total', h('td', {}, 'Total'), total))))),
    h('div', { class: 'card only-narrow led-small' }, ...d.balance.map((x) => h('div', {}, h('div', {}, h('b', { class: 'led-acc' }, x.acc), h('span', {}, x.name)),
      h('dl', {}, ...[[t('Début', 'Opening'), side(x.open)], [D, fmtNum(x.debit)], [C, fmtNum(x.credit)], [t('Fin', 'Closing'), side(x.end)]].map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v)))))),
    h('div', { class: 'led-total' }, h('div', {}, h('b', {}, 'Total')), h('dl', {}, ...[[D, fmtNum(total[2])], [C, fmtNum(total[3])]].map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v)))))),
  ];
}

/* ---------- Income statement ---------- */
function result({ d }) {
  const r = d.result;
  if (!r.income.length && !r.charges.length) return [empty(t('Aucun produit ni charge sur cette période.', 'No income or expense in this period.'), 'chart')];
  const part = (title, iconName, list, total) => h('div', { class: 'card' }, cardHead(iconName, title), h('div', { class: 'led-part' }, ...list.map((x) => h('p', {}, h('span', { class: 'led-acc' }, x.acc), h('span', {}, x.name), h('b', {}, fmtMoney(x.amount))))),
    h('p', { class: 'acc-total' }, h('span', {}, 'Total'), h('b', {}, fmtMoney(total))));
  const add = (list) => list.reduce((n, x) => n + x.amount, 0);
  return [
    hero({ label: r.net < 0 ? t('Perte de la période', 'Loss of the period') : t('Bénéfice de la période', 'Profit of the period'), value: fmtMoney(r.net), side: [
      { label: t('Chiffre d’affaires', 'Turnover'), value: fmtMoney(r.sales) }, { label: t('Valeur ajoutée', 'Value added'), value: fmtMoney(r.added) }, { label: t('Excédent brut', 'Gross surplus'), value: fmtMoney(r.gross) }] }),
    h('div', { class: 'acc-two' }, part(t('Produits', 'Income'), 'cash', r.income, add(r.income)), part(t('Charges', 'Expenses'), 'wallet', r.charges, add(r.charges))),
  ];
}

/* ---------- Accounts used ---------- */
function accounts(c) {
  const { d } = c;
  const GROUPS = [[t('Ventes', 'Sales'), 'chart', ['drinks', 'dishes', 'rooms', 'delivery'].filter((id) => d.uses.some((x) => x.id === id))], [t('Dépenses', 'Expenses'), 'wallet', ['goods', 'rent', 'utilities', 'phone', 'transport', 'repairs', 'equipment', 'taxes', 'fees', 'other', 'salaries', 'owner']],
    [t('Moyens de paiement', 'Payment methods'), 'cash', ['cash', 'mobile', 'card', 'transfer', 'voucher', 'room']], [t('Tiers, TVA et écarts', 'Third parties, tax and differences'), 'users', ['customers', 'suppliers', 'venues', 'staff', 'taxOut', 'taxGoods', 'taxServices', 'gain', 'loss']]];
  return [h('div', { class: 'led-groups' }, ...GROUPS.map(([title, iconName, ids]) => h('div', { class: 'card' }, cardHead(iconName, title), h('div', { class: 'led-list' }, ...ids.map((id) => {
    const u = d.uses.find((x) => x.id === id);
    return h('button', { type: 'button', onclick: () => useForm(c, u) }, h('span', { class: 'led-what' }, h('b', {}, lbl(u)), h('small', {}, nameOf(d, u.acc))), h('span', { class: 'led-acc' }, u.acc), icon('edit'));
  })))))];
}
function useForm({ d, base, load }, u) {
  const acc = accountInput(u.acc);
  const name = h('input', { maxlength: 120, autocomplete: 'off', value: nameOf(d, u.acc) });
  const known = () => { const x = d.names[acc.value.trim()]; if (x) name.value = x; else if (name.readOnly) name.value = ''; name.readOnly = !!x; };
  acc.addEventListener('input', known);
  known();
  const save = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
    save.disabled = true;
    try { await put(`${base}/accounting/ledger/uses/${u.id}`, { acc: acc.value.trim(), name: name.value }); modal.close(); toast(t('Compte enregistré', 'Account saved')); load(); } catch (err) { toastError(err); save.disabled = false; }
  } }, t('Enregistrer', 'Save'));
  const modal = openModal({ title: lbl(u), body: h('div', { class: 'stack' },
    h('label', { class: 'field' }, h('span', { class: 'lbl' }, t('Numéro de compte', 'Account number')), acc), h('label', { class: 'field' }, h('span', { class: 'lbl' }, t('Intitulé', 'Name')), name), accountList(d)),
  actions: [u.acc !== u.usual ? h('button', { class: 'btn', type: 'button', onclick: () => { acc.value = u.usual; known(); } }, t(`Remettre ${u.usual}`, `Back to ${u.usual}`)) : null, h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, t('Annuler', 'Cancel')), save].filter(Boolean) });
}
