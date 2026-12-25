// The books in the OHADA form (SYSCOHADA): each sale, payment, expense and salary becomes a balanced
// entry, from which come the journal, the ledger, the trial balance and the income statement.
//
// Nothing is typed twice: the entries are worked out from the invoices, the payments and the expenses.
// What Sika does not know (opening balances, cash taken to the bank, payroll charges…) is added by
// hand. Closing a month keeps its entries as they are: from then on nothing changes them.
import { HttpError, RawReply } from './http.js';
import { lineNet } from './discounts.js';
import { nightOf, DRINK_KINDS, venueType } from './venue.js';
import { workbook } from './xlsx.js';

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const sum = (list, get) => round2(list.reduce((s, x) => s + get(x), 0));

/** Accounts a venue meets, with their SYSCOHADA names. The accountant adds the others. */
export const CHART = {
  101: 'Capital social', 104: 'Compte de l’exploitant', 110: 'Report à nouveau', 130: 'Résultat en instance d’affectation', 165: 'Dépôts et cautionnements reçus', 162: 'Emprunts et dettes auprès des établissements de crédit',
  231: 'Bâtiments, installations et agencements', 241: 'Matériel et outillage', 244: 'Matériel et mobilier', 245: 'Matériel de transport', 275: 'Dépôts et cautionnements versés', 284: 'Amortissements du matériel',
  311: 'Stocks de marchandises', 321: 'Stocks de matières premières',
  401: 'Fournisseurs, dettes en compte', 411: 'Clients', 4191: 'Clients, avances et acomptes reçus', 421: 'Personnel, avances et acomptes', 422: 'Personnel, rémunérations dues', 431: 'Sécurité sociale',
  4431: 'TVA facturée sur ventes', 4441: 'État, TVA due', 4451: 'TVA récupérable sur immobilisations', 4452: 'TVA récupérable sur achats', 4454: 'TVA récupérable sur services extérieurs et autres charges', 447: 'État, impôts retenus à la source',
  4711: 'Débiteurs divers', 4712: 'Créditeurs divers', 521: 'Banques locales', 552: 'Monnaie électronique, téléphone portable', 571: 'Caisse', 585: 'Virements de fonds',
  601: 'Achats de marchandises', 602: 'Achats de matières premières et fournitures liées', 6031: 'Variation des stocks de marchandises', 6051: 'Fournitures non stockables, eau', 6052: 'Fournitures non stockables, électricité', 605: 'Autres achats', 6056: 'Achats de petit matériel et outillage',
  618: 'Autres frais de transport', 622: 'Locations et charges locatives', 624: 'Entretien, réparations et maintenance', 625: 'Primes d’assurance', 627: 'Publicité, publications, relations publiques', 628: 'Frais de télécommunications',
  631: 'Frais bancaires', 632: 'Rémunérations d’intermédiaires et de conseils', 638: 'Autres charges externes', 641: 'Impôts et taxes directs', 658: 'Charges diverses',
  661: 'Rémunérations directes versées au personnel national', 664: 'Charges sociales', 666: 'Rémunérations et charges sociales de l’exploitant individuel', 671: 'Intérêts des emprunts', 681: 'Dotations aux amortissements d’exploitation',
  701: 'Ventes de marchandises', 702: 'Ventes de produits finis', 706: 'Services vendus', 707: 'Produits accessoires', 758: 'Produits divers', 891: 'Impôts sur les bénéfices de l’exercice',
};
/** What Sika writes by itself, the account it goes to, and the classes that make sense for it. */
export const USES = {
  drinks: { acc: '701', in: '7', fr: 'Ventes de boissons', en: 'Drinks sold' },
  dishes: { acc: '702', in: '7', fr: 'Ventes de plats', en: 'Dishes sold' },
  rooms: { acc: '706', in: '7', fr: 'Chambres, locations et services', en: 'Rooms, rentals and services' },
  delivery: { acc: '707', in: '7', fr: 'Frais de livraison facturés', en: 'Delivery fees charged' },
  gain: { acc: '758', in: '7', fr: 'Excédents de caisse, sommes conservées', en: 'Till surpluses, sums kept' },
  loss: { acc: '658', in: '6', fr: 'Manquants de caisse', en: 'Till shortages' },
  goods: { acc: '601', in: '26', fr: 'Marchandises et boissons', en: 'Food and drinks' },
  rent: { acc: '622', in: '26', fr: 'Loyer', en: 'Rent' },
  utilities: { acc: '605', in: '26', fr: 'Eau, électricité, gaz', en: 'Water, power, gas' },
  phone: { acc: '628', in: '26', fr: 'Internet et téléphone', en: 'Internet and phone' },
  transport: { acc: '618', in: '26', fr: 'Transport et carburant', en: 'Transport and fuel' },
  repairs: { acc: '624', in: '26', fr: 'Entretien et réparations', en: 'Maintenance and repairs' },
  equipment: { acc: '6056', in: '26', fr: 'Matériel', en: 'Equipment' },
  taxes: { acc: '641', in: '46', fr: 'Impôts et taxes', en: 'Taxes' },
  fees: { acc: '631', in: '6', fr: 'Frais bancaires et Mobile Money', en: 'Bank and mobile money fees' },
  other: { acc: '638', in: '26', fr: 'Autres dépenses', en: 'Other expenses' },
  salaries: { acc: '661', in: '6', fr: 'Salaires et primes', en: 'Wages and bonuses' },
  owner: { acc: '666', in: '16', fr: 'Salaire du propriétaire', en: 'Owner’s salary' },
  cash: { acc: '571', in: '5', fr: 'Espèces', en: 'Cash' },
  mobile: { acc: '552', in: '5', fr: 'Mobile Money', en: 'Mobile money' },
  card: { acc: '521', in: '5', fr: 'Carte bancaire', en: 'Card' },
  transfer: { acc: '521', in: '5', fr: 'Virement', en: 'Transfer' },
  voucher: { acc: '4191', in: '4', fr: 'Bon / avoir', en: 'Voucher' },
  room: { acc: '4711', in: '4', fr: 'Notes de chambre, dues par l’hôtel', en: 'Room bills, due by the hotel' },
  venues: { acc: '4712', in: '4', fr: 'Notes de chambre, dues au restaurant', en: 'Room bills, due to the restaurant' },
  deposit: { acc: '165', in: '14', fr: 'Cautions reçues des clients', en: 'Deposits received from clients' },
  customers: { acc: '411', in: '4', fr: 'Clients', en: 'Customers' },
  suppliers: { acc: '401', in: '4', fr: 'Fournisseurs', en: 'Suppliers' },
  staff: { acc: '422', in: '4', fr: 'Salaires dus', en: 'Wages due' },
  taxOut: { acc: '4431', in: '4', fr: 'TVA sur les ventes', en: 'Tax on sales' },
  taxGoods: { acc: '4452', in: '4', fr: 'TVA récupérable sur achats', en: 'Tax to recover on purchases' },
  taxServices: { acc: '4454', in: '4', fr: 'TVA récupérable sur services', en: 'Tax to recover on services' },
};
export const JOURNALS = { VE: ['Ventes', 'Sales'], AC: ['Achats', 'Purchases'], CA: ['Caisse', 'Cash'], MM: ['Mobile Money', 'Mobile money'], BQ: ['Banque', 'Bank'], OD: ['Opérations diverses', 'Other'] };
const ORDER = Object.keys(JOURNALS);
const BOOK_OF = { cash: 'CA', mobile: 'MM', card: 'BQ', transfer: 'BQ', voucher: 'OD', room: 'OD', deposit: 'OD' };
const METHOD = { cash: 'espèces', card: 'carte', mobile: 'Mobile Money', transfer: 'virement', voucher: 'bon / avoir', room: 'note de chambre', deposit: 'caution gardée' };
const PROVIDER = { mtn: 'MTN MoMo', airtel: 'Airtel Money' };
const NUMBER = /^[1-8]\d{1,7}$/;
const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;
const EVER = { in: () => true, at: () => true };

