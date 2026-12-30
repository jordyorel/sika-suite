// Restaurant & bar operations: dashboard, table plan, order taking (POS), kitchen display,
// cashier (split payments, cash closing), QR codes for guests, invoices and sales reports.
import { api, get, post, patch, state, t, lbl, unitLabel, fmtMoney, fmtNum, fmtDate, fmtDateTime, fmtTime, elapsed, serviceDay, serviceDayOf, placeOf, atCounter, laterText, waitsSince, tooEarly, METHOD_LABEL, ROLE_LABEL } from '../core.js';
import { printReceipt, printKitchen, giveReceipt, receiptChoice, cashDrawer, invoiceReceipt, momoReceipt, partialReceipt, refundReceipt, offlineReceipt, receiptSettings, receiptLogo } from '../receipt.js';
import { hasDevice, hasPrinter } from '../printer.js';
import { h, icon, pageHead, dateRange, cardHead, listRows, tile, badge, laterBadge, empty, loading, toast, toastError, openModal, clear, table, confirmDialog, download, csvEscape, carousel } from '../ui.js';
import { NAV, canUse, canOpen } from './nav.js';
import { hasFeature } from './subscription.js';
import { hero, facts, columns, areaChart, splitBar, tableShape, payMethods, trendChip, daysBetween, dayMonth, longDay } from './figures.js';
import { renderQrCard, ensureFont, loadImage, DEFAULT_QR_STYLE, QR_HD, QR_PRINT, QR_SCREEN, QR_TEMPLATES } from '../qr-card.js';
import { qrStyleEditor } from './appearance.js';
import { pushPrompt } from '../push.js';
import { isIOS } from '../platform.js';
import { keepOrder, keepPayment, pendingAdded, pendingOrders, pendingPaid } from '../offline.js';
import { counterPage, counterTabs } from './counter.js';
import { onScreen, signed } from '../sign.js';
import { assignTables } from './team.js';
import { dayTitle } from './lists.js';
import { cutLabel, ticketLines, ticketCut } from '../discount.js';
import { serviceBoard, takeOrder } from './service.js';
import { printSent, printsAlone, markPrinted } from '../tickets.js';
import { tillList, salesList, salesRows, closingTables } from './people.js';
import { managerActions, removeItem, cancelWhole, sensitiveList } from '../manager-actions.js';

const KPI_ICON = { openOrders: 'cart', toCollect: 'invoice', openValue: 'wallet', occupied: 'table', revenueToday: 'cash', ordersToday: 'receipt', kitchen: 'kitchen', lowStock: 'box' };
// Each dashboard figure opens the screen where it is acted on.
const KPI_PAGE = { openOrders: 'pos', toCollect: 'cashier', openValue: 'plan', occupied: 'plan', revenueToday: 'cashier', ordersToday: 'invoices', kitchen: 'kitchen', lowStock: 'stock' };
const KIND_LABEL = {
  food: { fr: 'Plat', en: 'Dish' }, dessert: { fr: 'Dessert', en: 'Dessert' }, drink: { fr: 'Boisson', en: 'Drink' },
  cocktail: { fr: 'Cocktail', en: 'Cocktail' }, beer: { fr: 'Bière', en: 'Beer' }, wine: { fr: 'Vin', en: 'Wine' },
  spirit: { fr: 'Spiritueux', en: 'Spirit' }, soft: { fr: 'Soft', en: 'Soft drink' }, bottle: { fr: 'Bouteille', en: 'Bottle' },
  snack: { fr: 'Snack', en: 'Snack' }, other: { fr: 'Autre', en: 'Other' },
};
const STATUS_TONE = { new: 'warn', preparing: '', ready: 'ok', served: 'grey', cancelled: 'danger' };
const STATUS_LABEL = {
  new: { fr: 'En attente', en: 'Waiting' }, preparing: { fr: 'En préparation', en: 'Preparing' },
  ready: { fr: 'Prêt', en: 'Ready' }, served: { fr: 'Servi', en: 'Served' }, cancelled: { fr: 'Annulé', en: 'Cancelled' },
};
/** What is taken off a line, written under its price: "Offert − 1 500 FCFA". */
const cutLine = (i, cls = 'cut') => (i.off ? h('span', { class: cls }, `${cutLabel(i.discount, i.qty)} − ${fmtMoney(i.off)}`) : null);
/** A manager works on this order: from a shared screen (their code is asked) or their own account. */
const canManage = (ctx, order) => order?.status === 'open' && (onScreen() ? can(ctx, `${ctx.mod.id}.pos`) || can(ctx, `${ctx.mod.id}.cash`) : can(ctx, `${ctx.mod.id}.manage`));
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const dayShort = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(state.lang === 'en' ? 'en-GB' : 'fr-FR', { weekday: 'short' });
const servedAll = (o) => {
  const live = o.items.filter((i) => i.status !== 'cancelled');
  return live.length > 0 && live.every((i) => i.status === 'served');
};
const sold = (n) => `${n} ${t(n > 1 ? 'vendus' : 'vendu', 'sold')}`;
const first = (name) => (name || '').split(' ')[0];

const apiBase = (mod) => `/api/m/${mod.id}`;

// Unsent carts survive navigation between tables and pages (kept per module and table).
const CARTS = new Map();
/** On a shared screen, an order started and never sent does not wait there for ever (screen.js). */
export const cartsWaiting = () => [...CARTS.values()].some((lines) => lines.length);
export const clearCarts = () => CARTS.clear();
export function dropOldCarts(ms) {
  for (const [key, lines] of CARTS) if (lines.length && Date.now() - (lines.touchedAt || 0) >= ms) CARTS.delete(key);
}

export async function hospitalityPage(ctx) {
  const map = { dashboard, plan, pos, counter: counterPage, kitchen: (c) => kitchen(c, 'kitchen'), bar: (c) => kitchen(c, 'bar'), watch: (c) => kitchen(c, 'watch'), cashier, qr, invoices, reports, reviews };
  return map[ctx.page](ctx);
}

const can = (ctx, p) => canUse(ctx.meta.user.perms, p);

/* ============================================================================
   Dashboard
   ============================================================================ */
async function dashboard(ctx) {
  const { content, mod, meta, ctl } = ctx;
  const base = apiBase(mod);
  const moneyHost = h('div', { class: 'dash-money' }, loading());
  const factsHost = h('div', {});
  const stockCard = h('div', { class: 'card' }, loading());
  const openCard = h('div', { class: 'card' }, loading());

  content.append(
    pageHead(`${t('Bonjour', 'Hello')}, ${first(meta.user.name)}`,
      h('a', { class: 'btn btn-primary', href: `#/app/${mod.id}/pos` }, icon('cart'), t('Prendre une commande', 'Take an order'))),
    // The monthly review is ready on the 1st: shown on the dashboard for the first days of the month.
    new Date().getDate() <= 10 && hasFeature('monthly_review') && can(ctx, `${mod.id}.reports`)
      ? h('a', { class: 'notice', href: `#/app/${mod.id}/review?month=last`, style: { textDecoration: 'none' } }, icon('doc'), h('b', {}, t('Votre bilan du mois dernier est prêt', 'Last month’s review is ready')))
      : '',
    h('div', { class: 'dash-top' }, moneyHost, dashSlides(ctx)),
    factsHost,
    pushPrompt(),
    h('div', { class: 'fig-two wide-left' }, openCard, stockCard));

  async function refresh() {
    try {
      const withSales = can(ctx, `${mod.id}.reports`) && hasFeature('reports');
      const [s, rep] = await Promise.all([get(`${base}/summary`), withSales ? get(`${base}/reports?from=${serviceDay(-6)}&to=${serviceDay(0)}`) : null]);
      // A figure links to its screen only if this user may open it (role and offer).
      const pageFor = (key) => {
        const page = key === 'kitchen' && !meta.company.profile?.kitchen ? 'bar' : KPI_PAGE[key];
        if (!page || !canOpen(mod, page, meta.user.perms)) return null;
        const feature = (NAV[mod.id] || []).find((x) => (x.coll || x.page) === page)?.feature || mod.collections[page]?.locked?.feature;
        if (feature && !hasFeature(feature)) return null;
        return `#/app/${mod.id}/${page}`;
      };
      const v = Object.fromEntries(s.kpis.map((k) => [k.key, k.value]));
      const sold = new Map((rep?.byDay || []).map((d) => [d.date, d.revenue]));
      clear(moneyHost).append(hero({
        label: t('Encaissé aujourd’hui', 'Collected today'), value: fmtMoney(v.revenueToday),
        side: [{ label: t('Valeur en cours', 'Open value'), value: fmtMoney(v.openValue), href: pageFor('openValue') }, { label: t('Factures du jour', 'Invoices today'), value: v.ordersToday, href: pageFor('ordersToday') }],
        chart: rep ? columns([...Array(7)].map((_, i) => serviceDay(i - 6)).map((d) => ({ label: dayShort(d).replace('.', ''), title: longDay(d), value: sold.get(d) || 0 })), { light: true, height: 110 }) : null,
      }));
      const [busy, all] = String(v.occupied).split('/').map(Number);
      clear(factsHost).append(facts([
        { icon: KPI_ICON.openOrders, label: t('Commandes en cours', 'Orders in progress'), value: v.openOrders, href: pageFor('openOrders') },
        { icon: KPI_ICON.toCollect, label: t('Servies, à encaisser', 'Served, to collect'), value: v.toCollect, href: pageFor('toCollect'), alert: v.toCollect > 0 },
        { icon: KPI_ICON.occupied, label: t('Tables occupées', 'Occupied tables'), value: t(`${busy} sur ${all}`, `${busy} of ${all}`), href: pageFor('occupied'), share: all ? busy / all : 0 },
        { icon: KPI_ICON.kitchen, label: t('Articles en attente', 'Items pending'), value: v.kitchen, href: pageFor('kitchen') }]));
      clear(stockCard).append(
        cardHead('box', t('Stock à refaire', 'Stock to refill'), s.lowStockItems.length ? badge(String(v.lowStock), 'danger') : null),
        s.lowStockItems.length
          ? listRows(s.lowStockItems.map((i) => ({ title: i.name, sub: t(`Alerte à ${fmtNum(i.minQty || 0)}`, `Alert at ${fmtNum(i.minQty || 0)}`), note: badge(i.qty > 0 ? `${fmtNum(i.qty)} ${unitLabel(i.unit, i.qty)}` : t('Épuisé', 'Sold out'), 'danger') })))
          : empty(t('Rien ne manque.', 'Nothing is missing.'), 'check'));
    } catch (err) { toastError(err); }

    try {
      const open = await get(`${base}/orders?status=open`);
      clear(openCard).append(
        cardHead('receipt', t('Commandes ouvertes', 'Open orders'), open.length ? badge(String(open.length)) : null),
        open.length
          ? listRows(open.map((o) => { const n = o.items.filter((i) => i.status !== 'cancelled').reduce((k, i) => k + i.qty, 0); return {
            lead: tile(icon(o.type === 'delivery' ? 'scooter' : o.type === 'takeaway' ? 'bag' : atCounter(o) ? 'cocktail' : 'table')), title: placeOf(o), sub: `${t(`${n} ${n > 1 ? 'articles' : 'article'}`, `${n} ${n > 1 ? 'items' : 'item'}`)}${tooEarly(o) ? '' : ` · ${elapsed(waitsSince(o, o.openedAt))}`}`,
            value: fmtMoney(o.total), note: servedAll(o) ? badge(t('À encaisser', 'To collect'), 'warn') : laterBadge(o) || badge(t('En cours', 'In progress')), href: atCounter(o) && canOpen(mod, 'counter', ctx.meta.user.perms) ? `#/app/${mod.id}/bar` : o.tableId && can(ctx, `${mod.id}.pos`) ? `#/app/${mod.id}/pos?table=${o.tableId}` : null };
          }))
          : empty(t('Aucune commande en cours.', 'No open orders.'), 'cart'));
    } catch (err) { toastError(err); }
  }

  await refresh();
  ctl.every(refresh, 30000);
}

/**
 * Photo strip of the dashboard: each photo opens its screen (only those this person may open).
 */
const DASH_SLIDES = {
  restaurant: [
    { page: 'plan', img: '/img/slide-salle.jpg', eyebrow: { fr: 'Salle', en: 'Dining room' }, title: { fr: 'Le service à table', en: 'Table service' } },
    { coll: 'products', img: '/img/slide-plats.jpg', eyebrow: { fr: 'Restaurant', en: 'Restaurant' }, title: { fr: 'Les plats à la carte', en: 'The dishes on the menu' } },
    { page: 'kitchen', img: '/img/slide-cuisine.jpg', eyebrow: { fr: 'Cuisine', en: 'Kitchen' }, title: { fr: 'La préparation des plats', en: 'Preparing the dishes' } },
  ],
  bar: [
    { page: 'plan', img: '/img/slide-salle.jpg', eyebrow: { fr: 'Salle', en: 'Floor' }, title: { fr: 'Tables et consommations', en: 'Tables and tabs' } },
    { coll: 'products', img: '/img/slide-bar.jpg', eyebrow: { fr: 'Bar', en: 'Bar' }, title: { fr: 'Les boissons à la carte', en: 'The drinks on the menu' } },
    { page: 'kitchen', img: '/img/slide-plats.jpg', eyebrow: { fr: 'Préparation', en: 'Preparation' }, title: { fr: 'Les commandes à préparer', en: 'Orders to prepare' } },
  ],
};
function dashSlides(ctx) {
  const { mod, meta } = ctx;
  const slides = (DASH_SLIDES[mod.id] || DASH_SLIDES.restaurant).map((s) => {
    const key = s.page === 'kitchen' && !meta.company.profile?.kitchen ? 'bar' : s.page || s.coll;
    const item = (NAV[mod.id] || []).find((x) => (x.coll || x.page) === key);
    const open = item && canOpen(mod, key, meta.user.perms) && (!item.feature || hasFeature(item.feature));
    return { img: s.img, eyebrow: lbl(s.eyebrow), title: lbl(s.title), href: open ? `#/app/${mod.id}/${key}` : null };
  });
  const el = carousel(slides, { label: t('Votre établissement en images', 'Your venue in pictures') });
  el.classList.add('dash-carousel');
  return el;
}

/** Columns: [{ label, title, value }]; money unless told otherwise. */
export const barChart = (items, options) => columns(items, options);

/* ============================================================================
   Table plan
   ============================================================================ */
