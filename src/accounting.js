// The accountant's space: what was sold, collected and counted, read only, and the expenses of the
// venue, which they (or the owner) write down. Everything can be taken away as an Excel file.
//
// Sold comes from the invoices (never changed once issued), collected from the payments of the
// orders. An expense is paid at once or later, in one go or several: what is left is the debt.
import { HttpError, RawReply, Reply, decodeImage } from './http.js';
import { MAX_FILE_BYTES } from './collections.js';
import { tillByPerson } from './people.js';
import { atCounter, counterLabel, nightOf } from './venue.js';
import { workbook } from './xlsx.js';
import { registerLedger, requireOpenMonth } from './ledger.js';

export const ACCOUNTING = 'core.accounting';
/** Setting a salary: the owner alone ('*'). No role is given this one. */
const SET_SALARY = 'core.salaries';
/** Who sells to the venue, or what the money is for. */
export const EXPENSE_KINDS = {
  goods: { fr: 'Marchandises et boissons', en: 'Food and drinks' },
  rent: { fr: 'Loyer', en: 'Rent' },
  salaries: { fr: 'Salaires et primes', en: 'Wages and bonuses' },
  utilities: { fr: 'Eau, électricité, gaz', en: 'Water, power, gas' },
  phone: { fr: 'Internet et téléphone', en: 'Internet and phone' },
  transport: { fr: 'Transport et carburant', en: 'Transport and fuel' },
  repairs: { fr: 'Entretien et réparations', en: 'Maintenance and repairs' },
  equipment: { fr: 'Matériel', en: 'Equipment' },
  taxes: { fr: 'Impôts et taxes', en: 'Taxes' },
  fees: { fr: 'Frais bancaires et Mobile Money', en: 'Bank and mobile money fees' },
  other: { fr: 'Autre', en: 'Other' },
};
export const PAID_WITH = ['cash', 'mobile', 'transfer', 'card'];
const METHOD = { cash: 'Espèces', card: 'Carte', mobile: 'Mobile Money', transfer: 'Virement', voucher: 'Bon / avoir', room: 'Note de la chambre' };
const PROVIDER = { mtn: 'MTN MoMo', airtel: 'Airtel Money' };
const SIGNED = {
  'order.cancelled': 'Commande annulée', 'order.item_cancelled': 'Article retiré', 'order.refunded': 'Remboursement',
  'order.discount': 'Remise', 'order.offered': 'Offert', 'order.discount_removed': 'Remise retirée',
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const sum = (list, get) => round2(list.reduce((s, x) => s + get(x), 0));
const today = () => nightOf();
/** Congo and Gabon, one hour ahead of UTC all year: the hours of the Excel file. */
const local = (at) => new Date(Date.parse(at) + 3600e3).toISOString();
const realDay = (d) => DATE.test(String(d || '')) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

export function registerAccounting(r, { id, base, S }) {
  const open = (ctx) => { ctx.need(ACCOUNTING); ctx.feature('accounting'); };
  /** The period asked for: at most about a year, the current month by default. */
  function period(ctx) {
    const from = ctx.query.from || `${today().slice(0, 7)}-01`;
    const to = ctx.query.to || today();
    if (!realDay(from) || !realDay(to) || from > to) throw new HttpError(400, 'invalid_date', 'Dates invalides / Invalid dates');
    if (Date.parse(to) - Date.parse(from) > 370 * 864e5) throw new HttpError(400, 'period_too_long', 'Un an au plus à la fois / One year at most at a time');
    return { from, to, in: (day) => day >= from && day <= to, at: (at) => !!at && nightOf(at) >= from && nightOf(at) <= to };
  }
  const place = (o) => o.tableName || (atCounter(o) ? counterLabel(o) : o.type === 'delivery' ? 'Livraison' : `À emporter${o.fromTable ? ` · ${o.fromTable}` : ''}`);

  const issued = (i) => i.issuedAt || i.createdAt;

  // ---- what was sold and collected -------------------------------------------------------------
  const invoicesOf = (ctx, p) => ctx.store.list(S('invoices'), ctx.company.id, (i) => p.at(issued(i)))
    .sort((a, b) => issued(a).localeCompare(issued(b)) || a.number.localeCompare(b.number));

  function salesOf(ctx, p) {
    const days = new Map();
    for (const i of invoicesOf(ctx, p)) {
      const date = nightOf(issued(i));
      if (!days.has(date)) days.set(date, { date, invoices: 0, net: 0, tax: 0, total: 0, discounts: 0 });
      const d = days.get(date);
      d.invoices += 1;
      d.net = round2(d.net + i.total - (i.tax || 0));
      d.tax = round2(d.tax + (i.tax || 0));
      d.total = round2(d.total + i.total);
      d.discounts = round2(d.discounts + (i.discountTotal || 0));
    }
    const list = [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
    return { from: p.from, to: p.to, days: list, totals: Object.fromEntries(['invoices', 'net', 'tax', 'total', 'discounts'].map((k) => [k, sum(list, (d) => d[k])])) };
  }

  function paymentsOf(ctx, p) {
    const rows = [];
    for (const o of ctx.store.list(S('orders'), ctx.company.id, (x) => (x.paid || []).length > 0)) {
      for (const x of o.paid) {
        if (p.at(x.at)) rows.push({ at: x.at, order: o.number, place: place(o), method: x.method, provider: x.provider || '', reference: x.reference || '', amount: x.amount, by: x.by || '', refund: x.amount < 0 });
      }
    }
    rows.sort((a, b) => a.at.localeCompare(b.at));
    // By payment method, each mobile money operator apart: the lines to compare with its statement.
    const totals = new Map();
    for (const x of rows) {
      const key = x.provider || x.method;
      const m = totals.get(key) || { method: x.method, provider: x.provider, payments: 0, received: 0, refunded: 0, total: 0 };
      m.payments += 1;
      if (x.amount < 0) m.refunded = round2(m.refunded - x.amount); else m.received = round2(m.received + x.amount);
      m.total = round2(m.total + x.amount);
      totals.set(key, m);
    }
    return { from: p.from, to: p.to, rows, totals: [...totals.values()].sort((a, b) => b.total - a.total), total: sum(rows, (x) => x.amount) };
  }

  /** Each day: what came in, and the cash counted by the manager, person by person. */
  function closingsOf(ctx, p) {
    const cid = ctx.company.id;
    const staff = ctx.store.list(S('staff'), cid);
    const paid = new Map();
    for (const o of ctx.store.list(S('orders'), cid, (x) => (x.paid || []).length > 0)) {
      for (const x of o.paid) {
        const d = x.at ? nightOf(x.at) : '';
        if (p.in(d)) paid.set(d, [...(paid.get(d) || []), x]);
      }
    }
    const counts = ctx.store.list(S('tillcounts'), cid, (c) => p.in(c.date));
    const dates = [...new Set([...paid.keys(), ...counts.map((c) => c.date)])].sort();
    return dates.map((date) => {
      const list = paid.get(date) || [];
      const people = tillByPerson([{ paid: list }], date, counts.filter((c) => c.date === date), staff)
        .map((x) => ({ name: x.name, expected: x.expected, counted: x.count?.counted ?? null, gap: x.count?.gap ?? null, since: x.count?.since || 0, countedBy: x.count?.by || '', countedAt: x.count?.at || null }));
      const cash = sum(list.filter((x) => x.method === 'cash'), (x) => x.amount);
      const total = sum(list, (x) => x.amount);
      const done = people.filter((x) => x.counted !== null);
      return { date, total, cash, other: round2(total - cash), people, waiting: people.some((x) => (x.expected && x.counted === null) || x.since), gap: done.length ? sum(done, (x) => x.gap) : null };
    });
  }

  /** [{ date, amount }] added up day by day, for the charts. */
  const perDay = (list) => {
    const days = new Map();
    for (const x of list) days.set(x.date, round2((days.get(x.date) || 0) + x.amount));
    return [...days].map(([date, total]) => ({ date, total })).sort((a, b) => a.date.localeCompare(b.date));
  };
  r.add('GET', `${base}/accounting/sales`, (ctx) => { open(ctx); return salesOf(ctx, period(ctx)); });
  r.add('GET', `${base}/accounting/payments`, (ctx) => {
    open(ctx);
    const out = paymentsOf(ctx, period(ctx));
    // The page shows the latest ones; the Excel file has them all.
    return { ...out, days: perDay(out.rows.map((x) => ({ date: nightOf(x.at), amount: x.amount }))), count: out.rows.length, rows: out.rows.reverse().slice(0, 300) };
  });
  r.add('GET', `${base}/accounting/invoices`, (ctx) => {
    open(ctx);
    const list = invoicesOf(ctx, period(ctx));
    return { count: list.length, total: sum(list, (i) => i.total), rows: list.reverse().slice(0, 300).map((i) => ({ id: i.id, at: issued(i), number: i.number, order: i.orderNumber, customer: i.customName || '', net: round2(i.total - (i.tax || 0)), tax: i.tax || 0, total: i.total })) };
  });
  r.add('GET', `${base}/accounting/closings`, (ctx) => { open(ctx); return closingsOf(ctx, period(ctx)).reverse(); });

  // ---- expenses ----------------------------------------------------------------------------------
  const paidOf = (e) => sum(e.payments || [], (x) => x.amount);
  const view = (e) => { const paid = paidOf(e); return { ...e, paid, left: round2(e.amount - paid) }; };
  const alive = (ctx, pred = () => true) => ctx.store.list(S('expenses'), ctx.company.id, (e) => !e.removedAt && pred(e)).map(view)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const load = (ctx) => {
    const e = ctx.store.find(S('expenses'), ctx.company.id, ctx.params.eid);
    if (!e || e.removedAt) throw new HttpError(404, 'not_found', 'Dépense introuvable / Expense not found');
    return e;
  };
  const bad = (fields) => new HttpError(400, 'validation', 'Champs invalides / Invalid fields', { fields });
  const amountOf = (v) => { const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/\s/g, '').replace(',', '.') || NaN); return Number.isFinite(n) && n > 0 && n <= 1e10 ? round2(n) : null; };
  const text = (v, max) => String(v ?? '').trim().slice(0, max);

  function readExpense(b) {
    const errors = {};
    const amount = amountOf(b.amount);
    if (!amount) errors.amount = 'number';
    if (!realDay(b.date)) errors.date = 'date';
    if (!Object.hasOwn(EXPENSE_KINDS, String(b.kind))) errors.kind = 'option';
    if (b.dueDate && !realDay(b.dueDate)) errors.dueDate = 'date';
    const tax = b.tax === undefined || b.tax === null || b.tax === '' || Number(b.tax) === 0 ? 0 : amountOf(b.tax);
    if (tax === null || (amount && tax >= amount)) errors.tax = 'number';
    if (Object.keys(errors).length) throw bad(errors);
    return { date: b.date, kind: b.kind, supplier: text(b.supplier, 120), label: text(b.label, 200), reference: text(b.reference, 80), amount, tax, dueDate: b.dueDate || null };
  }
  function readPayment(b, left, date) {
    const amount = b.amount === undefined || b.amount === null || b.amount === '' ? left : amountOf(b.amount);
    const errors = {};
    if (!amount || amount > left) errors.amount = 'number';
    if (!PAID_WITH.includes(b.method)) errors.method = 'option';
    if (!realDay(b.date || date)) errors.date = 'date';
    if (Object.keys(errors).length) throw bad(errors);
    return { amount, method: b.method, date: b.date || date };
  }
  /** Photo or PDF of the receipt, kept apart: the lists stay light. null removes it. */
  function readProof(b) {
    if (b.proof === undefined) return undefined;
    if (b.proof === null) return null;
    const data = String(b.proof?.data || '');
    if (data.length > MAX_FILE_BYTES * 1.4) throw bad({ proof: 'file_size' });
    if (!decodeImage(data) && !/^data:application\/pdf;base64,JVBERi[A-Za-z0-9+/=]+$/.test(data)) throw bad({ proof: 'file' });
    return { name: text(b.proof.name, 200) || 'justificatif', data };
  }
  function saveProof(ctx, e, proof) {
    if (proof === undefined) return;
    if (e.proof) ctx.store.remove(S('proofs'), ctx.company.id, e.proof.id);
    e.proof = proof ? { id: ctx.store.insert(S('proofs'), { companyId: ctx.company.id, expenseId: e.id, ...proof }).id, name: proof.name } : null;
  }
  const openMonth = (ctx, ...days) => requireOpenMonth(ctx.store, S, ctx.company.id, ...days);
  const say = (e) => [EXPENSE_KINDS[e.kind].fr, e.supplier, e.label].filter(Boolean).join(' · ');

  r.add('GET', `${base}/accounting/expenses`, (ctx) => {
    open(ctx);
    const p = period(ctx);
    const all = alive(ctx);
    const rows = all.filter((e) => p.in(e.date));
    const kinds = Object.keys(EXPENSE_KINDS).map((k) => ({ kind: k, total: sum(rows.filter((e) => e.kind === k), (e) => e.amount) })).filter((k) => k.total).sort((a, b) => b.total - a.total);
    // Debts do not stop at the end of the month: whatever the period.
    const due = all.filter((e) => e.left > 0).sort((a, b) => (a.dueDate || '9').localeCompare(b.dueDate || '9') || a.date.localeCompare(b.date));
    const out = all.flatMap((e) => e.payments).filter((x) => p.in(x.date));
    return {
      from: p.from, to: p.to, rows, kinds, total: sum(rows, (e) => e.amount), due,
      // What really left the till or the bank in the period, whatever the date of the bill.
      paidOut: sum(out, (x) => x.amount), paidDays: perDay(out), dueTotal: sum(due, (e) => e.left),
      labels: EXPENSE_KINDS, suppliers: [...new Set(all.map((e) => e.supplier).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr')),
    };
  });
  r.add('POST', `${base}/accounting/expenses`, (ctx) => {
    open(ctx);
    const b = ctx.body || {};
    // Sent twice (double tap, network retry): one expense.
    const key = /^[A-Za-z0-9_-]{16,64}$/.test(String(b.clientKey || '')) ? String(b.clientKey) : null;
    const seen = key && ctx.store.list(S('expenses'), ctx.company.id, (e) => e.clientKey === key)[0];
    if (seen) return view(seen);
    const data = readExpense(b);
    const payment = b.payment ? { ...readPayment(b.payment, data.amount, data.date), by: ctx.user.name, at: new Date().toISOString() } : null;
    const proof = readProof(b);
    openMonth(ctx, data.date, payment?.date);
    const e = ctx.store.insert(S('expenses'), { companyId: ctx.company.id, ...data, payments: payment ? [payment] : [], proof: null, createdBy: ctx.user.name, ...(key ? { clientKey: key } : {}) });
    if (proof) { saveProof(ctx, e, proof); ctx.store.save(S('expenses'), e); }
    ctx.log = { action: 'expense.created', detail: `${say(e)} · ${e.amount}` };
    return new Reply(201, view(e));
  });
  r.add('PUT', `${base}/accounting/expenses/:eid`, (ctx) => {
    open(ctx);
    const e = load(ctx);
    const data = readExpense(ctx.body || {});
    if (data.amount < paidOf(e)) throw new HttpError(409, 'already_paid', 'Le montant est plus petit que ce qui est déjà payé / The amount is below what is already paid');
    const proof = readProof(ctx.body);
    // A closed month keeps its figures; the details and the receipt can still be completed.
    if (['date', 'kind', 'amount', 'tax'].some((k) => (e[k] || 0) !== (data[k] || 0))) openMonth(ctx, e.date, data.date);
    const before = e.amount;
    Object.assign(e, data, { updatedBy: ctx.user.name });
    saveProof(ctx, e, proof);
    ctx.store.save(S('expenses'), e);
    ctx.log = { action: 'expense.updated', detail: `${say(e)} · ${before === e.amount ? e.amount : `${before} → ${e.amount}`}` };
    return view(e);
  });
  r.add('POST', `${base}/accounting/expenses/:eid/pay`, (ctx) => {
    open(ctx);
    const e = load(ctx);
    const left = view(e).left;
    if (left <= 0) throw new HttpError(409, 'already_paid', 'Dépense déjà payée / Expense already paid');
    const payment = { ...readPayment(ctx.body || {}, left, today()), by: ctx.user.name, at: new Date().toISOString() };
    openMonth(ctx, payment.date);
    e.payments = [...(e.payments || []), payment];
    ctx.store.save(S('expenses'), e);
    ctx.log = { action: 'expense.paid', detail: `${say(e)} · ${payment.amount}` };
    return view(e);
  });
  // Taken off the lists and the totals; the record stays, with who removed it.
  r.add('DELETE', `${base}/accounting/expenses/:eid`, (ctx) => {
    open(ctx);
    const e = load(ctx);
    openMonth(ctx, e.date, ...(e.payments || []).map((x) => x.date));
    Object.assign(e, { removedAt: new Date().toISOString(), removedBy: ctx.user.name });
    ctx.store.save(S('expenses'), e);
    ctx.log = { action: 'expense.removed', detail: `${say(e)} · ${e.amount}` };
    return { ok: true };
  });
  r.add('GET', `${base}/accounting/expenses/:eid/proof`, (ctx) => {
    open(ctx);
    const e = load(ctx);
    const proof = e.proof && ctx.store.find(S('proofs'), ctx.company.id, e.proof.id);
    if (!proof) throw new HttpError(404, 'not_found', 'Justificatif introuvable / Receipt not found');
    return { name: proof.name, data: proof.data };
  });

  registerLedger(r, { base, S, open, period, realDay, invoicesOf, closingsOf, alive, say });

  // ---- salaries ----------------------------------------------------------------------------------
  // The owner sets what each person earns a month; the accountant pays, in one go or by advances. Each
  // payment is an expense (kind "salaries") carrying the person and the month: counted once, everywhere.
  // Kept apart from the team list, which the managers read.
  const monthOf = (v) => { const m = String(v || today().slice(0, 7)); if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(m)) throw new HttpError(400, 'invalid_date', 'Mois invalide / Invalid month'); return m; };
  const plain = (name) => String(name).trim().toLowerCase();
  /**
   * The team, plus the accounts that are not on its list (the accountant, a manager). The owner is one
   * of them, marked: paying themselves is their choice. Someone in both is one person, by their name.
   */
  function peopleOf(ctx) {
    const cid = ctx.company.id;
    const users = ctx.store.listUsers(cid);
    const staff = ctx.store.list(S('staff'), cid);
    const set = new Set(ctx.store.list(S('salaries'), cid).map((x) => x.personId));
    const owners = users.filter((u) => u.role === 'owner').map((u) => {
      const ids = [u.id, ...staff.filter((s) => plain(s.name) === plain(u.name)).map((s) => s.id)];
      return { id: ids.find((x) => set.has(x)) || u.id, name: u.name, job: 'owner', active: true, owner: true };
    });
    const isOwner = new Set(owners.map((o) => plain(o.name)));
    const team = staff.filter((s) => !isOwner.has(plain(s.name))).map((s) => ({ id: s.id, name: s.name, job: s.role, active: s.active !== false }));
    const names = new Set(team.map((s) => plain(s.name)));
    const accounts = users.filter((u) => ['manager', 'accountant', 'driver'].includes(u.role) && !names.has(plain(u.name)) && !isOwner.has(plain(u.name)))
      .map((u) => ({ id: u.id, name: u.name, job: u.role, active: u.active !== false }));
    const all = [...team, ...accounts, ...owners];
    // An owner of several venues is signed in to one at a time: their salary here stays on the list.
    const away = ctx.store.list(S('salaries'), cid, (x) => x.owner && !all.some((p) => p.id === x.personId))
      .map((x) => ({ id: x.personId, name: x.name, job: 'owner', active: true, owner: true }));
    return [...all, ...away];
  }
  function salariesOf(ctx, month) {
    const cid = ctx.company.id;
    const set = new Map(ctx.store.list(S('salaries'), cid).map((r) => [r.personId, r]));
    const paid = new Map();
    for (const e of alive(ctx, (x) => x.kind === 'salaries' && x.personId && x.month === month)) paid.set(e.personId, [...(paid.get(e.personId) || []), e]);
    const people = peopleOf(ctx);
    const known = new Set(people.map((p) => p.id));
    for (const [id, list] of paid) if (!known.has(id)) people.push({ id, name: list[0].supplier, job: '', active: false }); // left, record deleted
    const rows = people.filter((p) => p.active || paid.has(p.id)).map((p) => {
      // A raise counts from its month on: the months before keep the amount of then.
      const amount = (set.get(p.id)?.amounts || []).filter((a) => a.from <= month).sort((a, b) => b.from.localeCompare(a.from))[0]?.amount || 0;
      const list = [...(paid.get(p.id) || [])].reverse();
      const done = sum(list.filter((e) => !e.bonus), (e) => e.paid);
      return { ...p, salary: amount, paid: done, bonus: sum(list.filter((e) => e.bonus), (e) => e.paid), left: Math.max(0, round2(amount - done)), payments: list.map((e) => ({ date: e.payments[0]?.date || e.date, amount: e.paid, bonus: !!e.bonus })) };
    }).filter((p) => !p.owner || p.salary || p.payments.length) // no salary for the owner: nothing to show, nothing missing
      .sort((a, b) => !a.salary - !b.salary || a.name.localeCompare(b.name, 'fr'));
    const me = ctx.user.role === 'owner' ? people.find((p) => p.owner && plain(p.name) === plain(ctx.user.name)) : null;
    return { month, rows, me: me ? { id: me.id, name: me.name } : null, totals: Object.fromEntries(['salary', 'paid', 'bonus', 'left'].map((k) => [k, sum(rows, (x) => x[k])])) };
  }
  const personHere = (ctx) => {
    const p = peopleOf(ctx).find((x) => x.id === ctx.params.pid);
    if (!p) throw new HttpError(404, 'not_found', 'Personne introuvable / Person not found');
    return p;
  };
  r.add('GET', `${base}/accounting/salaries`, (ctx) => { open(ctx); return salariesOf(ctx, monthOf(ctx.query.month)); });
  r.add('PUT', `${base}/accounting/salaries/:pid`, (ctx) => {
    open(ctx);
    ctx.need(SET_SALARY);
    const p = personHere(ctx);
    const from = monthOf(ctx.body?.month);
    const none = ctx.body?.amount === 0 || ctx.body?.amount === '0';
    const amount = none ? 0 : amountOf(ctx.body?.amount);
    if (amount === null) throw bad({ amount: 'number' });
    const rec = ctx.store.list(S('salaries'), ctx.company.id, (x) => x.personId === p.id)[0] || { companyId: ctx.company.id, personId: p.id, amounts: [] };
    rec.name = p.name;
    if (p.owner) rec.owner = true;
    // Set again from an earlier month: it replaces what was planned after it.
    rec.amounts = [...rec.amounts.filter((a) => a.from < from), { from, amount, by: ctx.user.name, at: new Date().toISOString() }];
    if (rec.id) ctx.store.save(S('salaries'), rec); else ctx.store.insert(S('salaries'), rec);
    ctx.log = { action: 'salary.set', detail: `${p.name} · ${amount}` };
    return salariesOf(ctx, from);
  });
  r.add('POST', `${base}/accounting/salaries/:pid/pay`, (ctx) => {
    open(ctx);
    const b = ctx.body || {};
    const p = personHere(ctx);
    const month = monthOf(b.month);
    const key = /^[A-Za-z0-9_-]{16,64}$/.test(String(b.clientKey || '')) ? String(b.clientKey) : null;
    if (key && ctx.store.list(S('expenses'), ctx.company.id, (e) => e.clientKey === key).length) return salariesOf(ctx, month);
    const bonus = b.bonus === true;
    const { left, salary } = salariesOf(ctx, month).rows.find((x) => x.id === p.id) || { left: 0, salary: 0 };
    if (!bonus && !salary) throw new HttpError(409, 'no_salary', 'Le propriétaire doit d’abord fixer ce salaire / The owner must set this salary first');
    if (!bonus && left <= 0) throw new HttpError(409, 'already_paid', 'Salaire déjà payé pour ce mois / Salary already paid for this month');
    if (bonus && !amountOf(b.amount)) throw bad({ amount: 'number' });
    const payment = { ...readPayment(b, bonus ? 1e10 : left, today()), by: ctx.user.name, at: new Date().toISOString() };
    openMonth(ctx, payment.date);
    ctx.store.insert(S('expenses'), {
      companyId: ctx.company.id, date: payment.date, kind: 'salaries', supplier: p.name, label: `${bonus ? 'Prime' : payment.amount < left ? 'Avance sur salaire' : 'Salaire'} ${month.slice(5)}/${month.slice(0, 4)}`,
      reference: '', amount: payment.amount, tax: 0, dueDate: null, payments: [payment], proof: null, createdBy: ctx.user.name, personId: p.id, month, ...(bonus ? { bonus } : {}), ...(key ? { clientKey: key } : {}),
    });
    ctx.log = { action: 'expense.paid', detail: `${p.name} · ${payment.amount}` };
    return new Reply(201, salariesOf(ctx, month));
  });

  // ---- everything, as an Excel file -------------------------------------------------------------
  r.add('GET', `${base}/accounting/export`, (ctx) => {
    open(ctx);
    const p = period(ctx);
    const sales = salesOf(ctx, p);
    const invoices = invoicesOf(ctx, p);
    const pays = paymentsOf(ctx, p);
    const spent = alive(ctx, (e) => p.in(e.date)).reverse();
    const due = alive(ctx).filter((e) => e.left > 0).reverse();
    const signed = ctx.store.keptAudit(ctx.company.id).filter((a) => a.module === id && SIGNED[a.action] && p.at(a.at)).reverse();
    const day = (at) => local(at).slice(0, 10);
    const hour = (at) => local(at).slice(11, 16);
    const months = [];
    for (let m = p.from.slice(0, 7); m <= p.to.slice(0, 7); m = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 1)).toISOString().slice(0, 7)) months.push(m);
    const wages = months.flatMap((m) => salariesOf(ctx, m).rows.filter((x) => x.salary || x.payments.length).map((x) => [`${m.slice(5)}/${m.slice(0, 4)}`, x.name, x.salary, x.paid, x.left, x.bonus]));
    const file = workbook([
      { name: 'Ventes par jour', head: ['Journée', 'Factures', 'Total HT', 'TVA', 'Total TTC', 'Remises et offerts'],
        rows: sales.days.map((d) => [d.date, d.invoices, d.net, d.tax, d.total, d.discounts]),
        total: ['Total', sales.totals.invoices, sales.totals.net, sales.totals.tax, sales.totals.total, sales.totals.discounts] },
      { name: 'Factures', head: ['Date', 'Heure', 'Facture', 'Commande', 'Client', 'Lieu', 'Total HT', 'TVA', 'Total TTC'],
        rows: invoices.map((i) => [day(issued(i)), hour(issued(i)), i.number, i.orderNumber, i.customName || 'Comptoir', i.tableName || (atCounter(i) ? counterLabel(i) : i.fromTable ? `À emporter · ${i.fromTable}` : ''), round2(i.total - (i.tax || 0)), i.tax || 0, i.total]),
        total: ['Total', '', '', '', '', '', sales.totals.net, sales.totals.tax, sales.totals.total] },
      { name: 'Encaissements', head: ['Date', 'Heure', 'Commande', 'Lieu', 'Moyen', 'Référence', 'Montant', 'Reçu par'],
        rows: pays.rows.map((x) => [day(x.at), hour(x.at), x.order, x.place, PROVIDER[x.provider] || METHOD[x.method] || x.method, x.reference, x.amount, x.by]),
        total: ['Total', '', '', '', '', '', pays.total, ''] },
      { name: 'Clôtures', head: ['Journée', 'Personne', 'Espèces attendues', 'Espèces comptées', 'Écart', 'Encaissé depuis le comptage', 'Compté par'],
        rows: closingsOf(ctx, p).flatMap((d) => d.people.map((x) => [d.date, x.name || 'Non signé', x.expected, x.counted, x.gap, x.counted === null ? null : x.since, x.countedBy])) },
      { name: 'Remises et annulations', head: ['Date', 'Heure', 'Action', 'Commande', 'Article', 'Montant', 'Motif', 'Serveur', 'Validé par'],
        rows: signed.map((a) => [day(a.at), hour(a.at), SIGNED[a.action], a.number, a.item, a.amount, a.note || a.reason, a.server, a.userName]) },
      { name: 'Dépenses', head: ['Date', 'Catégorie', 'Fournisseur', 'Détail', 'N° de pièce', 'Montant', 'dont TVA', 'Payé', 'Reste à payer', 'Payé par', 'Justificatif', 'Saisi par'],
        rows: spent.map((e) => [e.date, EXPENSE_KINDS[e.kind].fr, e.supplier, e.label, e.reference, e.amount, e.tax || 0, e.paid, e.left, [...new Set(e.payments.map((x) => METHOD[x.method]))].join(', '), e.proof ? 'Oui' : 'Non', e.createdBy]),
        total: ['Total', '', '', '', '', sum(spent, (e) => e.amount), sum(spent, (e) => e.tax || 0), sum(spent, (e) => e.paid), sum(spent, (e) => e.left), '', '', ''] },
      { name: 'Salaires', head: ['Mois', 'Personne', 'Salaire du mois', 'Payé', 'Reste à payer', 'Primes'], rows: wages,
        total: ['Total', '', ...[2, 3, 4, 5].map((k) => sum(wages, (x) => x[k]))] },
      { name: 'Dettes fournisseurs', head: ['Date', 'Échéance', 'Catégorie', 'Fournisseur', 'Détail', 'Montant', 'Payé', 'Reste à payer'],
        rows: due.map((e) => [e.date, e.dueDate, EXPENSE_KINDS[e.kind].fr, e.supplier, e.label, e.amount, e.paid, e.left]),
        total: ['Total', '', '', '', '', sum(due, (e) => e.amount), sum(due, (e) => e.paid), sum(due, (e) => e.left)] },
    ]);
    return new RawReply('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', file, { 'Content-Disposition': `attachment; filename="comptabilite-${p.from}_${p.to}.xlsx"`, 'Cache-Control': 'no-store' });
  });
}