/** Last month whose books are closed ('' when none). */
const closedTo = (store, S, cid) => store.list(S('ledgerclosings'), cid).reduce((m, c) => (c.month > m ? c.month : m), '');
/** Refuses what would change the entries of a closed month. */
export function requireOpenMonth(store, S, cid, ...days) {
  const last = closedTo(store, S, cid);
  if (last && days.some((d) => d && d.slice(0, 7) <= last)) throw new HttpError(409, 'month_closed', 'Ce mois est clôturé : ses écritures ne changent plus / This month is closed: its entries no longer change');
}

export function registerLedger(r, { base, S, open, period, realDay, invoicesOf, closingsOf, alive, say }) {
  const settingsOf = (ctx) => ctx.store.list(S('ledgeraccounts'), ctx.company.id)[0] || { companyId: ctx.company.id, uses: {}, added: {} };
  function chartOf(ctx) {
    const s = settingsOf(ctx);
    return { uses: Object.fromEntries(Object.entries(USES).map(([k, u]) => [k, s.uses[k] || u.acc])), names: { ...CHART, ...s.added } };
  }

  // ---- entries worked out from what the venue does ----------------------------------------------
  function automatic(ctx) {
    const cid = ctx.company.id;
    const { uses } = chartOf(ctx);
    const out = [];
    /** lines: [use or account number, debit, credit]; the same account is written once a side. */
    const add = (date, book, piece, label, lines) => {
      const kept = new Map();
      for (const [use, debit, credit] of lines) {
        const acc = uses[use] || use;
        const key = `${acc}${debit ? 'D' : 'C'}`;
        const l = kept.get(key) || { acc, debit: 0, credit: 0 };
        kept.set(key, { acc, debit: round2(l.debit + (debit || 0)), credit: round2(l.credit + (credit || 0)) });
      }
      const all = [...kept.values()].filter((l) => l.debit || l.credit);
      if (all.length) out.push({ date, book, piece, label, lines: all });
    };

    // Sales: one entry a day, from the first invoice to the last. Drinks are bought and sold as they
    // are, dishes are made here: two accounts, less the discounts.
    const orders = new Map(ctx.store.list(S('orders'), cid).map((o) => [o.id, o]));
    const kinds = new Map(ctx.store.list(S('products'), cid).map((x) => [x.id, x.kind]));
    const noKitchen = ['bar', 'nightclub'].includes(venueType(ctx.company));
    const days = new Map();
    for (const i of invoicesOf(ctx, EVER)) {
      const date = nightOf(i.issuedAt || i.createdAt);
      if (!days.has(date)) days.set(date, { first: i.number, count: 0, total: 0, tax: 0, delivery: 0, drinks: 0, dishes: 0, rooms: 0 });
      const d = days.get(date);
      const o = orders.get(i.orderId);
      const fee = o?.delivery?.fee || 0;
      const net = round2(i.total - (i.tax || 0) - fee);
      const live = (o?.items || []).filter((x) => x.status !== 'cancelled');
      const all = sum(live, lineNet);
      const drinks = all ? round2((net * sum(live.filter((x) => DRINK_KINDS.has(x.kind || kinds.get(x.productId))), lineNet)) / all) : noKitchen ? net : 0;
      // A hotel's nights and services are neither bought nor cooked; nor is the rental of a vehicle.
      const rooms = o?.type === 'rental' ? net : o?.type === 'stay' ? (all ? round2((net * sum(live.filter((x) => ['room', 'service'].includes(x.kind)), lineNet)) / all) : net) : 0;
      Object.assign(d, { last: i.number, count: d.count + 1, total: round2(d.total + i.total), tax: round2(d.tax + (i.tax || 0)), delivery: round2(d.delivery + fee), drinks: round2(d.drinks + drinks), dishes: round2(d.dishes + net - drinks - rooms), rooms: round2(d.rooms + rooms) });
    }
    for (const [date, d] of days) {
      add(date, 'VE', d.count > 1 ? `${d.first} à ${d.last}` : d.first, `Ventes du jour, ${d.count} facture${d.count > 1 ? 's' : ''}`,
        [['customers', d.total], ['drinks', 0, d.drinks], ['dishes', 0, d.dishes], ['rooms', 0, d.rooms], ['delivery', 0, d.delivery], ['taxOut', 0, d.tax]]);
    }

    // Money received and given back: one entry a day and a payment method.
    const paid = new Map();
    for (const o of orders.values()) {
      for (const x of o.paid || []) {
        if (!x.at || !x.amount) continue;
        const key = [nightOf(x.at), x.method, x.provider || '', x.amount < 0 ? 'back' : 'in'].join('|');
        paid.set(key, round2((paid.get(key) || 0) + x.amount));
      }
      // Part of the money kept on a refunded order: no invoice was issued for it.
      // A hotel guest's bills at its restaurant, paid with the room: collected here, owed to the restaurant.
      if (o.venueTotal && o.status === 'paid') add(nightOf(o.closedAt), 'OD', o.number, `Restaurant et bar réglés avec le séjour ${o.number}`, [['customers', o.venueTotal], ['venues', 0, o.venueTotal]]);
      if (o.retained) add(nightOf(o.closedAt), 'OD', o.number, `Somme conservée sur commande remboursée ${o.number}`, [['customers', o.retained], ['gain', 0, o.retained]]);
    }
    // Deposits of rented vehicles: money of the clients, received then given back, never a sale.
    for (const o of orders.values()) for (const x of o.deposit?.moves || []) {
      const way = x.amount > 0 ? [[x.method, x.amount], ['deposit', 0, x.amount]] : [['deposit', -x.amount], [x.method, 0, -x.amount]];
      add(nightOf(x.at), BOOK_OF[x.method], o.number, `Caution ${x.amount > 0 ? 'reçue' : 'rendue'}, location ${o.number}`, way);
    }
    for (const [key, amount] of paid) {
      const [date, method, provider, way] = key.split('|');
      const name = PROVIDER[provider] || METHOD[method] || method;
      const to = uses[method] ? method : 'transfer';
      add(date, BOOK_OF[to], '', `${way === 'in' ? 'Encaissements' : 'Remboursements'} ${name}`, way === 'in' ? [[to, amount], ['customers', 0, amount]] : [['customers', -amount], [to, 0, -amount]]);
    }
    for (const d of closingsOf(ctx, EVER)) {
      const short = sum(d.people, (x) => Math.max(0, -(x.gap || 0)));
      const over = sum(d.people, (x) => Math.max(0, x.gap || 0));
      if (short) add(d.date, 'CA', '', 'Manquant de caisse', [['loss', short], ['cash', 0, short]]);
      if (over) add(d.date, 'CA', '', 'Excédent de caisse', [['cash', over], ['gain', 0, over]]);
    }

    // Expenses: the bill the day it is dated, then each payment the day it is made.
    const owners = new Set(ctx.store.list(S('salaries'), cid, (x) => x.owner).map((x) => x.personId));
    for (const e of alive(ctx).reverse()) {
      const wage = e.kind === 'salaries';
      const third = wage ? 'staff' : 'suppliers';
      const use = wage && owners.has(e.personId) ? 'owner' : USES[e.kind] ? e.kind : 'other';
      const tax = e.tax || 0;
      const taxAcc = uses[use].startsWith('2') ? '4451' : ['goods', 'equipment', 'utilities'].includes(e.kind) ? 'taxGoods' : 'taxServices';
      add(e.date, wage ? 'OD' : 'AC', e.reference, say(e), [[use, round2(e.amount - tax)], [taxAcc, tax], [third, 0, e.amount]]);
      for (const x of e.payments || []) add(x.date, BOOK_OF[x.method], e.reference, `Règlement ${e.supplier || say(e)}, ${METHOD[x.method]}`, [[third, x.amount], [x.method, 0, x.amount]]);
    }
    return out;
  }

  /** Every entry, in order, numbered year by year: the closed months as they were kept, then the others. */
  function entriesOf(ctx) {
    const cid = ctx.company.id;
    const closed = ctx.store.list(S('ledgerclosings'), cid).sort((a, b) => a.month.localeCompare(b.month));
    const last = closed.at(-1)?.month || '';
    const kept = closed.flatMap((c) => c.entries.map((e) => ({ ...e, closed: true })));
    const typed = ctx.store.list(S('ledgerentries'), cid).map((e) => ({ id: e.id, date: e.date, book: 'OD', piece: e.piece || '', label: e.label, lines: e.lines, by: e.createdBy, at: e.createdAt }));
    const fresh = [...automatic(ctx), ...typed].filter((e) => e.date.slice(0, 7) > last)
      .sort((a, b) => a.date.localeCompare(b.date) || ORDER.indexOf(a.book) - ORDER.indexOf(b.book) || (a.at || '').localeCompare(b.at || ''));
    const numbers = new Map();
    for (const e of kept) numbers.set(e.date.slice(0, 4), Math.max(numbers.get(e.date.slice(0, 4)) || 0, e.n));
    for (const e of fresh) { const y = e.date.slice(0, 4); e.n = (numbers.get(y) || 0) + 1; numbers.set(y, e.n); }
    return { entries: [...kept, ...fresh], last };
  }

  // ---- what is read from them -------------------------------------------------------------------
  const isResult = (acc) => /^[678]/.test(acc);
  /**
   * One line per account: before the period, during, after. Sales and expenses start again from zero
   * each year: the result of the years before is carried to account 130.
   */
  function balanceOf(entries, p, names) {
    const year = `${p.from.slice(0, 4)}-01-01`;
    const rows = new Map();
    const at = (acc) => { if (!rows.has(acc)) rows.set(acc, { acc, name: names[acc] || names[acc.slice(0, 3)] || '', open: 0, debit: 0, credit: 0 }); return rows.get(acc); };
    for (const e of entries) {
      if (e.date > p.to) continue;
      for (const l of e.lines) {
        if (e.date >= p.from) { const x = at(l.acc); x.debit = round2(x.debit + l.debit); x.credit = round2(x.credit + l.credit); } else {
          const x = at(isResult(l.acc) && e.date < year ? '130' : l.acc);
          x.open = round2(x.open + l.debit - l.credit);
        }
      }
    }
    return [...rows.values()].map((x) => ({ ...x, end: round2(x.open + x.debit - x.credit) })).filter((x) => x.open || x.debit || x.credit).sort((a, b) => a.acc.localeCompare(b.acc));
  }
  /** Income statement of the period, with the steps of the SYSCOHADA one. */
  function resultOf(entries, p, names) {
    const rows = new Map();
    for (const e of entries) if (p.in(e.date)) for (const l of e.lines) if (isResult(l.acc)) rows.set(l.acc, round2((rows.get(l.acc) || 0) + l.credit - l.debit));
    const list = [...rows].filter(([, v]) => v).map(([acc, v]) => ({ acc, name: names[acc] || names[acc.slice(0, 3)] || '', amount: v })).sort((a, b) => a.acc.localeCompare(b.acc));
    const of = (re) => sum(list.filter((x) => re.test(x.acc)), (x) => x.amount);
    const sales = of(/^70/);
    const added = round2(sales + of(/^7[1-5]/) + of(/^6[0-5]/));
    const gross = round2(added + of(/^66/));
    // Charges are negative here: adding them up takes them off.
    return { income: list.filter((x) => /^(7|8[24688])/.test(x.acc)), charges: list.filter((x) => !/^(7|8[24688])/.test(x.acc)).map((x) => ({ ...x, amount: -x.amount })), sales, added, gross, net: sum(list, (x) => x.amount) };
  }
  /** The movements of one account in the period, with the running balance. */
  function accountOf(entries, p, acc, open) {
    let left = open;
    const rows = [];
    for (const e of entries) {
      if (!p.in(e.date)) continue;
      for (const l of e.lines) if (l.acc === acc) { left = round2(left + l.debit - l.credit); rows.push({ date: e.date, n: e.n, book: e.book, piece: e.piece, label: e.label, debit: l.debit, credit: l.credit, left }); }
    }
    return rows;
  }

  r.add('GET', `${base}/accounting/ledger`, (ctx) => {
    open(ctx);
    const p = period(ctx);
    const { entries, last } = entriesOf(ctx);
    const chart = chartOf(ctx);
    const mine = entries.filter((e) => p.in(e.date));
    const now = nightOf().slice(0, 7);
    const waiting = [...new Set(entries.map((e) => e.date.slice(0, 7)))].filter((m) => m > last && m < now);
    return {
      from: p.from, to: p.to, count: mine.length, total: sum(mine, (e) => sum(e.lines, (l) => l.debit)),
      // The page shows the latest ones; the Excel file has them all.
      entries: mine.slice(-200).reverse(), balance: balanceOf(entries, p, chart.names), result: resultOf(entries, p, chart.names),
      closedTo: last, toClose: waiting, books: JOURNALS, names: chart.names,
      uses: Object.entries(USES).map(([id, u]) => ({ id, fr: u.fr, en: u.en, acc: chart.uses[id], usual: u.acc })),
    };
  });
  r.add('GET', `${base}/accounting/ledger/account/:acc`, (ctx) => {
    open(ctx);
    const p = period(ctx);
    const { entries } = entriesOf(ctx);
    const { names } = chartOf(ctx);
    const line = balanceOf(entries, p, names).find((x) => x.acc === ctx.params.acc);
    if (!line) throw new HttpError(404, 'not_found', 'Compte sans mouvement / Account without movements');
    const rows = accountOf(entries, p, line.acc, line.open);
    return { ...line, count: rows.length, rows: rows.slice(-300) };
  });

  // ---- the accounts used ------------------------------------------------------------------------
  const bad = (fields, message = 'Champs invalides / Invalid fields') => new HttpError(400, 'validation', message, { fields });
  const keep = (ctx, s) => (s.id ? ctx.store.save(S('ledgeraccounts'), s) : ctx.store.insert(S('ledgeraccounts'), s));
  /** Reads an account typed by hand; its name is needed when it is not in the list yet. */
  function readAccount(ctx, s, b, inside) {
    const acc = String(b?.acc || '').trim();
    const name = String(b?.name || '').trim().slice(0, 120);
    if (!NUMBER.test(acc) || (inside && !inside.includes(acc[0]))) throw bad({ acc: 'option' }, `Numéro de compte invalide${inside ? ` : il commence par ${[...inside].join(' ou ')}` : ''} / Invalid account number${inside ? `: it starts with ${[...inside].join(' or ')}` : ''}`);
    if (!CHART[acc] && !s.added[acc]) {
      if (!name) throw bad({ name: 'required' }, `Indiquez l’intitulé du compte ${acc} / Enter the name of account ${acc}`);
      s.added[acc] = name;
    }
    return acc;
  }
  r.add('PUT', `${base}/accounting/ledger/uses/:use`, (ctx) => {
    open(ctx);
    const u = Object.hasOwn(USES, ctx.params.use) ? USES[ctx.params.use] : null;
    if (!u) throw new HttpError(404, 'not_found', 'Ligne introuvable / Line not found');
    const s = structuredClone(settingsOf(ctx));
    s.uses[ctx.params.use] = readAccount(ctx, s, ctx.body, u.in);
    keep(ctx, s);
    ctx.log = { action: 'ledger.account', detail: `${u.fr} → ${s.uses[ctx.params.use]}` };
    return { ok: true };
  });

  // ---- entries typed by hand --------------------------------------------------------------------
  r.add('POST', `${base}/accounting/ledger/entries`, (ctx) => {
    open(ctx);
    const b = ctx.body || {};
    const key = /^[A-Za-z0-9_-]{16,64}$/.test(String(b.clientKey || '')) ? String(b.clientKey) : null;
    const seen = key && ctx.store.list(S('ledgerentries'), ctx.company.id, (e) => e.clientKey === key)[0];
    if (seen) return { id: seen.id };
    const label = String(b.label || '').trim().slice(0, 200);
    if (!realDay(b.date) || b.date > nightOf()) throw bad({ date: 'date' }, 'Vérifiez la date / Check the date');
    if (label.length < 2) throw bad({ label: 'required' }, 'Indiquez le libellé / Enter what it is for');
    requireOpenMonth(ctx.store, S, ctx.company.id, b.date);
    const s = structuredClone(settingsOf(ctx));
    const amount = (v) => { const n = v === undefined || v === null || v === '' ? 0 : Number(v); if (!Number.isFinite(n) || n < 0 || n > 1e12) throw bad({ amount: 'number' }, 'Vérifiez les montants / Check the amounts'); return round2(n); };
    const lines = (Array.isArray(b.lines) ? b.lines.slice(0, 40) : []).map((l) => ({ l, debit: amount(l?.debit), credit: amount(l?.credit) })).filter((x) => x.debit || x.credit || x.l?.acc)
      .map(({ l, debit, credit }) => {
        if (!!debit === !!credit) throw bad({ lines: 'amount' }, 'Chaque ligne a un débit ou un crédit / Each line has a debit or a credit');
        return { acc: readAccount(ctx, s, l), debit, credit };
      });
    if (lines.length < 2 || sum(lines, (l) => l.debit) !== sum(lines, (l) => l.credit)) throw bad({ lines: 'balance' }, 'Le total des débits doit être égal au total des crédits / Debits must equal credits');
    if (Object.keys(s.added).length) keep(ctx, s);
    const e = ctx.store.insert(S('ledgerentries'), { companyId: ctx.company.id, date: b.date, label, piece: String(b.piece || '').trim().slice(0, 80), lines, createdBy: ctx.user.name, ...(key ? { clientKey: key } : {}) });
    ctx.log = { action: 'ledger.entry', detail: `${label} · ${sum(lines, (l) => l.debit)}` };
    return { id: e.id };
  });
  r.add('DELETE', `${base}/accounting/ledger/entries/:eid`, (ctx) => {
    open(ctx);
    const e = ctx.store.find(S('ledgerentries'), ctx.company.id, ctx.params.eid);
    if (!e) throw new HttpError(404, 'not_found', 'Écriture introuvable / Entry not found');
    requireOpenMonth(ctx.store, S, ctx.company.id, e.date);
    ctx.store.remove(S('ledgerentries'), ctx.company.id, e.id);
    ctx.log = { action: 'ledger.entry_removed', detail: `${e.label} · ${sum(e.lines, (l) => l.debit)}` };
    return { ok: true };
  });

  // ---- closing ----------------------------------------------------------------------------------
  r.add('POST', `${base}/accounting/ledger/close`, (ctx) => {
    open(ctx);
    const month = String(ctx.body?.month || '');
    if (!MONTH.test(month) || month >= nightOf().slice(0, 7)) throw new HttpError(400, 'invalid_date', 'Seul un mois terminé se clôture / Only a finished month can be closed');
    const { entries, last } = entriesOf(ctx);
    if (month <= last) throw new HttpError(409, 'month_closed', 'Ce mois est déjà clôturé / This month is already closed');
    const mine = entries.filter((e) => !e.closed && e.date.slice(0, 7) <= month);
    ctx.store.insert(S('ledgerclosings'), { companyId: ctx.company.id, month, entries: mine, by: ctx.user.name, at: new Date().toISOString() });
    ctx.log = { action: 'ledger.closed', detail: `${month.slice(5)}/${month.slice(0, 4)} · ${mine.length} écritures` };
    return { closedTo: month };
  });

  // ---- for the accountant's own software ---------------------------------------------------------
  r.add('GET', `${base}/accounting/ledger/export`, (ctx) => {
    open(ctx);
    const p = period(ctx);
    const { entries } = entriesOf(ctx);
    const { names } = chartOf(ctx);
    const mine = entries.filter((e) => p.in(e.date));
    const balance = balanceOf(entries, p, names);
    const res = resultOf(entries, p, names);
    const name = (acc) => names[acc] || names[acc.slice(0, 3)] || '';
    const pos = (n) => Math.max(0, n);
    const cols = [(x) => pos(x.open), (x) => pos(-x.open), (x) => x.debit, (x) => x.credit, (x) => pos(x.end), (x) => pos(-x.end)];
    const file = workbook([
      { name: 'Journal', head: ['Date', 'N°', 'Journal', 'Pièce', 'Compte', 'Intitulé du compte', 'Libellé', 'Débit', 'Crédit'],
        rows: mine.flatMap((e) => e.lines.map((l) => [e.date, e.n, e.book, e.piece, l.acc, name(l.acc), e.label, l.debit, l.credit])),
        total: ['Total', '', '', '', '', '', '', sum(mine, (e) => sum(e.lines, (l) => l.debit)), sum(mine, (e) => sum(e.lines, (l) => l.credit))] },
      { name: 'Grand livre', head: ['Compte', 'Intitulé du compte', 'Date', 'N°', 'Journal', 'Pièce', 'Libellé', 'Débit', 'Crédit', 'Solde'],
        rows: balance.flatMap((x) => [[x.acc, x.name, p.from, '', '', '', 'Solde au début', null, null, x.open], ...accountOf(entries, p, x.acc, x.open).map((l) => [x.acc, x.name, l.date, l.n, l.book, l.piece, l.label, l.debit, l.credit, l.left])]) },
      { name: 'Balance', head: ['Compte', 'Intitulé du compte', 'Début débiteur', 'Début créditeur', 'Mouvements débit', 'Mouvements crédit', 'Fin débiteur', 'Fin créditeur'],
        rows: balance.map((x) => [x.acc, x.name, ...cols.map((c) => c(x))]), total: ['Total', '', ...cols.map((c) => sum(balance, c))] },
      { name: 'Compte de résultat', head: ['Compte', 'Intitulé', 'Montant'],
        rows: [...res.income.map((x) => [x.acc, x.name, x.amount]), ...res.charges.map((x) => [x.acc, x.name, -x.amount]), ['', 'Chiffre d’affaires', res.sales], ['', 'Valeur ajoutée', res.added], ['', 'Excédent brut d’exploitation', res.gross]], total: ['', 'Résultat net', res.net] },
    ]);
    return new RawReply('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', file, { 'Content-Disposition': `attachment; filename="ohada-${p.from}_${p.to}.xlsx"`, 'Cache-Control': 'no-store' });
  });
}