async function plan(ctx) {
  const { content, mod, ctl } = ctx;
  const base = apiBase(mod);
  const host = h('div', { class: 'floor-tables' }, loading());
  const board = onScreen() && can(ctx, `${mod.id}.serve`) ? serviceBoard(mod.id, { onChange: () => refresh() }) : null;
  // Everything, or only the tables to look after.
  let show = 'all';
  const views = h('div', { class: 'segmented plan-views' });
  content.append(pageHead(t('Plan des tables', 'Table plan'),
    onScreen() && can(ctx, `${mod.id}.pos`) ? h('a', { class: 'btn', href: `#/app/${mod.id}/pos` }, icon('bag'), t('À emporter', 'Takeaway')) : null,
    !onScreen() && mod.collections.staff?.canWrite ? h('button', { class: 'btn', type: 'button', onclick: () => assignTables(ctx, { onDone: refresh }) }, icon('users'), t('Attribuer les tables', 'Assign tables')) : null), views, board ? h('div', { class: 'floor' }, board.el, host) : host);
  // The names to sign with are kept on the device: they still show without network.
  if (onScreen()) for (const p of ['order', 'manager']) get(`${base}/signers?for=${p}`).catch(() => {});

  // A free table opens order taking; an occupied one opens its sheet first (what was ordered,
  // what is ready to serve, the bill), since that is what the floor team usually comes to check.
  let tablesNow = [];
  /** What is waiting on a table: not started yet first, then ready to serve, then under way. */
  const todoTags = (tb) => [
    tb.todo?.new ? h('span', { class: 'ttodo new' }, t(`${tb.todo.new} à préparer`, `${tb.todo.new} to prepare`)) : null,
    tb.todo?.ready ? h('span', { class: 'ttodo ready' }, t(`${tb.todo.ready} à servir`, `${tb.todo.ready} to serve`)) : null,
    tb.todo?.preparing ? h('span', { class: 'ttodo preparing' }, t(`${tb.todo.preparing} en préparation`, `${tb.todo.preparing} being prepared`)) : null];
  const hasOrder = (tb) => !!(tb.orderId || tb.paidOrderIds?.length);
  const tile = (tb) => h('a', {
    class: `table-tile ${tb.status}${tb.vip ? ' vip' : ''}${tb.todo?.new ? ' todo' : ''}`,
    href: `#/app/${mod.id}/pos?table=${tb.id}`,
    onclick: hasOrder(tb) ? (e) => { e.preventDefault(); tableSheet(ctx, tb, tablesNow, refresh); } : null,
    'aria-label': `${tb.name} — ${tb.status === 'free' ? t('libre', 'free') : t('occupée', 'occupied')}`,
  },
    tb.vip ? h('span', { class: 'vip-tag' }, 'VIP') : null,
    tb.status === 'occupied' && tb.openedAt ? h('span', { class: 'tsince' }, elapsed(tb.openedAt)) : null,
    tableShape(tb.seats, tb.status === 'free' ? '' : 'busy'),
    h('span', { class: 'tline' }, h('span', { class: 'tname' }, tb.name),
      tb.status === 'occupied' && hasOrder(tb) ? h('span', { class: `amount${tb.orderId ? '' : ' paid'}` }, tb.orderId ? fmtMoney(tb.total) : t('Payée', 'Paid')) : h('span', { class: 'tmeta' }, t(`${tb.seats || 0} pers.`, `${tb.seats || 0} seats`))),
    tb.staffName ? h('span', { class: 'twaiter' }, icon('users'), tb.staffName) : tb.nobody ? h('span', { class: 'ttodo nobody' }, t('Sans serveur', 'No waiter')) : null,
    tb.status === 'occupied' && !hasOrder(tb)
      ? h('span', { class: 'tmeta' }, t('Client présent, sans commande', 'Guest here, no order'))
      : tb.status === 'occupied'
      ? [...todoTags(tb),
        tb.bottles ? h('span', { class: 'tmeta tbottles' }, icon('bottle'), t(`${tb.bottles} bouteille${tb.bottles > 1 ? 's' : ''}`, `${tb.bottles} bottle${tb.bottles > 1 ? 's' : ''}`)) : null]
      : null,
    tb.takeaway ? h('span', { class: 'ttodo bag' }, icon('bag'), t(`${tb.takeaway} à emporter`, `${tb.takeaway} takeaway`)) : null);

  async function refresh() {
    try { draw(await get(`${base}/plan`)); } catch (err) { clear(host).append(empty(err.message)); }
  }
  function draw(tables) {
    tablesNow = tables;
    if (!tables.length) {
      clear(host).append(empty(t('Aucune table. Créez vos tables dans le catalogue.', 'No tables yet. Create them in the catalogue.'), 'table'),
        h('div', { class: 'center' }, h('a', { class: 'btn btn-primary', href: `#/app/${mod.id}/tables` }, icon('plus'), t('Créer des tables', 'Create tables'))));
      return;
    }
    const busy = tables.filter((x) => x.status === 'occupied');
    const kinds = [['all', t('Toutes', 'All'), tables], ['busy', t('Occupées', 'Occupied'), busy], ['free', t('Libres', 'Free'), tables.filter((x) => x.status !== 'occupied')]];
    clear(views).append(...kinds.map(([key, label, list]) => h('button', { class: `seg${key === show ? ' on' : ''}`, type: 'button', 'aria-pressed': String(key === show), onclick: () => { show = key; draw(tablesNow); } }, label, h('small', {}, String(list.length)))));
    const shown = kinds.find(([key]) => key === show)[2];
    if (!shown.length) { clear(host).append(empty(show === 'busy' ? t('Aucune table occupée.', 'No occupied table.') : t('Aucune table libre.', 'No free table.'), 'table')); return; }
    const zones = new Map();
    for (const tb of shown) {
      const key = tb.zone || t('Salle principale', 'Main room');
      if (!zones.has(key)) zones.set(key, []);
      zones.get(key).push(tb);
    }
    clear(host).append(...[...zones].map(([zone, list]) => h('section', {},
      h('div', { class: 'zone-title' }, zone, h('small', {}, String(list.length))),
      h('div', { class: 'tables-grid' }, ...list.map(tile)))));
  }
  await Promise.all([refresh(), board?.refresh()]);
  ctl.every(refresh, board ? 10000 : 15000);
  if (board) ctl.every(board.refresh, 6000);
}

/**
 * The sheet of an occupied table: each item and where it stands (ready ones first, one tap to
 * mark them served), the total and what is left to pay, then: add items, print the bill, take
 * payment, move to another table. Each button only for those allowed to use it.
 */
export async function tableSheet(ctx, tb, tables, onChange) {
  const { mod } = ctx;
  const base = apiBase(mod);
  const canServe = can(ctx, `${mod.id}.serve`) || can(ctx, `${mod.id}.cash`);
  const canCash = can(ctx, `${mod.id}.cash`);
  const canPos = can(ctx, `${mod.id}.pos`);
  const canAdd = (o) => canPos || (atCounter(o) && can(ctx, `${mod.id}.order`));
  const body = h('div', { class: 'table-sheet' }, loading());
  const m = openModal({ title: tb.name, body });
  let order = null;
  let paidBefore = []; // paid, but not everything was served: they stay here until it is

  async function load() {
    try {
      const ids = [tb.orderId, ...(tb.paidOrderIds || [])].filter(Boolean);
      [order, ...paidBefore] = await Promise.all(ids.map((x) => get(`${base}/orders/${x}`)));
      draw();
    } catch (err) { clear(body).append(empty(err.message)); }
  }
  async function serve(item, of) {
    try {
      await patch(`${base}/orders/${of.id}/items/${item.id}`, { status: 'served' });
      toast(t(`${item.name} servi`, `${item.name} served`));
      await load(); onChange?.();
    } catch (err) { toastError(err); }
  }
  async function allServed(of) {
    if (!await confirmDialog(atCounter(of) ? t('Tout a été remis au client ? Les articles quittent la cuisine et le bar.', 'Has everything been handed over? The items leave the kitchen and the bar.') : t('Tout a été servi à cette table ? Les articles quittent la cuisine et le bar, et le client les voit comme servis.', 'Has everything been served at this table? The items leave the kitchen and the bar, and the guest sees them as served.'))) return;
    try { await post(`${base}/orders/${of.id}/served`, {}); await load(); onChange?.(); } catch (err) { toastError(err); }
  }
  /** The bill on screen, to show the guests; printing is one more tap (till printer or browser). */
  function showBill() {
    const live = order.items.filter((i) => i.status !== 'cancelled');
    const due = Math.max(0, round2(order.total - (order.paidAmount || 0)));
    const c = ctx.meta.company;
    openModal({
      title: t(`Addition · ${placeOf(order)}`, `Bill · ${placeOf(order)}`),
      body: h('div', { class: 'bill' },
        h('div', { class: 'bill-head' }, h('b', {}, c.name), h('small', {}, `${order.number} · ${fmtDateTime(new Date().toISOString())}`)),
        h('div', { class: 'bill-lines' }, ...live.map((i) => h('div', { class: 'bill-line' },
          h('span', {}, `${i.qty} × ${i.name}`), h('span', {}, fmtMoney(i.qty * i.unitPrice)), cutLine(i)))),
        order.discount?.amount ? h('div', { class: 'bill-line' }, h('span', {}, cutLabel(order.discount)), h('span', {}, `− ${fmtMoney(order.discount.amount)}`)) : null,
        order.tax ? h('div', { class: 'bill-line muted' }, h('span', {}, t('dont TVA', 'incl. VAT')), h('span', {}, fmtMoney(order.tax))) : null,
        h('div', { class: 'bill-line bill-total' }, h('span', {}, t('Total', 'Total')), h('b', {}, fmtMoney(order.total))),
        order.paidAmount ? h('div', { class: 'bill-line' }, h('span', {}, t('Déjà payé', 'Already paid')), h('span', {}, `− ${fmtMoney(order.paidAmount)}`)) : null,
        h('div', { class: 'bill-line bill-due' }, h('span', {}, t('Reste à payer', 'Left to pay')), h('b', {}, fmtMoney(due)))),
      actions: [h('button', { class: 'btn btn-primary', type: 'button', onclick: printBill }, icon('print'), t('Imprimer', 'Print'))],
    });
  }
  function printBill() {
    const live = order.items.filter((i) => i.status !== 'cancelled');
    printReceipt({
      title: t('Addition', 'Bill'), number: order.number, date: new Date().toISOString(),
      place: placeOf(order), counter: atCounter(order), order: order.number,
      lines: ticketLines(live), ...ticketCut(order),
      subtotal: order.subtotal, tax: order.tax, taxRate: ctx.meta.company.taxRate, total: order.total,
      payments: (order.paid || []).map((p) => ({ label: lbl(METHOD_LABEL[p.method]) || p.method, amount: p.amount })),
      remaining: Math.max(0, round2(order.total - (order.paidAmount || 0))), change: 0,
    }, ctx.meta.company, { logoUrl: receiptLogo(ctx.meta.company, mod.id) });
  }
  function moveTo() {
    const free = tables.filter((x) => !x.orderId && !x.paidOrderIds?.length); // the guests may already have scanned their new table
    if (!free.length) return toast(t('Aucune table libre pour le moment.', 'No free table right now.'), 'err');
    // From the counter nothing says which table it will be: it has to be chosen.
    const sel = h('select', {}, atCounter(order) ? h('option', { value: '' }, t('Choisir la table', 'Choose the table')) : null, ...free.map((x) => h('option', { value: x.id }, x.zone ? `${x.name} · ${x.zone}` : x.name)));
    const mm = openModal({
      title: atCounter(order) ? t(`${placeOf(order)} passe à une table`, `${placeOf(order)} takes a table`) : t(`Déplacer ${order.tableName}`, `Move ${order.tableName}`),
      body: h('div', { class: 'stack' }, h('p', { class: 'muted small', style: { margin: 0 } }, atCounter(order) ? t('Toute la note suit le client. Seules les tables libres sont proposées.', 'The whole tab follows the guest. Only free tables are listed.') : t('Toute la commande suit les clients vers la nouvelle table.', 'The whole order follows the guests to the new table.')),
        h('label', { class: 'field' }, t('Nouvelle table', 'New table'), sel)),
      actions: [h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
        if (!sel.value) return sel.focus();
        try {
          const o = await signed(mod.id, 'order', (sign) => post(`${base}/orders/${order.id}/move`, { tableId: sel.value, sign }), { preselect: tb.staffId, title: t('Qui déplace la table ?', 'Who is moving the table?') });
          if (!o) return;
          toast(t(`Commande déplacée vers ${o.tableName}`, `Order moved to ${o.tableName}`));
          mm.close(); m.close(); onChange?.();
        } catch (err) { toastError(err); }
      } }, t('Déplacer', 'Move'))],
    });
  }

  /** Something changed on the order: the sheet shows it, or closes with the order. */
  function afterManager(o) {
    onChange?.();
    if (o.status !== 'open') m.close(); else load();
  }

  function draw() {
    const live = order.items.filter((i) => i.status !== 'cancelled');
    const ready = live.filter((i) => i.status === 'ready');
    const rest = live.filter((i) => i.status !== 'ready');
    const due = Math.max(0, round2(order.total - (order.paidAmount || 0)));
    const closed = order.status !== 'open';
    const left = (o) => o.items.filter((i) => !['served', 'cancelled'].includes(i.status));
    const row = (i, of = order) => h('div', { class: `ts-item s-${i.status}` },
      h('span', { class: 'ts-qty' }, `${i.qty}×`),
      h('span', { class: 'ts-name' }, h('b', {}, i.name), i.note ? h('small', {}, i.note) : null, i.by && i.by !== (of.staffName || '') ? h('small', {}, i.by) : null),
      badge(lbl(STATUS_LABEL[i.status]), STATUS_TONE[i.status]),
      h('span', { class: 'ts-price' }, fmtMoney(i.qty * i.unitPrice), cutLine(i)),
      i.status === 'ready' && canServe ? h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => serve(i, of) }, icon('check'), t('Servi', 'Served')) : null);
    clear(body).append(
      h('div', { class: 'ts-head' },
        h('span', {}, h('b', {}, order.number), ` · ${t('ouverte', 'open')} ${elapsed(order.openedAt)}`),
        order.staffName || order.customerName ? h('span', { class: 'muted' }, [order.staffName, order.typedBy ? t(`saisie par ${order.typedBy}`, `typed by ${order.typedBy}`) : null, atCounter(order) ? null : order.customerName].filter(Boolean).join(' · ')) : null),
      ready.length ? h('div', { class: 'ts-ready' }, h('h4', {}, icon('bell'), t(`Prêt à servir (${ready.length})`, `Ready to serve (${ready.length})`)), ...ready.map((i) => row(i))) : null,
      h('div', { class: 'ts-list' }, ...rest.map((i) => row(i))),
      ...paidBefore.filter((o) => left(o).length).map((o) => h('div', { class: 'ts-list ts-paid' },
        h('h4', {}, t(`${o.number} · déjà payée, reste à servir`, `${o.number} · already paid, still to serve`)), ...left(o).map((i) => row(i, o)),
        canCash ? h('button', { class: 'btn btn-sm', type: 'button', onclick: () => allServed(o) }, icon('check'), t('Tout est servi', 'All served')) : null)),
      h('div', { class: 'ts-totals' },
        order.discount?.amount ? h('div', {}, h('span', {}, cutLabel(order.discount)), h('span', {}, `− ${fmtMoney(order.discount.amount)}`)) : null,
        h('div', {}, h('span', {}, t('Total', 'Total')), h('b', {}, fmtMoney(order.total))),
        order.paidAmount ? h('div', {}, h('span', {}, t('Déjà payé', 'Already paid')), h('span', {}, fmtMoney(order.paidAmount))) : null,
        h('div', { class: 'ts-due' }, h('span', {}, t('Reste à payer', 'Left to pay')), h('b', {}, fmtMoney(due)))),
      h('div', { class: 'ts-actions' },
        tb.nobody && onScreen() ? h('button', { class: 'btn btn-soft', type: 'button', onclick: async () => {
          if (!await takeOrder(mod.id, { orderId: order.id, place: order.tableName })) return;
          tb.nobody = false; await load(); onChange?.();
        } }, icon('users'), t('Je prends cette table', 'I’ll take this table')) : null,
        canAdd(order) ? h('a', { class: 'btn btn-primary', href: atCounter(order) ? `#/app/${mod.id}/counter?tab=${order.id}` : `#/app/${mod.id}/pos?table=${order.tableId}`, onclick: () => m.close() }, icon('plus'), atCounter(order) ? t('Ajouter une tournée', 'Add a round') : closed ? t('Nouvelle commande', 'New order') : t('Ajouter des articles', 'Add items')) : null,
        canCash && left(order).length ? h('button', { class: 'btn', type: 'button', onclick: () => allServed(order) }, icon('check'), t('Tout est servi', 'All served')) : null,
        h('button', { class: 'btn', type: 'button', onclick: showBill }, icon('receipt'), t('Addition', 'Bill')),
        canCash && due > 0 ? h('button', { class: 'btn btn-soft', type: 'button', onclick: () => { m.close(); openPayment(ctx, order.id, { order, onDone: onChange }); } }, icon('cash'), t('Encaisser', 'Take payment')) : null,
        canCash && toClose(order) ? h('button', { class: 'btn btn-soft', type: 'button', onclick: () => { m.close(); closeFree(ctx, order, onChange); } }, icon('check'), t('Clôturer', 'Close')) : null,
        canManage(ctx, order) ? h('button', { class: 'btn', type: 'button', onclick: () => managerActions(ctx, order, afterManager) }, icon('lock'), t('Actions du gérant', 'Manager actions')) : null,
        !closed && (canPos || canCash) ? h('button', { class: 'btn btn-ghost', type: 'button', onclick: moveTo }, icon('table'), atCounter(order) ? t('Passer à une table', 'Move to a table') : t('Changer de table', 'Move table')) : null));
  }
  await load();
}

/* ============================================================================
   Order taking (POS)
   ============================================================================ */
