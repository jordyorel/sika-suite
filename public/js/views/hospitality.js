// Restaurant & bar operations: dashboard, table plan, order taking (POS), kitchen display,
// cashier (split payments, cash closing), QR codes for guests, invoices and sales reports.
import { api, get, post, patch, state, t, lbl, unitLabel, fmtMoney, fmtDate, fmtDateTime, fmtTime, elapsed, serviceDay, placeOf, METHOD_LABEL, ROLE_LABEL } from '../core.js';
import { printReceipt, printKitchen, giveReceipt, receiptChoice, cashDrawer, invoiceReceipt, momoReceipt, partialReceipt, refundReceipt, offlineReceipt, receiptSettings, receiptLogo } from '../receipt.js';
import { hasDevice, hasPrinter } from '../printer.js';
import { h, icon, pageHead, kpi, kpiValue, dateRange, badge, empty, loading, toast, toastError, openModal, clear, table, confirmDialog, download, csvEscape, carousel } from '../ui.js';
import { NAV, canUse, canOpen } from './nav.js';
import { hasFeature } from './subscription.js';
import { lineChart, trend } from './growth.js';
import { renderQrCard, ensureFont, loadImage, DEFAULT_QR_STYLE, QR_HD, QR_PRINT, QR_SCREEN, QR_TEMPLATES } from '../qr-card.js';
import { qrStyleEditor } from './appearance.js';
import { pushPrompt } from '../push.js';
import { isIOS } from '../platform.js';
import { keepOrder, keepPayment, pendingOrders, pendingPaid } from '../offline.js';
import { onScreen, signed } from '../sign.js';
import { assignTables } from './team.js';
import { cutLabel, ticketLines, ticketCut } from '../discount.js';
import { serviceBoard, takeOrder } from './service.js';
import { printSent, printsAlone, markPrinted } from '../tickets.js';
import { tillList, salesList, salesTable, salesRows, closingTables } from './people.js';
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
  const map = { dashboard, plan, pos, kitchen: (c) => kitchen(c, 'kitchen'), bar: (c) => kitchen(c, 'bar'), watch: (c) => kitchen(c, 'watch'), cashier, qr, invoices, reports, reviews };
  return map[ctx.page](ctx);
}

const can = (ctx, p) => canUse(ctx.meta.user.perms, p);

/* ============================================================================
   Dashboard
   ============================================================================ */
