// Orders taken behind the bar, on the Bar screen (an account, or the shared "Bar / till" screen): a
// guest at the counter, a waiter's paper for a table, a takeaway. Paid at once, or kept as an open tab.
import { get, post, state, t, placeOf, elapsed, fmtMoney } from '../core.js';
import { h, icon, clear, toast, toastError, empty, loading, openModal, badge } from '../ui.js';
import { onScreen, signed } from '../sign.js';
import { hasFeature } from './subscription.js';
import { canUse } from './nav.js';
import { keepOrder, newKey, pendingAdded, pendingOrders, pendingPaid, pendingTabs } from '../offline.js';
import { cashDrawer, printKitchen, receiptSettings } from '../receipt.js';
import { hasPrinter } from '../printer.js';
import { printSent, printsAlone } from '../tickets.js';
import { cartOf, emptyCart, openPayment, productGroups, tableSheet, ticketForInvoice, printInvoice } from './hospitality.js';

const DRINKS = ['drink', 'cocktail', 'beer', 'wine', 'spirit', 'soft', 'bottle'];
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const count = (lines) => lines.reduce((n, l) => n + l.qty, 0);
let last = null; // the sale just made from this screen: its amount, and its receipt if the guest asks

/* ---------- On the Bar screen: the button, the last sale, the dishes to hand over, the open tabs ---------- */
export function counterTabs(ctx) {
  const { mod, meta } = ctx;
  const base = `/api/m/${mod.id}`;
  const can = (p) => canUse(meta.user.perms, `${mod.id}.${p}`);
  const button = h('a', { class: 'btn btn-primary btn-lg ct-new', href: `#/app/${mod.id}/counter` }, icon('plus'), t('Nouvelle commande', 'New order'));
  const el = h('div', { class: 'ct-home' });
  let drawn = '';

  /** The sheet of a tab: the same as a table's. */
  async function openTab(o) {
    let tables = [];
    try { tables = await get(`${base}/plan`); } catch { /* no network: the tab still opens */ }
    tableSheet(ctx, { name: placeOf(o), orderId: o.id, staffId: o.staffId }, tables, refresh);
  }
  const card = (o) => {
    const due = round2(o.total - (o.paidAmount || 0) - pendingPaid(o.id) + pendingAdded(o.id));
    const ready = o.items.filter((i) => i.status === 'ready').reduce((n, i) => n + i.qty, 0);
    return h('button', { class: 'ct-tab', type: 'button', onclick: () => openTab(o) },
      h('b', {}, o.counter?.name || t(`N° ${o.counter?.no}`, `No. ${o.counter?.no}`)), h('small', {}, elapsed(o.openedAt)),
      h('strong', {}, due > 0 ? fmtMoney(due) : t('Payée', 'Paid')), ready ? badge(t(`${ready} à remettre`, `${ready} to hand over`), 'ok') : null);
  };
  const keptCard = (e) => h('button', { class: 'ct-tab kept', type: 'button', onclick: () => keptSheet(ctx, e, refresh) },
    h('b', {}, e.body.customerName || t('Sans nom', 'No name')), h('small', {}, elapsed(e.at)),
    h('strong', {}, fmtMoney(Math.max(0, round2(e.total + pendingAdded(e.key) - pendingPaid(e.key))))), badge(t('Hors ligne', 'Offline'), 'warn'));

  async function hand(x, btn) {
    btn.disabled = true;
    try {
      await post(`${base}/orders/${x.orderId}/serve`, { items: x.items.map((i) => i.id) });
      toast(t(`${x.place} : remis`, `${x.place}: handed over`));
      refresh();
    } catch (err) { btn.disabled = false; toastError(err); }
  }

  async function refresh() {
    try {
      const [open, service] = await Promise.all([get(`${base}/orders?status=open`), get(`${base}/service?lang=${state.lang}`)]);
      const tabs = open.filter((o) => o.type === 'counter' && !o.tableName).sort((a, b) => a.openedAt.localeCompare(b.openedAt));
      const kept = pendingTabs();
      const ready = service.ready.filter((x) => x.type === 'counter');
      const sale = last && Date.now() - last.at < 90e3 ? last : null;
      const unsent = !!sale?.key && pendingOrders().some((e) => e.key === sale.key);
      // Redrawn only when something or the minute changed: a button is not replaced under the finger.
      const now = JSON.stringify([Math.floor(Date.now() / 60e3), tabs, kept, ready, sale?.at, unsent]);
      if (now === drawn) return;
      drawn = now;
      const sum = tabs.reduce((n, o) => n + Math.max(0, o.total - (o.paidAmount || 0)), 0) + kept.reduce((n, e) => n + e.total, 0);
      const n = tabs.length + kept.length;
      clear(el).append(...[
        sale ? h('div', { class: 'ct-last', role: 'status' }, icon('check'), h('span', { class: 'ct-txt' }, h('b', {}, `${sale.place} · ${fmtMoney(sale.total)}`),
          h('small', {}, sale.change > 0 ? t(`Encaissé, rendre ${fmtMoney(sale.change)}`, `Paid, give back ${fmtMoney(sale.change)}`) : unsent ? t('Encaissé, gardé sur cet appareil : pas encore envoyé', 'Paid, kept on this device: not sent yet') : t('Encaissé', 'Paid'))),
        sale.invoiceId ? h('button', { class: 'btn btn-sm', type: 'button', onclick: async () => ((await hasPrinter()) ? ticketForInvoice(ctx, sale.invoiceId) : printInvoice(ctx, sale.invoiceId)) }, icon('receipt'), t('Reçu', 'Receipt')) : null) : null,
        ...ready.map((x) => h('div', { class: 'ct-ready' }, icon('bell'), h('span', { class: 'ct-txt' }, h('b', {}, x.place), h('small', {}, x.items.map((i) => `${i.qty} × ${i.name}`).join(', '))),
          can('serve') || can('cash') ? h('button', { class: 'btn btn-primary', type: 'button', onclick: (e) => hand(x, e.currentTarget) }, t('Remis', 'Handed over')) : null)),
        n ? h('section', { class: 'ct-open' }, h('h3', {}, t('Notes ouvertes au comptoir', 'Open tabs at the counter'), h('small', {}, `${n} · ${fmtMoney(sum)}`)),
          h('div', { class: 'ct-tabs' }, ...tabs.map(card), ...kept.map(keptCard))) : null].filter(Boolean));
    } catch { drawn = ''; /* no network: what is shown stays */ }
  }
  return { button, el, refresh };
}