const DRINKS = ['beer', 'wine', 'spirit', 'soft', 'bottle', 'cocktail'];
/** Why a product cannot be ordered now, as written on its tile ('' when it can). */
const gone = (p) => (!p.available ? t('Indisponible', 'Unavailable') : p.stockLeft != null && p.stockLeft < 1 ? t('Épuisé', 'Sold out') : '');
/** The products to tap, for one category or all of them. `S`: { products, categories, cat }. */
export function productGroups({ mod, meta }, S, qtyOf, onAdd) {
  const list = S.products.filter((p) => S.cat === 'all' || p.categoryId === S.cat);
  const photoUrl = (p) => (p.photo?.hasData || p.photo?.data
    ? `/api/public/${mod.id}/${meta.company.id}/image/product/${p.id}?v=${encodeURIComponent(p.updatedAt || '')}` : null);
  const tileOf = (p) => h('button', {
    class: `product${photoUrl(p) ? ' has-photo' : ''}${qtyOf(p) ? ' in-cart' : ''}${gone(p) ? ' out' : ''}`, type: 'button', disabled: !!gone(p), onclick: () => onAdd(p),
    'aria-label': `${p.name} ${gone(p) || fmtMoney(p.price)}`,
  }, photoUrl(p) ? h('img', { src: photoUrl(p), alt: '', loading: 'lazy' }) : h('span', { class: 'product-none' }, icon(DRINKS.includes(p.kind) ? 'cocktail' : 'kitchen')),
  qtyOf(p) ? h('span', { class: 'product-qty' }, String(qtyOf(p))) : null,
  h('b', {}, p.name), gone(p) ? h('span', { class: 'product-out' }, gone(p)) : h('span', { class: 'price' }, fmtMoney(p.price)),
  !gone(p) && p.stockLeft != null && p.stockLeft < 10 ? h('small', { class: 'product-left' }, t(`Reste ${p.stockLeft}`, `${p.stockLeft} left`)) : null);
  if (!list.length) return [empty(t('Aucun produit dans cette catégorie.', 'No products in this category.'), 'tag')];
  // "All": one block per category, in menu order, so the waiter finds a dish by where it sits on the menu.
  const groups = S.cat === 'all'
    ? [...S.categories.map((c) => ({ name: c.name, items: list.filter((p) => p.categoryId === c.id) })),
      { name: t('Autres', 'Other'), items: list.filter((p) => !S.categories.some((c) => c.id === p.categoryId)) }].filter((g) => g.items.length)
    : [{ name: null, items: list }];
  return groups.map((g) => h('section', { class: 'product-group' },
    g.name ? h('h4', {}, g.name, h('span', {}, String(g.items.length))) : null,
    h('div', { class: 'products' }, ...g.items.map(tileOf))));
}
/** The items not sent yet of an order screen (kept while moving between pages). */
export function cartOf(key) {
  if (!CARTS.has(key)) CARTS.set(key, []);
  return CARTS.get(key);
}
export const emptyCart = (key) => CARTS.set(key, []);
async function pos(ctx) {
  const { content, mod, meta, query, ctl } = ctx;
  const base = apiBase(mod);
  const company = meta.company;
  const taxRate = company.taxRate || 0;
  const cooks = !!company.profile?.kitchen; // a club or a bar sends its orders to the bar
  const canOrder = can(ctx, `${mod.id}.pos`);
  const canPay = can(ctx, `${mod.id}.cash`);
  const canServe = can(ctx, [`${mod.id}.serve`, `${mod.id}.cash`]);
  const shared = !!onScreen(); // waiters' screen: one table at a time, signed when sent, then back to the tables
  const S = {
    tableId: query.table || (shared ? 'takeaway' : 'none'), // 'none': eating in, table not chosen yet
    plan: [], products: [], categories: [], order: null, cat: 'all',
    delivery: { name: '', phone: '', address: '', fee: '' },
    from: null, // takeaway: the table where the guest waits, { counter: true, name } at the counter, null until chosen
  };
  if (S.tableId === 'delivery' && !hasFeature('delivery')) S.tableId = 'takeaway';
  const waysEl = h('div', { class: 'segmented pos-ways' });
  const tabsEl = h('div', { class: 'pos-tabs', role: 'tablist', 'aria-label': t('Tables', 'Tables') });
  const fromEl = h('div', { class: 'packed hidden' });
  const catsEl = h('div', { class: 'chips', role: 'tablist', 'aria-label': t('Catégories', 'Categories') });
  const productsEl = h('div', { class: 'product-groups' }, loading());
  const ticketEl = h('aside', { class: 'card ticket', id: 'ticket' }, loading());
  // Phone / tablet: the ticket sits below the whole menu, so a bar stays at the bottom of the
  // screen with the count and the total; one tap jumps to the ticket to send the order.
  const cartBar = h('button', { class: 'cart-bar hidden', type: 'button', onclick: () => ticketEl.scrollIntoView({ behavior: 'smooth', block: 'start' }) });

  content.append(h('div', { class: 'pos' },
    h('div', { class: 'stack' },
      shared ? null : waysEl,
      shared ? null : tabsEl,
      fromEl,
      h('div', { class: 'pos-menu' }, catsEl, productsEl)),
    ticketEl), cartBar);
  let ticketVisible = false;
  if ('IntersectionObserver' in window) {
    const seen = new IntersectionObserver(([e]) => { ticketVisible = e.isIntersecting; renderCartBar(); }, { threshold: 0.15 });
    seen.observe(ticketEl);
    ctl.onLeave(() => seen.disconnect());
  }
  function renderCartBar() {
    const n = cart().reduce((s, l) => s + l.qty, 0);
    const show = n > 0 && !ticketVisible;
    cartBar.classList.toggle('hidden', !show);
    if (!show) return;
    clear(cartBar).append(
      h('span', { class: 'cart-bar-count' }, String(n)),
      h('span', { class: 'cart-bar-label' }, t('Voir la commande', 'View order')),
      h('b', {}, fmtMoney(cartTotals().total)));
  }

  const cartKey = () => `${mod.id}:${S.tableId}`;
  const cart = () => {
    if (!CARTS.has(cartKey())) CARTS.set(cartKey(), []);
    return CARTS.get(cartKey());
  };
  const selectedTable = () => S.plan.find((x) => x.id === S.tableId) || null;
  const isDelivery = () => S.tableId === 'delivery';
  const isTakeaway = () => S.tableId === 'takeaway' || isDelivery();

  /** The takeaway being prepared, as an order: gives its place ("À emporter · T4"). */
  const packed = () => ({ type: 'takeaway', fromTable: S.from?.counter ? '' : S.from?.name || '', customerName: S.from?.counter ? S.from.name || t('Comptoir', 'Counter') : '' });
  /** "Pour quelle table ?": a table, or a guest at the counter (their name helps to call them). */
  function pickFrom(then) {
    const zones = new Map();
    for (const tb of S.plan) { const z = tb.zone || t('Salle principale', 'Main room'); zones.set(z, [...(zones.get(z) || []), tb]); }
    const choose = (from) => { S.from = from; m.close(); renderFrom(); renderTabs(); renderTicket(); then?.(); };
    const name = h('input', { maxlength: 60, autocomplete: 'off', placeholder: t('Nom du client (facultatif)', 'Guest’s name (optional)'), 'aria-label': t('Nom du client', 'Guest’s name'), value: S.from?.counter ? S.from.name : '' });
    const m = openModal({ title: t('À emporter, pour quelle table ?', 'Takeaway, for which table?'), body: h('div', { class: 'stack' },
      ...[...zones].map(([zone, list]) => h('section', {}, zones.size > 1 ? h('div', { class: 'assign-zone' }, h('b', {}, zone)) : null,
        h('div', { class: 'assign-grid' }, ...list.map((tb) => h('button', { class: `assign-table${S.from?.id === tb.id ? ' mine' : ''}`, type: 'button', onclick: () => choose({ id: tb.id, name: tb.name, staffId: tb.staffId }) },
          h('b', {}, tb.name), h('small', {}, tb.staffName || (tb.status === 'free' ? t('Libre', 'Free') : t('Occupée', 'Occupied')))))))),
      h('form', { class: 'packed-counter', onsubmit: (e) => { e.preventDefault(); choose({ counter: true, name: name.value.trim() }); } },
        h('b', {}, t('Client au comptoir, sans table', 'Guest at the counter, no table')), h('div', {}, name, h('button', { class: 'btn', type: 'submit' }, t('Choisir', 'Choose'))))) });
    document.activeElement?.blur(); // the tables first: no keyboard over them on a phone
  }
  function renderFrom() {
    const on = isTakeaway() && !isDelivery() && canOrder;
    fromEl.classList.toggle('hidden', !on);
    if (!on) return;
    clear(fromEl).append(h('button', { class: `packed-pick${S.from ? '' : ' todo'}`, type: 'button', onclick: () => pickFrom() }, icon('bag'),
      h('span', { class: 'packed-txt' }, h('small', {}, t('À emporter pour', 'Takeaway for')), h('b', {}, !S.from ? t('Choisir la table', 'Choose the table') : S.from.counter ? S.from.name || t('Client au comptoir', 'Guest at the counter') : S.from.name)),
      S.from ? h('span', { class: 'packed-edit' }, t('Changer', 'Change')) : icon('next')));
  }

  async function loadAll() {
    const [plan, products, categories] = await Promise.all([
      get(`${base}/plan`), get(`${base}/products`), get(`${base}/categories`),
    ]);
    S.plan = plan;
    if (!plan.length && S.tableId === 'none') S.tableId = 'takeaway'; // no table in this venue
    S.products = products;
    S.categories = categories.sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
    const tb = selectedTable();
    S.order = tb && tb.orderId ? await get(`${base}/orders/${tb.orderId}`) : null;
  }

  function renderTabs() {
    renderFrom();
    if (shared) {
      const title = document.querySelector('.topbar h1');
      if (title) title.textContent = isDelivery() ? t('Livraison', 'Delivery') : isTakeaway() ? placeOf(packed()) : selectedTable()?.name || t('Commande', 'Order');
    }
    // On a phone the tables scroll sideways: keep the chosen one in view (sideways only, the page stays put).
    requestAnimationFrame(() => {
      const on = tabsEl.querySelector('.on');
      if (on && tabsEl.scrollWidth > tabsEl.clientWidth) tabsEl.scrollLeft = on.offsetLeft - (tabsEl.clientWidth - on.offsetWidth) / 2;
    });
    const tab = (id, name, sub, cls = '', extra = null) => h('button', { class: `pos-tab ${cls}${S.tableId === id ? ' on' : ''}`, type: 'button', role: 'tab', 'aria-selected': S.tableId === id, onclick: () => select(id) }, h('b', {}, name), h('small', {}, sub), extra);
    const eatIn = !isTakeaway();
    const way = (id, label, iconName, on) => h('button', { class: `seg${on ? ' on' : ''}`, type: 'button', 'aria-pressed': String(on), onclick: () => { if (!on) select(id); } }, icon(iconName), label);
    clear(waysEl).append(...[
      S.plan.length ? way('none', t('Sur place', 'Eat in'), 'dinein', eatIn) : null,
      way('takeaway', t('À emporter', 'Takeaway'), 'bag', isTakeaway() && !isDelivery()),
      hasFeature('delivery') ? way('delivery', t('Livraison', 'Delivery'), 'scooter', isDelivery()) : null].filter(Boolean));
    tabsEl.classList.toggle('hidden', !eatIn);
    clear(tabsEl).append(...[
      ...S.plan.map((tb) => tab(tb.id, tb.name, tb.orderId ? fmtMoney(tb.total) : tb.status === 'occupied' ? t('Payée', 'Paid') : t('Libre', 'Free'), tb.status === 'occupied' ? 'busy' : '',
        tb.todo?.new ? h('span', { class: 'chip-todo', title: t('À préparer', 'To prepare') }, String(tb.todo.new)) : null))].filter(Boolean));
  }

  function renderCats() {
    clear(catsEl).append(
      h('button', { class: `chip${S.cat === 'all' ? ' on' : ''}`, type: 'button', onclick: () => { S.cat = 'all'; renderCats(); renderProducts(); } }, t('Tout', 'All')),
      ...S.categories.map((c) => h('button', { class: `chip${S.cat === c.id ? ' on' : ''}`, type: 'button', onclick: () => { S.cat = c.id; renderCats(); renderProducts(); } }, c.name)));
  }

  /** One more of this product: refused when the stock does not allow it. */
  function oneMore(productId) {
    const p = S.products.find((x) => x.id === productId);
    const have = cart().filter((l) => l.productId === productId).reduce((s, l) => s + l.qty, 0);
    if (!p || p.stockLeft == null || have < p.stockLeft) return true;
    toast(p.stockLeft < 1 ? t(`${p.name} est épuisé.`, `${p.name} is sold out.`) : t(`Il ne reste que ${p.stockLeft} « ${p.name} ».`, `Only ${p.stockLeft} “${p.name}” left.`), 'err');
    return false;
  }

  function renderProducts() {
    const inCart = new Map(cart().map((l) => [l.productId, l.qty]));
    clear(productsEl).append(...productGroups(ctx, S, (p) => inCart.get(p.id), addToCart));
  }

  function addToCart(p) {
    if (!oneMore(p.id)) return;
    const lines = cart();
    const line = lines.find((l) => l.productId === p.id);
    if (line) line.qty += 1;
    else lines.push({ productId: p.id, name: p.name, price: p.price, qty: 1, note: '' });
    renderTicket();
  }

  function cartTotals() {
    const sub = round2(cart().reduce((s, l) => s + l.qty * l.price, 0));
    const tax = round2(sub * taxRate / 100);
    return { sub, tax, total: round2(sub + tax) };
  }

  function renderTicket() {
    cart().touchedAt = Date.now();
    if (S.products.length) renderProducts();
    const tb = selectedTable();
    const order = S.order;
    const lines = cart();
    const ct = cartTotals();
    const sent = order ? order.items.filter((i) => i.status !== 'cancelled') : [];
    // Payments taken on this till without network count already (they leave when it comes back).
    const dueNow = order ? round2(order.total - (order.paidAmount || 0) - pendingPaid(order.id)) : 0;
    const title = isDelivery() ? t('Livraison', 'Delivery') : isTakeaway() ? placeOf(packed()) : tb?.name || t('Choisissez une table', 'Choose a table');
    const dv = S.delivery;
    renderCartBar();
    const dInput = (key, ph, extra = {}) => h('input', { value: dv[key], placeholder: ph, 'aria-label': ph, oninput: (e) => { dv[key] = e.target.value; }, ...extra });
    const deliveryForm = isDelivery() ? h('div', { class: 'delivery-form' },
      dInput('name', t('Nom du client', 'Customer name')),
      dInput('phone', t('Téléphone *', 'Phone *'), { type: 'tel' }),
      dInput('address', t('Adresse / repère *', 'Address / landmark *'), { class: 'wide' }),
      dInput('fee', t('Frais de livraison', 'Delivery fee'), { type: 'number', min: 0, onchange: (e) => { dv.fee = e.target.value; renderTicket(); } })) : null;

    clear(ticketEl).append(
      h('div', { class: 'card-head' },
        h('div', {}, h('h3', {}, title), h('span', { class: 'muted small' }, order ? `${order.number} · ${t('ouverte', 'opened')} ${fmtTime(order.openedAt)}` : t('Nouvelle commande', 'New order'))),
        order ? badge(order.status === 'open' ? t('Ouverte', 'Open') : STATUS_LABEL[order.status]?.[state.lang] || order.status, order.status === 'open' ? 'ok' : 'grey') : null),
      deliveryForm,
      // Taken without network, still on this phone (offline.js).
      (() => {
        const waiting = isDelivery() ? [] : pendingOrders(isTakeaway() ? null : S.tableId);
        if (!waiting.length) return null;
        return h('div', { class: 'ticket-pending' }, h('b', {}, t('En attente d’envoi (pas de réseau)', 'Waiting to be sent (no network)')),
          ...waiting.map((e) => {
            const left = round2((e.total || 0) - pendingPaid(e.key));
            return h('div', { class: 'ticket-pending-order' },
              ...(e.lines || []).map((l) => h('div', {}, `${l.qty} × ${l.name}`)),
              e.total ? h('div', { class: 'gap', style: { justifyContent: 'space-between', alignItems: 'center' } },
                h('span', { class: 'small' }, left > 0 ? `${t('À payer', 'To pay')} ${fmtMoney(left)}` : t('Payé (hors ligne)', 'Paid (offline)')),
                left > 0 && canPay ? h('button', { class: 'btn btn-soft btn-sm', type: 'button', onclick: () => openPayment(ctx, null, { offline: e, onDone: () => renderTicket() }) }, icon('cash'), t('Encaisser', 'Take payment')) : null) : null);
          }));
      })(),
      sent.length ? h('div', { class: 'ticket-lines' }, ...sent.map((i) => h('div', { class: 'ticket-line sent' },
        h('span', {}, h('b', {}, `${i.qty} × ${i.name}`), i.note ? h('div', { class: 'small', style: { color: 'var(--warn)', fontStyle: 'italic' } }, i.note) : null, i.by ? h('div', { class: 'small muted' }, i.by) : null),
        h('span', { class: 'gap', style: { justifyContent: 'flex-end' } },
          badge(lbl(STATUS_LABEL[i.status]), STATUS_TONE[i.status] || ''),
          i.status === 'ready' && order?.type !== 'delivery' && (canServe || canPay) ? h('button', { class: 'btn btn-sm btn-soft', type: 'button', onclick: () => patchItem(i, 'served') }, t('Servi', 'Served')) : null,
          (i.status === 'new' || (shared && i.status !== 'served')) && (canOrder || canPay) ? h('button', { class: 'icon-btn', type: 'button', title: t('Retirer', 'Remove'), 'aria-label': t('Retirer', 'Remove'), onclick: () => removeItem(ctx, order, i, afterManager) }, icon('close')) : null),
        h('span', { class: 'right small', style: { gridColumn: '2' } }, fmtMoney(i.qty * i.unitPrice), cutLine(i))))) : null,
      lines.length ? h('div', { class: 'ticket-lines' }, ...lines.map((l, idx) => h('div', { class: 'ticket-line' },
        h('span', {}, h('b', {}, l.name), h('div', { class: 'small muted' }, fmtMoney(l.price))),
        h('span', { class: 'q' },
          h('button', { type: 'button', 'aria-label': t('Diminuer', 'Decrease'), onclick: () => { l.qty -= 1; if (l.qty < 1) lines.splice(idx, 1); renderTicket(); } }, '−'),
          h('b', { style: { minWidth: '22px', textAlign: 'center' } }, l.qty),
          h('button', { type: 'button', 'aria-label': t('Augmenter', 'Increase'), onclick: () => { if (!oneMore(l.productId)) return; l.qty += 1; renderTicket(); } }, '+')),
        h('input', { class: 'small', style: { gridColumn: '1 / -1', padding: '.4rem .6rem' }, placeholder: cooks ? t('Note pour la cuisine', 'Kitchen note') : t('Note pour le bar', 'Note for the bar'), value: l.note, 'aria-label': t('Note', 'Note'), oninput: (e) => { l.note = e.target.value; } })))) :
        (order ? null : empty(t('Touchez un produit pour l’ajouter.', 'Tap a product to add it.'), 'cart')),
      h('div', { class: 'totals' },
        order?.discount?.amount ? h('div', { class: 'row' }, h('span', {}, cutLabel(order.discount)), h('span', {}, `− ${fmtMoney(order.discount.amount)}`)) : null,
        order ? h('div', { class: 'row' }, h('span', {}, t('Déjà commandé', 'Already ordered')), h('span', {}, fmtMoney(order.total))) : null,
        lines.length ? h('div', { class: 'row' }, h('span', {}, t('Nouveaux articles', 'New items')), h('span', {}, fmtMoney(ct.total))) : null,
        isDelivery() && Number(dv.fee) > 0 ? h('div', { class: 'row' }, h('span', {}, t('Livraison', 'Delivery')), h('span', {}, fmtMoney(Number(dv.fee)))) : null,
        order && (order.paidAmount || 0) > 0 ? h('div', { class: 'row' }, h('span', {}, t('Déjà réglé', 'Already paid')), h('span', {}, `− ${fmtMoney(order.paidAmount)}`)) : null,
        h('div', { class: 'row grand' }, h('span', {}, t('Total', 'Total')), h('span', {}, fmtMoney((order ? dueNow + ct.total : ct.total) + (isDelivery() ? Number(dv.fee) || 0 : 0))))),
      h('div', { class: 'stack mt' },
        h('button', { class: 'btn btn-primary btn-block btn-lg', type: 'button', disabled: !lines.length || !canOrder, onclick: sendCart }, icon(cooks ? 'kitchen' : 'cocktail'), shared ? t('Envoyer', 'Send') : cooks ? t('Envoyer en cuisine', 'Send to kitchen') : t('Envoyer au bar', 'Send to the bar')),
        order && order.status === 'open' && dueNow > 0 && canPay
          ? h('button', { class: 'btn btn-soft btn-block btn-lg', type: 'button', onclick: () => openPayment(ctx, order.id, { order, onDone: () => refreshAll() }) }, icon('cash'), t('Encaisser', 'Take payment'))
          : null,
        order && canPay && toClose(order) ? h('button', { class: 'btn btn-soft btn-block btn-lg', type: 'button', onclick: () => closeFree(ctx, order, () => refreshAll()) }, icon('check'), t('Clôturer', 'Close')) : null,
        canManage(ctx, order) && !pendingPaid(order.id)
          ? h('button', { class: 'btn btn-block', type: 'button', onclick: () => managerActions(ctx, order, afterManager) }, icon('lock'), t('Actions du gérant', 'Manager actions'))
          : order && canPay && (order.paidAmount || 0) === 0 && !pendingPaid(order.id) && order.status === 'open'
            ? h('button', { class: 'btn btn-danger btn-block', type: 'button', onclick: () => cancelWhole(ctx, order, afterManager) }, t('Annuler la commande', 'Cancel order')) : null));
  }

  async function sendCart() {
    const lines = cart();
    if (!lines.length) return;
    if (S.tableId === 'none') { tabsEl.scrollIntoView({ behavior: 'smooth', block: 'center' }); return toast(t('Touchez la table du client.', 'Tap the guest’s table.'), 'err'); }
    const packing = isTakeaway() && !isDelivery();
    if (packing && !S.from) return pickFrom(sendCart); // nobody would know who it is for
    let body;
    try {
      body = {
        tableId: isTakeaway() ? null : S.tableId,
        type: isDelivery() ? 'delivery' : isTakeaway() ? 'takeaway' : 'dine_in',
        ...(packing ? S.from.counter ? { counter: true, customerName: S.from.name } : { fromTableId: S.from.id } : {}),
        ...(isDelivery() ? { delivery: { ...S.delivery, fee: Number(S.delivery.fee) || 0 } } : {}),
        items: lines.map((l) => ({ productId: l.productId, qty: l.qty, note: l.note })),
      };
      const order = await signed(mod.id, 'order', async (sign) => {
        if (sign) body.sign = sign;
        return post(`${base}/orders`, body);
      }, { preselect: (S.order?.handedOver && S.order.staffId) || selectedTable()?.staffId || (packing && S.from.staffId) || S.order?.staffId });
      if (!order) return; // closed without signing: nothing is sent, the items stay
      S.order = order;
      printSent(mod.id, order.id);
      CARTS.set(cartKey(), []);
      S.from = null;
      if (isDelivery()) S.delivery = { name: '', phone: '', address: '', fee: '' };
      toast(isDelivery() ? t(`Livraison ${order.number} envoyée en cuisine`, `Delivery ${order.number} sent to kitchen`) : cooks ? t(`Envoyé en cuisine · ${order.number}`, `Sent to kitchen · ${order.number}`) : t(`Envoyé au bar · ${order.number}`, `Sent to the bar · ${order.number}`));
      if (shared) return backToTables();
      await refreshAll();
    } catch (err) {
      if (err.code !== 'network') {
        toastError(err);
        // Someone else took the last ones: the tiles show it at once.
        if (['insufficient_stock', 'product_unavailable'].includes(err.code)) { try { S.products = await get(`${base}/products`); renderProducts(); } catch { /* next round */ } }
        return;
      }
      // No network: the order stays on this phone and leaves for the kitchen when it comes back.
      const place = isDelivery() ? t('Livraison', 'Delivery') : isTakeaway() ? placeOf(packed()) : (selectedTable()?.name || '');
      const total = round2(cartTotals().total + (isDelivery() ? Number(S.delivery.fee) || 0 : 0));
      const onPaper = receiptSettings(company).kitchen && await printsAlone(); // the station will not print it again
      keepOrder(mod.id, { ...body, printed: onPaper }, place, lines.map((l) => ({ qty: l.qty, name: l.name, price: l.price, note: l.note })), total);
      // The kitchen still gets the order on paper while the network is down.
      if (onPaper) printKitchen({ station: cooks ? 'both' : 'bar', place, at: new Date().toISOString(), by: shared ? selectedTable()?.staffName : meta.user?.name, offline: true, lines: lines.map((l) => ({ qty: l.qty, name: l.name, note: l.note })) }, company);
      CARTS.set(cartKey(), []);
      S.from = null;
      if (isDelivery()) S.delivery = { name: '', phone: '', address: '', fee: '' };
      toast(t('Pas de réseau : commande gardée sur ce téléphone. Elle partira en cuisine dès le retour du réseau.', 'No network: order kept on this phone. It goes to the kitchen as soon as the network is back.'));
      if (shared) return backToTables();
      renderTicket();
    }
  }
  const backToTables = () => location.replace(`#/app/${mod.id}/plan`);

  async function patchItem(item, status) {
    try {
      S.order = await patch(`${base}/orders/${S.order.id}/items/${item.id}`, { status });
      await refreshAll();
    } catch (err) { toastError(err); }
  }

  /** A manager changed the order already sent. */
  async function afterManager(o) {
    S.order = o.status === 'open' ? o : null;
    await refreshAll();
  }

  async function select(id) {
    // Dishes picked before the table: they go with it.
    if (S.tableId === 'none' && id !== 'none' && cart().length) {
      const early = cart();
      CARTS.set(`${mod.id}:none`, []);
      S.tableId = id;
      for (const l of early) { const same = cart().find((x) => x.productId === l.productId && x.note === l.note); if (same) same.qty += l.qty; else cart().push(l); }
    }
    S.tableId = id;
    S.from = null;
    history.replaceState(history.state, '', `#/app/${mod.id}/pos${id === 'none' ? '' : `?table=${id}`}`);
    if (id === 'delivery') CARTS.set(`${mod.id}:delivery`, CARTS.get(`${mod.id}:delivery`) || []);
    await refreshAll();
  }

  async function refreshAll() {
    try {
      await loadAll();
      renderTabs();
      renderCats();
      renderProducts();
      renderTicket();
    } catch (err) {
      // No network: what is on screen stays, with the payments kept on the till taken into account.
      if (err.code === 'network') { renderTicket(); return; }
      toastError(err);
    }
  }

  await loadAll();
  renderTabs();
  renderCats();
  renderProducts();
  renderTicket();
  if (shared && isTakeaway() && !isDelivery() && !S.from) pickFrom();
  // Orders kept offline have just reached the server: show them on the ticket.
  const onSent = () => refreshAll();
  window.addEventListener('sika:outbox-sent', onSent);
  ctl.onLeave(() => window.removeEventListener('sika:outbox-sent', onSent));
  ctl.every(async () => {
    // Refresh table statuses without wiping what the server has not seen yet.
    try {
      const [plan, products] = await Promise.all([get(`${base}/plan`), get(`${base}/products`)]);
      S.plan = plan;
      renderTabs();
      if (JSON.stringify(products) !== JSON.stringify(S.products)) { S.products = products; renderProducts(); }
    } catch { /* ignore */ }
  }, 20000);
}

