// Shared engine for restaurants and bars: tables, menus, orders, kitchen display,
// cashier (multi-method payments), invoices, stock deduction, reports and QR ordering.
import { HttpError, Reply, RawReply, StreamReply, decodeImage } from '../http.js';
import { f, storageKey, newestFirst } from '../collections.js';
import { newId, newToken, sha256 } from '../security.js';
import { MOBILE_MONEY, mobileMoneyOf } from '../payments.js';
import { hasFeature as hasFeatureOf } from '../plans.js';
import { themeOf } from '../app.js';
import { notify } from '../push.js';

export const PAY_METHODS = ['cash', 'card', 'mobile', 'transfer', 'voucher'];
const KINDS = [
  ['food', 'Plat', 'Dish'], ['dessert', 'Dessert', 'Dessert'], ['drink', 'Boisson', 'Drink'],
  ['cocktail', 'Cocktail', 'Cocktail'], ['beer', 'Bière', 'Beer'], ['wine', 'Vin', 'Wine'],
  ['spirit', 'Spiritueux', 'Spirit'], ['soft', 'Soft', 'Soft drink'], ['bottle', 'Bouteille', 'Bottle'],
  ['snack', 'Snack', 'Snack'], ['other', 'Autre', 'Other'],
].map(([v, fr, en]) => ({ v, fr, en }));

/** How many times a weekday (0 = Sunday) occurs between two dates, both included. */
const countWeekdays = (from, to, day) => {
  let n = 0;
  for (let t = Date.parse(`${from}T12:00:00Z`); t <= Date.parse(`${to}T12:00:00Z`); t += 864e5) if (new Date(t).getUTCDay() === day) n++;
  return n;
};
const lastMonth = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 7); };
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Phone kept as digits with an optional leading +, e.g. "+242 06 444 22 11" → "+242064442211". */
export const normPhone = (v) => {
  const raw = String(v || '').trim();
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 6 || digits.length > 15) return '';
  return (raw.startsWith('+') ? '+' : '') + digits;
};
const SMS_STATUS = 'not_configured'; // no SMS provider plugged in yet: campaigns are saved, not sent
const ITEM_FLOW = ['new', 'preparing', 'ready', 'served'];
const newQrToken = () => newToken().slice(0, 24);
const SSE_PING_MS = 15_000; // keeps proxies from closing an idle stream
const SSE_MAX_MS = 5 * 60_000; // the browser reconnects on its own after this