async function dashboard(ctx) {
  const { content, mod, meta, ctl } = ctx;
  const base = apiBase(mod);
  const kpiGrid = h('div', { class: 'kpis kpis-4' }, loading());
  const salesCard = h('div', { class: 'card' }, loading());
  const stockCard = h('div', { class: 'card' }, loading());
  const openCard = h('div', { class: 'card' }, loading());

  content.append(
    pageHead(`${t('Bonjour', 'Hello')}, ${first(meta.user.name)}`,
      h('a', { class: 'btn btn-primary', href: `#/app/${mod.id}/pos` }, icon('cart'), t('Prendre une commande', 'Take an order'))),
    // The monthly review is ready on the 1st: shown on the dashboard for the first days of the month.
    new Date().getDate() <= 10 && hasFeature('monthly_review') && can(ctx, `${mod.id}.reports`)
      ? h('a', { class: 'notice', href: `#/app/${mod.id}/review`, style: { textDecoration: 'none' } }, icon('doc'),
        h('span', {}, h('b', {}, t('Votre bilan du mois dernier est prêt. ', 'Last month’s review is ready. ')), t('Chiffres, comparaison et conseils pour ce mois-ci.', 'Figures, comparison and advice for this month.')))
      : '',
    dashSlides(ctx),
    kpiGrid,
    pushPrompt(),
    h('div', { class: 'grid-2' }, salesCard, stockCard),
    openCard);

  async function refresh() {
    try {
      const s = await get(`${base}/summary`);
      // A figure links to its screen only if this user may open it (role and offer).
      const pageFor = (key) => {
        const page = key === 'kitchen' && !meta.company.profile?.kitchen ? 'bar' : KPI_PAGE[key];
        if (!page || !canOpen(mod, page, meta.user.perms)) return null;
        const feature = (NAV[mod.id] || []).find((x) => (x.coll || x.page) === page)?.feature || mod.collections[page]?.locked?.feature;
        if (feature && !hasFeature(feature)) return null;
        return `#/app/${mod.id}/${page}`;
      };
      clear(kpiGrid).append(...s.kpis.map((k) => kpi({
        label: lbl(k.label), value: k.money ? fmtMoney(k.value) : k.value, alert: k.alert, iconName: KPI_ICON[k.key], href: pageFor(k.key),
      })));
      clear(stockCard).append(
        h('div', { class: 'card-head' }, h('h3', {}, t('Alertes de stock', 'Stock alerts'))),
        s.lowStockItems.length
          ? h('div', { class: 'stack' }, ...s.lowStockItems.map((i) => h('div', { class: 'gap', style: { justifyContent: 'space-between' } },
            h('span', {}, i.name), badge(`${i.qty} ${unitLabel(i.unit, i.qty)} · ${t('seuil', 'min')} ${i.minQty}`, 'danger'))))
          : h('p', { class: 'muted' }, t('Tous les stocks sont au-dessus du seuil.', 'All stock levels are above threshold.')));
    } catch (err) { toastError(err); }

    if (can(ctx, `${mod.id}.reports`) && hasFeature('reports')) {
      try {
        const rep = await get(`${base}/reports?from=${serviceDay(-6)}&to=${serviceDay(0)}`);
        const byDay = new Map(rep.byDay.map((d) => [d.date, d.revenue]));
        const days = [...Array(7)].map((_, i) => serviceDay(i - 6));
        clear(salesCard).append(
          h('div', { class: 'card-head' }, h('h3', {}, t('Ventes des 7 derniers jours', 'Sales, last 7 days')),
            h('span', { class: 'muted small' }, fmtMoney(rep.revenue))),
          barChart(days.map((d) => ({ label: dayShort(d), value: byDay.get(d) || 0 }))));
      } catch (err) { toastError(err); }
    } else {
      clear(salesCard).append(h('h3', {}, t('Ventes', 'Sales')), h('p', { class: 'muted' }, t('Les rapports sont réservés au management.', 'Reports are reserved for management.')));
    }

    try {
      const open = await get(`${base}/orders?status=open`);
      clear(openCard).append(
        h('div', { class: 'card-head' }, h('h3', {}, t('Commandes ouvertes', 'Open orders'))),
        open.length
          ? table([
            { label: t('Commande', 'Order'), render: (o) => o.number },
            { label: t('Lieu', 'Place'), render: placeOf },
            { label: t('Articles', 'Items'), render: (o) => o.items.filter((i) => i.status !== 'cancelled').reduce((n, i) => n + i.qty, 0) },
            { label: t('Ouverte', 'Opened'), render: (o) => `${fmtTime(o.openedAt)} · ${elapsed(o.openedAt)}` },
            { label: t('État', 'State'), render: (o) => (servedAll(o) ? badge(t('Servie · à encaisser', 'Served · to collect'), 'warn') : badge(t('En cours', 'In progress'))) },
            { label: t('Total', 'Total'), className: 'right', render: (o) => fmtMoney(o.total) },
          ], open)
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

export function barChart(items) {
  const max = Math.max(1, ...items.map((i) => i.value));
  // Many bars (e.g. 30 days): values move to the tooltip and only a few dates stay, so nothing overlaps.
  const dense = items.length > 14;
  const step = dense ? Math.ceil(items.length / 8) : 1;
  return h('div', { class: `bar-chart${dense ? ' dense' : ''}`, role: 'img', 'aria-label': t('Graphique des ventes', 'Sales chart') },
    ...items.map((i, k) => h('div', { class: 'col', title: `${i.label} · ${compact(i.value)}` },
      h('div', { class: 'bar', style: { height: `${Math.max(3, (i.value / max) * 100)}%` } },
        i.value > 0 && !dense ? h('span', {}, compact(i.value)) : null),
      h('div', { class: 'lbl' }, (items.length - 1 - k) % step === 0 ? i.label : '\u00a0'))));
}
const compact = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : `${Math.round(n)}`);

/* ============================================================================
   Table plan
   ============================================================================ */
async function plan(ctx) {
  const { content, mod, ctl } = ctx;
  const base = apiBase(mod);
  const host = h('div', { class: 'floor-tables' }, loading());
  const board = onScreen() && can(ctx, `${mod.id}.serve`) ? serviceBoard(mod.id, { onChange: () => refresh() }) : null;
  const counter = h('span', { class: 'badge' });
  const legend = h('div', { class: 'legend' },
    h('span', {}, h('i', { style: { background: '#10b981' } }), t('Libre', 'Free')),
    h('span', {}, h('i', { style: { background: '#a78bfa' } }), t('Occupée', 'Occupied')),
    h('span', {}, h('i', { style: { background: '#f0abfc' } }), 'VIP'),
    counter);
  content.append(pageHead(t('Plan des tables', 'Table plan'),
    onScreen() && can(ctx, `${mod.id}.pos`) ? h('a', { class: 'btn', href: `#/app/${mod.id}/pos` }, icon('bag'), t('À emporter', 'Takeaway')) : null,
    !onScreen() && mod.collections.staff?.canWrite ? h('button', { class: 'btn', type: 'button', onclick: () => assignTables(ctx, { onDone: refresh }) }, icon('users'), t('Attribuer les tables', 'Assign tables')) : null,
    legend), board ? h('div', { class: 'floor' }, board.el, host) : host);
  // The names to sign with are kept on the device: they still show without network.
  if (onScreen()) for (const p of ['order', 'manager']) get(`${base}/signers?for=${p}`).catch(() => {});

  // A free table opens order taking; an occupied one opens its sheet first (what was ordered,
  // what is ready to serve, the bill), since that is what the floor team usually comes to check.
  let tablesNow = [];
  /** What is waiting on a table: not started yet first, then ready to serve, then under way. */
  const todoTags = (tb) => [
    tb.todo?.new ? h('span', { class: 'ttodo new' }, icon('bell'), t(`${tb.todo.new} à préparer`, `${tb.todo.new} to prepare`)) : null,
    tb.todo?.ready ? h('span', { class: 'ttodo ready' }, icon('check'), t(`${tb.todo.ready} à servir`, `${tb.todo.ready} to serve`)) : null,
    tb.todo?.preparing ? h('span', { class: 'ttodo preparing' }, icon('clock'), t(`${tb.todo.preparing} en préparation`, `${tb.todo.preparing} being prepared`)) : null];
  const hasOrder = (tb) => !!(tb.orderId || tb.paidOrderIds?.length);
  const tile = (tb) => h('a', {
    class: `table-tile ${tb.status}${tb.vip ? ' vip' : ''}${tb.todo?.new ? ' todo' : ''}`,
    href: `#/app/${mod.id}/pos?table=${tb.id}`,
    onclick: hasOrder(tb) ? (e) => { e.preventDefault(); tableSheet(ctx, tb, tablesNow, refresh); } : null,
    'aria-label': `${tb.name} — ${tb.status === 'free' ? t('libre', 'free') : t('occupée', 'occupied')}`,
  },
    tb.vip ? h('span', { class: 'vip-tag' }, 'VIP') : null,
    h('span', { class: 'tname' }, tb.name),
    tb.staffName ? h('span', { class: 'twaiter' }, icon('users'), tb.staffName) : tb.nobody ? h('span', { class: 'ttodo nobody' }, t('Sans serveur', 'No waiter')) : null,
    h('span', { class: 'tmeta' }, `${tb.seats || 0} ${t('pers.', 'seats')}`),
    tb.status === 'occupied' && !hasOrder(tb)
      ? [h('span', { class: 'tmeta' }, t('Client présent', 'Guest here')), h('span', { class: 'tmeta' }, t('Pas de commande en cours', 'No open order'))]
      : tb.status === 'occupied'
      ? [tb.orderId ? h('span', { class: 'tmeta' }, `${tb.orderNumber} · ${elapsed(tb.openedAt)}`) : null,
        ...todoTags(tb),
        tb.bottles ? h('span', { class: 'tmeta tbottles' }, icon('bottle'), t(`${tb.bottles} bouteille${tb.bottles > 1 ? 's' : ''}`, `${tb.bottles} bottle${tb.bottles > 1 ? 's' : ''}`)) : null,
        h('span', { class: 'amount' }, tb.orderId ? fmtMoney(tb.total) : t('Déjà payée', 'Already paid'))]
      : h('span', { class: 'tmeta' }, t('Libre', 'Free')),
    tb.takeaway ? h('span', { class: 'ttodo bag' }, icon('bag'), t(`${tb.takeaway} à emporter`, `${tb.takeaway} takeaway`)) : null);

  async function refresh() {
    try {
      const tables = await get(`${base}/plan`);
      tablesNow = tables;
      if (!tables.length) {
        clear(host).append(empty(t('Aucune table. Créez vos tables dans le catalogue.', 'No tables yet. Create them in the catalogue.'), 'table'),
          h('div', { class: 'center' }, h('a', { class: 'btn btn-primary', href: `#/app/${mod.id}/tables` }, icon('plus'), t('Créer des tables', 'Create tables'))));
        return;
      }
      const zones = new Map();
      for (const tb of tables) {
        const key = tb.zone || t('Salle principale', 'Main room');
        if (!zones.has(key)) zones.set(key, []);
        zones.get(key).push(tb);
      }
      const occupied = tables.filter((x) => x.status === 'occupied').length;
      counter.textContent = `${occupied}/${tables.length} ${t('occupées', 'occupied')}`;
      clear(host).append(...[...zones].map(([zone, list]) => h('section', {},
        h('div', { class: 'zone-title' }, zone),
        h('div', { class: 'tables-grid' }, ...list.map(tile)))));
    } catch (err) { clear(host).append(empty(err.message)); }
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
async function tableSheet(ctx, tb, tables, onChange) {
  const { mod } = ctx;
  const base = apiBase(mod);
  const canServe = can(ctx, `${mod.id}.serve`) || can(ctx, `${mod.id}.cash`);
  const canCash = can(ctx, `${mod.id}.cash`);
  const canPos = can(ctx, `${mod.id}.pos`);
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
    if (!await confirmDialog(t('Tout a été servi à cette table ? Les articles quittent la cuisine et le bar, et le client les voit comme servis.', 'Has everything been served at this table? The items leave the kitchen and the bar, and the guest sees them as served.'))) return;
    try { await post(`${base}/orders/${of.id}/served`, {}); await load(); onChange?.(); } catch (err) { toastError(err); }
  }
  /** The bill on screen, to show the guests; printing is one more tap (till printer or browser). */
  function showBill() {
    const live = order.items.filter((i) => i.status !== 'cancelled');
    const due = Math.max(0, round2(order.total - (order.paidAmount || 0)));
    const c = ctx.meta.company;
    openModal({
      title: t(`Addition · ${order.tableName}`, `Bill · ${order.tableName}`),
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
      place: order.tableName, order: order.number,
      lines: ticketLines(live), ...ticketCut(order),
      subtotal: order.subtotal, tax: order.tax, taxRate: ctx.meta.company.taxRate, total: order.total,
      payments: (order.paid || []).map((p) => ({ label: lbl(METHOD_LABEL[p.method]) || p.method, amount: p.amount })),
      remaining: Math.max(0, round2(order.total - (order.paidAmount || 0))), change: 0,
    }, ctx.meta.company, { logoUrl: receiptLogo(ctx.meta.company, mod.id) });
  }
  function moveTo() {
    const free = tables.filter((x) => !x.orderId && !x.paidOrderIds?.length); // the guests may already have scanned their new table
    if (!free.length) return toast(t('Aucune table libre pour le moment.', 'No free table right now.'), 'err');
    const sel = h('select', {}, ...free.map((x) => h('option', { value: x.id }, x.zone ? `${x.name} · ${x.zone}` : x.name)));
    const mm = openModal({
      title: t(`Déplacer ${order.tableName}`, `Move ${order.tableName}`),
      body: h('div', { class: 'stack' }, h('p', { class: 'muted small', style: { margin: 0 } }, t('Toute la commande suit les clients vers la nouvelle table.', 'The whole order follows the guests to the new table.')),
        h('label', { class: 'field' }, t('Nouvelle table', 'New table'), sel)),
      actions: [h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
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
        order.staffName || order.customerName ? h('span', { class: 'muted' }, [order.staffName, order.customerName].filter(Boolean).join(' · ')) : null),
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
        canPos ? h('a', { class: 'btn btn-primary', href: `#/app/${mod.id}/pos?table=${order.tableId}`, onclick: () => m.close() }, icon('plus'), closed ? t('Nouvelle commande', 'New order') : t('Ajouter des articles', 'Add items')) : null,
        canCash && left(order).length ? h('button', { class: 'btn', type: 'button', onclick: () => allServed(order) }, icon('check'), t('Tout est servi', 'All served')) : null,
        h('button', { class: 'btn', type: 'button', onclick: showBill }, icon('receipt'), t('Addition', 'Bill')),
        canCash && due > 0 ? h('button', { class: 'btn btn-soft', type: 'button', onclick: () => { m.close(); openPayment(ctx, order.id, { order, onDone: onChange }); } }, icon('cash'), t('Encaisser', 'Take payment')) : null,
        canCash && toClose(order) ? h('button', { class: 'btn btn-soft', type: 'button', onclick: () => { m.close(); closeFree(ctx, order, onChange); } }, icon('check'), t('Clôturer', 'Close')) : null,
        canManage(ctx, order) ? h('button', { class: 'btn', type: 'button', onclick: () => managerActions(ctx, order, afterManager) }, icon('lock'), t('Actions du gérant', 'Manager actions')) : null,
        !closed && (canPos || canCash) ? h('button', { class: 'btn btn-ghost', type: 'button', onclick: moveTo }, icon('table'), t('Changer de table', 'Move table')) : null));
  }
  await load();
}

/* ============================================================================
   Order taking (POS)
   ============================================================================ */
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
    tableId: query.table || 'takeaway',
    plan: [], products: [], categories: [], order: null, cat: 'all',
    delivery: { name: '', phone: '', address: '', fee: '' },
    from: null, // takeaway: the table where the guest waits, { counter: true, name } at the counter, null until chosen
  };
  if (S.tableId === 'delivery' && !hasFeature('delivery')) S.tableId = 'takeaway';
  const tabsEl = h('div', { class: 'chips wrap', role: 'tablist', 'aria-label': t('Tables', 'Tables') });
  const fromEl = h('div', { class: 'packed hidden' });
  const catsEl = h('div', { class: 'chips', role: 'tablist', 'aria-label': t('Catégories', 'Categories') });
  const productsEl = h('div', { class: 'product-groups' }, loading());
  const ticketEl = h('aside', { class: 'card ticket', id: 'ticket' }, loading());
  // Phone / tablet: the ticket sits below the whole menu, so a bar stays at the bottom of the
  // screen with the count and the total; one tap jumps to the ticket to send the order.
  const cartBar = h('button', { class: 'cart-bar hidden', type: 'button', onclick: () => ticketEl.scrollIntoView({ behavior: 'smooth', block: 'start' }) });

  content.append(h('div', { class: 'pos' },
    h('div', { class: 'stack' },
      shared ? null : h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Table ou emporter', 'Table or takeaway'))), tabsEl),
      fromEl,
      h('div', { class: 'card' }, catsEl, h('div', { class: 'mt' }, productsEl))),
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
      const on = tabsEl.querySelector('.chip.on');
      if (on && tabsEl.scrollWidth > tabsEl.clientWidth) tabsEl.scrollLeft = on.offsetLeft - (tabsEl.clientWidth - on.offsetWidth) / 2;
    });
    clear(tabsEl).append(
      h('button', { class: `chip${S.tableId === 'takeaway' ? ' on' : ''}`, type: 'button', role: 'tab', 'aria-selected': S.tableId === 'takeaway', onclick: () => select('takeaway') }, t('À emporter', 'Takeaway')),
      hasFeature('delivery') ? h('button', { class: `chip${isDelivery() ? ' on' : ''}`, type: 'button', role: 'tab', 'aria-selected': isDelivery(), onclick: () => select('delivery') }, icon('scooter'), t('Livraison', 'Delivery')) : null,
      ...S.plan.map((tb) => h('button', {
        class: `chip ${tb.status === 'occupied' ? 'table-occ' : 'table-free'}${S.tableId === tb.id ? ' on' : ''}`,
        type: 'button', role: 'tab', 'aria-selected': S.tableId === tb.id, onclick: () => select(tb.id),
      }, tb.name, tb.todo?.new ? h('span', { class: 'chip-todo', title: t('À préparer', 'To prepare') }, String(tb.todo.new)) : null)));
  }

  function renderCats() {
    clear(catsEl).append(
      h('button', { class: `chip${S.cat === 'all' ? ' on' : ''}`, type: 'button', onclick: () => { S.cat = 'all'; renderCats(); renderProducts(); } }, t('Tout', 'All')),
      ...S.categories.map((c) => h('button', { class: `chip${S.cat === c.id ? ' on' : ''}`, type: 'button', onclick: () => { S.cat = c.id; renderCats(); renderProducts(); } }, c.name)));
  }

  /** Why a product cannot be ordered now, as written on its tile ('' when it can). */
  const gone = (p) => (!p.available ? t('Indisponible', 'Unavailable') : p.stockLeft != null && p.stockLeft < 1 ? t('Épuisé', 'Sold out') : '');
  /** One more of this product: refused when the stock does not allow it. */
  function oneMore(productId) {
    const p = S.products.find((x) => x.id === productId);
    const have = cart().filter((l) => l.productId === productId).reduce((s, l) => s + l.qty, 0);
    if (!p || p.stockLeft == null || have < p.stockLeft) return true;
    toast(p.stockLeft < 1 ? t(`${p.name} est épuisé.`, `${p.name} is sold out.`) : t(`Il ne reste que ${p.stockLeft} « ${p.name} ».`, `Only ${p.stockLeft} “${p.name}” left.`), 'err');
    return false;
  }

  function renderProducts() {
    const list = S.products.filter((p) => S.cat === 'all' || p.categoryId === S.cat);
    const inCart = new Map(cart().map((l) => [l.productId, l.qty]));
    const photoUrl = (p) => (p.photo?.hasData || p.photo?.data
      ? `/api/public/${mod.id}/${company.id}/image/product/${p.id}?v=${encodeURIComponent(p.updatedAt || '')}` : null);
    const tile = (p) => h('button', {
      class: `product${photoUrl(p) ? ' has-photo' : ''}${inCart.get(p.id) ? ' in-cart' : ''}${gone(p) ? ' out' : ''}`, type: 'button', disabled: !!gone(p), onclick: () => addToCart(p),
      'aria-label': `${p.name} ${gone(p) || fmtMoney(p.price)}`,
    }, photoUrl(p) ? h('img', { src: photoUrl(p), alt: '', loading: 'lazy' }) : null,
    inCart.get(p.id) ? h('span', { class: 'product-qty' }, String(inCart.get(p.id))) : null,
    h('b', {}, p.name), gone(p) ? h('span', { class: 'product-out' }, gone(p)) : h('span', { class: 'price' }, fmtMoney(p.price)),
    !gone(p) && p.stockLeft != null && p.stockLeft < 10 ? h('small', { class: 'product-left' }, t(`Reste ${p.stockLeft}`, `${p.stockLeft} left`)) : null);
    if (!list.length) { clear(productsEl).append(empty(t('Aucun produit dans cette catégorie.', 'No products in this category.'), 'tag')); return; }
    // "All": one block per category, in menu order, so the waiter finds a dish by where it sits on the menu.
    const groups = S.cat === 'all'
      ? [...S.categories.map((c) => ({ name: c.name, items: list.filter((p) => p.categoryId === c.id) })),
        { name: t('Autres', 'Other'), items: list.filter((p) => !S.categories.some((c) => c.id === p.categoryId)) }].filter((g) => g.items.length)
      : [{ name: null, items: list }];
    clear(productsEl).append(...groups.map((g) => h('section', { class: 'product-group' },
      g.name ? h('h4', {}, g.name, h('span', {}, String(g.items.length))) : null,
      h('div', { class: 'products' }, ...g.items.map(tile)))));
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
    const title = isDelivery() ? t('Livraison', 'Delivery') : isTakeaway() ? placeOf(packed()) : `${tb?.name || ''}`;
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
        (order ? null : h('p', { class: 'muted small' }, t('Ajoutez des produits depuis le catalogue.', 'Add products from the catalogue.'))),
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
    S.tableId = id;
    S.from = null;
    history.replaceState(history.state, '', `#/app/${mod.id}/pos${id === 'takeaway' ? '' : `?table=${id}`}`);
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
  && (o.paid || []).some((p) => p.amount > 0 && (p.method === 'mobile' || !o.tableId));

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
  const paid = o.tableId ? paidMomo : o.paidAmount || 0; // same rule as the server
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
 */
export async function openPayment(ctx, orderId, { onDone, order: shown, offline } = {}) {
  const base = apiBase(ctx.mod);
  const company = ctx.meta.company;
  const body = h('div', {}, loading());
  const modal = openModal({ title: t('Encaissement', 'Payment'), body, wide: false });
  let order;
  if (offline) {
    order = { id: null, number: '', tableName: offline.place, total: offline.total, paidAmount: 0, customerName: '', items: offline.lines };
  } else {
    try {
      order = await get(`${base}/orders/${orderId}`);
    } catch (err) {
      if (err.code !== 'network' || !shown) { modal.close(); return toastError(err); }
      order = shown;
    }
  }
  const ref = offline ? offline.key : order.id;
  const due = round2(order.total - (order.paidAmount || 0) - pendingPaid(ref));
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
      error ? h('div', { class: 'alert' }, error) : null);
    submit.disabled = !!error || !rows.some((r) => Number(r.amount) > 0);
    submit.textContent = remaining <= 0 ? t('Valider le paiement', 'Confirm payment') : t('Encaisser un acompte', 'Take a partial payment');
    submit.prepend(icon('check'));
  }

  function renderRows() {
    clear(rowsEl).append(...rows.map((r, idx) => h('div', { class: 'gap', style: { flexWrap: 'nowrap' } },
      h('select', {
        style: { flex: '1 1 160px' }, 'aria-label': t('Mode de paiement', 'Payment method'),
        onchange: (e) => { r.method = e.target.value; recompute(); },
      }, ...Object.keys(METHOD_LABEL).map((m) => h('option', { value: m, selected: m === r.method }, lbl(METHOD_LABEL[m])))),
      h('input', {
        type: 'number', step: 'any', min: '0', style: { flex: '1 1 130px' }, value: r.amount, 'aria-label': t('Montant', 'Amount'),
        oninput: (e) => { r.amount = e.target.value; recompute(); },
      }),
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
    const key = keepPayment(ctx.mod.id, offline ? { orderKey: offline.key } : { orderId: order.id }, paid, { name: customer.value.trim() }, { place, number: order.number, applied, sign });
    cashDrawer(company, paid);
    const items = offline ? offline.lines : (order.items || []).filter((i) => i.status !== 'cancelled');
    const ticket = offlineReceipt({ key, place, order: order.number, lines: items, total: due, discount: order.discount }, paid, change, remaining);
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
      const paid = rows.filter((r) => Number(r.amount) > 0).map((r) => ({ method: r.method, amount: Number(r.amount) }));
      const res = await signed(ctx.mod.id, 'cash', async (sign) => {
        try {
          if (offline) throw Object.assign(new Error('offline'), { code: 'network' });
          return await post(`${base}/orders/${order.id}/pay`, { payments: paid, customer: { name: customer.value.trim() }, sign });
        } catch (err) {
          if (err.code !== 'network') throw err;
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
      h('div', { class: 'card-head', style: { marginBottom: 0 } }, h('div', {}, h('b', {}, order.number), h('div', { class: 'small muted' }, placeOf(order))), h('span', { class: 'big', style: { fontSize: '1.4rem', fontWeight: 800 } }, fmtMoney(due))),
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
  const counter = h('span', { class: 'muted small' });
  const atBar = station === 'bar';
  const watching = station === 'watch';
  // Where each product goes is set on the product ("Préparé en"); drinks go to the bar by default.
  content.append(pageHead(watching ? t('En préparation', 'In preparation') : atBar ? t('Bar', 'Bar') : t('Cuisine', 'Kitchen'), counter), board);

  const COLS = [['new', t('À préparer', 'To prepare')], ['preparing', t('En préparation', 'Preparing')], ['ready', t('Prêt à servir', 'Ready to serve')]];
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
        tickets.sort((a, b) => new Date(a.items[0].createdAt) - new Date(b.items[0].createdAt));
        return h('section', { class: `col col-${status}` },
          h('h3', {}, h('span', {}, title), badge(String(list.reduce((n, i) => n + i.qty, 0)), status === 'new' ? 'warn' : status === 'ready' ? 'ok' : '')),
          tickets.length ? tickets.map((tk) => ticket(tk.items, status)) : h('p', { class: 'kempty' }, status === 'new' ? t('Rien à préparer.', 'Nothing to prepare.') : status === 'preparing' ? (atBar ? t('Aucune boisson en cours.', 'No drink in progress.') : t('Aucun plat en cours.', 'Nothing cooking.')) : atBar ? t('Aucune boisson en attente de service.', 'Nothing waiting to be served.') : t('Aucun plat en attente de service.', 'Nothing waiting to be served.')));
      }));
    } catch (err) { drawn = ''; clear(board).append(empty(err.message)); }
  }

  function next(status) { return status === 'new' ? 'preparing' : status === 'preparing' ? 'ready' : 'served'; }
  function actionLabel(status) {
    return status === 'new' ? [icon('play'), t('Démarrer', 'Start')] : status === 'preparing' ? [icon('check'), t('Prêt', 'Ready')] : [t('Servi', 'Served')];
  }

  function ticket(list, status) {
    const first = list[0];
    const oldest = Math.min(...list.map((i) => new Date(i.createdAt)));
    const minutes = (Date.now() - oldest) / 60000;
    const allowed = !watching && (status !== 'ready' || canServe);
    // A delivery is not served: once ready, a rider takes it (Deliveries screen).
    const leaves = status === 'ready' && first.type === 'delivery';
    const label = () => (status === 'ready' && first.type === 'takeaway' ? [icon('check'), t('Remise au client', 'Handed over')] : actionLabel(status));
    const guest = list.find((i) => i.source === 'qr' && i.customerName);
    return h('article', { class: `kcard${minutes > 15 ? ' late' : ''}` },
      h('div', { class: 'khead' },
        h('div', {}, h('b', {}, first.tableName), h('span', {}, [first.orderNumber, ...new Set(list.map((i) => i.by).filter(Boolean))].join(' · '))),
        h('span', { class: 'ktime' }, icon('clock'), elapsed(new Date(oldest).toISOString()),
          watching || list.every((i) => i.printed) ? null : h('button', { class: 'icon-btn', type: 'button', title: t('Imprimer le ticket', 'Print ticket'), 'aria-label': t('Imprimer le ticket', 'Print ticket'), onclick: () => paper(list) }, icon('print')))),
      first.source === 'qr' ? h('div', { class: 'ksource' }, badge('QR', ''), guest ? h('span', {}, guest.customerName) : null) : null,
      h('ul', { class: 'klines' }, ...list.map((i) => h('li', {},
        h('div', {}, h('b', { class: 'kqty' }, `${i.qty}×`), h('span', {}, i.name), i.note ? h('div', { class: 'note' }, i.note) : null),
        allowed && !leaves && list.length > 1 ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => move(i, next(status)), 'aria-label': `${label().at(-1)} ${i.name}` }, ...label().slice(0, 1)) : null))),
      !watching && list.every((i) => i.printed) ? h('button', { class: 'btn btn-ghost btn-sm kprint', type: 'button', onclick: () => paper(list) }, icon('print'), t('Réimprimer', 'Print again')) : null,
      watching ? null : leaves ? (canServe ? h('a', { class: 'btn btn-primary btn-sm kall', href: `#/app/${mod.id}/deliveries` }, icon('scooter'), t('Confier au livreur', 'Give to the rider')) : null)
        : allowed ? h('button', { class: `btn ${status === 'ready' ? 'btn-soft' : 'btn-primary'} btn-sm kall`, type: 'button', onclick: (e) => { e.currentTarget.disabled = true; moveAll(list, next(status)); } },
        ...label(), list.length > 1 ? h('span', { class: 'kall-n' }, atBar ? t(`(${list.length} boissons)`, `(${list.length} drinks)`) : t(`(${list.length} plats)`, `(${list.length} dishes)`)) : null) : null);
  }

  /** Printed by hand: marked, so that it does not come out by itself too. */
  async function paper(list) {
    const first = list[0];
    const out = await printKitchen({ station: first.station, place: first.tableName, order: first.orderNumber, at: first.createdAt, by: [...new Set(list.map((i) => i.by).filter(Boolean))].join(', '),
      lines: list.map((i) => ({ qty: i.qty, name: i.name, note: i.note })) }, ctx.meta.company, { force: true });
    if (out && list.some((i) => !i.printed)) { await markPrinted(mod.id, first.orderId, list.map((i) => i.id)); refresh(); }
  }

  async function moveAll(list, status) {
    try {
      for (const i of list) await patch(`${base}/orders/${i.orderId}/items/${i.id}`, { status });
    } catch (err) { toastError(err); drawn = ''; }
    refresh();
  }

  async function move(i, status) {
    try {
      await patch(`${base}/orders/${i.orderId}/items/${i.id}`, { status });
      refresh();
    } catch (err) { toastError(err); }
  }

  await refresh();
  ctl.every(refresh, 4000);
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
  const closingCard = h('div', { class: 'card' });
  const dateInput = h('input', { type: 'date', value: serviceDay(0), 'aria-label': t('Date de clôture', 'Closing date') });
  // In the Sika Caisse app, the drawer can be opened by hand (change, float at the start of the day).
  const drawerBtn = hasDevice() && !onScreen() ? h('button', { class: 'btn', type: 'button', onclick: () => cashDrawer(ctx.meta.company, [], { force: true }) }, icon('cash'), t('Ouvrir le tiroir', 'Open drawer')) : null;
  content.append(pageHead(t('Caisse', 'Cashier'), drawerBtn),
    momoList,
    h('div', { class: onScreen() ? '' : 'grid-2' },
      h('div', { class: 'stack' },
        h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Commandes à encaisser', 'Orders to collect'))), openList),
        paidList),
      onScreen() ? null : closingCard)); // the day's figures stay with the manager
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

  async function refresh() {
    try {
      const open = await get(`${base}/orders?status=open`);
      const waiting = open.flatMap((o) => momoOf(o, 'pending').map((b) => ({ o, b })));
      // Reported as not received: out of the way, but kept at hand in case the SMS arrives late.
      const rejected = open.flatMap((o) => momoOf(o, 'rejected').map((b) => ({ o, b })));
      const momoCols = (actions) => [
        { label: t('Commande', 'Order'), render: ({ o }) => h('span', {}, h('b', {}, o.number), h('span', { class: 'muted small' }, ` · ${place(o)}`)) },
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
      const due = (o) => o.total - (o.paidAmount || 0) - pendingPaid(o.id);
      const live = open.filter((o) => !heldForMomo(o));
      const toCollect = live.filter((o) => due(o) > 0 || pendingPaid(o.id) > 0 || toClose(o));
      const paidAhead = live.filter((o) => due(o) <= 0 && !pendingPaid(o.id) && !toClose(o));
      clear(openList).append(toCollect.length ? table([
        { label: t('Commande', 'Order'), render: (o) => h('span', {}, o.number, momoOf(o, 'pending').length ? h('span', { class: 'momo-tag' }, badge(t('MoMo à vérifier', 'MoMo to check'), 'warn')) : null,
          tillFirst(o) ? h('div', { class: 'till-first' }, t('À payer avant préparation', 'Pay before cooking')) : null) },
        { label: t('Lieu', 'Place'), render: (o) => h('span', {}, place(o), tillFirst(o) && o.customerName ? h('div', { class: 'muted small' }, o.customerName) : null) },
        { label: t('Ouverte', 'Opened'), render: (o) => elapsed(o.openedAt) },
        { label: t('Reste dû', 'Balance'), className: 'right', render: (o) => fmtMoney(Math.max(0, due(o))) },
        { label: '', className: 'right', render: (o) => (toClose(o)
          ? h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => closeFree(ctx, o, refresh) }, icon('check'), t('Clôturer', 'Close'))
          : due(o) <= 0
          ? badge(t('Payée hors ligne', 'Paid offline'), 'warn')
          : h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => openPayment(ctx, o.id, { order: o, onDone: refresh }) }, icon('cash'), t('Encaisser', 'Collect'))) },
      ], toCollect) : empty(t('Aucune commande à encaisser.', 'Nothing to collect.'), 'cash'));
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
          h('span', { class: 'muted small' }, t('Rien à encaisser : l’argent est reçu, la commande suit son cours.', 'Nothing to collect: the money is in, the order is on its way.'))),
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
      clear(closingCard).append(
        h('div', { class: 'card-head' }, h('h3', {}, t('Clôture de caisse', 'Cash closing')), dateInput),
        h('div', { class: 'kpis' }, kpi({ label: t('Total encaissé', 'Total collected'), value: fmtMoney(c.total) }), kpi({ label: t('Encaissements', 'Payments'), value: c.count })),
        h('div', { class: 'stack mt' }, ...Object.entries(c.byMethod).filter(([, v]) => v > 0).map(([m, v]) => h('div', { class: 'row', style: { display: 'flex', justifyContent: 'space-between' } }, h('span', {}, lbl(METHOD_LABEL[m])), h('b', {}, fmtMoney(v)))),
          Object.values(c.byMethod).every((v) => !v) ? h('p', { class: 'muted' }, t('Aucun encaissement pour cette date.', 'No payments on this date.')) : null),
        h('div', { class: 'gap mt' },
          h('button', { class: 'btn', type: 'button', onclick: () => printClosing(c) }, icon('print'), t('Imprimer', 'Print'))),
        h('div', { class: 'ma-day' }, h('h4', {}, t('Espèces par personne à la caisse', 'Cash per person at the till')), tillList(base, c.date, c.till, closing)),
        h('div', { class: 'ma-day' }, h('h4', {}, t('Ventes par serveur', 'Sales per server')), salesList(c.sales)),
        h('div', { class: 'ma-day' }, h('h4', {}, t('Annulations, remises et offerts', 'Cancellations, discounts and free items')), sensitiveList(await get(`${base}/sensitive?from=${dateInput.value}`))));
    } catch (err) { toastError(err); }
  }
  dateInput.addEventListener('change', closing);
  await refresh();
  await closing();
  ctl.every(refresh, 8000);
}