/* ============================================================================
   Payment (shared by order taking and cashier)
   ============================================================================ */
/** A paid order not handed over yet, paid by mobile money: it may be cancelled and refunded. */
export const canRefund = (o) => o.status === 'open' && !o.refund && o.delivery?.status !== 'delivered'
  && (o.paid || []).some((p) => p.amount > 0 && (p.method === 'mobile' || !(o.tableId || o.type === 'counter')));

const REFUND_REASONS = [
  ['dish_unavailable', 'Plat indisponible', 'Dish unavailable'],
  ['no_rider', 'Pas de livreur disponible', 'No rider available'],
  ['unreachable', 'Client injoignable', 'Guest unreachable'],
  ['other', 'Autre', 'Other'],
];
/**
 * "Annuler et rembourser": the till gives the money back itself, in cash or by MoMo, then records it
 * here (reason, amount, and the reference for MoMo). Dishes go back to stock and the run is called off.
 */
export function openRefund(ctx, o, { onDone } = {}) {
  const paidMomo = (o.paid || []).filter((p) => p.method === 'mobile').reduce((t2, p) => t2 + p.amount, 0);
  const paid = o.tableId || o.type === 'counter' ? paidMomo : o.paidAmount || 0; // same rule as the server
  const provider = (o.paid || []).find((p) => p.method === 'mobile' && p.provider)?.provider;
  const phone = o.delivery?.phone || o.customerPhone || '';
  const reason = h('select', { required: true }, h('option', { value: '' }, t('— Choisir —', '— Choose —')), ...REFUND_REASONS.map(([v, fr, en]) => h('option', { value: v }, t(fr, en))));
  const note = h('input', { type: 'text', maxlength: 200, placeholder: t('Précisez (obligatoire pour « Autre »)', 'Details (required for “Other”)') });
  const how = h('select', {}, h('option', { value: 'cash', selected: !paidMomo }, t('Espèces', 'Cash')), h('option', { value: 'mobile', selected: !!paidMomo }, 'Mobile Money'));
  const amount = h('input', { type: 'number', min: 1, max: paid, step: 1, value: paid, inputmode: 'numeric' });
  const reference = h('input', { type: 'text', maxlength: 40, placeholder: t('ID de la transaction de remboursement', 'Refund transaction ID'), autocomplete: 'off' });
  const sent = h('input', { type: 'checkbox' });
  const go = h('button', { class: 'btn btn-danger', type: 'button', disabled: true }, t('Annuler et rembourser', 'Cancel and refund'));
  const cash = () => how.value === 'cash';
  const check = () => { go.disabled = !(sent.checked && reason.value && (cash() || reference.value.trim().length >= 3) && Number(amount.value) >= 1 && Number(amount.value) <= paid && (reason.value !== 'other' || note.value.trim().length >= 3)); };
  [reason, note, amount, reference, sent].forEach((el) => { el.addEventListener('input', check); el.addEventListener('change', check); });
  const field = (label, el) => h('label', { class: 'field' }, h('span', { class: 'lbl' }, label), el);
  const help = h('p', { class: 'muted small' });
  const sentText = h('span', {});
  const refField = field(t('Référence du remboursement MoMo', 'MoMo refund reference'), reference);
  // Another way to give it back: the box is ticked again, for that way.
  const showHow = () => {
    refField.hidden = cash();
    refField.style.display = cash() ? 'none' : '';
    sent.checked = false;
    help.textContent = cash()
      ? t('Rendez d’abord l’argent au client, puis notez-le ici : il sort de la caisse du jour. Les plats reviennent en stock et la course est annulée.', 'First give the money back to the guest, then record it here: it leaves today’s till. Dishes go back to stock and the run is cancelled.')
      : t('Envoyez d’abord l’argent au client depuis le téléphone Mobile Money de l’établissement, puis notez-le ici. Les plats reviennent en stock et la course est annulée.', 'First send the money back from the venue’s mobile money phone, then record it here. Dishes go back to stock and the run is cancelled.');
    sentText.textContent = cash() ? t('J’ai rendu l’argent au client en espèces', 'I gave the guest their money back in cash') : t('J’ai remboursé le client par Mobile Money', 'I refunded the guest by mobile money');
    check();
  };
  how.addEventListener('change', showHow);
  showHow();
  const paidHow = [...new Set((o.paid || []).filter((p) => p.amount > 0).map((p) => (p.method === 'mobile' ? (provider === 'airtel' ? 'Airtel Money' : provider === 'mtn' ? 'MTN MoMo' : 'Mobile Money') : lbl(METHOD_LABEL[p.method]) || p.method)))].join(' + ');
  const m = openModal({
    title: `${t('Annuler et rembourser', 'Cancel and refund')} · ${o.number}`,
    body: h('div', { class: 'stack' },
      help,
      h('p', {}, `${t('Payé par', 'Paid with')} : `, h('b', {}, `${paidHow} · ${fmtMoney(paid)}`)),
      phone ? h('p', {}, `${t('Téléphone du client', 'Guest phone')} : `, h('a', { href: `tel:${phone}` }, h('b', {}, phone))) : null,
      field(t('Motif', 'Reason'), reason), note,
      field(t('Remboursé en', 'Refunded by'), how),
      field(t('Montant remboursé', 'Amount refunded'), amount),
      refField,
      h('label', { class: 'check' }, sent, sentText)),
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, t('Retour', 'Back')), go],
  });
  go.addEventListener('click', async () => {
    go.disabled = true;
    try {
      const done = await signed(ctx.mod.id, 'manager', (sign) => post(`/api/m/${ctx.mod.id}/orders/${o.id}/refund`, { method: how.value, amount: Number(amount.value), reason: reason.value, note: note.value.trim(), reference: cash() ? '' : reference.value.trim(), sign }));
      if (!done) { check(); return; }
      m.close();
      if (cash()) cashDrawer(ctx.meta.company, [], { force: true });
      toast(t('Remboursement enregistré', 'Refund recorded'), 'ok');
      giveReceipt(refundReceipt(done), ctx.meta.company, { always: true, phone: guestPhone(o), logoUrl: receiptLogo(ctx.meta.company, ctx.mod.id) });
      onDone?.(done);
    } catch (err) { toastError(err); check(); }
  });
}

/** A discount brought the balance to zero: no payment to take, the ticket only has to be closed. */
const toClose = (o) => o.status === 'open' && !o.prepaid && !!o.discountTotal && o.type !== 'delivery' && round2(o.total - (o.paidAmount || 0)) <= 0;
async function closeFree(ctx, o, onDone) {
  try {
    const res = await signed(ctx.mod.id, 'cash', (sign) => post(`${apiBase(ctx.mod)}/orders/${o.id}/pay`, { payments: [], sign }), { title: t('Qui clôture ?', 'Who is closing it?') });
    if (!res) return;
    toast(t(`${o.number} clôturée`, `${o.number} closed`));
    onDone?.(res);
    if (res.invoice) giveReceipt(invoiceReceipt(res.invoice), ctx.meta.company, { phone: guestPhone(o), logoUrl: receiptLogo(ctx.meta.company, ctx.mod.id) });
  } catch (err) { toastError(err); }
}

/** The number a guest left with the order, if any. */
const guestPhone = (o) => o?.delivery?.phone || (o?.batches || []).map((b) => b.customerPhone).find(Boolean) || o?.customerPhone || '';

/**
 * Payment window. Without network it still works: `order` (the copy already on screen) stands in
 * for the server's, or `offline` (an order taken offline, still on the till) is paid directly.
 * The payment is then kept on the till and sent when the network is back (offline.js).
 * `draft`: an order not sent yet, paid in the same request (counter.js): { order, send, keep }.
 */