export function hospitalityModule({ id, name, icon, color, invoicePrefix, extraCollections = {} }) {
  const S = (c) => storageKey(id, c);
  const base = `/api/m/${id}`;
  const cfgRead = `${id}.read`;
  const cfgWrite = `${id}.manage`;
  // Front of house: whoever takes orders, serves or cashes needs the floor plan, tickets and the menu.
  const floor = [cfgRead, `${id}.pos`, `${id}.serve`, `${id}.cash`];
  const cash = `${id}.cash`;

  const collections = {
    categories: {
      label: { fr: 'Menus & catégories', en: 'Menus & categories' }, read: floor, write: cfgWrite,
      list: ['name', 'sortOrder'],
      beforeDelete(store, company, rec) {
        if (store.list(S('products'), company.id, (p) => p.categoryId === rec.id).length) {
          throw new HttpError(409, 'in_use', 'Des produits utilisent ce menu / Products use this category');
        }
      },
      fields: [
        f('name', 'text', 'Nom', 'Name', { required: true }),
        f('description', 'textarea', 'Description', 'Description'),
        f('color', 'text', 'Couleur (ex. #7C3AED)', 'Color (e.g. #7C3AED)'),
        f('sortOrder', 'number', 'Ordre d’affichage', 'Display order'),
      ],
    },
    products: {
      label: { fr: 'Produits & prix', en: 'Products & prices' }, read: floor, write: cfgWrite,
      list: ['name', 'categoryId', 'price', 'available'],
      fields: [
        f('name', 'text', 'Nom', 'Name', { required: true }),
        f('categoryId', 'ref', 'Catégorie / menu', 'Category / menu', { ref: 'categories', required: true }),
        f('price', 'number', 'Prix unitaire', 'Unit price', { required: true, min: 0 }),
        f('kind', 'select', 'Type', 'Type', { options: KINDS }),
        f('stockItemId', 'ref', 'Article de stock lié', 'Linked stock item', { ref: 'stock' }),
        f('qtyPerUnit', 'number', 'Quantité de stock par unité vendue', 'Stock quantity per unit sold', { min: 0 }),
        f('cost', 'number', 'Coût de revient par portion (si aucun stock lié)', 'Cost per serving (if no linked stock)', { min: 0 }),
        f('available', 'bool', 'Disponible à la vente', 'Available for sale'),
        f('description', 'textarea', 'Description', 'Description'),
        f('photo', 'file', 'Photo (affichée aux clients)', 'Photo (shown to guests)', { image: true, accept: 'image/png,image/jpeg,image/webp' }),
      ],
    },
    tables: {
      label: { fr: 'Tables', en: 'Tables' }, read: floor, write: cfgWrite,
      list: ['name', 'zone', 'seats', 'vip'],
      // Each table gets a secret QR key at creation; the printed QR never contains the table id.
      beforeSave(store, company, data, isNew) {
        if (isNew || !data.qrToken) data.qrToken = newQrToken();
        return data;
      },
      beforeDelete(store, company, rec) {
        if (store.list(S('orders'), company.id, (o) => o.status === 'open' && o.tableId === rec.id).length) {
          throw new HttpError(409, 'table_busy', 'Table occupée : clôturez la commande d’abord / Table is occupied');
        }
      },
      fields: [
        f('name', 'text', 'Nom de la table', 'Table name', { required: true }),
        f('zone', 'text', 'Zone / salle', 'Zone / room'),
        f('seats', 'number', 'Nombre de places', 'Seats'),
        f('vip', 'bool', 'Table VIP', 'VIP table'),
        f('minSpend', 'number', 'Consommation minimale (VIP)', 'Minimum spend (VIP)', { min: 0 }),
        f('notes', 'textarea', 'Notes', 'Notes'),
      ],
    },
    staff: {
      label: { fr: 'Personnel', en: 'Staff' }, read: cfgRead, write: cfgWrite,
      list: ['name', 'role', 'phone', 'active'],
      fields: [
        f('name', 'text', 'Nom complet', 'Full name', { required: true }),
        f('role', 'select', 'Fonction', 'Role', {
          required: true,
          options: [
            { v: 'server', fr: 'Serveur', en: 'Waiter' }, { v: 'cashier', fr: 'Caissier', en: 'Cashier' },
            { v: 'cook', fr: 'Cuisinier', en: 'Cook' }, { v: 'barman', fr: 'Barman', en: 'Bartender' },
            { v: 'manager', fr: 'Manager', en: 'Manager' },
          ],
        }),
        f('phone', 'phone', 'Téléphone', 'Phone'),
        f('email', 'email', 'E-mail', 'Email'),
        f('active', 'bool', 'En service', 'On duty'),
      ],
    },
    stock: {
      label: { fr: 'Stocks', en: 'Stock' }, read: cfgRead, write: cfgWrite, feature: 'stock',
      list: ['name', 'qty', 'unit', 'minQty'],
      fields: [
        f('name', 'text', 'Article', 'Item', { required: true }),
        f('unit', 'select', 'Unité', 'Unit', {
          options: [
            { v: 'unit', fr: 'unité', en: 'unit' }, { v: 'kg', fr: 'kg', en: 'kg' }, { v: 'g', fr: 'g', en: 'g' },
            { v: 'l', fr: 'litre', en: 'litre' }, { v: 'cl', fr: 'cl', en: 'cl' }, { v: 'ml', fr: 'ml', en: 'ml' },
            { v: 'bottle', fr: 'bouteille', en: 'bottle' }, { v: 'crate', fr: 'caisse', en: 'crate' },
            { v: 'pack', fr: 'pack', en: 'pack' },
          ],
        }),
        f('qty', 'number', 'Quantité en stock', 'Quantity in stock', { required: true, min: 0 }),
        f('minQty', 'number', 'Seuil d’alerte', 'Alert threshold', { min: 0 }),
        f('unitCost', 'number', 'Coût unitaire', 'Unit cost', { min: 0 }),
        f('supplier', 'text', 'Fournisseur', 'Supplier'),
      ],
    },
    invoices: {
      label: { fr: 'Factures', en: 'Invoices' }, read: [cash, `${id}.reports`], write: null,
      list: ['number', 'customName', 'total', 'createdAt'],
      fields: [
        f('number', 'text', 'Numéro', 'Number'),
        f('total', 'number', 'Total', 'Total'),
        f('tax', 'number', 'TVA', 'Tax'),
        f('subtotal', 'number', 'Sous-total', 'Subtotal'),
      ],
    },
    customers: {
      label: { fr: 'Clients', en: 'Customers' }, read: cfgRead, write: cfgWrite, feature: 'customers',
      list: ['name', 'phone', 'smsConsent', 'visits', 'lastVisitAt'],
      fields: [
        f('name', 'text', 'Nom', 'Name'),
        f('phone', 'phone', 'Téléphone', 'Phone', { required: true }),
        f('smsConsent', 'bool', 'Accepte les SMS promo', 'Accepts promo SMS'),
        f('visits', 'number', 'Visites', 'Visits', { min: 0 }),
        f('lastVisitAt', 'date', 'Dernière visite', 'Last visit'),
        f('notes', 'textarea', 'Notes', 'Notes'),
      ],
      beforeSave(store, company, data) {
        data.phone = normPhone(data.phone);
        if (!data.phone) throw new HttpError(400, 'validation', 'Téléphone invalide / Invalid phone', { fields: { phone: 'phone' } });
        const dup = store.list(S('customers'), company.id, (x) => x.phone === data.phone && x.id !== data.id);
        if (dup.length) throw new HttpError(409, 'duplicate', 'Ce numéro est déjà enregistré / This number is already saved');
        if (data.smsConsent && !data.consentAt) data.consentAt = new Date().toISOString();
        return data;
      },
    },
    ...(extraCollections.events ? {} : {
      reservations: {
        label: { fr: 'Réservations', en: 'Bookings' }, read: floor, write: [cfgWrite, `${id}.pos`], feature: 'reservations',
        list: ['name', 'date', 'time', 'people', 'tableId', 'status'],
        fields: [
          f('name', 'text', 'Nom du client', 'Guest name', { required: true }),
          f('phone', 'phone', 'Téléphone', 'Phone'),
          f('date', 'date', 'Date', 'Date', { required: true }),
          f('time', 'text', 'Heure (ex. 20:30)', 'Time (e.g. 20:30)', { required: true }),
          f('people', 'number', 'Nombre de personnes', 'Party size', { required: true, min: 1 }),
          f('tableId', 'ref', 'Table', 'Table', { ref: 'tables' }),
          f('status', 'select', 'Statut', 'Status', {
            required: true,
            options: [
              { v: 'confirmed', fr: 'Confirmée', en: 'Confirmed' }, { v: 'arrived', fr: 'Arrivée', en: 'Arrived' },
              { v: 'no_show', fr: 'Pas venue', en: 'No-show' }, { v: 'cancelled', fr: 'Annulée', en: 'Cancelled' },
            ],
          }),
          f('notes', 'textarea', 'Notes (anniversaire, allergie…)', 'Notes (birthday, allergy…)'),
        ],
      },
    }),
    ...extraCollections,
  };

  // ---------- helpers -----------------------------------------------------------------
  // Counters are read and written on a fresh copy: concurrent requests must never reuse a number.
  const nextSeq = (ctx, key) => {
    const fresh = ctx.store.getCompany(ctx.company.id);
    fresh.counters = fresh.counters || {};
    fresh.counters[key] = (fresh.counters[key] || 0) + 1;
    ctx.store.saveCompany(fresh);
    ctx.company.counters = fresh.counters;
    return fresh.counters[key];
  };

  /** Unit cost of one serving: linked stock (unit cost × quantity used), else the cost typed on the product. */
  function productUnitCost(store, cid, product) {
    if (product.stockItemId) {
      const st = store.find(S('stock'), cid, product.stockItemId);
      if (st && st.unitCost != null) return round2(st.unitCost * (product.qtyPerUnit ?? 1));
    }
    return product.cost != null ? round2(product.cost) : null;
  }

  /** Add or update a customer from a QR order: one record per phone number, one visit per day. */
  function rememberCustomer(store, cid, { name, phone, smsConsent }) {
    const p = normPhone(phone);
    if (!p) return null;
    const day = today();
    const rec = store.list(S('customers'), cid, (x) => x.phone === p)[0];
    if (rec) {
      if (name && !rec.name) rec.name = String(name).trim().slice(0, 120);
      if (rec.lastVisitAt !== day) { rec.visits = (rec.visits || 0) + 1; rec.lastVisitAt = day; }
      // Consent given again is recorded; it is only withdrawn by the venue (STOP request).
      if (smsConsent && !rec.smsConsent) { rec.smsConsent = true; rec.consentAt = new Date().toISOString(); rec.consentSource = 'qr'; }
      store.save(S('customers'), rec);
      return rec;
    }
    return store.insert(S('customers'), {
      companyId: cid, name: String(name || '').trim().slice(0, 120), phone: p, visits: 1, lastVisitAt: day, firstVisitAt: day,
      smsConsent: !!smsConsent, consentAt: smsConsent ? new Date().toISOString() : null, consentSource: 'qr', source: 'qr',
    });
  }

  const openOrdersOf = (store, cid) => store.list(S('orders'), cid, (o) => o.status === 'open');
  // Everything ordered has been served: the ticket now only waits to be paid.
  const allServed = (o) => {
    const live = o.items.filter((i) => i.status !== 'cancelled');
    return live.length > 0 && live.every((i) => i.status === 'served');
  };

  // ---- push notifications to the staff's phones (src/push.js decides who gets what) ----
  const placeFr = (o) => o.tableName || (o.type === 'delivery' ? `Livraison${o.delivery?.name ? ` · ${o.delivery.name}` : ''}` : 'À emporter');
  const placeEn = (o) => o.tableName || (o.type === 'delivery' ? `Delivery${o.delivery?.name ? ` · ${o.delivery.name}` : ''}` : 'Takeaway');
  const money = (company, n) => `${Math.round(n).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ')} ${['XAF', 'XOF'].includes(company.currency) ? 'FCFA' : (company.currency || '')}`.trim();
  const lines = (items) => items.slice(0, 4).map((i) => `${i.qty} × ${i.name}`).join(', ') + (items.length > 4 ? '…' : '');
  function push(store, company, type, page, title, body, extra = {}) {
    notify(store, { companyId: company.id, module: id, type, url: `/#/app/${id}/${page}`, title, body, ...extra });
  }
  function announceMomo(store, company, order, batch) {
    const label = MOBILE_MONEY[batch.momo.provider]?.label || 'Mobile Money';
    push(store, company, 'momo', 'cashier', { fr: `${label} à vérifier · ${placeFr(order)}`, en: `${label} to check · ${placeEn(order)}` },
      { fr: `${money(company, batch.momo.amount)} · réf. ${batch.momo.reference}`, en: `${money(company, batch.momo.amount)} · ref. ${batch.momo.reference}` }, { tag: `momo-${batch.id}` });
  }
  /** New dishes for the kitchen, and stock that just went under its threshold. */
  function announceLines(ctx, order, added) {
    const { store, company } = ctx;
    if (added.items.length) {
      push(store, company, 'toCook', 'kitchen',
        { fr: `À préparer · ${placeFr(order)}`, en: `To prepare · ${placeEn(order)}` },
        { fr: lines(added.items), en: lines(added.items) }, { tag: `cook-${order.id}`, except: ctx.user?.id });
    }
    for (const s of added.lowStock) {
      push(store, company, 'lowStock', 'stock', { fr: 'Stock bas', en: 'Low stock' },
        { fr: `${s.name} : ${s.qty} restant(s), seuil ${s.minQty}`, en: `${s.name}: ${s.qty} left, threshold ${s.minQty}` }, { tag: `stock-${s.id}` });
    }
  }

  function findOpenOrderForTable(store, cid, tableId) {
    return openOrdersOf(store, cid).find((o) => o.tableId === tableId) || null;
  }

  function computeTotals(order, taxRate = 0) {
    const live = order.items.filter((i) => i.status !== 'cancelled');
    const subtotal = round2(live.reduce((s, i) => s + i.qty * i.unitPrice, 0));
    const tax = round2((subtotal * (taxRate || 0)) / 100);
    order.subtotal = subtotal;
    order.tax = tax;
    order.total = round2(subtotal + tax + (order.delivery?.fee || 0));
    return order;
  }

  /** Validate requested lines against products, availability and stock before mutating anything. */
  function prepareLines(store, cid, rawItems) {
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      throw new HttpError(400, 'items_required', 'Ajoutez au moins un article / Add at least one item');
    }
    if (rawItems.length > 100) throw new HttpError(400, 'too_many_items', 'Trop d’articles / Too many items');
    const lines = rawItems.map((r) => {
      const product = store.find(S('products'), cid, String(r?.productId || ''));
      if (!product) throw new HttpError(400, 'product_not_found', 'Produit introuvable / Product not found');
      if (!product.available) {
        throw new HttpError(409, 'product_unavailable', `${product.name} : indisponible / unavailable`);
      }
      const qty = Math.floor(Number(r.qty ?? 1));
      if (!(qty >= 1 && qty <= 999)) throw new HttpError(400, 'invalid_qty', 'Quantité invalide / Invalid quantity');
      return { product, qty, note: String(r.note || '').slice(0, 200) };
    });
    const needs = new Map();
    for (const l of lines) {
      if (!l.product.stockItemId) continue;
      const used = round2(l.qty * (l.product.qtyPerUnit ?? 1));
      needs.set(l.product.stockItemId, round2((needs.get(l.product.stockItemId) || 0) + used));
    }
    for (const [sid, need] of needs) {
      const s = store.find(S('stock'), cid, sid);
      if (!s) throw new HttpError(400, 'stock_not_found', 'Article de stock introuvable / Stock item not found');
      if (s.qty < need) {
        throw new HttpError(409, 'insufficient_stock',
          `Stock insuffisant : ${s.name} / Insufficient stock: ${s.name}`, { stockItemId: sid });
      }
    }
    return { lines, needs };
  }

  function applyLines(store, cid, order, prepared, extra = {}) {
    const now = new Date().toISOString();
    const added = { items: [], lowStock: [] };
    for (const l of prepared.lines) {
      const used = l.product.stockItemId ? round2(l.qty * (l.product.qtyPerUnit ?? 1)) : 0;
      order.items.push({
        id: newId(), productId: l.product.id, name: l.product.name, unitPrice: l.product.price,
        qty: l.qty, note: l.note, status: 'new', createdAt: now,
        stockItemId: l.product.stockItemId || null, stockUsed: used,
        unitCost: productUnitCost(store, cid, l.product), ...extra,
      });
      added.items.push({ name: l.product.name, qty: l.qty });
    }
    for (const [sid, need] of prepared.needs) {
      const s = store.find(S('stock'), cid, sid);
      const before = s.qty;
      s.qty = round2(s.qty - need);
      store.save(S('stock'), s);
      if (s.minQty > 0 && before > s.minQty && s.qty <= s.minQty) added.lowStock.push(s);
    }
    return added;
  }

  function restoreStock(store, cid, item) {
    if (!item.stockItemId || !item.stockUsed) return;
    const s = store.find(S('stock'), cid, item.stockItemId);
    if (!s) return;
    s.qty = round2(s.qty + item.stockUsed);
    store.save(S('stock'), s);
  }

  function createOrder(ctx, { tableId, type, customerName, source, items, staffId, lineExtra, delivery = null }) {
    const { store, company, user } = ctx;
    let table = null;
    if (tableId) {
      table = store.find(S('tables'), company.id, String(tableId));
      if (!table) throw new HttpError(400, 'table_not_found', 'Table introuvable / Table not found');
      const open = findOpenOrderForTable(store, company.id, table.id);
      if (open) return addItems(ctx, open, items, lineExtra);
    }
    const prepared = prepareLines(store, company.id, items);
    const seq = nextSeq(ctx, `${id}_order`);
    const order = {
      companyId: company.id,
      number: `CMD-${String(seq).padStart(6, '0')}`,
      type: type || (table ? 'dine_in' : 'takeaway'),
      tableId: table ? table.id : null,
      tableName: table ? table.name : null,
      staffId: staffId || null,
      customerName: customerName ? String(customerName).slice(0, 120) : '',
      source: source || 'staff',
      status: 'open',
      items: [],
      paid: [],
      paidAmount: 0,
      openedBy: user ? user.id : null,
      openedAt: new Date().toISOString(),
      ...(delivery ? { type: 'delivery', delivery } : {}),
    };
    const added = applyLines(store, company.id, order, prepared, lineExtra);
    computeTotals(order, company.taxRate);
    const saved = store.insert(S('orders'), order);
    announceLines(ctx, saved, added);
    return saved;
  }

  function addItems(ctx, order, items, lineExtra) {
    const { store, company } = ctx;
    if (order.status !== 'open') throw new HttpError(409, 'order_closed', 'Commande déjà clôturée / Order already closed');
    const prepared = prepareLines(store, company.id, items);
    const added = applyLines(store, company.id, order, prepared, lineExtra);
    computeTotals(order, company.taxRate);
    store.save(S('orders'), order);
    announceLines(ctx, order, added);
    return order;
  }

  function createInvoice(ctx, order, customer, change) {
    const { store, company } = ctx;
    const seq = nextSeq(ctx, `${id}_invoice`);
    const year = new Date().getFullYear();
    const lines = order.items.filter((i) => i.status !== 'cancelled').map((i) => ({
      name: i.name, qty: i.qty, unitPrice: i.unitPrice, total: round2(i.qty * i.unitPrice),
    }));
    if (order.delivery?.fee) lines.push({ name: 'Frais de livraison / Delivery fee', qty: 1, unitPrice: order.delivery.fee, total: order.delivery.fee });
    return store.insert(S('invoices'), {
      companyId: company.id,
      number: `${invoicePrefix}-${year}-${String(seq).padStart(6, '0')}`,
      orderId: order.id,
      orderNumber: order.number,
      tableName: order.tableName,
      customName: customer?.name || order.customerName || '',
      customer: {
        name: customer?.name || order.customerName || '',
        email: customer?.email || '',
        phone: customer?.phone || '',
      },
      lines,
      subtotal: order.subtotal,
      taxRate: company.taxRate || 0,
      tax: order.tax,
      total: order.total,
      payments: order.paid,
      change,
      issuedAt: new Date().toISOString(),
    });
  }

  function closePaid(ctx, order, customer, change = 0, at = new Date().toISOString()) {
    order.status = 'paid';
    order.closedAt = at;
    order.items.forEach((i) => { if (i.status !== 'cancelled') i.status = 'served'; });
    const invoice = createInvoice(ctx, order, customer, round2(change));
    order.invoiceId = invoice.id;
    order.change = round2(change);
    delete order.prepaid;
    return invoice;
  }

  function pay(ctx, order, payments, customer, opts = {}) {
    const { store, company } = ctx;
    if (order.status !== 'open') throw new HttpError(409, 'order_closed', 'Commande déjà clôturée / Order already closed');
    if (!Array.isArray(payments) || payments.length === 0 || payments.length > 10) {
      throw new HttpError(400, 'payments_required', 'Indiquez au moins un paiement / Provide at least one payment');
    }
    if (order.total <= 0) throw new HttpError(409, 'nothing_to_pay', 'Rien à encaisser / Nothing to pay');
    const at = new Date().toISOString();
    let change = 0;
    const applied = [];
    for (const p of payments) {
      if (!PAY_METHODS.includes(p?.method)) throw new HttpError(400, 'invalid_method', 'Mode de paiement invalide / Invalid payment method');
      const amount = Number(p.amount);
      if (!Number.isFinite(amount) || amount <= 0) throw new HttpError(400, 'invalid_amount', 'Montant invalide / Invalid amount');
      const remaining = round2(order.total - (order.paidAmount || 0) - applied.reduce((s, a) => s + a.amount, 0));
      if (remaining <= 0) {
        if (p.method !== 'cash') throw new HttpError(409, 'overpayment', 'Montant supérieur au reste à payer / Amount exceeds balance');
        change += amount;
        continue;
      }
      const take = Math.min(amount, remaining);
      if (take < amount && p.method !== 'cash') {
        throw new HttpError(409, 'overpayment', 'Montant supérieur au reste à payer / Amount exceeds balance');
      }
      const extra = {};
      if (p.provider && MOBILE_MONEY[p.provider]) extra.provider = p.provider;
      if (p.reference) extra.reference = String(p.reference).slice(0, 40);
      applied.push({ method: p.method, amount: round2(take), at, ...extra });
      change += amount - take;
    }
    order.paid = [...(order.paid || []), ...applied];
    order.paidAmount = round2(order.paid.reduce((s, a) => s + a.amount, 0));
    if (customer?.name) order.customerName = String(customer.name).slice(0, 120);
    let invoice = null;
    const stillCooking = order.items.some((i) => i.status !== 'cancelled' && i.status !== 'served');
    if (round2(order.total - order.paidAmount) <= 0) {
      // Paid in advance (mobile money): the ticket stays open until the last dish is served.
      if (opts.keepOpenUntilServed && stillCooking) order.prepaid = true;
      else invoice = closePaid(ctx, order, customer, change, at);
    }
    store.save(S('orders'), order);
    return { order, invoice, change: round2(change), remaining: round2(Math.max(0, order.total - order.paidAmount)) };
  }

  const orderView = (order) => order;
  function loadOrder(ctx, oid) {
    const order = ctx.store.find(S('orders'), ctx.company.id, oid);
    if (!order) throw new HttpError(404, 'order_not_found', 'Commande introuvable / Order not found');
    return order;
  }

  function summary(store, company) {
    const cid = company.id;
    const open = openOrdersOf(store, cid);
    const tables = store.list(S('tables'), cid);
    const occupiedIds = new Set(open.map((o) => o.tableId).filter(Boolean));
    const t = today();
    const paidToday = store.list(S('orders'), cid, (o) => o.status === 'paid' && (o.closedAt || '').slice(0, 10) === t);
    const lowStockItems = store.list(S('stock'), cid, (s) => s.minQty > 0 && s.qty <= s.minQty)
      .map((s) => ({ id: s.id, name: s.name, qty: s.qty, minQty: s.minQty, unit: s.unit }));
    const pending = open.reduce((n, o) => n + o.items.filter((i) => i.status === 'new' || i.status === 'preparing').length, 0);
    const toCollect = open.filter(allServed);
    const kpis = [
      { key: 'openOrders', label: { fr: 'Commandes en cours', en: 'Orders in progress' }, value: open.length - toCollect.length },
      { key: 'toCollect', label: { fr: 'Servies, à encaisser', en: 'Served, to collect' }, value: toCollect.length, alert: toCollect.length > 0 },
      { key: 'openValue', label: { fr: 'Valeur en cours', en: 'Open value' }, value: round2(open.reduce((s, o) => s + o.total, 0)), money: true },
      { key: 'occupied', label: { fr: 'Tables occupées', en: 'Occupied tables' }, value: `${occupiedIds.size}/${tables.length}` },
      { key: 'revenueToday', label: { fr: 'Encaissé aujourd’hui', en: 'Collected today' }, value: round2(paidToday.reduce((s, o) => s + o.total, 0)), money: true },
      { key: 'ordersToday', label: { fr: 'Factures du jour', en: 'Invoices today' }, value: paidToday.length },
      { key: 'kitchen', label: { fr: 'Articles en attente', en: 'Items pending' }, value: pending },
      { key: 'lowStock', label: { fr: 'Alertes de stock', en: 'Stock alerts' }, value: lowStockItems.length, alert: lowStockItems.length > 0 },
    ];
    return { kpis, lowStockItems: lowStockItems.slice(0, 8) };
  }

  // ---------- authenticated routes ------------------------------------------------------
  function routes(r) {
    r.add('GET', `${base}/summary`, (ctx) => {
      ctx.need(cfgRead);
      const s = summary(ctx.store, ctx.company);
      return { kpis: s.kpis, lowStockItems: s.lowStockItems };
    });

    // Live alerts of the staff app (sound, banner, badges on the tabs). A light snapshot that the
    // phone compares with the previous one; each part is only sent to the roles concerned.
    r.add('GET', `${base}/alerts`, (ctx) => {
      const cid = ctx.company.id;
      const open = openOrdersOf(ctx.store, cid);
      const place = (o) => o.tableName || (o.type === 'delivery' ? 'Livraison' : 'À emporter');
      const items = (pred) => open.flatMap((o) => o.items.filter(pred)
        .map((i) => ({ id: i.id, name: i.name, qty: i.qty, place: place(o), orderId: o.id })));
      const out = { at: new Date().toISOString() };
      if (ctx.can(`${id}.kitchen`)) {
        out.toCook = items((i) => i.status === 'new');
        out.cooking = open.reduce((n, o) => n + o.items.filter((i) => i.status === 'new' || i.status === 'preparing').length, 0);
      }
      if (ctx.can([`${id}.serve`, `${id}.pos`, cash])) out.ready = items((i) => i.status === 'ready');
      if (ctx.can(floor)) {
        out.qr = open.flatMap((o) => (o.batches || []).map((b) => ({
          id: b.id, orderId: o.id, place: place(o), name: b.customerName || '',
          count: o.items.filter((i) => i.batchId === b.id && i.status !== 'cancelled').reduce((n, i) => n + i.qty, 0),
        })));
      }
      if (ctx.can(cash)) {
        out.momo = open.flatMap((o) => (o.batches || []).filter((b) => b.momo?.status === 'pending').map((b) => ({
          id: b.id, orderId: o.id, place: place(o), provider: b.momo.provider, amount: b.momo.amount, reference: b.momo.reference,
        })));
      }
      if (ctx.can(cfgRead)) {
        out.lowStock = ctx.store.list(S('stock'), cid, (s) => s.minQty > 0 && s.qty <= s.minQty).map((s) => ({ id: s.id, name: s.name }));
        out.reviews = ctx.store.list(S('reviews'), cid).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 10)
          .map((v) => ({ id: v.id, rating: v.rating, name: v.name || '' }));
      }
      return out;
    });

    r.add('GET', `${base}/plan`, (ctx) => {
      ctx.need(floor);
      const cid = ctx.company.id;
      const open = openOrdersOf(ctx.store, cid);
      const byTable = new Map(open.filter((o) => o.tableId).map((o) => [o.tableId, o]));
      return ctx.store.list(S('tables'), cid)
        .sort((a, b) => `${a.zone || ''}${a.name}`.localeCompare(`${b.zone || ''}${b.name}`, 'fr', { numeric: true }))
        .map((t) => {
          const o = byTable.get(t.id);
          return {
            id: t.id, name: t.name, zone: t.zone || '', seats: t.seats || 0, vip: !!t.vip,
            minSpend: t.minSpend || 0,
            status: o ? 'occupied' : 'free',
            orderId: o?.id || null, orderNumber: o?.number || null,
            total: o ? o.total : 0, openedAt: o?.openedAt || null,
          };
        });
    });

    r.add('GET', `${base}/orders`, (ctx) => {
      ctx.need(floor);
      const status = ctx.query.status || 'all';
      const from = ctx.query.from || '0000-00-00';
      const to = ctx.query.to || '9999-12-31';
      return ctx.store.list(S('orders'), ctx.company.id, (o) =>
        (status === 'all' || o.status === status) && (o.openedAt || '').slice(0, 10) >= from && (o.openedAt || '').slice(0, 10) <= to)
        .sort(newestFirst).slice(0, 300).map(orderView);
    });

    r.add('GET', `${base}/orders/:oid`, (ctx) => {
      ctx.need([...floor, `${id}.kitchen`]);
      return orderView(loadOrder(ctx, ctx.params.oid));
    });

    r.add('POST', `${base}/orders`, (ctx) => {
      ctx.need(`${id}.pos`);
      const b = ctx.body || {};
      // Orders taken without network are sent again when it comes back: the phone's key makes
      // a second send of the same order return it instead of adding the dishes twice.
      const clientKey = /^[A-Za-z0-9_-]{16,64}$/.test(String(b.clientKey || '')) ? String(b.clientKey) : null;
      if (clientKey) {
        const done = ctx.store.list(S('orders'), ctx.company.id, (o) => (o.clientKeys || []).includes(clientKey))[0];
        if (done) return new Reply(200, done);
      }
      const before = b.tableId ? findOpenOrderForTable(ctx.store, ctx.company.id, String(b.tableId)) : null;
      let delivery = null;
      if (b.type === 'delivery') {
        ctx.feature('delivery');
        const d = b.delivery || {};
        delivery = {
          name: String(d.name || b.customerName || '').trim().slice(0, 120), phone: normPhone(d.phone),
          address: String(d.address || '').trim().slice(0, 300), fee: Math.max(0, Math.min(1e7, Number(d.fee) || 0)),
          driver: String(d.driver || '').trim().slice(0, 120), status: 'pending',
        };
        const errors = {};
        if (!delivery.phone) errors.phone = 'phone';
        if (delivery.address.length < 3) errors.address = 'required';
        if (Object.keys(errors).length) throw new HttpError(400, 'validation', 'Téléphone et adresse de livraison requis / Delivery phone and address required', { fields: errors });
      }
      const order = createOrder(ctx, {
        tableId: b.type === 'delivery' ? null : b.tableId || null, type: b.type, customerName: delivery?.name || b.customerName,
        source: 'staff', items: b.items, staffId: b.staffId || null, delivery,
      });
      if (clientKey) {
        order.clientKeys = [...(order.clientKeys || []), clientKey].slice(-50);
        if (b.takenAt && !Number.isNaN(Date.parse(b.takenAt))) order.offlineAt = String(b.takenAt).slice(0, 30);
        ctx.store.save(S('orders'), order);
      }
      ctx.log = { action: before ? 'order.items_added' : 'order.created', detail: order.number };
      return new Reply(before ? 200 : 201, order);
    });

    r.add('POST', `${base}/orders/:oid/items`, (ctx) => {
      ctx.need(`${id}.pos`);
      const order = addItems(ctx, loadOrder(ctx, ctx.params.oid), ctx.body?.items);
      ctx.log = { action: 'order.items_added', detail: order.number };
      return order;
    });

    r.add('PATCH', `${base}/orders/:oid/items/:iid`, (ctx) => {
      const order = loadOrder(ctx, ctx.params.oid);
      const item = order.items.find((i) => i.id === ctx.params.iid);
      if (!item) throw new HttpError(404, 'item_not_found', 'Article introuvable / Item not found');
      const next = String(ctx.body?.status || '');
      if (order.status !== 'open') throw new HttpError(409, 'order_closed', 'Commande clôturée / Order closed');
      const pos = ctx.can(`${id}.pos`);
      const kitchen = ctx.can(`${id}.kitchen`);
      const serve = ctx.can([`${id}.serve`, cash]);
      if (next === 'cancelled') {
        // Whoever took the order may remove a dish not yet started; after that, only the till can.
        if (!(ctx.can(cash) || (pos && item.status === 'new'))) throw new HttpError(403, 'forbidden', 'Accès refusé / Forbidden');
        if (item.status === 'served') throw new HttpError(409, 'already_served', 'Article déjà servi / Item already served');
        restoreStock(ctx.store, ctx.company.id, item);
        item.status = 'cancelled';
      } else if (ITEM_FLOW.includes(next)) {
        if (!serve && !kitchen) throw new HttpError(403, 'forbidden', 'Accès refusé / Forbidden');
        const from = ITEM_FLOW.indexOf(item.status);
        const to = ITEM_FLOW.indexOf(next);
        if (to !== from + 1 && !(to === from)) throw new HttpError(409, 'invalid_transition', 'Transition invalide / Invalid transition');
        if (!serve && next === 'served') throw new HttpError(403, 'forbidden', 'Accès refusé / Forbidden');
        item.status = next;
      } else {
        throw new HttpError(400, 'invalid_status', 'Statut invalide / Invalid status');
      }
      computeTotals(order, ctx.company.taxRate);
      // A ticket paid in advance closes by itself once everything is served.
      const live = order.items.filter((i) => i.status !== 'cancelled');
      if (order.prepaid && live.length && live.every((i) => i.status === 'served') && round2(order.total - (order.paidAmount || 0)) <= 0) {
        closePaid(ctx, order, null);
      }
      ctx.store.save(S('orders'), order);
      if (item.status === 'ready') {
        push(ctx.store, ctx.company, 'ready', 'plan', { fr: `Prêt à servir · ${placeFr(order)}`, en: `Ready to serve · ${placeEn(order)}` },
          { fr: lines([item]), en: lines([item]) }, { tag: `ready-${item.id}`, except: ctx.user.id });
      } else if (item.status === 'served' && order.status === 'open' && allServed(order)) {
        push(ctx.store, ctx.company, 'toCollect', 'cashier', { fr: `À encaisser · ${placeFr(order)}`, en: `To collect · ${placeEn(order)}` },
          { fr: `Tout est servi · ${order.number} · ${money(ctx.company, order.total - (order.paidAmount || 0))}`, en: `All served · ${order.number} · ${money(ctx.company, order.total - (order.paidAmount || 0))}` },
          { tag: `collect-${order.id}`, except: ctx.user.id });
      }
      ctx.log = { action: `order.item_${item.status}`, detail: `${order.number} · ${item.name}` };
      return order;
    });

    r.add('POST', `${base}/orders/:oid/cancel`, (ctx) => {
      ctx.need(cash);
      const order = loadOrder(ctx, ctx.params.oid);
      if (order.status !== 'open') throw new HttpError(409, 'order_closed', 'Commande clôturée / Order closed');
      if ((order.paidAmount || 0) > 0) throw new HttpError(409, 'partially_paid', 'Commande partiellement payée / Partially paid');
      order.items.forEach((i) => { if (i.status !== 'cancelled') restoreStock(ctx.store, ctx.company.id, i); });
      order.items.forEach((i) => { i.status = 'cancelled'; });
      order.status = 'cancelled';
      order.closedAt = new Date().toISOString();
      computeTotals(order, ctx.company.taxRate);
      ctx.store.save(S('orders'), order);
      ctx.log = { action: 'order.cancelled', detail: order.number };
      return order;
    });

    r.add('POST', `${base}/orders/:oid/pay`, (ctx) => {
      ctx.need(cash);
      const order = loadOrder(ctx, ctx.params.oid);
      const result = pay(ctx, order, ctx.body?.payments, ctx.body?.customer);
      ctx.log = { action: result.invoice ? 'invoice.issued' : 'order.partial_payment', detail: `${order.number}` };
      return result;
    });

    // Table QR codes: the secret key of each table (created for older tables on first view).
    // Mobile money sent by a guest: the cashier checks the SMS on the venue's phone, then confirms
    // (records the payment, possibly closing the order) or reports it as not received.
    r.add('POST', `${base}/orders/:oid/batches/:bid/mobile-money`, (ctx) => {
      ctx.need(cash);
      const order = loadOrder(ctx, ctx.params.oid);
      const batch = (order.batches || []).find((x) => x.id === ctx.params.bid);
      if (!batch?.momo) throw new HttpError(404, 'not_found', 'Paiement introuvable / Payment not found');
      const action = ctx.body?.action;
      if (!['confirm', 'reject'].includes(action)) throw new HttpError(400, 'invalid_action', 'Action invalide / Invalid action');
      if (batch.momo.status === 'confirmed') throw new HttpError(409, 'already_confirmed', 'Paiement déjà confirmé / Already confirmed');
      const who = ctx.user?.name || '';
      const at = new Date().toISOString();
      if (action === 'reject') {
        Object.assign(batch.momo, { status: 'rejected', checkedAt: at, checkedBy: who });
        ctx.store.save(S('orders'), order);
        ctx.log = { action: 'order.mobile_money_rejected', detail: `${order.number} · ${batch.momo.reference}` };
        return order;
      }
      Object.assign(batch.momo, { status: 'confirmed', checkedAt: at, checkedBy: who });
      const due = round2(order.total - (order.paidAmount || 0));
      const amount = round2(Math.min(batch.momo.amount, due));
      ctx.log = { action: 'order.mobile_money_confirmed', detail: `${order.number} · ${batch.momo.reference} · ${amount}` };
      if (order.status !== 'open' || amount <= 0) { ctx.store.save(S('orders'), order); return order; }
      return pay(ctx, order, [{ method: 'mobile', amount, provider: batch.momo.provider, reference: batch.momo.reference }], null, { keepOpenUntilServed: true }).order;
    });

    r.add('GET', `${base}/qr-codes`, (ctx) => {
      ctx.need(cfgRead);
      return ctx.store.list(S('tables'), ctx.company.id)
        .sort((a, b) => `${a.zone || ''}${a.name}`.localeCompare(`${b.zone || ''}${b.name}`, 'fr', { numeric: true }))
        .map((tb) => {
          if (!tb.qrToken) { tb.qrToken = newQrToken(); ctx.store.save(S('tables'), tb); }
          return { id: tb.id, name: tb.name, zone: tb.zone || '', key: tb.qrToken, regeneratedAt: tb.qrRegeneratedAt || null };
        });
    });

    // Revoke a table's QR code (lost, copied, photographed…) and issue a new one.
    r.add('POST', `${base}/tables/:tid/qr/regenerate`, (ctx) => {
      ctx.need(cfgWrite);
      const tb = ctx.store.find(S('tables'), ctx.company.id, ctx.params.tid);
      if (!tb) throw new HttpError(404, 'table_not_found', 'Table introuvable / Table not found');
      tb.qrRevoked = [...(tb.qrRevoked || []), ...(tb.qrToken ? [sha256(tb.qrToken)] : [])].slice(-20);
      tb.qrToken = newQrToken();
      tb.qrRegeneratedAt = new Date().toISOString();
      ctx.store.save(S('tables'), tb);
      ctx.log = { action: 'table.qr_regenerated', detail: tb.name };
      return { id: tb.id, name: tb.name, zone: tb.zone || '', key: tb.qrToken, regeneratedAt: tb.qrRegeneratedAt };
    });

    r.add('GET', `${base}/kitchen`, (ctx) => {
      ctx.need([`${id}.kitchen`, `${id}.serve`]);
      const items = [];
      for (const o of openOrdersOf(ctx.store, ctx.company.id)) {
        for (const i of o.items) {
          if (i.status === 'served' || i.status === 'cancelled') continue;
          items.push({
            id: i.id, orderId: o.id, orderNumber: o.number, tableName: o.tableName || (o.type === 'delivery' ? `Livraison · ${o.delivery?.name || ''}`.trim() : o.type === 'takeaway' ? 'À emporter' : '—'),
            customerName: i.customerName || o.customerName, source: i.source || o.source, name: i.name, qty: i.qty, note: i.note,
            status: i.status, createdAt: i.createdAt,
          });
        }
      }
      return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    });

    r.add('GET', `${base}/closing`, (ctx) => {
      ctx.need([cash, `${id}.reports`]);
      const date = ctx.query.date || today();
      if (!DATE.test(date)) throw new HttpError(400, 'invalid_date', 'Date invalide / Invalid date');
      const byMethod = Object.fromEntries(PAY_METHODS.map((m) => [m, 0]));
      let total = 0;
      let count = 0;
      for (const o of ctx.store.list(S('orders'), ctx.company.id, (x) => (x.paid || []).length > 0)) {
        for (const p of o.paid) {
          if ((p.at || '').slice(0, 10) !== date) continue;
          byMethod[p.method] = round2(byMethod[p.method] + p.amount);
          total = round2(total + p.amount);
          count++;
        }
      }
      return { date, total, count, byMethod };
    });

    // ---------- Pro: margins per dish --------------------------------------------------
    // Guest reviews: read them all (hidden ones too), answer, hide or show again.
    r.add('GET', `${base}/reviews`, (ctx) => {
      ctx.need(cfgRead);
      const items = ctx.store.list(S('reviews'), ctx.company.id).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      return { ...ratingOf(ctx.store, ctx.company.id), items };
    });
    const reviewOf = (ctx) => {
      const rec = ctx.store.find(S('reviews'), ctx.company.id, ctx.params.rid);
      if (!rec) throw new HttpError(404, 'not_found', 'Avis introuvable / Review not found');
      return rec;
    };
    r.add('POST', `${base}/reviews/:rid/reply`, (ctx) => {
      ctx.need(cfgWrite);
      const rec = reviewOf(ctx);
      const text = String(ctx.body?.text || '').trim().slice(0, REVIEW_MAX);
      rec.reply = text ? { text, at: new Date().toISOString(), by: ctx.user.name } : null;
      ctx.log = { action: 'review.reply', detail: rec.orderNumber };
      return ctx.store.save(S('reviews'), rec);
    });
    r.add('POST', `${base}/reviews/:rid/visibility`, (ctx) => {
      ctx.need(cfgWrite);
      const rec = reviewOf(ctx);
      rec.hidden = !!ctx.body?.hidden;
      ctx.log = { action: rec.hidden ? 'review.hidden' : 'review.shown', detail: rec.orderNumber };
      return ctx.store.save(S('reviews'), rec);
    });

    r.add('GET', `${base}/margins`, (ctx) => {
      ctx.need(`${id}.reports`);
      ctx.feature('margins');
      const from = ctx.query.from || daysAgo(30);
      const to = ctx.query.to || today();
      if (!DATE.test(from) || !DATE.test(to)) throw new HttpError(400, 'invalid_date', 'Dates invalides / Invalid dates');
      const sold = new Map(salesReport(ctx.store, ctx.company.id, from, to).products.filter((p) => p.productId).map((p) => [p.productId, p]));
      // Cost actually recorded on each sale (the stock price may have moved since).
      const soldCost = new Map();
      for (const o of ctx.store.list(S('orders'), ctx.company.id, (x) => x.status === 'paid' && (x.closedAt || '').slice(0, 10) >= from && (x.closedAt || '').slice(0, 10) <= to)) {
        for (const i of o.items) {
          if (i.status === 'cancelled' || !i.productId || i.unitCost == null) continue;
          const c = soldCost.get(i.productId) || { qty: 0, cost: 0, revenue: 0 };
          c.qty += i.qty; c.cost = round2(c.cost + i.qty * i.unitCost); c.revenue = round2(c.revenue + i.qty * i.unitPrice);
          soldCost.set(i.productId, c);
        }
      }
      const rows = ctx.store.list(S('products'), ctx.company.id).map((p) => {
        const unitCost = productUnitCost(ctx.store, ctx.company.id, p);
        const s = sold.get(p.id) || { qty: 0, revenue: 0 };
        const sc = soldCost.get(p.id);
        const cost = sc ? round2(sc.cost + (s.qty - sc.qty) * (unitCost ?? 0)) : unitCost != null ? round2(s.qty * unitCost) : null;
        return {
          id: p.id, name: p.name, price: p.price, unitCost,
          unitMargin: unitCost != null ? round2(p.price - unitCost) : null,
          marginPct: unitCost != null && p.price > 0 ? round2(((p.price - unitCost) / p.price) * 100) : null,
          source: p.stockItemId && unitCost != null && p.cost == null ? 'stock' : p.stockItemId ? 'stock' : p.cost != null ? 'manual' : null,
          qty: s.qty, revenue: s.revenue, cost, margin: cost != null ? round2(s.revenue - cost) : null,
        };
      }).sort((a, b) => (b.margin ?? -1e12) - (a.margin ?? -1e12));
      const known = rows.filter((x) => x.margin != null);
      const revenue = round2(known.reduce((t, x) => t + x.revenue, 0));
      const margin = round2(known.reduce((t, x) => t + x.margin, 0));
      return {
        from, to, products: rows,
        totals: { revenue, cost: round2(revenue - margin), margin, marginPct: revenue > 0 ? round2((margin / revenue) * 100) : null },
        missingCost: rows.filter((x) => x.unitCost == null).length,
      };
    });

    // ---------- Pro: deliveries ---------------------------------------------------------
    const DELIVERY_FLOW = ['pending', 'on_the_way', 'delivered'];
    r.add('GET', `${base}/deliveries`, (ctx) => {
      ctx.need(floor);
      ctx.feature('delivery');
      const since = daysAgo(2);
      return ctx.store.list(S('orders'), ctx.company.id, (o) => o.type === 'delivery' && (o.status === 'open' || (o.openedAt || '').slice(0, 10) >= since))
        .sort(newestFirst).map(orderView);
    });

    r.add('PATCH', `${base}/orders/:oid/delivery`, (ctx) => {
      ctx.need([`${id}.pos`, `${id}.serve`, cash]);
      ctx.feature('delivery');
      const order = loadOrder(ctx, ctx.params.oid);
      if (order.type !== 'delivery' || !order.delivery) throw new HttpError(404, 'not_found', 'Livraison introuvable / Delivery not found');
      const b = ctx.body || {};
      if (b.driver !== undefined) order.delivery.driver = String(b.driver || '').trim().slice(0, 120);
      if (b.status !== undefined) {
        if (!DELIVERY_FLOW.includes(b.status)) throw new HttpError(400, 'invalid_status', 'Statut invalide / Invalid status');
        if (order.status === 'cancelled') throw new HttpError(409, 'order_closed', 'Commande annulée / Order cancelled');
        order.delivery.status = b.status;
        order.delivery[`${b.status}At`] = new Date().toISOString();
        // Delivered: every dish left the kitchen with the rider.
        if (b.status === 'delivered') order.items.forEach((i) => { if (i.status !== 'cancelled') i.status = 'served'; });
      }
      ctx.store.save(S('orders'), order);
      ctx.log = { action: 'order.delivery', detail: `${order.number} · ${order.delivery.status}` };
      return orderView(order);
    });

    // ---------- Pro: SMS promotions (sent for real once an SMS provider is plugged in) ----------
    const audience = (ctx, target) => {
      const since = target === 'recent' ? daysAgo(30) : target === 'lapsed' ? null : null;
      return ctx.store.list(S('customers'), ctx.company.id, (c) => c.smsConsent && c.phone && (
        target === 'recent' ? (c.lastVisitAt || '') >= since
          : target === 'lapsed' ? (c.lastVisitAt || '') < daysAgo(30)
            : target === 'loyal' ? (c.visits || 0) >= 3 : true));
    };
    r.add('GET', `${base}/campaigns`, (ctx) => {
      ctx.need(cfgRead);
      ctx.feature('customers');
      const targets = Object.fromEntries(['all', 'recent', 'lapsed', 'loyal'].map((k) => [k, audience(ctx, k).length]));
      return {
        provider: { configured: false, status: SMS_STATUS },
        targets,
        customers: ctx.store.list(S('customers'), ctx.company.id).length,
        history: ctx.store.list(S('campaigns'), ctx.company.id).sort(newestFirst).slice(0, 50),
      };
    });
    r.add('POST', `${base}/campaigns`, (ctx) => {
      ctx.need(cfgWrite);
      ctx.feature('customers');
      const message = String(ctx.body?.message || '').trim();
      const target = ['all', 'recent', 'lapsed', 'loyal'].includes(ctx.body?.target) ? ctx.body.target : 'all';
      if (message.length < 5 || message.length > 320) throw new HttpError(400, 'validation', 'Message de 5 à 320 caractères / Message must be 5 to 320 characters', { fields: { message: 'length' } });
      const to = audience(ctx, target);
      if (!to.length) throw new HttpError(409, 'no_recipients', 'Aucun client n’a accepté les SMS dans ce groupe / No customer in this group accepted SMS');
      const rec = ctx.store.insert(S('campaigns'), {
        companyId: ctx.company.id, message, target, recipients: to.length,
        // Opt-out mention required for promotional SMS.
        text: `${ctx.company.name}: ${message} STOP au ${ctx.company.phone || 'personnel'}`.slice(0, 480),
        status: SMS_STATUS, createdBy: ctx.user.name,
      });
      ctx.log = { action: 'campaign.created', detail: `${to.length} · ${message.slice(0, 40)}` };
      return new Reply(201, rec);
    });

    // ---------- Premium: forecasts (statistics on the venue's own history) ----------------
    // Each coming day is the weighted average of the same weekday over the last 8 weeks (recent
    // weeks count more), counted only from the first sale. An AI model can replace this later.
    r.add('GET', `${base}/forecast`, (ctx) => {
      ctx.need(`${id}.reports`);
      ctx.feature('forecasts');
      return forecastFor(ctx.store, ctx.company.id, Number(ctx.query.days) || 7);
    });

    // ---------- Premium: monthly review with advice ----------------------------------------
    r.add('GET', `${base}/monthly-review`, (ctx) => {
      ctx.need(`${id}.reports`);
      ctx.feature('monthly_review');
      const month = /^\d{4}-\d{2}$/.test(ctx.query.month || '') ? ctx.query.month : lastMonth();
      return monthlyReview(ctx.store, ctx.company, month);
    });

    r.add('GET', `${base}/reports`, (ctx) => {
      ctx.need(`${id}.reports`);
      ctx.feature('reports');
      const from = ctx.query.from || daysAgo(30);
      const to = ctx.query.to || today();
      if (!DATE.test(from) || !DATE.test(to)) throw new HttpError(400, 'invalid_date', 'Dates invalides / Invalid dates');
      const rep = salesReport(ctx.store, ctx.company.id, from, to);
      // Detailed charts (Premium): same report for the period just before, plus weekdays and categories.
      if (ctx.query.compare && hasFeatureOf(ctx.company, 'advanced_charts')) {
        const days = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1;
        const pTo = new Date(Date.parse(from) - 864e5).toISOString().slice(0, 10);
        const pFrom = new Date(Date.parse(from) - days * 864e5).toISOString().slice(0, 10);
        const prev = salesReport(ctx.store, ctx.company.id, pFrom, pTo);
        rep.previous = { from: pFrom, to: pTo, revenue: prev.revenue, orders: prev.orders, avgTicket: prev.avgTicket, cancelled: prev.cancelled, byDay: prev.byDay };
      }
      return rep;
    });

  }

  /** Sales of one venue between two dates (closing day), shared by reports, reviews and site comparison. */
  function salesReport(store, cid, from, to) {
      const inRange = (o) => (o.closedAt || '').slice(0, 10) >= from && (o.closedAt || '').slice(0, 10) <= to;
      const paid = store.list(S('orders'), cid, (o) => o.status === 'paid' && inRange(o));
      const cancelled = store.list(S('orders'), cid, (o) => o.status === 'cancelled' && inRange(o)).length;
      const revenue = round2(paid.reduce((s, o) => s + o.total, 0));
      const tax = round2(paid.reduce((s, o) => s + o.tax, 0));
      const byPayment = Object.fromEntries(PAY_METHODS.map((m) => [m, 0]));
      const days = new Map();
      const products = new Map();
      // Peak hours: orders and revenue by hour the order was opened (server local time).
      const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, orders: 0, revenue: 0 }));
      const byWeekday = Array.from({ length: 7 }, (_, day) => ({ day, orders: 0, revenue: 0, days: 0 }));
      const byCategory = new Map();
      const catOf = new Map(store.list(S('products'), cid).map((p) => [p.id, p.categoryId]));
      const catName = new Map(store.list(S('categories'), cid).map((c) => [c.id, c.name]));
      let cost = 0;
      let costedRevenue = 0;
      for (const o of paid) {
        const hr = new Date(o.openedAt || o.createdAt || o.closedAt).getHours();
        if (byHour[hr]) { byHour[hr].orders += 1; byHour[hr].revenue = round2(byHour[hr].revenue + o.total); }
        for (const p of o.paid) byPayment[p.method] = round2(byPayment[p.method] + p.amount);
        const day = o.closedAt.slice(0, 10);
        const wd = new Date(`${day}T12:00:00`).getDay();
        byWeekday[wd].orders += 1;
        byWeekday[wd].revenue = round2(byWeekday[wd].revenue + o.total);
        const d = days.get(day) || { date: day, revenue: 0, orders: 0 };
        d.revenue = round2(d.revenue + o.total);
        d.orders += 1;
        days.set(day, d);
        for (const i of o.items) {
          if (i.status === 'cancelled') continue;
          const key = i.productId || i.name;
          const p = products.get(key) || { productId: i.productId || null, name: i.name, qty: 0, revenue: 0 };
          p.qty += i.qty;
          p.revenue = round2(p.revenue + i.qty * i.unitPrice);
          products.set(key, p);
          if (i.unitCost != null) { cost = round2(cost + i.qty * i.unitCost); costedRevenue = round2(costedRevenue + i.qty * i.unitPrice); }
          const cat = catName.get(catOf.get(i.productId)) || '—';
          byCategory.set(cat, round2((byCategory.get(cat) || 0) + i.qty * i.unitPrice));
        }
      }
      return {
        from, to, revenue, tax, orders: paid.length, cancelled,
        avgTicket: paid.length ? round2(revenue / paid.length) : 0,
        byPayment,
        byDay: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
        byHour,
        topProducts: [...products.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 10),
        products: [...products.values()],
        byWeekday: byWeekday.map((w) => ({ ...w, days: countWeekdays(from, to, w.day) })),
        byCategory: [...byCategory.entries()].map(([name, revenue]) => ({ name, revenue })).sort((a, b) => b.revenue - a.revenue),
        // Cost of what was sold, for the lines whose cost was known when sold.
        cost, costedRevenue,
      };
  }

  /** Forecast of the coming days from the venue's own sales history. */
  function forecastFor(store, cid, horizon = 7) {
    horizon = Math.max(1, Math.min(14, horizon));
    const WEEKS = 8;
    const from = daysAgo(WEEKS * 7);
    const to = daysAgo(1);
    const paid = store.list(S('orders'), cid, (o) => o.status === 'paid' && (o.closedAt || '').slice(0, 10) >= from && (o.closedAt || '').slice(0, 10) <= to);
    const firstDay = paid.reduce((m, o) => (o.closedAt.slice(0, 10) < m ? o.closedAt.slice(0, 10) : m), to);
    const perDay = new Map();
    const hours = Array.from({ length: 7 }, () => Array(24).fill(0));
    const productQty = new Map();
    for (const o of paid) {
      const day = o.closedAt.slice(0, 10);
      const d = perDay.get(day) || { revenue: 0, orders: 0 };
      d.revenue = round2(d.revenue + o.total); d.orders += 1;
      perDay.set(day, d);
      const opened = new Date(o.openedAt || o.closedAt);
      hours[new Date(`${day}T12:00:00`).getDay()][opened.getHours()] += 1;
      for (const i of o.items) {
        if (i.status === 'cancelled' || !i.productId) continue;
        const p = productQty.get(i.productId) || { name: i.name, byWeekday: Array(7).fill(0) };
        p.byWeekday[new Date(`${day}T12:00:00`).getDay()] += i.qty;
        productQty.set(i.productId, p);
      }
    }
    const historyDays = paid.length ? Math.round((Date.parse(to) - Date.parse(firstDay)) / 864e5) + 1 : 0;
    // Past occurrences of each weekday since the first sale, most recent first.
    const occurrences = (wd) => {
      const list = [];
      for (let k = 1; k <= WEEKS * 7; k++) {
        const day = daysAgo(k);
        if (day < firstDay) break;
        if (new Date(`${day}T12:00:00`).getDay() === wd) list.push(day);
      }
      return list;
    };
    const days = [];
    for (let k = 0; k < horizon; k++) {
      const date = new Date(Date.now() + k * 864e5).toISOString().slice(0, 10);
      const wd = new Date(`${date}T12:00:00`).getDay();
      const past = occurrences(wd);
      let wsum = 0; let rev = 0; let ord = 0;
      past.forEach((day, idx) => {
        const w = WEEKS - idx; // 8 for last week, 1 for eight weeks ago
        const d = perDay.get(day) || { revenue: 0, orders: 0 };
        rev += w * d.revenue; ord += w * d.orders; wsum += w;
      });
      const peakHour = hours[wd].some((n) => n > 0) ? hours[wd].indexOf(Math.max(...hours[wd])) : null;
      days.push({ date, weekday: wd, revenue: wsum ? round2(rev / wsum) : 0, orders: wsum ? Math.round((ord / wsum) * 10) / 10 : 0, samples: past.length, peakHour });
    }
    // Dishes and purchases for the horizon: average sold per weekday occurrence.
    const weekdayCount = Array(7).fill(0).map((_, wd) => Math.max(1, occurrences(wd).length));
    const products = [...productQty.entries()].map(([pid, p]) => {
      const qty = days.reduce((t, d) => t + p.byWeekday[d.weekday] / weekdayCount[d.weekday], 0);
      return { productId: pid, name: p.name, qty: Math.round(qty * 10) / 10 };
    }).filter((p) => p.qty > 0).sort((a, b) => b.qty - a.qty);
    const productsById = new Map(store.list(S('products'), cid).map((p) => [p.id, p]));
    const needs = new Map();
    for (const p of products) {
      const prod = productsById.get(p.productId);
      if (!prod?.stockItemId) continue;
      needs.set(prod.stockItemId, round2((needs.get(prod.stockItemId) || 0) + p.qty * (prod.qtyPerUnit ?? 1)));
    }
    const purchases = store.list(S('stock'), cid).map((st) => {
      const need = needs.get(st.id) || 0;
      const toBuy = round2(Math.max(0, need + (st.minQty || 0) - st.qty));
      return { id: st.id, name: st.name, unit: st.unit || '', inStock: st.qty, need, toBuy, cost: st.unitCost != null ? round2(toBuy * st.unitCost) : null };
    }).filter((x) => x.need > 0 || x.toBuy > 0).sort((a, b) => b.toBuy - a.toBuy);
    return {
      method: 'weekday_weighted_average',
      historyDays,
      confidence: historyDays >= 28 ? 'good' : historyDays >= 14 ? 'medium' : 'low',
      days,
      totals: { revenue: round2(days.reduce((t, d) => t + d.revenue, 0)), orders: Math.round(days.reduce((t, d) => t + d.orders, 0)) },
      products: products.slice(0, 15),
      purchases,
    };
  }

  /** Month in review: figures against the month before, and concrete advice drawn from them. */
  function monthlyReview(store, company, month) {
    const cid = company.id;
    const [y, m] = month.split('-').map(Number);
    const from = `${month}-01`;
    const to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    const prevMonth = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
    const pFrom = `${prevMonth}-01`;
    const pTo = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
    const cur = salesReport(store, cid, from, to);
    const prev = salesReport(store, cid, pFrom, pTo);
    const change = (a, b) => (b > 0 ? round2(((a - b) / b) * 100) : null);
    const WD = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
    const WD_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const weekdays = cur.byWeekday.map((w) => ({ ...w, avg: w.days ? round2(w.revenue / w.days) : 0 }));
    const open = weekdays.filter((w) => w.revenue > 0);
    const best = open.length ? open.reduce((a, b) => (b.avg > a.avg ? b : a)) : null;
    const worst = open.length > 1 ? open.reduce((a, b) => (b.avg < a.avg ? b : a)) : null;
    const hours = cur.byHour.filter((x) => x.orders > 0);
    const peak = hours.length ? hours.reduce((a, b) => (b.orders > a.orders ? b : a)) : null;
    const catalogue = store.list(S('products'), cid, (p) => p.available);
    const soldIds = new Set(cur.products.map((p) => p.productId));
    const unsold = catalogue.filter((p) => !soldIds.has(p.id)).map((p) => p.name);
    const lowMargin = catalogue.map((p) => ({ p, c: productUnitCost(store, cid, p) }))
      .filter(({ p, c }) => c != null && p.price > 0 && (p.price - c) / p.price < 0.3)
      .map(({ p, c }) => ({ name: p.name, marginPct: round2(((p.price - c) / p.price) * 100) }));
    const marginPct = cur.costedRevenue > 0 ? round2(((cur.costedRevenue - cur.cost) / cur.costedRevenue) * 100) : null;
    const lowStock = store.list(S('stock'), cid, (s) => s.minQty > 0 && s.qty <= s.minQty).map((s) => s.name);
    const cancelRate = cur.orders + cur.cancelled > 0 ? round2((cur.cancelled / (cur.orders + cur.cancelled)) * 100) : 0;
    const mobileShare = cur.revenue > 0 ? round2(((cur.byPayment.mobile || 0) / cur.revenue) * 100) : 0;
    const newCustomers = store.list(S('customers'), cid, (c) => (c.firstVisitAt || c.createdAt || '').slice(0, 7) === month).length;
    const curLabel = ['XAF', 'XOF'].includes(company.currency) ? 'FCFA' : (company.currency || '');
    const fmt = (n) => `${Math.round(n).toLocaleString('fr-FR')} ${curLabel}`.trim();

    const advice = [];
    const add = (level, fr, en) => advice.push({ level, fr, en });
    const revChange = change(cur.revenue, prev.revenue);
    if (!cur.orders) add('warn', 'Aucune vente encaissée ce mois-ci : vérifiez que la caisse encaisse bien chaque commande.', 'No paid sale this month: check that the till takes payment for every order.');
    if (revChange != null && revChange <= -10) add('bad', `Le chiffre d’affaires baisse de ${Math.abs(Math.round(revChange))} % par rapport au mois précédent. Relancez vos clients avec une promo SMS ciblée sur ceux qui ne sont pas revenus depuis 30 jours.`, `Revenue is down ${Math.abs(Math.round(revChange))}% on last month. Win customers back with an SMS promo to those not back for 30 days.`);
    if (revChange != null && revChange >= 10) add('good', `Le chiffre d’affaires progresse de ${Math.round(revChange)} %. Notez ce qui a marché (plats, soirées, promos) pour le refaire.`, `Revenue is up ${Math.round(revChange)}%. Note what worked (dishes, nights, promos) to do it again.`);
    if (worst && best && worst.avg < best.avg * 0.5) add('warn', `Le ${WD[worst.day]} rapporte en moyenne ${fmt(worst.avg)}, contre ${fmt(best.avg)} le ${WD[best.day]}. Essayez une offre spéciale du ${WD[worst.day]} (formule, happy hour) pour remplir ce jour creux.`, `${WD_EN[worst.day]} brings ${fmt(worst.avg)} on average against ${fmt(best.avg)} on ${WD_EN[best.day]}. Try a ${WD_EN[worst.day]} special (set menu, happy hour) to fill this quiet day.`);
    if (peak) add('info', `Votre heure de pointe est vers ${peak.hour} h (${peak.orders} commandes sur le mois). Prévoyez plus de personnel en salle et en cuisine entre ${Math.max(0, peak.hour - 1)} h et ${peak.hour + 1} h.`, `Your peak hour is around ${peak.hour}:00 (${peak.orders} orders this month). Plan more floor and kitchen staff between ${Math.max(0, peak.hour - 1)}:00 and ${peak.hour + 1}:00.`);
    if (cur.topProducts[0]) add('good', `Votre plat star est « ${cur.topProducts[0].name} » (${cur.topProducts[0].qty} vendus). Mettez-le en avant en haut de la carte QR et ne tombez jamais en rupture.`, `Your star dish is “${cur.topProducts[0].name}” (${cur.topProducts[0].qty} sold). Feature it at the top of the QR menu and never run out.`);
    if (lowMargin.length) add('bad', `Marge faible (moins de 30 %) sur : ${lowMargin.slice(0, 4).map((x) => x.name).join(', ')}. Revoyez le prix, la portion ou le fournisseur.`, `Low margin (under 30%) on: ${lowMargin.slice(0, 4).map((x) => x.name).join(', ')}. Review price, portion or supplier.`);
    if (unsold.length && cur.orders) add('warn', `${unsold.length} produit(s) jamais vendu(s) ce mois-ci (${unsold.slice(0, 4).join(', ')}${unsold.length > 4 ? '…' : ''}). Retirez-les de la carte ou faites-les goûter.`, `${unsold.length} product(s) never sold this month (${unsold.slice(0, 4).join(', ')}${unsold.length > 4 ? '…' : ''}). Remove them or offer tastings.`);
    if (cancelRate >= 5) add('bad', `${cancelRate} % des commandes ont été annulées. Vérifiez les ruptures de stock et les temps d’attente en cuisine.`, `${cancelRate}% of orders were cancelled. Check stock-outs and kitchen waiting times.`);
    const ticketChange = change(cur.avgTicket, prev.avgTicket);
    if (ticketChange != null && ticketChange <= -5) add('warn', `Le panier moyen baisse (${fmt(cur.avgTicket)}, ${Math.round(ticketChange)} %). Proposez systématiquement une boisson ou un dessert.`, `Average ticket is down (${fmt(cur.avgTicket)}, ${Math.round(ticketChange)}%). Always suggest a drink or a dessert.`);
    if (cur.orders && mobileShare < 10 && !Object.values(mobileMoneyOf(company)).some((x) => x.enabled)) add('info', 'Activez MTN MoMo et Airtel Money dans « Mon établissement » : vos clients pourront payer depuis la table.', 'Turn on MTN MoMo and Airtel Money in “My venue”: guests will be able to pay from the table.');
    if (lowStock.length) add('warn', `Stock bas : ${lowStock.slice(0, 5).join(', ')}. Passez commande avant le week-end.`, `Low stock: ${lowStock.slice(0, 5).join(', ')}. Order before the weekend.`);
    if (hasFeatureOf(company, 'customers')) add(newCustomers ? 'good' : 'info', newCustomers ? `${newCustomers} nouveau(x) client(s) ont laissé leur numéro. Envoyez-leur une offre de bienvenue pour les faire revenir.` : 'Aucun nouveau numéro client ce mois-ci : demandez au personnel de rappeler aux clients qu’ils peuvent laisser leur numéro au moment de commander.', newCustomers ? `${newCustomers} new customer(s) left their number. Send them a welcome offer to bring them back.` : 'No new customer number this month: ask staff to remind guests they can leave their number when ordering.');

    return {
      month, from, to, previousMonth: prevMonth,
      revenue: cur.revenue, orders: cur.orders, avgTicket: cur.avgTicket, cancelled: cur.cancelled, cancelRate,
      previous: { revenue: prev.revenue, orders: prev.orders, avgTicket: prev.avgTicket },
      changes: { revenue: revChange, orders: change(cur.orders, prev.orders), avgTicket: ticketChange },
      marginPct, mobileShare, newCustomers,
      bestDay: best ? { day: best.day, avg: best.avg } : null, worstDay: worst ? { day: worst.day, avg: worst.avg } : null,
      peakHour: peak ? peak.hour : null,
      topProducts: cur.topProducts.slice(0, 5), unsold, lowMargin, lowStock,
      byDay: cur.byDay, weekdays,
      advice,
    };
  }

  // ---------- public QR ordering (no account needed, limited to one company) --------------
  // Each guest submission is a "batch" added to the table's open ticket (the cashier keeps
  // one ticket per table). Items carry the batch id, so the guest can follow exactly the
  // items they sent with the secret tracking key returned at submission.
  const KEY = /^[A-Za-z0-9_-]{16,64}$/;

  /* ---------- Guest reviews ----------
     One review per guest submission (batch), only once it was served or paid: no review without
     a real order. The venue can answer a review and hide an abusive one. */
  const REVIEW_MAX = 600;
  function reviewEligible(order, batch) {
    if (batch.reviewId) return 'already_reviewed';
    const live = order.items.filter((i) => i.batchId === batch.id && i.status !== 'cancelled');
    if (!live.length) return 'cancelled';
    if (!(live.every((i) => i.status === 'served') || batchPaid(order, batch) || order.status === 'paid')) return 'not_served';
    return null;
  }
  function ratingOf(store, cid) {
    const list = store.list(S('reviews'), cid, (r) => !r.hidden);
    const dist = [0, 0, 0, 0, 0];
    list.forEach((r) => { dist[r.rating - 1] += 1; });
    return { average: list.length ? round2(list.reduce((t, r) => t + r.rating, 0) / list.length) : 0, count: list.length, distribution: dist };
  }
  const publicReview = (r) => ({ id: r.id, name: r.name || '', rating: r.rating, comment: r.comment || '', createdAt: r.createdAt, reply: r.reply?.text ? { text: r.reply.text, at: r.reply.at } : null });

  function findBatch(store, cid, tokenHash) {
    for (const o of store.list(S('orders'), cid, (x) => (x.batches || []).some((b) => b.tokenHash === tokenHash))) {
      const batch = o.batches.find((b) => b.tokenHash === tokenHash);
      if (batch) return { order: o, batch };
    }
    return null;
  }

  /** Guest-facing status of one batch: received → preparing → ready → served (or cancelled). */
  const batchTotal = (order, batch) => round2(order.items
    .filter((i) => i.batchId === batch.id && i.status !== 'cancelled').reduce((t, i) => t + i.qty * i.unitPrice, 0));
  /**
   * Is this guest's part of the ticket paid? Confirmed mobile money pays its own batch; money taken
   * at the till covers the guest batches in the order they were sent.
   */
  function batchPaid(order, batch) {
    if (order.status === 'paid') return true;
    if (batch.momo?.status === 'confirmed') return true;
    const momoPaid = (order.batches || []).filter((b) => b.momo?.status === 'confirmed').reduce((t, b) => t + Math.min(b.momo.amount, batchTotal(order, b)), 0);
    let covered = round2((order.paidAmount || 0) - momoPaid);
    for (const b of order.batches || []) {
      if (b.momo?.status === 'confirmed') continue;
      const due = batchTotal(order, b);
      if (covered + 0.001 < due) return false;
      covered = round2(covered - due);
      if (b.id === batch.id) return true;
    }
    return false;
  }

  /**
   * Why the guest may not cancel this batch themselves, or null if they may. Only while every dish is
   * still "received" (kitchen has not started), and never once money is involved (paid at the till,
   * or a mobile-money payment sent or confirmed): then the staff handle it.
   */
  function guestCancelBlock(order, batch) {
    if (order.status !== 'open') return 'order_closed';
    const live = order.items.filter((i) => i.batchId === batch.id && i.status !== 'cancelled');
    if (!live.length) return 'already_cancelled';
    if (live.some((i) => i.status !== 'new')) return 'in_preparation';
    if (batchPaid(order, batch) || (batch.momo && batch.momo.status !== 'rejected')) return 'payment_started';
    return null;
  }

  /** Guest-facing status of one batch: received → preparing → ready → served (or cancelled). */
  function batchView(order, batch, c) {
    const items = order.items.filter((i) => i.batchId === batch.id);
    const live = items.filter((i) => i.status !== 'cancelled');
    let status = 'received';
    if (order.status === 'cancelled' || !live.length) status = 'cancelled';
    else if (order.status === 'paid' || live.every((i) => i.status === 'served')) status = 'served';
    else if (live.every((i) => i.status === 'ready' || i.status === 'served')) status = 'ready';
    else if (live.some((i) => i.status !== 'new')) status = 'preparing';
    const payment = { method: batch.payment || 'counter', paid: batchPaid(order, batch) };
    const cancelBlock = guestCancelBlock(order, batch);
    if (batch.momo) {
      const mm = c ? mobileMoneyOf(c)[batch.momo.provider] : null;
      Object.assign(payment, {
        provider: batch.momo.provider, label: MOBILE_MONEY[batch.momo.provider].label,
        amount: batch.momo.amount, reference: batch.momo.reference, status: batch.momo.status,
        paid: payment.paid,
        merchant: mm?.merchant || '', merchantName: mm?.name || c?.name || '', ussd: mm?.ussd || MOBILE_MONEY[batch.momo.provider].ussd,
      });
    }
    return {
      number: order.number,
      tableName: order.tableName,
      createdAt: batch.createdAt,
      customerName: batch.customerName || '',
      payment,
      status,
      cancellable: !cancelBlock,
      canReview: !reviewEligible(order, batch),
      review: batch.review ? { rating: batch.review.rating, comment: batch.review.comment } : null,
      cancelledByGuest: status === 'cancelled' && !!batch.cancelledByGuest,
      items: items.map((i) => ({ name: i.name, qty: i.qty, unitPrice: i.unitPrice, note: i.note || '', status: i.status })),
      total: round2(live.reduce((s, i) => s + i.qty * i.unitPrice, 0)),
    };
  }

  const submitted = (order, batch, key, c) => ({
    id: order.id, number: order.number, status: order.status, tableName: order.tableName,
    trackingKey: key, batch: batchView(order, batch, c),
  });

  const QR_MAX_QTY = 30;
  const QR_MAX_LINES = 40;
  function publicRoutes(r, rateLimit) {
    const company = (store, cid) => {
      const c = store.getCompany(cid);
      if (!c || !(c.modules || []).includes(id)) throw new HttpError(404, 'not_found', 'Établissement introuvable / Not found');
      return c;
    };
    const pub = `/api/public/${id}`;
    // A printed QR carries the table's secret key. Older QR codes carried the table id: they keep
    // working until the table gets its own key (first visit of the QR page or a regeneration).
    const resolveTable = (store, c, key) => {
      const k = String(key || '');
      const tables = store.list(S('tables'), c.id);
      const byKey = tables.find((tb) => tb.qrToken && tb.qrToken === k);
      if (byKey) return byKey;
      const legacy = tables.find((tb) => tb.id === k && !tb.qrToken);
      if (legacy) return legacy;
      const hash = sha256(k);
      if (tables.some((tb) => (tb.qrRevoked || []).includes(hash) || (tb.id === k && tb.qrToken))) {
        throw new HttpError(410, 'qr_revoked', 'Ce QR code est désactivé. Demandez un nouveau code au personnel. / This QR code is disabled. Please ask the staff for a new one.');
      }
      throw new HttpError(404, 'table_not_found', 'Table introuvable / Table not found');
    };
    const version = (rec) => encodeURIComponent(rec.updatedAt || '');

    r.add('GET', `${pub}/:cid/menu`, (ctx) => {
      const c = company(ctx.store, ctx.params.cid);
      let table = null;
      if (ctx.query.table) table = resolveTable(ctx.store, c, ctx.query.table);
      const img = (key) => `${pub}/${c.id}/image/brand/${key}?v=${version(c)}`;
      const categories = ctx.store.list(S('categories'), c.id).sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
      const products = ctx.store.list(S('products'), c.id, (p) => p.available)
        .map((p) => ({
          id: p.id, categoryId: p.categoryId, name: p.name, price: p.price, description: p.description || '', kind: p.kind || 'other',
          photo: p.photo?.data ? `${pub}/${c.id}/image/product/${p.id}?v=${version(p)}` : null,
        }));
      return {
        company: {
          name: c.name, currency: c.currency, description: c.description || '', address: c.address || '',
          phone: c.phone || '', hours: c.hours || '', accentColor: c.accentColor || '',
          logo: c.logo ? img('logo') : null, cover: c.cover ? img('cover') : null,
          theme: themeOf(c),
        },
        ordering: c.qrOrdering !== false,
        collectCustomers: hasFeatureOf(c, 'customers'),
        rating: (({ average, count }) => ({ average, count }))(ratingOf(ctx.store, c.id)),
        payments: Object.fromEntries(Object.entries(mobileMoneyOf(c)).filter(([, m]) => m.enabled)
          .map(([k, m]) => [k, { label: MOBILE_MONEY[k].label, merchant: m.merchant, name: m.name || c.name, ussd: m.ussd }])),
        table: table ? { name: table.name } : null,
        categories: categories.map((x) => ({ id: x.id, name: x.name, color: x.color || '' })),
        products,
      };
    }, { public: true });

    // Logo, cover and product photos (stored as data URLs, served as cacheable images).
    r.add('GET', `${pub}/:cid/image/:kind/:key`, (ctx) => {
      const c = company(ctx.store, ctx.params.cid);
      let data = null;
      if (ctx.params.kind === 'brand' && ['logo', 'cover'].includes(ctx.params.key)) data = c[ctx.params.key];
      else if (ctx.params.kind === 'product') data = ctx.store.find(S('products'), c.id, ctx.params.key)?.photo?.data;
      const image = decodeImage(data);
      if (!image) throw new HttpError(404, 'not_found', 'Image introuvable / Image not found');
      return new RawReply(image.type, image.buffer, { 'Cache-Control': 'public, max-age=86400' });
    }, { public: true });

    r.add('POST', `${pub}/:cid/order`, (ctx) => {
      const c = company(ctx.store, ctx.params.cid);
      const b = ctx.body || {};
      // Idempotency: the phone sends the same key again after a network failure or a double tap.
      const key = KEY.test(String(b.clientKey || '')) ? String(b.clientKey) : newToken();
      const tokenHash = sha256(key);
      const already = findBatch(ctx.store, c.id, tokenHash);
      if (already) return new Reply(200, submitted(already.order, already.batch, key, c));

      if (c.qrOrdering === false) throw new HttpError(403, 'ordering_closed', 'Commandes en ligne fermées : appelez un serveur / Online ordering is closed: please call a waiter');
      if (!rateLimit(`qr:${ctx.ip}:${c.id}`)) throw new HttpError(429, 'rate_limited', 'Trop de requêtes / Too many requests');
      if (!b.tableId) throw new HttpError(400, 'table_not_found', 'Table introuvable / Table not found');
      const table = resolveTable(ctx.store, c, b.tableId);
      // A guest's phone cannot empty the stock with one huge order: big orders go through the staff.
      if (Array.isArray(b.items) && (b.items.length > QR_MAX_LINES || b.items.some((i) => Math.floor(Number(i?.qty ?? 1)) > QR_MAX_QTY))) {
        throw new HttpError(400, 'qr_order_too_big', `Commande trop importante pour le QR code (max ${QR_MAX_QTY} par article) : demandez au serveur. / Order too big for QR ordering: please ask a waiter.`);
      }
      // Counter, or mobile money straight to the venue's merchant account (checked by the cashier).
      const payment = String(b.payment || 'counter');
      if (payment !== 'counter') {
        if (!MOBILE_MONEY[payment]) throw new HttpError(400, 'invalid_payment', 'Mode de paiement invalide / Invalid payment method');
        if (!mobileMoneyOf(c)[payment].enabled) throw new HttpError(400, 'payment_unavailable', 'Ce mode de paiement n’est pas proposé ici / This payment method is not offered here');
      }
      const batch = {
        id: newId(), tokenHash, createdAt: new Date().toISOString(), payment,
        customerName: String(b.customerName || '').trim().slice(0, 120),
      };
      const sub = { company: c, store: ctx.store, user: null, log: null, need: () => {}, can: () => true, body: b };
      const order = createOrder(sub, {
        tableId: table.id, type: 'dine_in', customerName: batch.customerName,
        source: 'qr', items: b.items,
        lineExtra: { batchId: batch.id, source: 'qr', customerName: batch.customerName },
      });
      order.batches = [...(order.batches || []), batch];
      // Customer list (Pro): the guest may leave a number, and say yes to promo SMS.
      if (hasFeatureOf(c, 'customers') && b.customer && normPhone(b.customer.phone)) {
        rememberCustomer(ctx.store, c.id, { name: b.customer.name || batch.customerName, phone: b.customer.phone, smsConsent: !!b.customer.smsConsent });
        batch.customerPhone = normPhone(b.customer.phone);
      }
      if (payment !== 'counter') {
        const amount = round2(order.items.filter((i) => i.batchId === batch.id).reduce((t, i) => t + i.qty * i.unitPrice, 0));
        // Short reference the guest types as the payment reason: order number + letter of the batch.
        const reference = `${order.number.replace(/\D/g, '').replace(/^0+/, '') || '0'}${String.fromCharCode(64 + Math.min(order.batches.length, 26))}`;
        batch.momo = { provider: payment, amount, reference, status: 'pending' };
      }
      ctx.store.save(S('orders'), order);
      const count = order.items.filter((i) => i.batchId === batch.id).reduce((n, i) => n + i.qty, 0);
      const who = batch.customerName ? ` · ${batch.customerName}` : '';
      push(ctx.store, c, 'qr', 'plan', { fr: `Nouvelle commande QR · ${placeFr(order)}`, en: `New QR order · ${placeEn(order)}` },
        { fr: `${count} article(s)${who}`, en: `${count} item(s)${who}` }, { tag: `qr-${batch.id}` });
      if (batch.momo) announceMomo(ctx.store, c, order, batch);
      return new Reply(201, submitted(order, batch, key, c));
    }, { public: true });

    // Live follow-up as Server-Sent Events: each time the order is saved, the guest's part of it is
    // pushed to the phone. The stream closes after a few minutes and the browser reconnects by itself.
    r.add('GET', `${pub}/:cid/track/:key/events`, (ctx) => {
      const c = company(ctx.store, ctx.params.cid);
      if (!KEY.test(ctx.params.key)) throw new HttpError(404, 'not_found', 'Commande introuvable / Order not found');
      const tokenHash = sha256(ctx.params.key);
      if (!findBatch(ctx.store, c.id, tokenHash)) throw new HttpError(404, 'not_found', 'Commande introuvable / Order not found');
      return new StreamReply((req, res) => {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store',
          Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
        });
        res.write('retry: 3000\n\n');
        let last = '';
        let orderId = null;
        let stopped = false;
        const push = () => {
          if (stopped) return;
          const found = findBatch(ctx.store, c.id, tokenHash);
          if (!found) return stop();
          orderId = found.order.id;
          const data = JSON.stringify(batchView(found.order, found.batch, c));
          if (data !== last) { last = data; res.write(`event: order\ndata: ${data}\n\n`); }
        };
        // Pushed as soon as the order changes (kitchen, waiter, cashier), not on a timer.
        const onChange = (e) => {
          if (e.collection === S('orders') && e.companyId === c.id && (!orderId || e.id === orderId)) setImmediate(push);
        };
        ctx.store.on('change', onChange);
        const ping = setInterval(() => res.write(': ping\n\n'), SSE_PING_MS);
        const end = setTimeout(() => stop(), SSE_MAX_MS);
        function cleanup() { stopped = true; ctx.store.off('change', onChange); clearInterval(ping); clearTimeout(end); }
        function stop() { if (!stopped) { cleanup(); res.end(); } }
        req.on('close', () => { if (!stopped) cleanup(); });
        push();
      });
    }, { public: true });

    // The guest changes how they pay (counter / MTN / Airtel) until the payment is confirmed.
    r.add('POST', `${pub}/:cid/track/:key/payment`, (ctx) => {
      const c = company(ctx.store, ctx.params.cid);
      if (!KEY.test(ctx.params.key)) throw new HttpError(404, 'not_found', 'Commande introuvable / Order not found');
      if (!rateLimit(`qrpay:${ctx.ip}:${c.id}`)) throw new HttpError(429, 'rate_limited', 'Trop de requêtes / Too many requests');
      const found = findBatch(ctx.store, c.id, sha256(ctx.params.key));
      if (!found) throw new HttpError(404, 'not_found', 'Commande introuvable / Order not found');
      const { order, batch } = found;
      const payment = String(ctx.body?.payment || '');
      if (payment !== 'counter') {
        if (!MOBILE_MONEY[payment]) throw new HttpError(400, 'invalid_payment', 'Mode de paiement invalide / Invalid payment method');
        if (!mobileMoneyOf(c)[payment].enabled) throw new HttpError(400, 'payment_unavailable', 'Ce mode de paiement n’est pas proposé ici / This payment method is not offered here');
      }
      if (order.status !== 'open' || batchPaid(order, batch)) {
        throw new HttpError(409, 'already_paid', 'Cette commande est déjà réglée / This order is already paid');
      }
      const items = order.items.filter((i) => i.batchId === batch.id && i.status !== 'cancelled');
      if (!items.length || items.every((i) => i.status === 'served')) {
        throw new HttpError(409, 'already_served', 'Commande déjà servie : réglez avec le personnel / Already served: please pay the staff');
      }
      batch.payment = payment;
      if (payment === 'counter') delete batch.momo;
      else {
        const amount = round2(order.items.filter((i) => i.batchId === batch.id && i.status !== 'cancelled').reduce((t, i) => t + i.qty * i.unitPrice, 0));
        const reference = batch.momo?.reference || `${order.number.replace(/\D/g, '').replace(/^0+/, '') || '0'}${String.fromCharCode(64 + Math.min(order.batches.indexOf(batch) + 1, 26))}`;
        batch.momo = { provider: payment, amount, reference, status: 'pending' };
      }
      ctx.store.save(S('orders'), order);
      if (batch.momo) announceMomo(ctx.store, c, order, batch);
      return batchView(order, batch, c);
    }, { public: true });

    // The guest cancels their own submission, only while the kitchen has not started it.
    r.add('POST', `${pub}/:cid/track/:key/cancel`, (ctx) => {
      const c = company(ctx.store, ctx.params.cid);
      if (!KEY.test(ctx.params.key)) throw new HttpError(404, 'not_found', 'Commande introuvable / Order not found');
      if (!rateLimit(`qrcancel:${ctx.ip}:${c.id}`)) throw new HttpError(429, 'rate_limited', 'Trop de requêtes / Too many requests');
      const found = findBatch(ctx.store, c.id, sha256(ctx.params.key));
      if (!found) throw new HttpError(404, 'not_found', 'Commande introuvable / Order not found');
      const { order, batch } = found;
      const block = guestCancelBlock(order, batch);
      if (block === 'in_preparation') throw new HttpError(409, 'in_preparation', 'Commande déjà en préparation : adressez-vous au serveur / Already being prepared: please ask your waiter');
      if (block === 'payment_started') throw new HttpError(409, 'payment_started', 'Un paiement est en cours : adressez-vous à la caisse / A payment is under way: please ask the till');
      if (block) throw new HttpError(409, block, 'Cette commande ne peut plus être annulée / This order can no longer be cancelled');
      order.items.forEach((i) => {
        if (i.batchId !== batch.id || i.status === 'cancelled') return;
        restoreStock(ctx.store, c.id, i);
        i.status = 'cancelled';
      });
      batch.cancelledByGuest = true;
      batch.cancelledAt = new Date().toISOString();
      delete batch.momo;
      computeTotals(order, c.taxRate);
      // Nothing left on the ticket and nothing paid: the table is free again.
      if (!order.items.some((i) => i.status !== 'cancelled') && !(order.paidAmount > 0)) {
        order.status = 'cancelled';
        order.closedAt = batch.cancelledAt;
      }
      ctx.store.save(S('orders'), order);
      return batchView(order, batch, c);
    }, { public: true });

    // The guest rates their order (stars + comment), once, after it was served or paid.
    r.add('POST', `${pub}/:cid/track/:key/review`, (ctx) => {
      const c = company(ctx.store, ctx.params.cid);
      if (!KEY.test(ctx.params.key)) throw new HttpError(404, 'not_found', 'Commande introuvable / Order not found');
      if (!rateLimit(`qrreview:${ctx.ip}:${c.id}`)) throw new HttpError(429, 'rate_limited', 'Trop de requêtes / Too many requests');
      const found = findBatch(ctx.store, c.id, sha256(ctx.params.key));
      if (!found) throw new HttpError(404, 'not_found', 'Commande introuvable / Order not found');
      const { order, batch } = found;
      const block = reviewEligible(order, batch);
      if (block === 'already_reviewed') throw new HttpError(409, 'already_reviewed', 'Vous avez déjà donné votre avis sur cette commande / You already reviewed this order');
      if (block) throw new HttpError(409, 'not_served', 'Vous pourrez donner votre avis une fois servi / You can leave a review once served');
      const rating = Number(ctx.body?.rating);
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(400, 'validation', 'Choisissez une note de 1 à 5 étoiles / Pick 1 to 5 stars', { fields: { rating: 'required' } });
      const comment = String(ctx.body?.comment || '').trim().slice(0, REVIEW_MAX);
      const name = String(ctx.body?.name ?? batch.customerName ?? '').trim().slice(0, 40);
      const rec = ctx.store.insert(S('reviews'), {
        companyId: c.id, orderId: order.id, batchId: batch.id, orderNumber: order.number, tableName: order.tableName || '',
        rating, comment, name, hidden: false,
      });
      batch.reviewId = rec.id;
      batch.review = { rating, comment };
      ctx.store.save(S('orders'), order);
      const stars = `${'★'.repeat(rating)}${'☆'.repeat(5 - rating)}`;
      const said = comment ? ` · « ${comment.slice(0, 80)} »` : '';
      push(ctx.store, c, 'review', 'reviews', { fr: 'Nouvel avis client', en: 'New guest review' },
        { fr: `${stars}${name ? ` · ${name}` : ''}${said}`, en: `${stars}${name ? ` · ${name}` : ''}${said}` }, { tag: `review-${rec.id}` });
      return new Reply(201, batchView(order, batch, c));
    }, { public: true });

    // Reviews shown on the venue page: average, distribution and the latest visible reviews.
    r.add('GET', `${pub}/:cid/reviews`, (ctx) => {
      const c = company(ctx.store, ctx.params.cid);
      const items = ctx.store.list(S('reviews'), c.id, (r) => !r.hidden)
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 50).map(publicReview);
      return { ...ratingOf(ctx.store, c.id), items };
    }, { public: true });

    // Live follow-up of one guest submission (one-off read, also the fallback when streams are blocked).
    r.add('GET', `${pub}/:cid/track/:key`, (ctx) => {
      const c = company(ctx.store, ctx.params.cid);
      if (!KEY.test(ctx.params.key)) throw new HttpError(404, 'not_found', 'Commande introuvable / Order not found');
      const found = findBatch(ctx.store, c.id, sha256(ctx.params.key));
      if (!found) throw new HttpError(404, 'not_found', 'Commande introuvable / Order not found');
      return batchView(found.order, found.batch, c);
    }, { public: true });
  }

  return { id, name, icon, color, collections, routes, publicRoutes, summary, computeTotals, salesReport, storageKey: S };
}