function printClosing(c) {
  openModal({
    title: t(`Clôture du ${fmtDate(c.date)}`, `Cash closing ${fmtDate(c.date)}`),
    body: h('div', { class: 'invoice' },
      h('p', {}, `${t('Total encaissé', 'Total collected')} : ${fmtMoney(c.total)} · ${c.count} ${t('paiements', 'payments')}`),
      h('table', {}, h('tbody', {}, ...Object.entries(c.byMethod).map(([m, v]) => h('tr', {}, h('td', {}, lbl(METHOD_LABEL[m])), h('td', { class: 'right' }, fmtMoney(v)))))),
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
      h('div', {}, `${t('Commande', 'Order')} : ${inv.orderNumber} · ${placeOf(inv)}`)),
    h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, t('Article', 'Item')), h('th', { class: 'right' }, t('Qté', 'Qty')), h('th', { class: 'right' }, t('Prix', 'Price')), h('th', { class: 'right' }, t('Total', 'Total')))),
      h('tbody', {}, ...inv.lines.map((l) => h('tr', {}, h('td', {}, l.name), h('td', { class: 'right' }, l.qty), h('td', { class: 'right' }, fmtMoney(l.unitPrice)), h('td', { class: 'right' }, fmtMoney(l.total), cutLine(l)))))),
    h('div', { class: 'totals', style: { marginTop: '.8rem' } },
      inv.discount?.amount ? h('div', { class: 'row' }, h('span', {}, cutLabel(inv.discount)), h('span', {}, `− ${fmtMoney(inv.discount.amount)}`)) : null,
      h('div', { class: 'row' }, h('span', {}, t('Sous-total HT', 'Subtotal')), h('span', {}, fmtMoney(inv.subtotal))),
      h('div', { class: 'row' }, h('span', {}, `${t('TVA', 'Tax')} ${inv.taxRate || 0} %`), h('span', {}, fmtMoney(inv.tax))),
      h('div', { class: 'row grand' }, h('span', {}, t('Total TTC', 'Total incl. tax')), h('span', {}, fmtMoney(inv.total))),
      (inv.payments || []).map((p) => h('div', { class: 'row small' }, h('span', {}, lbl(METHOD_LABEL[p.method])), h('span', {}, fmtMoney(p.amount)))),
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
        : empty(data.items.length ? t('Aucun avis dans ce filtre.', 'No review in this filter.') : t('Aucun avis pour l’instant. Ils arriveront après les premières commandes servies par QR code.', 'No reviews yet. They will come after the first orders served by QR code.'), 'star'));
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
async function ticketForInvoice(ctx, id) {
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
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('div', { class: 'search' }, icon('search'), search)), host));

  function draw() {
    const q = search.value.trim().toLowerCase();
    const list = rows.filter((r) => !q || `${r.number} ${r.customName || ''}`.toLowerCase().includes(q));
    clear(host).append(list.length ? table([
      { label: t('Numéro', 'Number'), render: (r) => r.number },
      { label: t('Client', 'Customer'), render: (r) => r.customName || t('Comptoir', 'Walk-in') },
      { label: t('Date', 'Date'), render: (r) => fmtDateTime(r.createdAt) },
      { label: t('Total', 'Total'), className: 'right', render: (r) => fmtMoney(r.total) },
      { label: '', className: 'right', render: (r) => h('div', { class: 'gap', style: { justifyContent: 'flex-end', flexWrap: 'nowrap' } },
        h('button', { class: 'btn btn-sm', type: 'button', title: t('Réimprimer le ticket de caisse', 'Reprint the till receipt'), onclick: () => ticketForInvoice(ctx, r.id) }, icon('receipt'), t('Ticket', 'Receipt')),
        h('button', { class: 'btn btn-sm', type: 'button', onclick: () => printInvoice(ctx, r.id) }, icon('eye'), t('Voir', 'View'))) },
    ], list) : empty(t('Aucune facture pour l’instant.', 'No invoices yet.'), 'invoice'));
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
    clear(host).append(tables.length ? h('div', { class: 'grid-auto' }, ...tables.map((tb) => qrCard(tb))) : empty(t('Créez d’abord vos tables.', 'Create your tables first.'), 'qr'));
  }

  /* ---- QR look: template, dots, corners, colours, call to action, logo (same editor as the Appearance page) ---- */
  function stylePanel() {
    const pickName = (id) => t(QR_TEMPLATES[id]?.name[0] || '', QR_TEMPLATES[id]?.name[1] || '');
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
      h('div', { class: 'card-head' }, h('div', {}, h('h3', {}, t('Apparence des QR codes', 'QR code look')),
        h('p', { class: 'small muted', style: { margin: 0 } }, t(`Modèle : ${pickName(style.template)}. Points, coins, couleurs, dégradé et modèles à imprimer (chevalet, autocollant, A6).`,
          `Template: ${pickName(style.template)}. Dots, corners, colours, gradient and print templates (tent, sticker, A6).`))), toggle),
      body);
  }
  function qrCard(tb) {
    const url = urlFor(tb.key);
    const actions = [
      h('button', { class: 'btn btn-sm', type: 'button', onclick: () => copy(url) }, t('Copier le lien', 'Copy link')),
      h('a', { class: 'btn btn-sm btn-soft', href: url, target: '_blank', rel: 'noopener' }, t('Ouvrir', 'Open')),
      h('button', { class: 'btn btn-sm', type: 'button', onclick: () => downloadPng(tb) }, t('Télécharger', 'Download')),
      canManage ? h('button', { class: 'btn btn-sm btn-danger', type: 'button', onclick: () => revoke(tb) }, t('Révoquer', 'Revoke')) : null,
    ].filter(Boolean);
    return h('div', { class: 'card', style: { textAlign: 'center' } },
      h('img', { src: render(tb), alt: t(`QR code de la table ${tb.name}`, `QR code for table ${tb.name}`), style: { width: '100%', maxWidth: '260px', borderRadius: '14px', boxShadow: '0 2px 12px rgba(0,0,0,.08)' } }),
      tb.regeneratedAt ? h('p', { class: 'small muted', style: { margin: '.5rem 0 0' } }, t(`Nouveau QR depuis le ${fmtDateTime(tb.regeneratedAt)}`, `New QR since ${fmtDateTime(tb.regeneratedAt)}`)) : null,
      h('p', { class: 'small muted', style: { wordBreak: 'break-all', margin: '.5rem 0' } }, url),
      h('div', { class: 'gap', style: { justifyContent: 'center', flexWrap: 'wrap' } }, ...actions));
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
function daysBetween(a, b) {
  const out = [];
  for (let ts = Date.parse(`${a}T12:00:00Z`); ts <= Date.parse(`${b}T12:00:00Z`) && out.length < 400; ts += 864e5) out.push(new Date(ts).toISOString().slice(0, 10));
  return out;
}
/** ▲ 12 % in green, ▼ 8 % in red, — when there is nothing to compare with. */
function trendChip(pct) {
  if (pct == null) return h('span', { class: 'chip-trend none', title: t('Pas de ventes sur la période précédente', 'No sales in the previous period') }, '—');
  const up = pct >= 0;
  return h('span', { class: `chip-trend ${up ? 'up' : 'down'}` }, `${up ? '▲' : '▼'} ${Math.abs(Math.round(pct))} %`);
}
function cmpItem(label, now, before, pct) {
  return h('div', { class: 'cmp-item' },
    h('div', { class: 'cmp-label' }, label),
    h('div', { class: 'cmp-now' }, h('b', {}, now), pct == null ? null : trendChip(pct)),
    h('div', { class: 'cmp-before' }, `${t('avant', 'before')} : ${before}`));
}
/** Name, amount and share of the total, with a thin bar (payment methods, categories). */
function shareList(rows, total) {
  return h('div', { class: 'share-list' }, ...rows.map((x) => {
    const pct = (x.value / (total || 1)) * 100;
    return h('div', { class: 'share-row' },
      h('div', { class: 'share-line' }, h('span', { class: 'share-name' }, x.name),
        h('span', { class: 'share-val' }, h('b', {}, fmtMoney(x.value)), h('small', {}, `${Math.round(pct)} %`))),
      h('div', { class: 'share-bar' }, h('i', { style: { width: `${pct}%` } })));
  }));
}
/** Best sellers: rank, name, quantity and revenue on two short lines (no repeated column titles). */
function rankList(items) {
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
  const presetEls = presets.map(([label, a, b]) => {
    const el = h('button', { class: `seg${a === -29 ? ' on' : ''}`, type: 'button', onclick: () => {
      from.value = a === null ? `${serviceDay().slice(0, 7)}-01` : serviceDay(a);
      to.value = serviceDay(b);
      presetEls.forEach((x) => x.classList.toggle('on', x === el));
      load();
    } }, label);
    return el;
  });
  const custom = () => { presetEls.forEach((x) => x.classList.remove('on')); load(); };
  content.append(pageHead(t('Rapports de ventes', 'Sales reports'),
    h('button', { class: 'btn', type: 'button', onclick: exportCsv }, icon('doc'), t('Exporter CSV', 'Export CSV'))),
    h('div', { class: 'toolbar' },
      h('div', { class: 'segmented' }, ...presetEls),
      dateRange(from, to, custom)),
    out);

  async function load() {
    try {
      const detailed = hasFeature('advanced_charts');
      current = await get(`${base}/reports?from=${from.value}&to=${to.value}${detailed ? '&compare=1' : ''}`);
      const signedFor = await get(`${base}/sensitive?from=${from.value}&to=${to.value}`);
      const r = current;
      const payTotal = Object.values(r.byPayment).reduce((a, b) => a + b, 0) || 1;
      // The revenue leads (wide card); the other figures sit two by two under it.
      const hero = kpi({ label: t('Chiffre d’affaires TTC', 'Revenue incl. tax'), value: fmtMoney(r.revenue), iconName: 'cash' });
      if (r.previous && change(r.revenue, r.previous.revenue) != null) hero.append(h('div', { class: 'hero-trend' }, trendChip(change(r.revenue, r.previous.revenue)), h('span', {}, t('vs période précédente', 'vs previous period'))));
      // Every day of the period, sold or not, so a quiet day shows as a gap rather than disappearing.
      const sold = new Map(r.byDay.map((d) => [d.date, d.revenue]));
      const days = daysBetween(r.from || from.value, r.to || to.value);
      const dayBars = days.length <= 62 ? days.map((d) => ({ label: fmtDate(d).slice(0, 6), value: sold.get(d) || 0 })) : r.byDay.map((d) => ({ label: fmtDate(d.date).slice(0, 6), value: d.revenue }));
      clear(out).append(
        h('div', { class: 'kpis report-kpis' },
          hero,
          kpi({ label: t('Factures', 'Invoices'), value: r.orders, iconName: 'receipt' }),
          kpi({ label: t('Panier moyen', 'Average ticket'), value: fmtMoney(r.avgTicket), iconName: 'cart' }),
          kpi({ label: t('TVA collectée', 'Tax collected'), value: fmtMoney(r.tax), iconName: 'invoice' }),
          kpi({ label: t('Commandes annulées', 'Cancelled orders'), value: r.cancelled, iconName: 'close' }),
          kpi({ label: t('Remises et offerts', 'Discounts and free items'), value: fmtMoney(r.discounts?.total || 0), iconName: 'tag' })),
        h('div', { class: 'grid-2' },
          h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Chiffre d’affaires par jour', 'Revenue by day'))),
            r.byDay.length ? barChart(dayBars) : empty(t('Aucune vente sur la période.', 'No sales in this period.'), 'chart')),
          h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Modes de paiement', 'Payment methods'))),
            shareList(Object.entries(r.byPayment).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([m, v]) => ({ name: lbl(METHOD_LABEL[m]), value: v })), payTotal))),
        (() => {
          // Peak hours: only the opening hours that had orders, from the first to the last.
          const hours = (r.byHour || []).filter((x) => x.orders > 0);
          if (!hours.length) return null;
          const span = (r.byHour || []).slice(hours[0].hour, hours[hours.length - 1].hour + 1);
          const peak = hours.reduce((a, b) => (b.orders > a.orders ? b : a));
          return h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Heures de pointe', 'Peak hours')),
            h('span', { class: 'muted small' }, t(`Le plus de commandes vers ${peak.hour} h (${peak.orders})`, `Most orders around ${peak.hour}:00 (${peak.orders})`))),
          barChart(span.map((x) => ({ label: `${x.hour}h`, value: x.orders }))));
        })(),
        r.previous ? detailedCharts(r) : null,
        h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Ventes par serveur', 'Sales per server'))),
          r.byPerson?.people.length ? salesTable(r.byPerson) : empty(t('Aucune vente sur la période.', 'No sales in this period.'), 'users')),
        h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Meilleures ventes', 'Best sellers'))),
          r.topProducts.length ? rankList(r.topProducts) : empty(t('Aucun article vendu.', 'No items sold.'), 'tag')),
        h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Annulations, remises et offerts', 'Cancellations, discounts and free items'))), sensitiveList(signedFor, { days: true })),
      );
    } catch (err) { toastError(err); }
  }

  /** Premium: this period against the one just before, weekdays and categories. */
  function detailedCharts(r) {
    const p = r.previous;
    const cur = daysBetween(r.from, r.to);
    const prev = daysBetween(p.from, p.to);
    const byCur = new Map(r.byDay.map((d) => [d.date, d.revenue]));
    const byPrev = new Map(p.byDay.map((d) => [d.date, d.revenue]));
    const order = [1, 2, 3, 4, 5, 6, 0];
    const wdName = (d) => new Date(Date.UTC(2024, 0, 7 + d, 12)).toLocaleDateString(t('fr-FR', 'en-GB'), { weekday: 'short' });
    const catTotal = r.byCategory.reduce((a, c) => a + c.revenue, 0) || 1;
    return h('div', { class: 'stack' },
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Comparaison avec la période précédente', 'Compared with the previous period')),
        h('span', { class: 'muted small' }, `${fmtDate(p.from)} → ${fmtDate(p.to)}`)),
      h('div', { class: 'cmp' },
        cmpItem(t('Chiffre d’affaires', 'Revenue'), fmtMoney(r.revenue), fmtMoney(p.revenue), change(r.revenue, p.revenue)),
        cmpItem(t('Commandes', 'Orders'), String(r.orders), String(p.orders), change(r.orders, p.orders)),
        cmpItem(t('Panier moyen', 'Average ticket'), fmtMoney(r.avgTicket), fmtMoney(p.avgTicket), change(r.avgTicket, p.avgTicket))),
      lineChart([
        { label: t('Période choisie', 'Selected period'), values: cur.map((d) => byCur.get(d) || 0) },
        { label: t('Période précédente', 'Previous period'), values: prev.map((d) => byPrev.get(d) || 0), dashed: true, color: '#94a3b8' },
      ], cur.map((d) => d.slice(8)))),
      h('div', { class: 'grid-2' },
        h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Moyenne par jour de la semaine', 'Average by weekday'))),
          barChart(order.map((d) => { const w = r.byWeekday[d]; return { label: wdName(d), value: w.days ? w.revenue / w.days : 0 }; }))),
        h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', {}, t('Ventes par catégorie', 'Sales by category'))),
          r.byCategory.length ? shareList(r.byCategory.map((c) => ({ name: c.name, value: c.revenue })), catTotal)
            : empty(t('Aucune vente.', 'No sales.'), 'chart'))));
  }

  function exportCsv() {
    if (!current) return;
    const lines = [[t('Date', 'Date'), t('Factures', 'Invoices'), t('Chiffre d’affaires', 'Revenue')].map(csvEscape).join(',')];
    current.byDay.forEach((d) => lines.push([d.date, d.orders, d.revenue].map(csvEscape).join(',')));
    lines.push('');
    lines.push([t('Produit', 'Product'), t('Quantité', 'Quantity'), t('Chiffre d’affaires', 'Revenue')].map(csvEscape).join(','));
    current.topProducts.forEach((p) => lines.push([p.name, p.qty, p.revenue].map(csvEscape).join(',')));
    if (current.byPerson?.people.length) lines.push('', ...salesRows(current.byPerson).map((r) => r.map(csvEscape).join(',')));
    download(`rapport-${from.value}_${to.value}.csv`, new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
  }

  await load();
}

// Exported for role-specific dashboards that want the same role label.
export const roleLabel = (role) => lbl(ROLE_LABEL[role]) || role;