export async function openPayment(ctx, orderId, { onDone, order: shown, offline, draft } = {}) {
  const base = apiBase(ctx.mod);
  const company = ctx.meta.company;
  const body = h('div', {}, loading());
  const modal = openModal({ title: t('Encaissement', 'Payment'), body, wide: false });
  let order;
  if (draft) order = draft.order;
  else if (offline) {
    order = { id: null, number: '', tableName: offline.place, total: round2(offline.total + pendingAdded(offline.key)), paidAmount: 0, customerName: '', items: offline.lines };
  } else {
    try {
      order = await get(`${base}/orders/${orderId}`);
    } catch (err) {
      if (err.code !== 'network' || !shown) { modal.close(); return toastError(err); }
      order = shown;
    }
  }
  const ref = offline ? offline.key : order.id;
  // The restaurant or bar of a hotel: the bill can go on the room of a guest in the house.
  const guests = company.hotelId && !offline && order.type !== 'delivery' ? await get(`${base}/hotel-guests`).then((x) => x.guests, () => []) : [];
  const due = round2(order.total - (order.paidAmount || 0) - (draft ? 0 : pendingPaid(ref)) + (draft || offline ? 0 : pendingAdded(ref)));
  const rows = [{ method: 'cash', amount: due }];
  const rowsEl = h('div', { class: 'stack' });
  const summary = h('div', { class: 'totals' });
  const customer = h('input', { value: order.customerName || '', placeholder: t('Nom du client (facultatif)', 'Customer name (optional)'), 'aria-label': t('Nom du client', 'Customer name') });
  const submit = h('button', { class: 'btn btn-primary btn-block btn-lg', type: 'button' }, icon('check'), t('Valider le paiement', 'Confirm payment'));

  function recompute() {
    let remaining = due;
    let change = 0;
    let error = '';
    for (const r of rows) {
      const amount = Number(r.amount) || 0;
      const take = Math.min(amount, remaining);
      remaining = round2(remaining - take);
      if (amount > take) {
        if (r.method === 'cash') change = round2(change + (amount - take));
        else error = t('Un paiement non espèces ne peut pas dépasser le reste à payer.', 'Non-cash payments cannot exceed the balance.');
      }
    }
    clear(summary).append(
      h('div', { class: 'row' }, h('span', {}, t('Reste à payer', 'Balance due')), h('span', {}, fmtMoney(due))),
      h('div', { class: 'row' }, h('span', {}, t('Saisi', 'Entered')), h('span', {}, fmtMoney(rows.reduce((s, r) => s + (Number(r.amount) || 0), 0)))),
      h('div', { class: 'row grand' }, h('span', {}, t('Rendu monnaie', 'Change')), h('span', {}, fmtMoney(change))),
      // An order paid at once is paid in full: part of it means an open tab.
      draft && remaining > 0 && !error ? h('p', { class: 'muted small' }, t('Pour un acompte, revenez en arrière et gardez la note ouverte.', 'For a partial payment, go back and keep the tab open.')) : null,
      error ? h('div', { class: 'alert' }, error) : null);
    submit.disabled = !!error || !rows.some((r) => Number(r.amount) > 0) || (!!draft && remaining > 0);
    submit.textContent = remaining <= 0 || draft ? t('Valider le paiement', 'Confirm payment') : t('Encaisser un acompte', 'Take a partial payment');
    submit.prepend(icon('check'));
  }

  function renderRows() {
    clear(rowsEl).append(...rows.map((r, idx) => h('div', { class: 'gap', style: { flexWrap: r.method === 'room' ? 'wrap' : 'nowrap' } },
      h('select', {
        style: { flex: '1 1 160px' }, 'aria-label': t('Mode de paiement', 'Payment method'),
        onchange: (e) => { r.method = e.target.value; if (r.method === 'room') r.stayId ||= guests[0].id; renderRows(); },
      }, ...Object.keys(METHOD_LABEL).filter((m) => m !== 'room' || guests.length).map((m) => h('option', { value: m, selected: m === r.method }, lbl(METHOD_LABEL[m])))),
      h('input', {
        type: 'number', step: 'any', min: '0', style: { flex: '1 1 130px' }, value: r.amount, 'aria-label': t('Montant', 'Amount'),
        oninput: (e) => { r.amount = e.target.value; recompute(); },
      }),
      r.method === 'room' ? h('select', { style: { flex: '1 1 100%' }, 'aria-label': t('Chambre du client', 'Guest’s room'), onchange: (e) => { r.stayId = e.target.value; } }, ...guests.map((g) => h('option', { value: g.id, selected: g.id === r.stayId }, `${t('Chambre', 'Room')} ${g.room} · ${g.name}`))) : null,
      rows.length > 1 ? h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('Retirer', 'Remove'), onclick: () => { rows.splice(idx, 1); renderRows(); } }, icon('close')) : null)));
    recompute();
  }

  // With a printer on this device the receipt comes out by itself; without one, the guest chooses.
  const logoUrl = receiptLogo(company, ctx.mod.id);
  const choice = (r) => receiptChoice(r, company, { logoUrl, phone: guestPhone(order), done: () => modal.close() });

  // No network: the payment stays on the till, the drawer opens, a provisional ticket prints.
  async function payOffline(paid, sign) {
    const entered = paid.reduce((s, p) => s + p.amount, 0);
    const applied = round2(Math.min(entered, due));
    const change = round2(Math.max(0, entered - due));
    const remaining = round2(due - applied);
    const place = placeOf(order);
    const key = draft ? await draft.keep(paid, { name: customer.value.trim() }, sign) : keepPayment(ctx.mod.id, offline ? { orderKey: offline.key } : { orderId: order.id }, paid, { name: customer.value.trim() }, { place, number: order.number, applied, sign });
    cashDrawer(company, paid);
    const items = offline ? offline.lines : (order.items || []).filter((i) => i.status !== 'cancelled');
    const ticket = offlineReceipt({ key, place, counter: atCounter(order) || offline?.body?.type === 'counter', order: order.number, lines: items, total: due, discount: order.discount }, paid, change, remaining);
    const printer = await hasPrinter();
    if (printer && receiptSettings(company).auto) printReceipt(ticket, company, { logoUrl });
    onDone?.({ offline: true, remaining });
    clear(body).append(h('div', { class: 'center', style: { padding: '.5rem 0 1rem' } },
      h('div', { class: 'badge warn', style: { fontSize: '.95rem', padding: '.5rem .9rem' } }, icon('check'), t('Paiement gardé sur la caisse', 'Payment kept on the till')),
      h('p', { class: 'muted' }, t('Pas de réseau : la facture sera émise automatiquement au retour de la connexion.', 'No network: the invoice will be issued automatically when the connection is back.')),
      change > 0 ? h('p', { class: 'lead', style: { fontSize: '1.1rem' } }, `${t('Rendu monnaie', 'Change')} : ${fmtMoney(change)}`) : null,
      remaining > 0 ? h('p', {}, `${t('Reste à payer', 'Balance due')} : ${fmtMoney(remaining)}`) : null,
      printer ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => modal.close() }, t('Terminé', 'Done')) : choice(ticket)));
  }

  submit.addEventListener('click', async () => {
    submit.disabled = true;
    try {
      const paid = rows.filter((r) => Number(r.amount) > 0).map((r) => ({ method: r.method, amount: Number(r.amount), ...(r.method === 'room' ? { stayId: r.stayId } : {}) }));
      const res = await signed(ctx.mod.id, 'cash', async (sign) => {
        try {
          if (offline) throw Object.assign(new Error('offline'), { code: 'network' });
          if (draft) return await draft.send(paid, { name: customer.value.trim() }, sign);
          return await post(`${base}/orders/${order.id}/pay`, { payments: paid, customer: { name: customer.value.trim() }, sign });
        } catch (err) {
          if (err.code !== 'network' || paid.some((p) => p.method === 'room')) throw err;
          return { kept: true, sign };
        }
      });
      if (!res) { submit.disabled = false; return; }
      if (res.kept) return payOffline(paid, res.sign);
      cashDrawer(company, paid);
      onDone?.(res);
      // Till receipt on the thermal printer, whatever the payment method (setting in "My venue").
      const auto = receiptSettings(ctx.meta.company).auto;
      const printer = await hasPrinter();
      if (res.invoice && auto && printer) ticketForInvoice(ctx, res.invoice.id);
      if (res.invoice) {
        clear(body).append(
          h('div', { class: 'center', style: { padding: '.5rem 0 1rem' } },
            h('div', { class: 'badge ok', style: { fontSize: '.95rem', padding: '.5rem .9rem' } }, icon('check'), t('Paiement enregistré', 'Payment recorded')),
            h('h3', { style: { marginTop: '.8rem' } }, res.invoice.number),
            res.change > 0 ? h('p', { class: 'lead', style: { fontSize: '1.1rem' } }, `${t('Rendu monnaie', 'Change')} : ${fmtMoney(res.change)}`) : null,
            (res.order?.items || []).some((i) => !['served', 'cancelled'].includes(i.status)) ? h('p', { class: 'muted' }, t('Tout n’est pas encore servi : la commande reste affichée à la préparation et sur la table.', 'Not everything is served yet: the order stays on the preparation screen and on the table.')) : null),
          printer ? h('div', { class: 'gap no-print', style: { justifyContent: 'center' } },
            h('button', { class: 'btn btn-soft', type: 'button', onclick: () => ticketForInvoice(ctx, res.invoice.id) }, icon('receipt'), auto ? t('Réimprimer le ticket', 'Reprint receipt') : t('Imprimer le ticket', 'Print receipt')),
            h('button', { class: 'btn', type: 'button', onclick: () => printInvoice(ctx, res.invoice.id) }, icon('print'), t('Facture A4', 'A4 invoice')),
            h('button', { class: 'btn btn-primary', type: 'button', onclick: () => modal.close() }, t('Terminé', 'Done')))
            : choice(invoiceReceipt(res.invoice)));
      } else {
        if (!(res.remaining > 0)) toast(t(`Payée : la commande part en préparation${res.change > 0 ? ` · monnaie à rendre ${fmtMoney(res.change)}` : ''}`, `Paid: the order goes to be prepared${res.change > 0 ? ` · change ${fmtMoney(res.change)}` : ''}`));
        else toast(t(`Acompte enregistré · reste ${fmtMoney(res.remaining)}`, `Partial payment saved · balance ${fmtMoney(res.remaining)}`));
        modal.close();
        giveReceipt(partialReceipt(order, paid, res.remaining), company, { phone: guestPhone(order), logoUrl });
      }
    } catch (err) {
      toastError(err);
      submit.disabled = false;
    }
  });

  clear(body).append(
    h('div', { class: 'stack' },
      h('div', { class: 'card-head', style: { marginBottom: 0 } }, h('div', {}, h('b', {}, order.number || placeOf(order)), order.number ? h('div', { class: 'small muted' }, placeOf(order)) : null, laterBadge(order)), h('span', { class: 'big', style: { fontSize: '1.4rem', fontWeight: 800 } }, fmtMoney(due))),
      h('label', { class: 'field' }, h('span', { class: 'lbl' }, t('Client', 'Customer')), customer),
      h('div', {}, h('span', { class: 'lbl', style: { fontSize: '.85rem', fontWeight: 600 } }, t('Modes de paiement', 'Payment methods')), rowsEl),
      h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => { rows.push({ method: 'card', amount: 0 }); renderRows(); } }, icon('plus'), t('Ajouter un mode de paiement', 'Add a payment method')),
      summary,
      submit,
      !offline && order.id && canManage(ctx, order) ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => {
        modal.close();
        managerActions(ctx, order, (o) => { onDone?.(o); if (o.status === 'open' && round2(o.total - (o.paidAmount || 0)) > 0) openPayment(ctx, o.id, { onDone, order: o }); });
      } }, icon('lock'), t('Remise, offert, annulation (gérant)', 'Discount, free item, cancellation (manager)')) : null));
  renderRows();
  customer.focus();
}

/* ============================================================================
   Kitchen display (KDS)
   ============================================================================ */
async function kitchen(ctx, station = 'kitchen') { // 'watch': both stations, to look at only (waiters' screen)
  const { content, mod, ctl } = ctx;
  const base = apiBase(mod);
  const canServe = can(ctx, [`${mod.id}.serve`, `${mod.id}.cash`]);
  const board = h('div', { class: 'kanban' }, loading());
  const steps = h('div', { class: 'segmented kan-steps' });
  const counter = h('span', { class: 'muted small' });
  const atBar = station === 'bar';
  const watching = station === 'watch';
  // Where each product goes is set on the product ("Préparé en"); drinks go to the bar by default.
  const tabs = atBar && canOpen(mod, 'counter', ctx.meta.user.perms) && hasFeature('counter_orders') ? counterTabs(ctx) : null;
  content.append(pageHead(watching ? t('En préparation', 'In preparation') : atBar ? t('Bar', 'Bar') : t('Cuisine', 'Kitchen'), counter, tabs?.button), ...(tabs ? [tabs.el] : []), steps, board);

  const COLS = [['new', t('À préparer', 'To prepare')], ['preparing', t('En cours', 'In progress')], ['ready', t('À servir', 'To serve')]];
  // On a phone, one step at a time: the three steps stay in sight with their count.
  const counts = {};
  let step = 'new';
  function drawSteps() {
    board.dataset.step = step;
    clear(steps).append(...COLS.map(([status, title]) => h('button', { class: `seg ${status}${status === step ? ' on' : ''}`, type: 'button', 'aria-pressed': String(status === step), onclick: () => { step = status; drawSteps(); } }, title, h('small', {}, String(counts[status] || 0)))));
  }
  // Redrawn only when an item or the minute changed: a button is not replaced under the finger.
  let drawn = '';
  async function refresh() {
    try {
      const items = await get(`${base}/kitchen?lang=${state.lang}${watching ? '' : `&station=${station}`}`);
      const now = `${Math.floor(Date.now() / 60000)} ${JSON.stringify(items)}`;
      if (now === drawn) return;
      drawn = now;
      { const n = items.reduce((s, i) => s + i.qty, 0); counter.textContent = watching ? t(`${n} article${n > 1 ? 's' : ''} en cours`, `${n} item${n > 1 ? 's' : ''} in progress`) : atBar ? t(`${n} boisson${n > 1 ? 's' : ''} en cours`, `${n} drink${n > 1 ? 's' : ''} in progress`) : t(`${n} plat${n > 1 ? 's' : ''} en cours`, `${n} dish${n > 1 ? 'es' : ''} in progress`); }
      clear(board).append(...COLS.map(([status, title]) => {
        const list = items.filter((i) => i.status === status);
        // One ticket per order and column, oldest first, like the paper tickets on a kitchen rail.
        const tickets = [];
        for (const i of list) {
          let tk = tickets.find((x) => x.orderId === i.orderId);
          if (!tk) tickets.push(tk = { orderId: i.orderId, items: [] });
          tk.items.push(i);
        }
        tickets.sort((a, b) => new Date(asked(a.items[0])) - new Date(asked(b.items[0])));
        counts[status] = list.reduce((n, i) => n + i.qty, 0);
        return h('section', { class: `col col-${status}` },
          h('h3', {}, h('i', {}), h('span', {}, title), h('small', {}, String(counts[status]))),
          tickets.length ? tickets.map((tk) => ticket(tk.items, status)) : h('p', { class: 'kempty' }, status === 'new' ? t('Rien à préparer.', 'Nothing to prepare.') : status === 'preparing' ? (atBar ? t('Aucune boisson en cours.', 'No drink in progress.') : t('Aucun plat en cours.', 'Nothing cooking.')) : atBar ? t('Aucune boisson en attente de service.', 'Nothing waiting to be served.') : t('Aucun plat en attente de service.', 'Nothing waiting to be served.')));
      }));
      drawSteps();
    } catch (err) { drawn = ''; clear(board).append(empty(err.message)); }
  }

  /** When the item began to wait: an order for later, once it is time to prepare it. */
  const asked = (i) => waitsSince(i, i.createdAt);
  function next(status) { return status === 'new' ? 'preparing' : status === 'preparing' ? 'ready' : 'served'; }
  function actionLabel(status) {
    return status === 'new' ? [icon('play'), t('Démarrer', 'Start')] : status === 'preparing' ? [icon('check'), t('Prêt', 'Ready')] : [icon('check'), t('Servi', 'Served')];
  }

  function ticket(list, status) {
    const first = list[0];
    const oldest = Math.min(...list.map((i) => new Date(asked(i))));
    const minutes = (Date.now() - oldest) / 60000;
    const allowed = !watching && (status !== 'ready' || canServe);
    // A delivery is not served: once ready, a rider takes it (Deliveries screen).
    const leaves = status === 'ready' && first.type === 'delivery';
    const label = () => (status === 'ready' && ['takeaway', 'counter'].includes(first.type) ? [icon('check'), t('Remise au client', 'Handed over')] : actionLabel(status));
    const guest = list.find((i) => i.source === 'qr' && i.customerName);
    return h('article', { class: `kcard${minutes > 15 ? ' late' : ''}` },
      h('div', { class: 'khead' },
        h('div', {}, h('b', {}, first.tableName), h('span', {}, [first.orderNumber, ...new Set(list.map((i) => (i.by || '').split(' ')[0]).filter(Boolean))].join(' · '))),
        h('span', { class: 'ktime' }, h('span', {}, tooEarly(first) ? t(`dès ${fmtTime(first.scheduled.start)}`, `from ${fmtTime(first.scheduled.start)}`) : elapsed(new Date(oldest).toISOString())),
          watching || list.every((i) => i.printed) ? null : h('button', { class: 'icon-btn', type: 'button', title: t('Imprimer le ticket', 'Print ticket'), 'aria-label': t('Imprimer le ticket', 'Print ticket'), onclick: () => paper(list) }, icon('print')))),
      first.scheduled ? h('div', { class: 'ksource' }, laterBadge(first)) : null,
      first.source === 'qr' ? h('div', { class: 'ksource' }, badge('QR', ''), guest ? h('span', {}, guest.customerName) : null) : null,
      h('ul', { class: 'klines' }, ...list.map((i) => h('li', {},
        h('div', {}, h('b', { class: 'kqty' }, String(i.qty)), h('span', {}, i.name), i.note ? h('div', { class: 'note' }, i.note) : null),
        allowed && !leaves && list.length > 1 ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => move(i, next(status)), 'aria-label': `${label().at(-1)} ${i.name}` }, ...label().slice(0, 1)) : null))),
      !watching && list.every((i) => i.printed) ? h('button', { class: 'btn btn-ghost btn-sm kprint', type: 'button', onclick: () => paper(list) }, icon('print'), t('Réimprimer', 'Print again')) : null,
      watching ? null : leaves ? (canServe ? h('a', { class: 'btn btn-primary btn-sm kall', href: `#/app/${mod.id}/deliveries` }, icon('scooter'), t('Confier au livreur', 'Give to the rider')) : null)
        : allowed ? h('button', { class: `btn ${status === 'preparing' ? 'btn-primary' : 'btn-soft'} kall`, type: 'button', onclick: (e) => { e.currentTarget.disabled = true; moveAll(list, next(status)); } },
        ...label()) : null);
  }

  /** Printed by hand: marked, so that it does not come out by itself too. */
  async function paper(list) {
    const first = list[0];
    const out = await printKitchen({ station: first.station, place: [first.tableName, first.scheduled ? `${t('Pour', 'For')} ${laterText(first)}` : ''].filter(Boolean).join(' · '), order: first.orderNumber, at: first.createdAt, by: [...new Set(list.map((i) => i.by).filter(Boolean))].join(', '),
      lines: list.map((i) => ({ qty: i.qty, name: i.name, note: i.note })) }, ctx.meta.company, { force: true });
    if (out && list.some((i) => !i.printed)) { await markPrinted(mod.id, first.orderId, list.map((i) => i.id)); refresh(); }
  }

  async function moveAll(list, status) {
    try {
      for (const i of list) await patch(`${base}/orders/${i.orderId}/items/${i.id}`, { status });
    } catch (err) { toastError(err); drawn = ''; }
    await refresh();
    follow(status);
  }

  async function move(i, status) {
    try {
      await patch(`${base}/orders/${i.orderId}/items/${i.id}`, { status });
      await refresh();
      follow(status);
    } catch (err) { toastError(err); }
  }

  /** On a phone: once the step on screen is empty, the screen goes with the order to the next one; after the last, back to the first with work left. */
  function follow(status) {
    if (counts[step]) return;
    const to = COLS.some(([s]) => s === status) ? status : (COLS.find(([s]) => counts[s]) || COLS[0])[0];
    if (to === step || (to === status && !counts[to])) return;
    step = to;
    drawSteps();
  }

  await Promise.all([refresh(), tabs?.refresh()]);
  ctl.every(refresh, 4000);
  if (tabs) ctl.every(tabs.refresh, 6000);
}