/** A tab opened without network, still on this device: a round, or the payment. */
function keptSheet(ctx, e, onDone) {
  const due = round2(e.total + pendingAdded(e.key) - pendingPaid(e.key));
  const m = openModal({
    title: e.place,
    body: h('div', { class: 'stack' }, h('p', { class: 'muted' }, t('Prise sans réseau : elle partira seule au retour de la connexion.', 'Taken without network: it leaves by itself when the connection is back.')),
      ...e.lines.map((l) => h('div', {}, `${l.qty} × ${l.name}`)), h('div', { class: 'totals' }, h('div', { class: 'row grand' }, h('span', {}, t('Reste à payer', 'Left to pay')), h('span', {}, fmtMoney(due))))),
    actions: [h('a', { class: 'btn', href: `#/app/${ctx.mod.id}/counter?kept=${e.key}` }, icon('plus'), t('Ajouter une tournée', 'Add a round')),
      due > 0 && canUse(ctx.meta.user.perms, `${ctx.mod.id}.cash`) ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => { m.close(); openPayment(ctx, null, { offline: e, onDone }); } }, icon('cash'), t('Encaisser', 'Take payment')) : null].filter(Boolean),
  });
}

/* ---------- The order ---------- */
export async function counterPage(ctx) {
  const { content, mod, meta, query, ctl } = ctx;
  const base = `/api/m/${mod.id}`;
  const company = meta.company;
  const can = (p) => canUse(meta.user.perms, `${mod.id}.${p}`);
  const cooks = !!company.profile?.kitchen;
  const canPay = can('cash');
  const canPour = can('bar');
  const shared = !!onScreen();
  const S = {
    way: 'counter', table: null, name: '', taker: null, serve: null, // serve: null follows the way, else what was chosen
    plan: [], products: [], categories: [], team: [], cat: 'all', tab: null, kept: null, key: null, keyOf: '',
  };
  const catsEl = h('div', { class: 'chips', role: 'tablist', 'aria-label': t('Catégories', 'Categories') });
  const productsEl = h('div', { class: 'product-groups' }, loading());
  const waysEl = h('div', { class: 'segmented pos-ways' });
  const ticketEl = h('aside', { class: 'card ticket', id: 'ticket' });
  const cartBar = h('button', { class: 'cart-bar hidden', type: 'button', onclick: () => ticketEl.scrollIntoView({ behavior: 'smooth', block: 'start' }) });
  content.append(h('div', { class: 'pos ct-pos' }, h('div', { class: 'stack' }, waysEl, h('div', { class: 'pos-menu' }, catsEl, productsEl)), ticketEl), cartBar);
  let ticketVisible = false;
  if ('IntersectionObserver' in window) {
    const seen = new IntersectionObserver(([e]) => { ticketVisible = e.isIntersecting; drawBar(); }, { threshold: 0.15 });
    seen.observe(ticketEl);
    ctl.onLeave(() => seen.disconnect());
  }

  const cartKey = `${mod.id}:${query.tab || query.kept ? `tab-${query.tab || query.kept}` : 'counter'}`;
  const cart = () => cartOf(cartKey);
  const round = () => !!(S.tab || S.kept);
  const sub = () => round2(cart().reduce((n, l) => n + l.qty * l.price, 0));
  const total = () => round2(sub() + round2((sub() * (company.taxRate || 0)) / 100));
  /** Can it be handed over now? The drinks of the bar only (the server checks it too). */
  const pours = (l) => { const p = S.products.find((x) => x.id === l.productId); return !!p && DRINKS.includes(p.kind) && !(cooks && p.station === 'kitchen'); };
  const serving = () => canPour && cart().some(pours) && (S.serve ?? (round() || S.way === 'counter'));
  const place = () => (S.tab ? placeOf(S.tab) : S.kept ? S.kept.place : S.way === 'table' ? S.table?.name || '' : placeOf(S.way === 'counter' ? { type: 'counter', counter: { name: S.name.trim() } } : { type: 'takeaway', customerName: S.name.trim() }));
  const back = () => location.replace(`#/app/${mod.id}/bar`);

  /* ---------- drawing ---------- */
  function drawBar() {
    const n = count(cart());
    const show = n > 0 && !ticketVisible;
    cartBar.classList.toggle('hidden', !show);
    if (show) clear(cartBar).append(h('span', { class: 'cart-bar-count' }, String(n)), h('span', { class: 'cart-bar-label' }, t('Voir la commande', 'View order')), h('b', {}, fmtMoney(total())));
  }
  function drawWays() {
    waysEl.classList.toggle('hidden', round());
    const way = (id, label, ic) => h('button', { class: `seg${S.way === id ? ' on' : ''}`, type: 'button', 'aria-pressed': String(S.way === id), onclick: () => {
      S.way = id;
      S.serve = null;
      draw();
      if (id === 'table') pickTable();
    } }, icon(ic), label);
    clear(waysEl).append(...[way('counter', t('Au comptoir', 'At the counter'), 'cocktail'), S.plan.length ? way('table', S.way === 'table' && S.table ? S.table.name : t('Table', 'Table'), 'table') : null, way('takeaway', t('À emporter', 'Takeaway'), 'bag')].filter(Boolean));
    const title = document.querySelector('.topbar h1');
    if (title) title.textContent = round() ? place() : t('Nouvelle commande', 'New order');
  }
  function drawCats() {
    const chip = (id, name) => h('button', { class: `chip${S.cat === id ? ' on' : ''}`, type: 'button', onclick: () => { S.cat = id; drawCats(); drawProducts(); } }, name);
    clear(catsEl).append(chip('all', t('Tout', 'All')), ...S.categories.map((c) => chip(c.id, c.name)));
  }
  function drawProducts() {
    const inCart = new Map(cart().map((l) => [l.productId, l.qty]));
    clear(productsEl).append(...productGroups(ctx, S, (p) => inCart.get(p.id), (p) => add(p)));
  }
  function add(p) {
    const line = cart().find((l) => l.productId === p.id);
    if (p.stockLeft != null && (line?.qty || 0) >= p.stockLeft) return toast(t(`Il ne reste que ${p.stockLeft} « ${p.name} ».`, `Only ${p.stockLeft} “${p.name}” left.`), 'err');
    if (line) line.qty += 1; else cart().push({ productId: p.id, name: p.name, price: p.price, qty: 1, note: '' });
    drawProducts();
    drawTicket();
  }
  function pickTable() {
    const zones = new Map();
    for (const tb of S.plan) { const z = tb.zone || t('Salle principale', 'Main room'); zones.set(z, [...(zones.get(z) || []), tb]); }
    const m = openModal({ title: t('Quelle table ?', 'Which table?'), iconName: 'table', body: h('div', { class: 'stack' }, ...[...zones].map(([zone, list]) => h('section', {},
      zones.size > 1 ? h('div', { class: 'assign-zone' }, h('b', {}, zone)) : null,
      h('div', { class: 'assign-grid' }, ...list.map((tb) => h('button', { class: `assign-table${S.table?.id === tb.id ? ' mine' : ''}`, type: 'button', onclick: () => { S.table = tb; m.close(); draw(); } },
        h('b', {}, tb.name), h('small', {}, tb.orderId ? fmtMoney(tb.total) : tb.staffName || (tb.status === 'free' ? t('Libre', 'Free') : t('Occupée', 'Occupied'))))))))) });
  }
  /** "Prise par": the person whose paper it is; the sale is theirs. */
  function pickTaker() {
    const choose = (p) => { S.taker = p; m.close(); drawTicket(); };
    const m = openModal({ title: t('Qui a pris la commande ?', 'Who took the order?'), iconName: 'users', body: h('div', { class: 'stack' },
      h('p', { class: 'muted small' }, t('La vente sera comptée à cette personne. Celle qui valide reste inscrite à côté.', 'The sale counts for this person. Whoever confirms stays written beside it.')),
      h('div', { class: 'sign-names' }, ...S.team.map((p) => h('button', { class: 'sign-name', type: 'button', onclick: () => choose(p) }, h('span', { class: 'avatar' }, p.name.slice(0, 1).toUpperCase()), h('b', {}, p.name)))),
      h('button', { class: 'btn btn-block', type: 'button', onclick: () => choose(null) }, shared ? t('La personne qui valide', 'Whoever confirms') : t('Moi', 'Me'))) });
  }

  const nameInput = h('input', { maxlength: 40, autocomplete: 'off', placeholder: t('Nom du client (facultatif)', 'Guest’s name (optional)'), 'aria-label': t('Nom du client', 'Guest’s name'), oninput: (e) => { S.name = e.target.value; } });
  function drawTicket() {
    cart().touchedAt = Date.now();
    drawBar();
    const lines = cart();
    const sum = total();
    const drinks = count(lines.filter(pours));
    const dishes = count(lines) - drinks;
    const table = !round() && S.way === 'table';
    const joins = table && S.table?.orderId; // the table already has a bill: the order joins it
    const payable = canPay && !round() && !joins && lines.length > 0 && sum > 0 && (!table || S.table);
    const big = (cls, ic, label, run, extra = {}) => h('button', { class: `btn ${cls} btn-block btn-lg`, type: 'button', disabled: !lines.length, onclick: (e) => run(e.currentTarget), ...extra }, icon(ic), label);
    const keepLabel = round() ? t('Ajouter à la note', 'Add to the tab') : joins ? t(`Ajouter à la note de ${S.table.name}`, `Add to ${S.table.name}’s bill`) : S.way === 'counter' ? t('Garder la note ouverte', 'Keep the tab open') : t('Envoyer, payer plus tard', 'Send, pay later');
    const keep = big(payable && S.way === 'counter' ? 'btn-soft' : 'btn-primary', 'receipt', keepLabel, send);
    const pay = payable ? [
      big(S.way === 'counter' ? 'btn-primary' : 'btn-soft', 'cash', t(`Espèces · ${fmtMoney(sum)}`, `Cash · ${fmtMoney(sum)}`), payCash),
      big('btn-soft', 'wallet', t('Autre paiement, monnaie à rendre', 'Other payment, change to give'), payOther)] : [];
    clear(ticketEl).append(
      h('div', { class: 'card-head' }, h('div', {}, h('h3', {}, place() || t('Choisissez une table', 'Choose a table')),
        h('span', { class: 'muted small' }, S.tab ? t(`Déjà sur la note : ${fmtMoney(S.tab.total)}`, `Already on the tab: ${fmtMoney(S.tab.total)}`) : joins ? t('Table déjà ouverte', 'Table already open') : t('Nouvelle commande', 'New order')))),
      ...[table ? h('button', { class: `ct-pick${S.table ? '' : ' todo'}`, type: 'button', onclick: pickTable }, icon('table'), h('span', { class: 'ct-txt' }, h('small', {}, t('Table', 'Table')), h('b', {}, S.table?.name || t('Choisir la table', 'Choose the table'))), icon('next')) : round() ? null : nameInput,
        S.team.length ? h('button', { class: 'ct-pick', type: 'button', onclick: pickTaker }, icon('users'), h('span', { class: 'ct-txt' }, h('small', {}, t('Prise par', 'Taken by')), h('b', {}, S.taker?.name || (shared ? t('La personne qui valide', 'Whoever confirms') : t('Moi', 'Me')))), icon('next')) : null,
        lines.length ? h('div', { class: 'ticket-lines' }, ...lines.map((l, k) => h('div', { class: 'ticket-line' },
          h('span', {}, h('b', {}, l.name), h('div', { class: 'small muted' }, fmtMoney(l.price))),
          h('span', { class: 'q' },
            h('button', { type: 'button', 'aria-label': t('Diminuer', 'Decrease'), onclick: () => { l.qty -= 1; if (l.qty < 1) lines.splice(k, 1); drawProducts(); drawTicket(); } }, '−'),
            h('b', { style: { minWidth: '22px', textAlign: 'center' } }, l.qty),
            h('button', { type: 'button', 'aria-label': t('Augmenter', 'Increase'), onclick: () => { const p = S.products.find((x) => x.id === l.productId); if (p) add(p); } }, '+')),
          h('input', { class: 'small', style: { gridColumn: '1 / -1', padding: '.4rem .6rem' }, placeholder: pours(l) ? t('Note pour le bar', 'Note for the bar') : t('Note pour la cuisine', 'Kitchen note'), value: l.note, 'aria-label': t('Note', 'Note'), oninput: (e) => { l.note = e.target.value; } }))))
          : empty(t('Touchez un produit pour l’ajouter.', 'Tap a product to add it.'), 'cart'),
        canPour && drinks ? h('label', { class: 'check switch ct-serve' }, h('input', { type: 'checkbox', checked: serving(), onchange: (e) => { S.serve = e.target.checked; } }),
          h('span', {}, h('b', {}, t('Servi tout de suite', 'Served right away')), h('small', {}, dishes ? t('Les boissons sont remises maintenant. Le reste part en préparation.', 'The drinks are handed over now. The rest goes to be prepared.') : t('Remis au client maintenant, rien à préparer.', 'Handed over now, nothing to prepare.')))) : null,
        h('div', { class: 'totals' }, h('div', { class: 'row grand' }, h('span', {}, t('Total', 'Total')), h('span', {}, fmtMoney(sum)))),
        h('div', { class: 'stack mt' }, ...(S.way === 'counter' ? [...pay, keep] : [keep, ...pay]))].filter(Boolean));
  }
  function draw() { drawWays(); drawCats(); drawProducts(); drawTicket(); }

  /* ---------- sending ---------- */
  function bodyOf() {
    return {
      ...(round() ? {} : S.way === 'table' ? { type: 'dine_in', tableId: S.table.id } : S.way === 'counter' ? { type: 'counter', customerName: S.name.trim() } : { type: 'takeaway', counter: true, customerName: S.name.trim() }),
      items: cart().map((l) => ({ productId: l.productId, qty: l.qty, note: l.note })),
      ...(serving() ? { serve: true } : {}), ...(S.taker ? { takerId: S.taker.id } : {}),
    };
  }
  /** One key per order: sent twice (double tap, cut in the middle), it is recorded once. */
  function keyFor(body) {
    const what = JSON.stringify(body);
    if (S.keyOf !== what) { S.keyOf = what; S.key = newKey(); }
    return S.key;
  }
  const ready = () => {
    if (!cart().length) return false;
    if (!round() && S.way === 'table' && !S.table) { pickTable(); return false; }
    return true;
  };
  const url = () => (S.tab ? `${base}/orders/${S.tab.id}/items` : `${base}/orders`);
  /** Without network the order stays on this device, whole, with its payment if there is one. */
  async function keepHere(body, key, sign) {
    const waiting = cart().filter((l) => !(body.serve && pours(l)));
    const onPaper = waiting.length > 0 && receiptSettings(company).kitchen && await printsAlone();
    const at = place();
    keepOrder(mod.id, { ...body, ...(sign ? { sign } : {}), printed: onPaper }, at, cart().map((l) => ({ qty: l.qty, name: l.name, price: l.price, note: l.note })), total(),
      { key, to: S.tab ? { orderId: S.tab.id } : S.kept ? { orderKey: S.kept.key } : null });
    if (onPaper) printKitchen({ station: cooks ? 'both' : 'bar', place: at, at: new Date().toISOString(), by: S.taker?.name || (shared ? '' : meta.user?.name), offline: true, lines: waiting.map((l) => ({ qty: l.qty, name: l.name, note: l.note })) }, company);
    return key;
  }
  function finish(message) {
    emptyCart(cartKey);
    if (message) toast(message);
    back();
  }
  async function failed(err) {
    toastError(err);
    if (['insufficient_stock', 'product_unavailable', 'total_changed', 'table_open', 'taker_not_found'].includes(err.code)) { try { await load(); draw(); } catch { /* next round */ } }
  }
  const who = () => S.table?.staffId || S.tab?.staffId;

  async function send(btn) {
    if (!ready()) return;
    btn.disabled = true;
    const body = bodyOf();
    const key = keyFor(body);
    try {
      const res = await signed(mod.id, 'order', async (sign) => {
        try {
          if (S.kept) throw Object.assign(new Error('offline'), { code: 'network' }); // its tab is still on this device
          return { order: await post(url(), { ...body, clientKey: key, sign }) };
        } catch (err) {
          if (err.code !== 'network') throw err;
          return { kept: await keepHere(body, key, sign) };
        }
      }, { preselect: who() });
      if (!res) { btn.disabled = false; return; }
      if (res.kept) return finish(t('Pas de réseau : gardée sur cet appareil, elle partira seule.', 'No network: kept on this device, it leaves by itself.'));
      printSent(mod.id, res.order.id);
      finish(`${placeOf(res.order)} · ${fmtMoney(res.order.total)}`);
    } catch (err) { btn.disabled = false; failed(err); }
  }

  /** The order and its payment, in one request. */
  const sendPaid = (body, key, payments, customer, sign) => post(`${base}/orders`, { ...body, clientKey: key, sign, pay: { payments, customer } });
  function sold(res) {
    printSent(mod.id, res.order.id);
    last = { at: Date.now(), place: placeOf(res.order), total: res.order.total, change: res.change, invoiceId: res.invoice?.id };
  }
  async function payCash(btn) {
    if (!ready()) return;
    btn.disabled = true;
    const body = bodyOf();
    const key = keyFor(body);
    const payments = [{ method: 'cash', amount: total() }];
    try {
      const res = await signed(mod.id, 'cash', async (sign) => {
        try { return await sendPaid(body, key, payments, undefined, sign); } catch (err) {
          if (err.code !== 'network') throw err;
          return { kept: await keepHere({ ...body, pay: { payments } }, key, sign) };
        }
      });
      if (!res) { btn.disabled = false; return; }
      cashDrawer(company, payments);
      if (res.kept) {
        last = { at: Date.now(), place: place(), total: total(), change: 0, key };
        return finish(t('Pas de réseau : vente gardée sur cet appareil, elle partira seule.', 'No network: sale kept on this device, it leaves by itself.'));
      }
      sold(res);
      if (res.invoice && receiptSettings(company).auto && await hasPrinter()) ticketForInvoice(ctx, res.invoice.id);
      finish();
    } catch (err) { btn.disabled = false; failed(err); }
  }
  /** Mobile money, card, several payments, or change to give back: the usual payment window. */
  function payOther() {
    if (!ready()) return;
    const body = bodyOf();
    const key = keyFor(body);
    const lines = cart().map((l) => ({ qty: l.qty, name: l.name, unitPrice: l.price }));
    let done = false;
    const order = { id: null, number: '', total: total(), paidAmount: 0, items: lines, customerName: S.name.trim(), type: S.way === 'table' ? 'dine_in' : S.way, ...(S.way === 'table' ? { tableName: S.table.name } : S.way === 'counter' ? { counter: { name: S.name.trim() } } : {}) };
    openPayment(ctx, null, {
      draft: {
        order,
        send: (payments, customer, sign) => sendPaid(body, key, payments, customer, sign),
        keep: (payments, customer, sign) => keepHere({ ...body, pay: { payments, customer } }, key, sign),
      },
      // The window stays open on the receipt; the page behind is ready for the next guest.
      onDone: (res) => {
        if (done) return;
        done = true;
        if (res.order) sold(res);
        emptyCart(cartKey);
        S.name = '';
        nameInput.value = '';
        S.taker = null;
        S.table = null;
        load().then(draw, () => draw());
      },
    });
  }

  /* ---------- loading ---------- */
  async function load() {
    const [plan, products, categories, team] = await Promise.all([get(`${base}/plan`), get(`${base}/products`), get(`${base}/categories`), get(`${base}/signers?for=taker`)]);
    Object.assign(S, { plan, products, team, categories: categories.sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)) });
    // Behind the bar the drinks come first, whatever the order of the menu.
    const drinks = (c) => products.some((p) => p.categoryId === c.id && DRINKS.includes(p.kind));
    S.categories = [...S.categories.filter(drinks), ...S.categories.filter((c) => !drinks(c))];
    if (S.table) S.table = plan.find((x) => x.id === S.table.id) || null;
    if (query.tab) S.tab = await get(`${base}/orders/${query.tab}`);
    if (query.kept) S.kept = pendingTabs().find((e) => e.key === query.kept) || null;
  }
  if (!hasFeature('counter_orders')) return back();
  try { await load(); } catch (err) { clear(productsEl).append(empty(err.message)); return; }
  if (query.kept && !S.kept) return back(); // it has reached the server since: it is among the open tabs
  if (S.tab && S.tab.status !== 'open') { toast(t('Cette note est déjà réglée.', 'This tab is already settled.'), 'err'); return back(); }
  draw();
  // The names to sign with are kept on the device: they still show without network.
  if (shared) for (const p of ['order', ...(canPay ? ['cash', 'manager'] : [])]) get(`${base}/signers?for=${p}`).catch(() => {});
  ctl.every(async () => {
    try {
      const [plan, products] = await Promise.all([get(`${base}/plan`), get(`${base}/products`)]);
      S.plan = plan;
      if (JSON.stringify(products) !== JSON.stringify(S.products)) { S.products = products; drawProducts(); }
    } catch { /* next round */ }
  }, 20000);
}