/* ============================================================================
   Cashier
   ============================================================================ */
async function cashier(ctx) {
  const { content, mod, ctl } = ctx;
  const base = apiBase(mod);
  const openList = h('div', {}, loading());
  const momoList = h('div', {});
  // Paid in advance (online, mobile money) and still being prepared or delivered: nothing to collect.
  const paidList = h('div', {});
  const closingCard = h('div', {});
  const dayCards = h('div', { class: 'acc-two till-day' });
  const dateInput = h('input', { type: 'date', value: serviceDay(0), 'aria-label': t('Date de clôture', 'Closing date') });
  // In the Sika Caisse app, the drawer can be opened by hand (change, float at the start of the day).
  const drawerBtn = hasDevice() && !onScreen() ? h('button', { class: 'btn', type: 'button', onclick: () => cashDrawer(ctx.meta.company, [], { force: true }) }, icon('cash'), t('Ouvrir le tiroir', 'Open drawer')) : null;
  const printBtn = onScreen() ? null : h('button', { class: 'btn', type: 'button', onclick: () => closed && printClosing(closed) }, icon('print'), t('Imprimer la clôture', 'Print the closing'));
  let closed = null; // the closing shown, to print it
  const dueSum = h('span', { class: 'till-due' });
  content.append(pageHead(t('Caisse', 'Cashier'), onScreen() ? null : dateInput, drawerBtn, printBtn),
    onScreen() ? '' : closingCard, // the day's figures stay with the manager
    momoList,
    h('div', { class: 'stack' }, h('section', { class: 'till-open' }, h('div', { class: 'till-title' }, h('h3', {}, t('À encaisser', 'To collect')), dueSum), openList), paidList),
    onScreen() ? '' : dayCards);
  if (onScreen()) for (const p of ['cash', 'manager']) get(`${base}/signers?for=${p}`).catch(() => {});

  const MOMO = { mtn: 'MTN MoMo', airtel: 'Airtel Money' };
  const momoOf = (o, status) => (o.batches || []).filter((b) => b.momo?.status === status);
  // Ordered from the public page and paid in advance, money not in yet: nothing to collect at the
  // till, the order only waits for its mobile money (or is cancelled after a while).
  const held = (o) => !!o.prepaid && (o.paidAmount || 0) + 0.001 < (o.total || 0);
  // Ordered on site and paid at the till before it is cooked: that one is for the cashier.
  const tillFirst = (o) => held(o) && (o.batches || []).some((b) => b.payment === 'counter');
  const heldForMomo = (o) => held(o) && !tillFirst(o);
  const place = placeOf;
  let showRejected = false;
  /** One bill to collect, like a small receipt: the place, how long, the amount, the button. */
  const dueTicket = (o, { sum, tags, action }) => h('article', { class: 'due' },
    h('div', { class: 'due-top' }, icon(o.type === 'delivery' ? 'scooter' : o.type === 'takeaway' ? 'bag' : atCounter(o) ? 'cocktail' : 'table'), h('b', {}, place(o)), tooEarly(o) ? null : h('small', {}, elapsed(waitsSince(o, o.openedAt)))),
    h('div', { class: 'due-sum' }, h('b', {}, sum), h('small', {}, [o.number, tillFirst(o) ? o.customerName : null].filter(Boolean).join(' · '))),
    tags.length ? h('div', { class: 'gap' }, ...tags) : null, action);

  async function refresh() {
    try {
      const open = await get(`${base}/orders?status=open`);
      const waiting = open.flatMap((o) => momoOf(o, 'pending').map((b) => ({ o, b })));
      // Reported as not received: out of the way, but kept at hand in case the SMS arrives late.
      const rejected = open.flatMap((o) => momoOf(o, 'rejected').map((b) => ({ o, b })));
      const momoCols = (actions) => [
        { label: t('Commande', 'Order'), render: ({ o }) => h('span', {}, h('b', {}, o.number), h('span', { class: 'muted small' }, ` · ${place(o)}`), o.scheduled ? h('div', {}, laterBadge(o)) : null) },
        { label: t('Client', 'Guest'), render: ({ b }) => b.customerName || '—' },
        { label: t('Opérateur', 'Operator'), render: ({ b }) => badge(MOMO[b.momo.provider] || b.momo.provider, b.momo.status === 'rejected' ? 'danger' : 'warn') },
        { label: t('Référence', 'Reference'), render: ({ b }) => h('b', {}, b.momo.reference) },
        { label: t('Montant', 'Amount'), className: 'right', render: ({ b }) => h('b', {}, fmtMoney(b.momo.amount)) },
        { label: t('Envoyée', 'Sent'), render: ({ b }) => elapsed(b.createdAt) },
        { label: '', className: 'right', render: actions },
      ];
      const rejectedBlock = rejected.length ? h('div', { class: 'momo-rejected' },
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'aria-expanded': String(showRejected), onclick: () => { showRejected = !showRejected; refresh(); } },
          icon('bell'), showRejected ? t('Masquer les paiements signalés non reçus', 'Hide payments marked not received')
            : t(`Paiements signalés non reçus (${rejected.length})`, `Payments marked not received (${rejected.length})`)),
        showRejected ? [
          h('p', { class: 'muted small' }, t('Le client a été prévenu. Si l’argent arrive finalement, confirmez-le ici. Sinon, rien à faire : une commande en ligne non payée s’annule seule.',
            'The guest has been told. If the money finally arrives, confirm it here. Otherwise nothing to do: an unpaid online order cancels itself.')),
          table(momoCols(({ o, b }) => h('div', { class: 'row-actions' },
            badge(t('Signalé non reçu', 'Marked not received'), 'danger'),
            h('button', { class: 'btn btn-sm', type: 'button', onclick: () => checkMomo(o, b, 'confirm') }, icon('check'), t('Reçu finalement', 'Received after all')))), rejected, { rowKey: ({ b }) => b.id }),
        ] : null) : null;
      clear(momoList).append(...(waiting.length || rejected.length ? [h('div', { class: 'card momo-check', style: { marginBottom: '1rem', borderLeft: `4px solid ${waiting.length ? '#f59e0b' : 'var(--line)'}` } },
        h('div', { class: 'card-head' }, h('h3', {}, `${t('Mobile Money à vérifier', 'Mobile money to check')} (${waiting.length})`),
          h('span', { class: 'muted small' }, t('Vérifiez le SMS reçu sur le téléphone de l’établissement : montant et référence.', 'Check the SMS on the venue’s phone: amount and reference.'))),
        waiting.length ? table(momoCols(({ o, b }) => h('div', { class: 'row-actions' },
          h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => checkMomo(o, b, 'confirm') }, icon('check'), t('Paiement reçu', 'Payment received')),
          h('button', { class: 'btn btn-sm', type: 'button', onclick: () => checkMomo(o, b, 'reject') }, t('Pas reçu', 'Not received')))), waiting, { rowKey: ({ b }) => b.id })
          : h('p', { class: 'muted' }, t('Aucun paiement en attente.', 'No payment waiting.')),
        rejectedBlock)] : []));
      const due = (o) => o.total - (o.paidAmount || 0) - pendingPaid(o.id) + pendingAdded(o.id);
      const live = open.filter((o) => !heldForMomo(o));
      const toCollect = live.filter((o) => due(o) > 0 || pendingPaid(o.id) > 0 || toClose(o));
      dueSum.textContent = toCollect.length ? fmtMoney(toCollect.reduce((n, o) => n + Math.max(0, due(o)), 0)) : '';
      const paidAhead = live.filter((o) => due(o) <= 0 && !pendingPaid(o.id) && !toClose(o));
      clear(openList).append(toCollect.length ? h('div', { class: 'due-grid' }, ...toCollect.map((o) => dueTicket(o, { sum: fmtMoney(Math.max(0, due(o))),
        tags: [laterBadge(o), momoOf(o, 'pending').length ? badge(t('MoMo à vérifier', 'MoMo to check'), 'warn') : null, tillFirst(o) ? badge(t('À payer avant préparation', 'Pay before cooking'), 'warn') : null].filter(Boolean),
        action: toClose(o)
          ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => closeFree(ctx, o, refresh) }, icon('check'), t('Clôturer', 'Close'))
          : due(o) <= 0 ? badge(t('Payée hors ligne', 'Paid offline'), 'warn')
            : h('div', { class: 'due-do' }, h('button', { class: 'btn btn-soft', type: 'button', onclick: () => openPayment(ctx, o.id, { order: o, onDone: refresh }) }, t('Encaisser', 'Collect')),
              canManage(ctx, o) && !pendingPaid(o.id) ? h('button', { class: 'btn due-more', type: 'button', title: t('Remise, offert, annulation', 'Discount, free item, cancellation'), 'aria-label': t(`Remise, offert ou annulation, ${o.number}`, `Discount, free item or cancellation, ${o.number}`), onclick: () => managerActions(ctx, o, () => { refresh(); closing(); }) }, icon('tag')) : null),
      }))) : empty(t('Aucune commande à encaisser.', 'Nothing to collect.'), 'cash'));
      // Where the order stands, in the guest's words: the money is in, the food is on its way.
      const stage = (o) => {
        const items = (o.items || []).filter((i) => i.status !== 'cancelled');
        if (o.delivery?.status === 'on_the_way' || o.delivery?.status === 'picked_up') return badge(t('En livraison', 'Out for delivery'), 'info');
        if (o.type === 'delivery' && o.delivery?.status === 'pending' && items.length && items.every((i) => ['ready', 'served'].includes(i.status))) return badge(o.delivery.driver ? t('Prête, livreur à faire partir', 'Ready, rider to leave') : t('Prête, livreur à choisir', 'Ready, pick a rider'), 'warn');
        if (items.length && items.every((i) => i.status === 'served')) return badge(t('Servie', 'Served'), 'ok');
        if (items.length && items.every((i) => ['ready', 'served'].includes(i.status))) return badge(t('Prête', 'Ready'), 'ok');
        if (items.some((i) => i.status !== 'new')) return badge(t('En préparation', 'Being prepared'), 'info');
        return badge(t('Envoyée en préparation', 'Sent to prepare'), 'info');
      };
      const paidBy = (o) => {
        const p = (o.paid || []).at(-1);
        return p?.method === 'mobile' ? (MOMO[p.provider] || t('Mobile Money', 'Mobile money')) : p?.method === 'cash' ? t('Espèces', 'Cash') : t('Payé', 'Paid');
      };
      clear(paidList).append(...(paidAhead.length ? [h('div', { class: 'card' },
        h('div', { class: 'card-head' }, h('h3', {}, `${t('Payées d’avance, en cours', 'Paid in advance, in progress')} (${paidAhead.length})`),
          ),
        table([
          { label: t('Commande', 'Order'), render: (o) => h('span', {}, h('b', {}, o.number), h('span', { class: 'muted small' }, ` · ${place(o)}`)) },
          { label: t('Payé', 'Paid'), className: 'right', render: (o) => h('div', { style: { whiteSpace: 'nowrap' } }, h('b', {}, fmtMoney(o.paidAmount || o.total)), h('div', { class: 'muted small' }, paidBy(o))) },
          { label: t('État', 'Status'), render: stage },
          { label: '', className: 'right', render: (o) => (canRefund(o) ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', title: t('Annuler la commande et rembourser le client', 'Cancel the order and refund the guest'), onclick: () => openRefund(ctx, o, { onDone: refresh }) }, t('Annuler…', 'Cancel…')) : null) },
        ], paidAhead))] : []));
    } catch (err) { clear(openList).append(empty(err.message)); }
  }

  async function checkMomo(o, b, action) {
    const label = MOMO[b.momo.provider] || b.momo.provider;
    const ok = await confirmDialog(action === 'confirm'
      ? t(`Confirmez-vous avoir reçu ${fmtMoney(b.momo.amount)} par ${label}, référence ${b.momo.reference} (${o.number} · ${place(o)}) ? Le paiement sera enregistré et le client le verra tout de suite.`,
        `Do you confirm you received ${fmtMoney(b.momo.amount)} by ${label}, reference ${b.momo.reference} (${o.number} · ${place(o)})? The payment is recorded and the guest sees it at once.`)
      : t(`Signaler au client que le paiement ${label} de ${fmtMoney(b.momo.amount)} (réf. ${b.momo.reference}) n’est pas arrivé ?`,
        `Tell the guest the ${label} payment of ${fmtMoney(b.momo.amount)} (ref. ${b.momo.reference}) has not arrived?`),
    { okLabel: action === 'confirm' ? t('Paiement reçu', 'Payment received') : t('Pas reçu', 'Not received'), danger: action !== 'confirm' });
    if (!ok) return;
    try {
      if (!await signed(mod.id, 'cash', (sign) => post(`${base}/orders/${o.id}/batches/${b.id}/mobile-money`, { action, sign }), { title: t('Qui a vérifié le paiement ?', 'Who checked the payment?') })) return;
      if (action === 'confirm') giveReceipt(momoReceipt(o, b), ctx.meta.company, { phone: b.customerPhone || guestPhone(o), logoUrl: receiptLogo(ctx.meta.company, ctx.mod.id) });
      toast(action === 'confirm' ? t('Paiement enregistré', 'Payment recorded') : t('Le client a été prévenu', 'The guest has been told'));
      refresh(); closing();
    } catch (err) { toastError(err); }
  }

  async function closing() {
    if (onScreen()) return;
    try {
      const c = await get(`${base}/closing?date=${dateInput.value}`);
      const signedFor = await get(`${base}/sensitive?from=${dateInput.value}`);
      closed = c;
      const received = Object.entries(c.byMethod).filter(([, v]) => v > 0);
      clear(closingCard).append(hero({
        label: c.date === serviceDay(0) ? t('Encaissé aujourd’hui', 'Collected today') : t(`Encaissé, ${longDay(c.date).toLowerCase()}`, `Collected, ${longDay(c.date)}`), value: fmtMoney(c.total),
        side: [...received.map(([m, v]) => ({ label: lbl(METHOD_LABEL[m]), value: fmtMoney(v) })), { label: t('Encaissements', 'Payments'), value: c.count }],
      }));
      clear(dayCards).append(...[c.tabs ? unpaidCard(c.tabs) : null].filter(Boolean),
        h('div', { class: 'card' }, cardHead('cash', t('Espèces à remettre', 'Cash to hand over')), tillList(base, c.date, c.till, closing)),
        h('div', { class: 'card' }, cardHead('users', t('Ventes par serveur', 'Sales per server')), salesList(c.sales)),
        h('div', { class: 'card' }, cardHead('shield', t('Annulations, remises et offerts', 'Cancellations, discounts and free items')), sensitiveList(signedFor)));
    } catch (err) { toastError(err); }
  }
  dateInput.addEventListener('change', closing);
  await refresh();
  await closing();
  ctl.every(refresh, 8000);
}

/** What is still to be paid in the house, seen before closing: it never blocks the closing. */
function unpaidCard({ count, total, list }) {
  return h('div', { class: 'card till-unpaid' }, cardHead('receipt', t('Notes encore ouvertes', 'Tabs still open'), count ? badge(`${count} · ${fmtMoney(total)}`, 'warn') : null),
    count ? [h('p', { class: 'muted small' }, t('Pas encore payées : elles ne sont pas dans le total encaissé. Vous pouvez clôturer quand même.', 'Not paid yet: they are not in the total collected. You can still close.')),
      listRows(list.map((o) => ({ lead: tile(icon(o.counter ? 'cocktail' : 'table')), title: o.place, sub: [o.number, `${t('ouverte', 'open')} ${elapsed(o.openedAt)}`, o.server].filter(Boolean).join(' · '), value: fmtMoney(o.due) })))]
      : empty(t('Tout est payé.', 'Everything is paid.'), 'check'));
}

function printClosing(c) {
  openModal({
    title: t(`Clôture du ${fmtDate(c.date)}`, `Cash closing ${fmtDate(c.date)}`),
    body: h('div', { class: 'invoice' },
      h('p', {}, `${t('Total encaissé', 'Total collected')} : ${fmtMoney(c.total)} · ${c.count} ${t('paiements', 'payments')}`),
      h('table', {}, h('tbody', {}, ...Object.entries(c.byMethod).map(([m, v]) => h('tr', {}, h('td', {}, lbl(METHOD_LABEL[m])), h('td', { class: 'right' }, fmtMoney(v)))))),
      ...(c.tabs?.count ? [h('h4', {}, `${t('Notes encore ouvertes', 'Tabs still open')} : ${c.tabs.count} · ${fmtMoney(c.tabs.total)}`), h('table', {}, h('tbody', {}, ...c.tabs.list.map((o) => h('tr', {}, h('td', {}, `${o.place} · ${o.number}`), h('td', { class: 'right' }, fmtMoney(o.due))))))] : []),
      ...closingTables(c)),
    actions: [h('button', { class: 'btn btn-primary', type: 'button', onclick: () => window.print() }, icon('print'), t('Imprimer', 'Print'))],
  });
}

/* ============================================================================
   Invoices & printing
   ============================================================================ */
export function invoiceNode(inv, company) {
  return h('div', { class: 'invoice' },
    h('div', { class: 'gap', style: { justifyContent: 'space-between', alignItems: 'flex-start' } },
      h('div', {}, h('h2', { style: { color: '#4c1d95', marginBottom: '.2rem' } }, company.name),
        h('div', { class: 'small' }, company.address || ''), h('div', { class: 'small' }, company.phone || '')),
      h('div', { class: 'right' }, h('b', {}, t('FACTURE', 'INVOICE')), h('div', {}, inv.number), h('div', { class: 'small' }, fmtDateTime(inv.issuedAt)))),
    h('div', { class: 'mt small' },
      h('div', {}, `${t('Client', 'Customer')} : ${inv.customer?.name || inv.customName || t('Comptoir', 'Walk-in')}`),
      h('div', {}, `${inv.stay ? t('Séjour', 'Stay') : t('Commande', 'Order')} : ${inv.orderNumber} · ${placeOf(inv)}`),
      inv.stay ? h('div', {}, t(`Du ${fmtDate(inv.stay.checkin)} au ${fmtDate(inv.stay.checkout)}`, `${fmtDate(inv.stay.checkin)} to ${fmtDate(inv.stay.checkout)}`)) : null),
    h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, t('Article', 'Item')), h('th', { class: 'right' }, t('Qté', 'Qty')), h('th', { class: 'right' }, t('Prix', 'Price')), h('th', { class: 'right' }, t('Total', 'Total')))),
      h('tbody', {}, ...inv.lines.map((l) => h('tr', {}, h('td', {}, l.name), h('td', { class: 'right' }, l.qty), h('td', { class: 'right' }, fmtMoney(l.unitPrice)), h('td', { class: 'right' }, fmtMoney(l.total), cutLine(l)))))),
    h('div', { class: 'totals', style: { marginTop: '.8rem' } },
      inv.discount?.amount ? h('div', { class: 'row' }, h('span', {}, cutLabel(inv.discount)), h('span', {}, `− ${fmtMoney(inv.discount.amount)}`)) : null,
      h('div', { class: 'row' }, h('span', {}, t('Sous-total HT', 'Subtotal')), h('span', {}, fmtMoney(inv.subtotal))),
      h('div', { class: 'row' }, h('span', {}, `${t('TVA', 'Tax')} ${inv.taxRate || 0} %`), h('span', {}, fmtMoney(inv.tax))),
      h('div', { class: 'row grand' }, h('span', {}, t('Total TTC', 'Total incl. tax')), h('span', {}, fmtMoney(inv.total))),
      (inv.venues || []).map((x) => h('div', { class: 'row' }, h('span', {}, `${x.name} · ${x.number}`), h('span', {}, fmtMoney(x.amount)))),
      inv.venues?.length ? h('div', { class: 'row grand' }, h('span', {}, t('À payer', 'To pay')), h('span', {}, fmtMoney(inv.toPay))) : null,
      (inv.payments || []).map((p) => h('div', { class: 'row small' }, h('span', {}, `${lbl(METHOD_LABEL[p.method])}${p.room ? ` ${p.room}` : ''}`), h('span', {}, fmtMoney(p.amount)))),
      inv.change > 0 ? h('div', { class: 'row small' }, h('span', {}, t('Rendu', 'Change')), h('span', {}, fmtMoney(inv.change))) : null),
    h('p', { class: 'small muted mt' }, t('Merci de votre visite !', 'Thank you for your visit!')));
}

export async function printInvoice(ctx, id) {
  try {
    const inv = await get(`${apiBase(ctx.mod)}/invoices/${id}`);
    openModal({
      title: inv.number,
      wide: true,
      body: invoiceNode(inv, ctx.meta.company),
      actions: [
        h('button', { class: 'btn', type: 'button', onclick: () => printReceipt(invoiceReceipt(inv), ctx.meta.company, { logoUrl: receiptLogo(ctx.meta.company, ctx.mod.id) }) }, icon('receipt'), t('Ticket de caisse', 'Till receipt')),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: () => window.print() }, icon('print'), t('Imprimer en A4', 'Print A4'))],
    });
  } catch (err) { toastError(err); }
}

/* ============================================================================
   Guest reviews: read, answer, hide an abusive one
   ============================================================================ */
async function reviews(ctx) {
  const { content, mod } = ctx;
  const base = apiBase(mod);
  const canManage = can(ctx, `${mod.id}.manage`);
  const out = h('div', { class: 'stack' }, loading());
  let filter = 'all';
  const PAGE = 30;
  let shown = PAGE;
  const segs = [['all', t('Tous', 'All')], ['unanswered', t('À répondre', 'To answer')], ['low', t('3 étoiles ou moins', '3 stars or less')], ['hidden', t('Masqués', 'Hidden')]]
    .map(([k, label]) => {
      const el = h('button', { class: `seg${k === filter ? ' on' : ''}`, type: 'button', onclick: () => { filter = k; shown = PAGE; segs.forEach((x) => x.classList.toggle('on', x === el)); draw(); } }, label);
      return el;
    });
  const score = h('aside', {});
  content.append(pageHead(t('Avis clients', 'Guest reviews')),
    h('div', { class: 'rv-layout' }, score, h('div', { class: 'mg-stack' }, h('div', { class: 'segmented rv-filters' }, ...segs), out)));
  let data = null;
  const starsOf = (n) => h('span', { class: 'stars' }, ...[1, 2, 3, 4, 5].map((i) => h('span', { class: i <= n ? 'on' : '' }, '★')));

  async function load() {
    try { data = await get(`${base}/reviews`); draw(); } catch (err) { clear(out).append(empty(err.message)); }
  }
  function draw() {
    const items = data.items.filter((r) => filter === 'all' ? true
      : filter === 'unanswered' ? !r.reply?.text && !r.hidden
        : filter === 'low' ? r.rating <= 3 && !r.hidden : r.hidden);
    const max = Math.max(...data.distribution, 1);
    clear(score).append(h('div', { class: 'card rv-score' },
      h('div', { class: 'rv-big' }, h('b', {}, data.count ? data.average.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '—'),
        h('div', {}, starsOf(Math.round(data.average)), h('small', {}, t(`${data.count} avis`, `${data.count} review${data.count > 1 ? 's' : ''}`)))),
      h('div', { class: 'rv-bars' }, ...[5, 4, 3, 2, 1].map((n) => h('div', { title: t(`${data.distribution[n - 1]} avis à ${n} étoile${n > 1 ? 's' : ''}`, `${data.distribution[n - 1]} with ${n} star${n > 1 ? 's' : ''}`) },
        h('span', {}, String(n)), h('i', {}, h('span', { style: { width: `${(data.distribution[n - 1] / max) * 100}%` } })), h('small', {}, String(data.distribution[n - 1])))))));
    clear(out).append(
      items.length ? h('div', { class: 'review-list' }, ...items.slice(0, shown).map(card),
        items.length > shown ? h('button', { class: 'btn', type: 'button', style: { justifySelf: 'center' }, onclick: () => { shown += PAGE; draw(); } },
          t(`Voir plus d’avis (${items.length - shown} restants)`, `Show more reviews (${items.length - shown} left)`)) : null)
        : empty(data.items.length ? t('Aucun avis dans ce filtre.', 'No review in this filter.') : mod.id === 'rental' ? t('Aucun avis pour l’instant. Les clients de l’appli Sika en laissent un après leur location.', 'No review yet. Clients of the Sika app leave one after their rental.') : mod.id === 'hotel' ? t('Aucun avis pour l’instant. Les clients qui réservent dans l’appli Sika donnent leur avis après leur séjour.', 'No reviews yet. Guests who book in the Sika app review their stay once it is over.') : t('Aucun avis pour l’instant. Ils arriveront après les premières commandes servies par QR code.', 'No reviews yet. They will come after the first orders served by QR code.'), 'star'));
  }
  function card(r) {
    const replyBox = h('div', {});
    const openReply = () => {
      const area = h('textarea', { rows: 3, maxlength: 600, placeholder: t('Merci pour votre visite…', 'Thank you for your visit…') });
      area.value = r.reply?.text || '';
      const save = h('button', { class: 'btn btn-primary btn-sm', type: 'button' }, t('Publier la réponse', 'Post reply'));
      save.onclick = async () => {
        save.disabled = true;
        try { await post(`${base}/reviews/${r.id}/reply`, { text: area.value }); toast(t('Réponse publiée', 'Reply posted')); load(); } catch (err) { toastError(err); save.disabled = false; }
      };
      clear(replyBox).append(h('div', { class: 'review-reply-form' }, area,
        h('div', { class: 'gap', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn btn-sm', type: 'button', onclick: () => clear(replyBox) }, t('Annuler', 'Cancel')), save)));
      area.focus();
    };
    const toggle = async () => {
      try { await post(`${base}/reviews/${r.id}/visibility`, { hidden: !r.hidden }); toast(r.hidden ? t('Avis de nouveau visible', 'Review visible again') : t('Avis masqué', 'Review hidden')); load(); } catch (err) { toastError(err); }
    };
    const initials = (r.name || '?').split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
    return h('article', { class: `card review-card${r.hidden ? ' is-hidden' : ''}` },
      h('div', { class: 'review-head' },
        h('span', { class: 'avatar' }, initials),
        h('div', {}, h('b', {}, r.name || t('Client', 'Guest')), h('small', { class: 'muted' }, [r.tableName, fmtDateTime(r.createdAt), r.orderNumber].filter(Boolean).join(' · '))),
        starsOf(r.rating),
        r.hidden ? badge(t('Masqué', 'Hidden'), 'grey') : null),
      r.comment ? h('p', { class: 'review-text' }, r.comment) : h('p', { class: 'review-text muted' }, t('Note sans commentaire.', 'Rating without comment.')),
      r.reply?.text ? h('div', { class: 'review-reply' }, h('b', {}, t('Votre réponse', 'Your reply')), h('p', {}, r.reply.text)) : null,
      canManage ? h('div', { class: 'gap review-actions' },
        h('button', { class: `btn ${r.rating <= 3 && !r.reply?.text && !r.hidden ? 'btn-primary' : 'btn-soft'}`, type: 'button', onclick: openReply }, icon('chat'), r.reply?.text ? t('Modifier la réponse', 'Edit reply') : t('Répondre', 'Reply')),
        h('button', { class: 'btn', type: 'button', onclick: toggle }, r.hidden ? t('Afficher', 'Show') : t('Masquer', 'Hide'))) : null,
      replyBox);
  }
  await load();
}

/** Print the till receipt of an invoice (auto after payment, or again on demand). */
export async function ticketForInvoice(ctx, id) {
  try {
    const inv = await get(`${apiBase(ctx.mod)}/invoices/${id}`);
    printReceipt(invoiceReceipt(inv), ctx.meta.company, { logoUrl: receiptLogo(ctx.meta.company, ctx.mod.id) });
  } catch (err) { toastError(err); }
}

async function invoices(ctx) {
  const { content, mod } = ctx;
  const base = apiBase(mod);
  const host = h('div', {}, loading());
  const search = h('input', { type: 'search', placeholder: t('Rechercher une facture…', 'Search invoices…'), 'aria-label': t('Rechercher', 'Search') });
  let rows = [];
  content.append(pageHead(t('Factures', 'Invoices')),
    h('div', { class: 'mg-stack' }, h('div', { class: 'mg-tools' }, h('div', { class: 'search' }, icon('search'), search)), host));

  function draw() {
    const q = search.value.trim().toLowerCase();
    const list = rows.filter((r) => !q || `${r.number} ${r.customName || ''}`.toLowerCase().includes(q));
    if (!list.length) { clear(host).append(h('div', { class: 'card' }, empty(q ? t('Aucun résultat pour cette recherche.', 'No results for this search.') : t('Aucune facture pour l’instant.', 'No invoices yet.'), 'invoice'))); return; }
    const days = new Map();
    for (const r of list) { const d = serviceDayOf(r.createdAt); days.set(d, [...(days.get(d) || []), r]); }
    clear(host).append(h('div', { class: 'mg-stack' }, ...[...days].map(([d, items]) => h('section', { class: 'mg-group' },
      h('div', { class: 'mg-group-head' }, h('h3', {}, d === serviceDay() ? t('Aujourd’hui', 'Today') : dayTitle(d)), h('span', {}, fmtMoney(items.reduce((n, r) => n + (r.total || 0), 0)))),
      listRows(items.map((r) => ({
        lead: tile(icon('receipt')), title: r.number, sub: `${r.customName || t('Comptoir', 'Walk-in')} · ${fmtTime(r.createdAt)}`, value: fmtMoney(r.total), onclick: () => printInvoice(ctx, r.id),
        actions: [h('button', { class: 'icon-btn', type: 'button', title: t('Réimprimer le ticket de caisse', 'Reprint the till receipt'), 'aria-label': t(`Réimprimer le ticket ${r.number}`, `Reprint receipt ${r.number}`), onclick: () => ticketForInvoice(ctx, r.id) }, icon('print'))],
      })))))));
  }
  search.addEventListener('input', draw);
  try {
    rows = await get(`${base}/invoices`);
    rows.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    draw();
  } catch (err) { clear(host).append(empty(err.message)); }
}

/* ============================================================================
   QR codes for guests
   ============================================================================ */
async function qr(ctx) {
  const { content, mod, meta } = ctx;
  const base = apiBase(mod);
  const company = meta.company;
  const canManage = can(ctx, `${mod.id}.manage`);
  const canStyle = can(ctx, 'core.settings');
  const host = h('div', {}, loading());
  // Base URL printed in the QR codes: company setting, then server PUBLIC_URL, then this site.
  const origin = (company.publicUrl || meta.publicUrl || location.origin).replace(/\/+$/, '');
  const localOnly = /^https?:\/\/(localhost|127\.|\[::1\])/i.test(origin);
  const urlFor = (key) => `${origin}/t/${mod.id}/${company.id}/${key}`;
  const style = { ...DEFAULT_QR_STYLE, frame: company.accentColor || DEFAULT_QR_STYLE.frame, ...company.qrStyle };
  const fontCss = await ensureFont(company.theme?.font);
  let logoImg = null;
  if (company.hasLogo) logoImg = await loadImage(`/api/public/${mod.id}/${company.id}/image/brand/logo?v=${Date.now()}`).catch(() => null);

  content.append(...[pageHead(t('QR codes des tables', 'Table QR codes'),
    h('button', { class: 'btn btn-primary', type: 'button', onclick: () => printAll() }, icon('print'), t('Imprimer tous les QR', 'Print all QR codes'))),
  localOnly ? h('div', { class: 'card', style: { background: 'var(--warn-bg)', color: 'var(--warn)', marginBottom: '1rem' } },
    t('Ces QR codes pointent vers « localhost » : un téléphone ne pourra pas les ouvrir. Renseignez l’adresse du site (ou l’adresse IP de cet ordinateur sur le Wi-Fi) dans Mon établissement → Page client.',
      'These QR codes point to “localhost”: a phone cannot open them. Set the site address (or this computer’s Wi-Fi IP address) in My venue → Guest page.')) : null,
  company.qrOrdering === false ? h('div', { class: 'card', style: { background: 'var(--warn-bg)', color: 'var(--warn)', marginBottom: '1rem' } },
    t('La commande depuis la table est désactivée : les clients voient la carte mais ne peuvent pas commander.', 'Ordering from the table is turned off: guests see the menu but cannot order.')) : null,
  canStyle ? stylePanel() : null,
  host].filter(Boolean));

  let tables = [];
  async function load() {
    tables = await get(`${base}/qr-codes`);
    draw();
  }
  function draw() {
    clear(host).append(tables.length ? h('div', { class: 'qr-tables' }, ...tables.map((tb) => qrCard(tb))) : empty(t('Créez d’abord vos tables.', 'Create your tables first.'), 'qr'));
  }

  /* ---- QR look: template, dots, corners, colours, call to action, logo (same editor as the Appearance page) ---- */
  function stylePanel() {
    let timer = null;
    const preview = () => { clearTimeout(timer); timer = setTimeout(() => { if (tables.length) draw(); }, 80); };
    const save = h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: async () => {
      save.disabled = true;
      try {
        const updated = await api('PUT', '/api/company', { qrStyle: style });
        company.qrStyle = updated.qrStyle;
        toast(t('Style des QR enregistré', 'QR style saved'));
      } catch (err) { toastError(err); } finally { save.disabled = false; }
    } }, t('Enregistrer le style', 'Save style'));
    const body = h('div', { hidden: true }, qrStyleEditor(style, { hasLogo: !!logoImg, onChange: preview }),
      h('div', { class: 'gap', style: { marginTop: '1rem' } }, save,
        h('a', { class: 'btn btn-sm btn-ghost', href: '#/admin/appearance' }, icon('palette'), t('Couleurs de la page client', 'Guest page colours'))));
    const toggle = h('button', { class: 'btn btn-sm', type: 'button', onclick: () => {
      body.hidden = !body.hidden; toggle.lastChild.textContent = body.hidden ? t('Personnaliser', 'Customise') : t('Masquer', 'Hide');
    } }, icon('palette'), h('span', {}, t('Personnaliser', 'Customise')));
    return h('div', { class: 'card qr-style-panel', style: { marginBottom: '1rem' } },
      cardHead('palette', t('Apparence des QR codes', 'QR code look'), toggle),
      body);
  }
  /** The card of a table: a touch opens it large, with everything that can be done with it. */
  function qrCard(tb) {
    return h('button', { class: 'card qr-table', type: 'button', onclick: () => openQr(tb), 'aria-label': t(`QR code de ${tb.name}`, `QR code of ${tb.name}`) }, h('img', { src: render(tb), alt: '' }), h('b', {}, tb.name));
  }
  function openQr(tb) {
    const url = urlFor(tb.key);
    const m = openModal({
      title: tb.name,
      body: h('div', { class: 'qr-open' }, h('img', { src: render(tb), alt: t(`QR code de la table ${tb.name}`, `QR code for table ${tb.name}`) }),
        tb.regeneratedAt ? h('small', { class: 'muted' }, t(`Nouveau QR depuis le ${fmtDateTime(tb.regeneratedAt)}`, `New QR since ${fmtDateTime(tb.regeneratedAt)}`)) : null,
        h('div', { class: 'qr-acts' },
          h('button', { class: 'btn', type: 'button', onclick: () => copy(url) }, icon('doc'), t('Copier le lien', 'Copy link')),
          h('a', { class: 'btn', href: url, target: '_blank', rel: 'noopener' }, icon('eye'), t('Ouvrir', 'Open')))),
      actions: [canManage ? h('button', { class: 'btn btn-ghost mg-delete', type: 'button', onclick: () => revoke(tb).then((done) => { if (done) m.close(); }) }, icon('trash'), t('Révoquer', 'Revoke')) : null,
        h('button', { class: 'btn btn-primary', type: 'button', onclick: () => downloadPng(tb) }, icon('download'), t('Télécharger', 'Download'))].filter(Boolean),
    });
  }

  async function revoke(tb) {
    const ok = await confirmDialog(t(
      `Le QR code actuel de la table ${tb.name} ne fonctionnera plus (même s’il a été photographié ou copié). Un nouveau QR est créé : pensez à l’imprimer et à le remplacer sur la table.`,
      `The current QR code of table ${tb.name} will stop working (even if it was photographed or copied). A new one is created: print it and replace it on the table.`),
    { okLabel: t('Révoquer et créer un nouveau QR', 'Revoke and create a new QR') });
    if (!ok) return;
    try {
      const fresh = await post(`${base}/tables/${tb.id}/qr/regenerate`);
      Object.assign(tb, fresh);
      draw();
      toast(t(`Nouveau QR créé pour ${tb.name}. L’ancien est désactivé.`, `New QR created for ${tb.name}. The old one is disabled.`));
      return true;
    } catch (err) { toastError(err); }
  }

  /** Draws one table QR in the chosen template and returns a PNG data URL. */
  function render(tb, scale = QR_SCREEN) {
    return renderQrCard({ scale, url: urlFor(tb.key), venue: company.name, table: tb.name, style, logo: logoImg, fontCss });
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast(t('Lien copié', 'Link copied')); }
    catch { toast(text, 'ok'); }
  }

  async function downloadPng(tb) {
    const bytes = Uint8Array.from(atob(render(tb, QR_HD).split(',')[1]), (c) => c.charCodeAt(0));
    const file = new File([bytes], `QR-${company.name}-${tb.name}.png`.replace(/[^\w.-]+/g, '_'), { type: 'image/png' });
    // iPhone: its own sheet ("Save Image", Files, AirDrop, print…), with the full-size picture.
    if (isIOS && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (err) { if (err.name === 'AbortError') return; }
    }
    download(file.name, file);
  }

  function printAll() {
    openModal({
      title: t('QR codes des tables', 'Table QR codes'),
      wide: true,
      body: h('div', { class: `qr-print qr-print-${style.template}`, style: { '--qr-print-w': QR_TEMPLATES[style.template]?.printWidth || '70mm' } },
        ...tables.map((tb) => h('img', { src: render(tb, QR_PRINT), alt: tb.name }))),
      actions: [h('button', { class: 'btn btn-primary no-print', type: 'button', onclick: () => window.print() }, icon('print'), t('Imprimer', 'Print'))],
    });
  }

  await load();
}

/* ============================================================================
   Sales reports
   ============================================================================ */
/* ---- report building blocks ---- */
const change = (a, b) => (b > 0 ? ((a - b) / b) * 100 : null);
/** Best sellers: rank, name, quantity and revenue on two short lines (no repeated column titles). */
export function rankList(items) {
  const top = Math.max(1, ...items.map((p) => p.revenue));
  return h('ol', { class: 'rank-list' }, ...items.map((p, i) => h('li', { class: `rank-item${i < 3 ? ` top${i + 1}` : ''}` },
    h('span', { class: 'rank-n' }, String(i + 1)),
    h('div', { class: 'rank-main' },
      h('div', { class: 'rank-line' }, h('span', { class: 'rank-name' }, p.name), h('b', { class: 'rank-rev' }, fmtMoney(p.revenue))),
      h('div', { class: 'rank-sub' }, h('span', {}, sold(p.qty)), h('div', { class: 'share-bar' }, h('i', { style: { width: `${(p.revenue / top) * 100}%` } })))))));
}

async function reports(ctx) {
  const { content, mod } = ctx;
  const base = apiBase(mod);
  const from = h('input', { type: 'date', 'aria-label': t('Du', 'From'), value: serviceDay(-29) });
  const to = h('input', { type: 'date', 'aria-label': t('Au', 'To'), value: serviceDay(0) });
  const out = h('div', { class: 'stack' }, loading());
  let current = null;

  const presets = [
    [t('Aujourd’hui', 'Today'), 0, 0],
    [t('7 jours', '7 days'), -6, 0],
    [t('30 jours', '30 days'), -29, 0],
    [t('Ce mois', 'This month'), null, 0],
  ];
  const range = dateRange(from, to, () => custom());
  const presetEls = presets.map(([label, a, b]) => {
    const el = h('button', { class: `seg${a === -29 ? ' on' : ''}`, type: 'button', onclick: () => {
      from.value = a === null ? `${serviceDay().slice(0, 7)}-01` : serviceDay(a);
      to.value = serviceDay(b);
      range.update();
      presetEls.forEach((x) => x.classList.toggle('on', x === el));
      load();
    } }, label);
    return el;
  });
  const custom = () => { presetEls.forEach((x) => x.classList.remove('on')); load(); };
  content.append(pageHead(t('Rapports', 'Reports'),
    h('button', { class: 'btn', type: 'button', onclick: exportCsv }, icon('doc'), t('Exporter CSV', 'Export CSV'))),
    h('div', { class: 'toolbar' },
      h('div', { class: 'segmented' }, ...presetEls),
      range),
    out);

  async function load() {
    try {
      const detailed = hasFeature('advanced_charts');
      current = await get(`${base}/reports?from=${from.value}&to=${to.value}${detailed ? '&compare=1' : ''}`);
      const signedFor = await get(`${base}/sensitive?from=${from.value}&to=${to.value}`);
      const r = current;
      // Every day of the period, sold or not, so a quiet day shows as a gap rather than disappearing.
      const sold = new Map(r.byDay.map((d) => [d.date, d.revenue]));
      const days = daysBetween(r.from || from.value, r.to || to.value);
      // The same day of the period before, behind the line.
      const prev = r.previous ? daysBetween(r.previous.from, r.previous.to) : [];
      const prevSold = new Map((r.previous?.byDay || []).map((d) => [d.date, d.revenue]));
      const before = new Map(prevSold.size && prev.length === days.length ? days.map((d, i) => [d, prevSold.get(prev[i]) || 0]) : []);
      const dayBars = days.length <= 62 ? days.map((d) => ({ label: dayMonth(d), title: longDay(d), value: sold.get(d) || 0, before: before.get(d) })) : r.byDay.map((d) => ({ label: dayMonth(d.date), title: longDay(d.date), value: d.revenue }));
      clear(out).append(
        hero({
          label: t('Chiffre d’affaires TTC', 'Revenue incl. tax'), value: fmtMoney(r.revenue),
          trend: r.previous ? change(r.revenue, r.previous.revenue) : null, note: r.previous && r.previous.revenue ? t('par rapport à la période d’avant', 'against the period before') : null,
          side: [{ label: t('Factures', 'Invoices'), value: r.orders }, { label: t('Panier moyen', 'Average ticket'), value: fmtMoney(r.avgTicket) }, { label: t('TVA collectée', 'Tax collected'), value: fmtMoney(r.tax) }],
        }),
        r.byDay.length && dayBars.length > 1 ? h('div', { class: 'card' }, cardHead('trend', t('Ventes par jour', 'Sales by day')), areaChart(dayBars, before.size ? { name: t('Cette période', 'This period'), beforeName: t('Période d’avant', 'Period before') } : {})) : null,
        facts([
          r.previous ? { icon: 'receipt', label: t('Commandes', 'Orders'), value: fmtNum(r.orders), note: trendChip(change(r.orders, r.previous.orders)) } : null,
          { icon: 'tag', label: t('Remises et offerts', 'Discounts and free items'), value: fmtMoney(r.discounts?.total || 0) },
          { icon: 'close', label: t('Commandes annulées', 'Cancelled orders'), value: r.cancelled },
          r.byCategory[0] ? { icon: 'layers', label: t('Meilleure catégorie', 'Best category'), value: r.byCategory[0].name, note: fmtMoney(r.byCategory[0].revenue) } : null]),
        r.orders ? h('div', { class: 'fig-two' },
          h('div', { class: 'card' }, cardHead('wallet', t('Modes de paiement', 'Payment methods')),
            payMethods(Object.entries(r.byPayment).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([m, v]) => ({ key: m, value: v })))),
          peakHours(r)) : null,
        r.byPlace && r.orders ? h('div', { class: 'card' }, cardHead('cocktail', t('Où c’est vendu', 'Where it sells')),
          listRows(placeRows(r).map(([ic, name, x]) => ({ lead: tile(icon(ic)), title: name, sub: t(`${fmtNum(x.orders)} ${x.orders > 1 ? 'commandes' : 'commande'}`, `${fmtNum(x.orders)} ${x.orders > 1 ? 'orders' : 'order'}`), value: fmtMoney(x.revenue) })))) : null,
        r.previous ? detailedCharts(r) : null,
        h('div', { class: 'card' }, cardHead('users', t('Ventes par serveur', 'Sales per server')),
          r.byPerson?.people.length ? salesList(r.byPerson) : empty(t('Aucune vente sur la période.', 'No sales in this period.'), 'users')),
        h('div', { class: 'card' }, cardHead('star', t('Meilleures ventes', 'Best sellers')),
          r.topProducts.length ? rankList(r.topProducts) : empty(t('Aucun article vendu.', 'No items sold.'), 'tag')),
        h('div', { class: 'card' }, cardHead('shield', t('Annulations, remises et offerts', 'Cancellations, discounts and free items')), sensitiveList(signedFor, { days: true })),
      );
    } catch (err) { toastError(err); }
  }

  /** Tables, counter, takeaway, delivery: those that sold something. */
  const placeRows = (r) => [['table', t('Tables', 'Tables'), 'table'], ['cocktail', t('Comptoir', 'Counter'), 'counter'], ['bag', t('À emporter', 'Takeaway'), 'takeaway'], ['scooter', t('Livraison', 'Delivery'), 'delivery']]
    .map(([ic, name, k]) => [ic, name, r.byPlace[k]]).filter(([, , x]) => x.orders);

  /** Only the opening hours that had orders, from the first to the last of the service (it starts at 6 a.m.). */
  function peakHours(r) {
    const hours = Array.from({ length: 24 }, (_, i) => r.byHour[(i + 6) % 24]);
    const busy = hours.map((x, i) => (x.orders > 0 ? i : -1)).filter((i) => i >= 0);
    const span = hours.slice(Math.max(0, busy[0] - 2), busy.at(-1) + 3);
    return h('div', { class: 'card' }, cardHead('clock', t('Heures de pointe', 'Peak hours')),
      columns(span.map((x) => ({ label: t(`${x.hour} h`, `${x.hour}:00`), value: x.orders })), { format: (n) => t(`${fmtNum(n)} ${n > 1 ? 'commandes' : 'commande'}`, `${fmtNum(n)} ${n > 1 ? 'orders' : 'order'}`), height: 180 }));
  }

  /** Premium: weekdays and categories (the period before is behind the sales line). */
  function detailedCharts(r) {
    const wdName = (d) => new Date(Date.UTC(2024, 0, 7 + d, 12)).toLocaleDateString(t('fr-FR', 'en-GB'), { weekday: 'short' }).replace('.', '');
    return h('div', { class: 'fig-two' },
      h('div', { class: 'card' }, cardHead('calendar', t('Moyenne par jour de la semaine', 'Average by weekday')),
        columns([1, 2, 3, 4, 5, 6, 0].map((d) => { const w = r.byWeekday[d]; return { label: wdName(d), value: w.days ? w.revenue / w.days : 0 }; }), { height: 180 })),
      h('div', { class: 'card' }, cardHead('layers', t('Ventes par catégorie', 'Sales by category')),
        r.byCategory.length ? splitBar(r.byCategory.map((c) => ({ name: c.name, value: c.revenue }))) : empty(t('Aucune vente.', 'No sales.'), 'chart')));
  }

  function exportCsv() {
    if (!current) return;
    const lines = [[t('Date', 'Date'), t('Factures', 'Invoices'), t('Chiffre d’affaires', 'Revenue')].map(csvEscape).join(',')];
    current.byDay.forEach((d) => lines.push([d.date, d.orders, d.revenue].map(csvEscape).join(',')));
    lines.push('');
    lines.push([t('Produit', 'Product'), t('Quantité', 'Quantity'), t('Chiffre d’affaires', 'Revenue')].map(csvEscape).join(','));
    current.topProducts.forEach((p) => lines.push([p.name, p.qty, p.revenue].map(csvEscape).join(',')));
    if (current.byPlace) lines.push('', [t('Lieu de vente', 'Where'), t('Commandes', 'Orders'), t('Chiffre d’affaires', 'Revenue')].map(csvEscape).join(','), ...placeRows(current).map(([, name, x]) => [name, x.orders, x.revenue].map(csvEscape).join(',')));
    if (current.byPerson?.people.length) lines.push('', ...salesRows(current.byPerson).map((r) => r.map(csvEscape).join(',')));
    download(`rapport-${from.value}_${to.value}.csv`, new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
  }

  await load();
}

// Exported for role-specific dashboards that want the same role label.
export const roleLabel = (role) => lbl(ROLE_LABEL[role]) || role;

