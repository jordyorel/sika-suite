// Shared engine for restaurants and bars: tables, menus, orders, kitchen display,
// cashier (multi-method payments), invoices, stock deduction, reports and QR ordering.
import { applyDiscounts, lineGross, lineNet, publicDiscount, readDiscount, readReason } from '../discounts.js';
import { chargeRoom, guestIn, hotelFor, inHouse } from '../hotel-bill.js';
import { HttpError, NOT_APPROVED, Reply, RawReply, StreamReply, decodeImage } from '../http.js';
import { f, storageKey, newestFirst } from '../collections.js';
import { newId, newToken, sha256 } from '../security.js';
import { MOBILE_MONEY, mobileMoneyOf } from '../payments.js';
import { hasFeature as hasFeatureOf } from '../plans.js';
import { themeOf } from '../app.js';
import { notify, vapidKeys, wantsAlert } from '../push.js';
import { followOrder, tellGuests, unfollowOrder } from '../guest-push.js';
import { onlineOf, nextService, openState, deliveryPriced, quoteDelivery, pointOf, roadKm } from '../online.js';
import { DRINK_KINDS, atCounter, counterLabel, venueProfile, stationFor, nightOf, pricesKept } from '../venue.js';
import { invoicePrefixOf } from '../invoice-number.js';
import { PIN_ROLES, authorOf, dropPin, givePin, hasBarScreen, pinStates, requireSign, signersFor, unblockPin } from '../screens.js';
import { issueLink, issueVisit, linkValid, visitValid } from '../visit.js';
import { learn, suggest } from '../suggest.js';
import { guestLateSince, liveOf } from '../supervision.js';
import { depositsOn, salesByPerson, tillByPerson } from '../people.js';
import { ACCOUNTING, registerAccounting } from '../accounting.js';
import { requireOpenMonth } from '../ledger.js';

export const PAY_METHODS = ['cash', 'card', 'mobile', 'transfer', 'voucher'];
// In a hotel's restaurant or bar, also the guest's room (src/hotel-bill.js): sold here, collected by the hotel.
// A vehicle rental can keep part of a deposit: it pays the bill, no money comes in that day (src/modules/rental.js).
const tallyOf = (id) => [...PAY_METHODS, id === 'rental' ? 'deposit' : 'room'];
/** Orders the till has something of: paid, or a deposit held for them. */
const inTill = (x) => (x.paid || []).length > 0 || !!x.deposit;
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
const today = () => nightOf();
/** Day of service of a sale or a payment ('' when it has none). */
const dayOf = (at) => (at ? nightOf(at) : '');
const daysAgo = (n) => nightOf(new Date(Date.now() - n * 864e5).toISOString());
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Phone kept as digits with an optional leading +, e.g. "+242 06 444 22 11" → "+242064442211". */
export const normPhone = (v) => {
  const raw = String(v || '').trim();
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 6 || digits.length > 15) return '';
  return (raw.startsWith('+') ? '+' : '') + digits;
};
/** Who orders: first name and phone, required for every guest order. */
const guestContact = (b) => {
  const name = String(b.customer?.name || b.customerName || '').trim().slice(0, 60);
  const phone = normPhone(b.customer?.phone);
  const errors = {};
  if (name.length < 2) errors.name = 'required';
  if (!phone) errors.phone = 'phone';
  return { name, phone, errors };
};
const contactError = (fields) => new HttpError(400, 'validation', 'Indiquez votre prénom et votre téléphone / Give your first name and phone', { fields });
const SMS_STATUS = 'not_configured'; // no SMS provider plugged in yet: campaigns are saved, not sent
const ITEM_FLOW = ['new', 'preparing', 'ready', 'served'];
const newQrToken = () => newToken().slice(0, 24);
const SSE_PING_MS = 15_000; // keeps proxies from closing an idle stream
const SSE_MAX_MS = 5 * 60_000; // the browser reconnects on its own after this

/** Under its threshold, or simply finished. */
const isLow = (s) => s.qty <= (s.minQty || 0);
/**
 * A stock item after its quantity was typed in. `fullQty` is what the shelf held when it was last
 * filled: the gauge goes down from there. A small correction upwards is not a delivery.
 */
function filled(before, after) {
  const full = before?.fullQty ?? before?.qty ?? 0;
  const delivered = !before || after.qty > full || after.qty - before.qty >= full * 0.25;
  return { ...after, fullQty: delivered && after.qty > (before?.qty ?? 0) ? after.qty : full };
}

export function hospitalityModule({ id, name, icon, color, extraCollections = {} }) {
  const S = (c) => storageKey(id, c);
  const base = `/api/m/${id}`;
  const TALLY = tallyOf(id);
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
        f('color', 'text', 'Couleur', 'Color'),
        f('sortOrder', 'number', 'Ordre d’affichage', 'Display order'),
      ],
    },
    products: {
      label: { fr: 'Produits & prix', en: 'Products & prices' }, read: floor, write: cfgWrite,
      list: ['name', 'categoryId', 'price', 'stockLeft', 'available'],
      // What is left, for the whole team (a waiter does not read the stock itself): null = not followed.
      present(store, company) {
        const stock = new Map(store.list(S('stock'), company.id).map((s) => [s.id, s.qty]));
        return (p) => ({ ...p, stockLeft: servingsLeft(p, stock) });
      },
      // "Suivre le stock": the quantity typed on the product goes to its stock item, created if there is none.
      beforeSave(store, company, data) {
        const { stockQty, ...product } = data;
        if (stockQty == null || !hasFeatureOf(company, 'stock')) return product;
        const linked = product.stockItemId ? store.find(S('stock'), company.id, product.stockItemId) : null;
        if (linked) store.save(S('stock'), filled(linked, { ...linked, qty: stockQty }));
        else {
          const unit = ['beer', 'wine', 'spirit', 'soft', 'bottle'].includes(product.kind) ? 'bottle' : 'unit';
          product.stockItemId = store.insert(S('stock'), { companyId: company.id, name: product.name, unit, qty: stockQty, fullQty: stockQty, minQty: null, unitCost: product.cost ?? null, supplier: null }).id;
        }
        return product;
      },
      fields: [
        f('name', 'text', 'Nom', 'Name', { required: true }),
        f('categoryId', 'ref', 'Catégorie / menu', 'Category / menu', { ref: 'categories', required: true }),
        f('price', 'number', 'Prix unitaire', 'Unit price', { required: true, min: 0 }),
        f('kind', 'select', 'Type', 'Type', { options: KINDS }),
        // Which screen prepares it. Left empty: drinks go to the bar, the rest to the kitchen.
        f('station', 'select', 'Préparé en', 'Prepared at', { options: [
          { v: 'kitchen', fr: 'Cuisine', en: 'Kitchen' }, { v: 'bar', fr: 'Bar', en: 'Bar' },
        ] }),
        f('stockItemId', 'ref', 'Article de stock lié', 'Linked stock item', { ref: 'stock' }),
        f('stockQty', 'number', 'Quantité restante', 'Quantity left', { min: 0 }), // kept on the stock item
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
        if (store.list(S('orders'), company.id, (o) => (o.status === 'open' || toServe(o)) && o.tableId === rec.id).length) {
          throw new HttpError(409, 'table_busy', 'Table occupée : clôturez la commande d’abord / Table is occupied');
        }
      },
      fields: [
        f('name', 'text', 'Nom de la table', 'Table name', { required: true }),
        f('zone', 'text', 'Zone / salle', 'Zone / room'),
        f('seats', 'number', 'Nombre de places', 'Seats'),
        f('vip', 'bool', 'Table VIP', 'VIP table'),
        f('notes', 'textarea', 'Notes', 'Notes'),
      ],
    },
    staff: {
      label: { fr: 'Équipe & codes PIN', en: 'Team & PIN codes' }, read: cfgRead, write: cfgWrite,
      list: ['name', 'role', 'phone', 'active'],
      // The code itself is never sent back: only whether there is one, and whether it is blocked.
      present(store, company) {
        const pins = pinStates(store, id, company.id);
        const tables = store.list(S('tables'), company.id);
        return (s) => ({ ...s, active: s.active !== false, hasPin: false, blockedUntil: null, ...pins.get(s.id), tables: tables.filter((t) => t.staffId === s.id).map((t) => t.id) });
      },
      beforeSave(store, company, data) {
        const name = data.name.toLowerCase();
        if (store.list(S('staff'), company.id, (x) => x.id !== data.id && x.active !== false && x.name.trim().toLowerCase() === name).length && data.active !== false) {
          throw new HttpError(409, 'duplicate', 'Ce prénom existe déjà : ajoutez une initiale, par exemple « Grâce M. » / This name exists already: add an initial, for example “Grace M.”', { fields: { name: 'duplicate' } });
        }
        return data;
      },
      // What they sold stays under their name; their tables go back to everyone.
      beforeDelete(store, company, rec) {
        dropPin(store, id, rec);
        for (const t of store.list(S('tables'), company.id, (x) => x.staffId === rec.id)) store.save(S('tables'), { ...t, staffId: null });
      },
      fields: [
        f('name', 'text', 'Nom complet', 'Full name', { required: true }),
        f('role', 'select', 'Fonction', 'Role', {
          required: true,
          options: [
            { v: 'server', fr: 'Serveur', en: 'Waiter' }, { v: 'cashier', fr: 'Caissier', en: 'Cashier' },
            { v: 'cook', fr: 'Cuisinier', en: 'Cook' }, { v: 'barman', fr: 'Barman', en: 'Bartender' },
            { v: 'driver', fr: 'Livreur', en: 'Rider' }, { v: 'manager', fr: 'Manager', en: 'Manager' },
            { v: 'security', fr: 'Sécurité', en: 'Security' }, { v: 'dj', fr: 'DJ / animation', en: 'DJ / host' },
          ],
        }),
        f('phone', 'phone', 'Téléphone', 'Phone'),
        f('email', 'email', 'E-mail', 'Email'),
        f('active', 'bool', 'En service', 'On duty'),
      ],
    },
    stock: {
      label: { fr: 'Stocks', en: 'Stock' }, read: cfgRead, write: cfgWrite, feature: 'stock',
      list: ['name', 'qty', 'unit', 'minQty', 'usedBy'],
      // Items of the menu that use it: none = its quantity can never go down by itself.
      present(store, company) {
        const products = store.list(S('products'), company.id);
        return (s) => ({ ...s, usedBy: products.filter((p) => p.stockItemId === s.id).map((p) => p.name) });
      },
      beforeSave(store, company, data) { return filled(data.id ? store.find(S('stock'), company.id, data.id) : null, data); },
      // Deleted: the items that used it are simply no longer followed (they stay on sale).
      beforeDelete(store, company, rec) {
        for (const p of store.list(S('products'), company.id, (x) => x.stockItemId === rec.id)) store.save(S('products'), { ...p, stockItemId: null });
      },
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
      label: { fr: 'Factures', en: 'Invoices' }, read: [cash, `${id}.reports`, ACCOUNTING], write: null,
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
    ...{
      reservations: {
        label: { fr: 'Réservations', en: 'Bookings' }, read: floor, write: [cfgWrite, `${id}.pos`], feature: 'reservations',
        list: ['name', 'date', 'time', 'people', 'tableId', 'status'],
        fields: [
          f('name', 'text', 'Nom du client', 'Guest name', { required: true }),
          f('phone', 'phone', 'Téléphone', 'Phone'),
          f('date', 'date', 'Date', 'Date', { required: true }),
          f('time', 'time', 'Heure', 'Time', { required: true }),
          f('people', 'number', 'Nombre de personnes', 'Party size', { required: true, min: 1 }),
          f('tableId', 'ref', 'Table', 'Table', { ref: 'tables' }),
          ...(extraCollections.events ? [f('eventId', 'ref', 'Soirée / événement', 'Night / event', { ref: 'events' })] : []),
          f('status', 'select', 'Statut', 'Status', {
            required: true,
            options: [
              { v: 'pending', fr: 'À confirmer', en: 'To confirm' },
              { v: 'confirmed', fr: 'Confirmée', en: 'Confirmed' }, { v: 'arrived', fr: 'Arrivée', en: 'Arrived' },
              { v: 'no_show', fr: 'Pas venue', en: 'No-show' }, { v: 'cancelled', fr: 'Annulée', en: 'Cancelled' },
            ],
          }),
          f('notes', 'textarea', 'Notes (anniversaire, allergie…)', 'Notes (birthday, allergy…)'),
        ],
      },
    },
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

  // ---- the counter: orders without a table, taken by whoever stands behind the bar ----
  /** Counter orders are not for the hotel nor the rental modules, which only borrow this engine. */
  const counterOn = (company) => ['restaurant', 'bar'].includes(id) && hasFeatureOf(company, 'counter_orders');
  /** The number of a counter order without a name: 1, 2, 3… starting again each night. */
  function counterNo(ctx) {
    const night = today();
    const fresh = ctx.store.getCompany(ctx.company.id);
    const last = fresh.counters?.[`${id}_counter`];
    const no = last?.night === night ? last.no + 1 : 1;
    fresh.counters = { ...(fresh.counters || {}), [`${id}_counter`]: { night, no } };
    ctx.store.saveCompany(fresh);
    ctx.company.counters = fresh.counters;
    return no;
  }
  /** Two guests called Awa at the same time: the second tab is "Awa 2", never mistaken for the first. */
  function counterName(store, cid, wanted) {
    const name = String(wanted || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!name) return '';
    const taken = new Set(activeOrdersOf(store, cid).filter(atCounter).map((o) => (o.counter?.name || '').toLowerCase()));
    let out = name;
    for (let n = 2; taken.has(out.toLowerCase()); n += 1) out = `${name} ${n}`;
    return out;
  }
  /**
   * May they take this order? `pos`: any order. `order` (the shared Bar screen): at the counter, at a
   * table or to take away, never a delivery, and nothing else of what `pos` opens.
   */
  function needOrdering(ctx, type) {
    if (ctx.can(`${id}.pos`)) return;
    if (!counterOn(ctx.company) || type === 'delivery') ctx.need(`${id}.pos`);
    ctx.need(`${id}.order`);
  }
  /** Drinks go straight to the guest only when the person can pour them (same rule as the Bar screen). */
  const pours = (ctx) => ctx.can(STATION_PERM.bar) || (noBartender(ctx) && ctx.can(`${id}.serve`));
  // A venue with no bartender on its team: the floor staff pour the drinks themselves.
  const noBartender = (ctx) => !hasBarScreen(ctx.store, ctx.company.id) && !ctx.store.listUsers(ctx.company.id).some((u) => u.role === 'barman' && u.active !== false);
  /** "Served right away" is for the drinks of the bar only: a dish is always prepared. */
  const poured = (station, kind) => station === 'bar' && DRINK_KINDS.has(kind);
  const CLIENT_KEY = /^[A-Za-z0-9_-]{16,64}$/;
  const clientKeyOf = (b) => (CLIENT_KEY.test(String(b?.clientKey || '')) ? String(b.clientKey) : null);
  const isLate = (b, key) => !!(key && b?.takenAt && !Number.isNaN(Date.parse(b.takenAt)));
  /** "Prise par": the person whose paper this is. The sale is theirs; whoever signed stays written beside it. */
  function readTaker(ctx, b) {
    if (b?.takerId === undefined || b.takerId === null || b.takerId === '') return;
    if (!counterOn(ctx.company)) ctx.feature('counter_orders');
    const s = ctx.store.find(S('staff'), ctx.company.id, String(b.takerId));
    if (!s || s.active === false || !PIN_ROLES.includes(s.role)) throw new HttpError(400, 'taker_not_found', 'La personne choisie n’est plus dans l’équipe / The person chosen is no longer on the team');
    if (s.id !== ctx.staff?.id) ctx.taker = { id: s.id, name: s.name };
  }
  /** Who sold the lines: the taker of the paper, else whoever signed. */
  const sellerOf = (ctx) => {
    const author = authorOf(ctx);
    if (!ctx.taker) return author;
    return { byId: ctx.taker.id, by: ctx.taker.name, typedById: author.byId, typedBy: author.by, ...(author.unverified ? { unverified: true } : {}) };
  };
  const readServe = (ctx, b, type) => {
    if (!b?.serve) return false;
    if (!counterOn(ctx.company)) ctx.feature('counter_orders');
    if (!pours(ctx) || !ctx.can([`${id}.serve`, cash])) throw new HttpError(403, 'forbidden', 'Réservé au bar / For the bar only');
    if (type === 'delivery') throw new HttpError(409, 'not_served_here', 'Une livraison ne se sert pas au bar / A delivery is not served at the bar');
    return true;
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

  /**
   * Online orders paid in advance whose mobile money never came are cancelled after a while, and
   * their dishes go back to stock: unpaid orders cannot keep the menu "out of stock".
   * Checked whenever open orders are read (staff screens poll them, the public menu too).
   */
  const UNPAID_EXPIRE_MIN = 45;
  // Ordered while the venue was closed: nobody can check the money before it opens, so an order for
  // later waits until it is time to prepare it, and the minutes are counted from there.
  const beginsAt = (o) => Math.max(Date.parse(o.openedAt || 0), Date.parse(o.scheduled?.start || 0));
  function expireUnpaid(store, cid, list) {
    const limit = Date.now() - UNPAID_EXPIRE_MIN * 60e3;
    const out = [];
    for (const o of list) {
      if (awaitingPayment(o) && !(o.paidAmount > 0) && beginsAt(o) < limit) {
        o.items.forEach((i) => { if (i.status !== 'cancelled') { restoreStock(store, cid, i); i.status = 'cancelled'; } });
        for (const b of o.batches || []) if (b.momo?.status === 'pending') b.momo.status = 'expired';
        o.status = 'cancelled';
        o.cancelReason = 'unpaid_timeout';
        o.closedAt = new Date().toISOString();
        computeTotals(o, store.getCompany(cid)?.taxRate || 0);
        store.save(S('orders'), o);
      } else out.push(o);
    }
    return out;
  }
  const openOrdersOf = (store, cid) => expireUnpaid(store, cid, store.list(S('orders'), cid, (o) => o.status === 'open'));
  /**
   * Paid, but not everything is served: paying says nothing about the dishes. They stay on the kitchen and
   * bar screens, on the table, and in the guest's tracking until they are served (half a day at most).
   */
  const PAID_KEEP_MS = 12 * 3600e3;
  const toServe = (o) => o.status === 'paid' && Date.now() - Math.max(Date.parse(o.closedAt), Date.parse(o.scheduled?.for || 0)) < PAID_KEEP_MS
    && o.items.some((i) => i.status !== 'served' && i.status !== 'cancelled');
  /** Everything the team still has to do something about: open orders, and paid ones not served yet. */
  const activeOrdersOf = (store, cid) => expireUnpaid(store, cid, store.list(S('orders'), cid, (o) => o.status === 'open' || toServe(o)));
  // Everything ordered has been served: the ticket now only waits to be paid.
  const allServed = (o) => {
    const live = o.items.filter((i) => i.status !== 'cancelled');
    return live.length > 0 && live.every((i) => i.status === 'served');
  };

  // ---- push notifications to the staff's phones (src/push.js decides who gets what) ----
  // Takeaway: the table where the guest is waiting, else the name given at the counter.
  const packedFor = (o) => (o.fromTable ? ` · ${/^\d/.test(o.fromTable) ? 'table ' : ''}${o.fromTable}` : o.customerName ? ` · ${o.customerName}` : '');
  const placeFr = (o) => o.tableName || (atCounter(o) ? counterLabel(o) : o.type === 'delivery' ? `Livraison${o.delivery?.name ? ` · ${o.delivery.name}` : ''}` : `À emporter${packedFor(o)}`);
  const placeEn = (o) => o.tableName || (atCounter(o) ? counterLabel(o, 'en') : o.type === 'delivery' ? `Delivery${o.delivery?.name ? ` · ${o.delivery.name}` : ''}` : `Takeaway${packedFor(o)}`);

  // ---- orders for later ----
  /** Too early to prepare: it is on the screens with its time, but nothing rings yet. */
  const tooEarly = (o) => !!o.scheduled && Date.parse(o.scheduled.start) > Date.now();
  // A delivery for later is worked out backwards from the time promised to the guest: the rider leaves
  // the ride and a small margin before it, is called a little earlier (time to accept and to come), and
  // the kitchen begins its usual time before the rider leaves.
  const RIDE_DEFAULT = 20; // minutes, for an area the venue gave no time for
  const RIDE_MARGIN = 5;
  const CALL_BEFORE = 10;
  const NO_RIDER_BEFORE = 5; // still nobody this long before leaving: the team is told
  // The riders are the venue's own: the venue decides when to call them (it picks one, or offers the run).
  // Calling them by the clock is kept for the day Sika has its own riders; off unless SIKA_AUTO_RIDERS=on.
  const autoCall = () => process.env.SIKA_AUTO_RIDERS === 'on';
  /** For later, and the riders are not called yet: the run is only on the team's screens. */
  const runHeld = (o) => !!o.scheduled?.call && (autoCall() ? Date.parse(o.scheduled.call) > Date.now() : !o.delivery?.calledAt);
  const noRiderYet = (o) => !o.delivery.driverId && !o.delivery.driver;
  /** "11:40", on the venue's clock. */
  const hourAt = (company, iso) => new Intl.DateTimeFormat('fr-FR', { timeZone: onlineOf(company).timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
  /** "ven. 12:30", on the venue's clock. */
  function scheduledText(company, o, lang = 'fr') {
    const p = Object.fromEntries(new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'fr-FR', { timeZone: onlineOf(company).timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(o.scheduled.for)).map((x) => [x.type, x.value]));
    return `${p.weekday} ${p.hour}:${p.minute}`;
  }

  // ---- who looks after an order ----
  const activeStaff = (store, cid) => new Map(store.list(S('staff'), cid, (s) => s.active !== false).map((s) => [s.id, s.name]));
  /**
   * The server of an order: whoever it was given to or who took it, else the one of its table, else
   * whoever sent it. Null when there is nobody.
   */
  function serversOf(store, cid) {
    const people = activeStaff(store, cid);
    const tables = new Map(store.list(S('tables'), cid).map((tb) => [tb.id, tb.staffId]));
    return (o) => {
      const sid = [o.handedOver || o.taken ? o.staffId : null, tables.get(o.tableId || o.fromTableId), o.staffId].find((x) => x && people.has(x));
      return sid ? { id: sid, name: people.get(sid) } : null;
    };
  }
  /** Ordered by a guest in the room, at a table nobody looks after: the first person free takes it. */
  const nobodys = (o, server) => !server && o.status === 'open' && !!(o.batches || []).length && !!(o.tableId || o.fromTableId);
  /** A guest's order goes to the server of the table (kept on the order, for the reports). */
  function giveToServer(store, cid, order, table) {
    if (order.staffId || !table?.staffId) return;
    const name = activeStaff(store, cid).get(table.staffId);
    if (name) Object.assign(order, { staffId: table.staffId, staffName: name, byTable: true });
  }
  const money = (company, n) => `${Math.round(n).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ')} ${['XAF', 'XOF'].includes(company.currency) ? 'FCFA' : (company.currency || '')}`.trim();
  const lines = (items) => items.slice(0, 4).map((i) => `${i.qty} × ${i.name}`).join(', ') + (items.length > 4 ? '…' : '');
  function push(store, company, type, page, title, body, extra = {}) {
    notify(store, { companyId: company.id, module: id, type, url: `/#/app/${id}/${page}`, title, body, ...extra });
  }
  /** Kept on a shared screen without network, then sent with a wrong code: recorded, and the manager is told. */
  function warnUnsigned(ctx, order) {
    if (!ctx.unsigned) return;
    ctx.store.audit({ companyId: ctx.company.id, userId: ctx.staff.id, userName: ctx.staff.name, action: 'pin.unverified', detail: order.number, module: id });
    push(ctx.store, ctx.company, 'unsigned', 'plan', { fr: `Code non vérifié · ${placeFr(order)}`, en: `Code not verified · ${placeEn(order)}` },
      { fr: `${order.number}, prise hors ligne au nom de ${ctx.staff.name}, mais le code était faux.`, en: `${order.number}, taken offline as ${ctx.staff.name}, but the code was wrong.` }, { tag: `unsigned-${order.id}` });
  }
  /**
   * Online order paid in advance whose mobile money is not confirmed yet: the kitchen does not
   * see it (no fake orders cooked for nothing). It shows up there once the cashier confirms.
   */
  function awaitingPayment(order) {
    // (at a table nothing is held back: what is added after paying is prepared, and paid later)
    return !!order.prepaid && order.type !== 'dine_in' && order.status === 'open' && round2(order.paidAmount || 0) + 0.001 < round2(order.total || 0);
  }
  // ---- runs offered to the venue's own riders: the nearest one on duty first, then everyone ----
  const RIDER_FRESH_MS = 3 * 60e3; // a position older than this does not count
  const OFFER_MS = 60e3; // how long the nearest rider has the run for themselves
  /**
   * The dishes of a delivery are all ready and nobody has it yet: it is offered for a minute to the
   * nearest rider on duty, free and with a fresh position (by road from the venue, or from the guest
   * when the venue is not placed on the map). Without such a rider, every rider is told at once.
   * The rider app lists it to that rider only during the minute; then to all, first to tap wins.
   * A delivery for later is offered when the venue asks for it (`asked`), even while the kitchen still works on it.
   */
  function offerRun(store, company, order, asked = false) {
    const d = order.delivery;
    if (!d || d.driverId || d.offer || d.status !== 'pending' || order.status !== 'open' || awaitingPayment(order)) return;
    const live = order.items.filter((i) => i.status !== 'cancelled');
    if (!live.length) return;
    if (order.scheduled?.call ? !asked && (!autoCall() || runHeld(order) || d.driver || d.calledAt) : !live.every((i) => i.status === 'ready' || i.status === 'served')) return;
    if (order.scheduled?.call) d.calledAt = new Date().toISOString();
    const from = onlineOf(company).origin || d.location || null;
    const now = Date.now();
    const users = new Map(store.listUsers(company.id).map((u) => [u.id, u]));
    const busy = new Set(store.list(S('orders'), company.id, (o) => o.delivery?.driverId && runOpen(o))
      .map((o) => o.delivery.driverId));
    const nearest = from ? store.list(S('riders'), company.id, (p) => p.onDuty && p.lat != null && now - Date.parse(p.at) < RIDER_FRESH_MS && !busy.has(p.id)
      && users.get(p.id)?.active !== false && users.get(p.id)?.role === 'driver')
      .map((p) => ({ p, km: roadKm(from, p) })).sort((a, b) => a.km - b.km)[0] : null;
    if (!nearest) { announceRun(store, company, order, null); return; }
    d.offer = { riderId: nearest.p.id, name: users.get(nearest.p.id).name, km: nearest.km, at: new Date(now).toISOString(), until: new Date(now + OFFER_MS).toISOString() };
    announceRun(store, company, order, nearest.p.id);
    // The minute is over and nobody took it: every rider is told (their list shows it from then on).
    const timer = setTimeout(() => {
      const o = store.find(S('orders'), company.id, order.id);
      if (o && o.status === 'open' && !o.delivery?.driverId && o.delivery?.offer?.riderId === nearest.p.id && !o.delivery.offer.declined) announceRun(store, company, o, null);
    }, OFFER_MS + 500);
    timer.unref?.();
  }
  /**
   * Twice a minute (server.js), when riders are called by the clock: the deliveries for later whose time has come. The rider already chosen
   * is reminded, else the run is offered; if nobody has it shortly before it must leave, the team is told.
   */
  function callRiders(store, company) {
    if (!autoCall()) return;
    for (const o of activeOrdersOf(store, company.id)) {
      const d = o.delivery;
      if (!o.scheduled?.call || !runOpen(o) || d.status !== 'pending' || awaitingPayment(o) || runHeld(o)) continue;
      if (!noRiderYet(o)) {
        if (d.calledAt) continue;
        d.calledAt = new Date().toISOString();
        if (d.driverId) announceRun(store, company, o, d.driverId, true);
      } else if (!d.calledAt) offerRun(store, company, o);
      else if (!d.noRiderAt && runAlone(o)) {
        d.noRiderAt = new Date().toISOString();
        const at = hourAt(company, o.scheduled.leave);
        push(store, company, 'late', 'deliveries', { fr: `Aucun livreur · ${placeFr(o)}`, en: `No rider · ${placeEn(o)}` },
          { fr: `${o.number} doit partir à ${at} : choisissez un livreur`, en: `${o.number} must leave at ${at}: pick a rider` }, { tag: `norider-${o.id}` });
      } else continue;
      store.save(S('orders'), o);
    }
  }
  /** Called, and nobody took it: it must leave in a few minutes. */
  const runAlone = (o) => autoCall() && !!o.scheduled?.leave && noRiderYet(o) && Date.now() >= Date.parse(o.scheduled.leave) - NO_RIDER_BEFORE * 60e3;
  function announceRun(store, company, order, userId, theirs = false) {
    const place = order.delivery?.label || order.delivery?.zone || order.delivery?.address || '';
    const where = order.scheduled ? `Pour ${scheduledText(company, order)} · ${place}` : place;
    const whereEn = order.scheduled ? `For ${scheduledText(company, order, 'en')} · ${place}` : place;
    if (theirs) {
      push(store, company, 'run', 'deliveries', { fr: `Votre course · ${order.number}`, en: `Your run · ${order.number}` }, { fr: where, en: whereEn }, { tag: `run-${order.id}`, userId });
      return;
    }
    push(store, company, 'run', 'deliveries',
      { fr: userId ? `Course pour vous · ${order.number}` : `Course à prendre · ${order.number}`, en: userId ? `Run for you · ${order.number}` : `Run to take · ${order.number}` },
      { fr: `${where}${userId ? ' · vous avez 1 minute pour la prendre' : ''}`, en: `${whereEn}${userId ? ' · you have 1 minute to take it' : ''}` },
      { tag: `run-${order.id}`, ...(userId ? { userId } : {}) });
  }
  function announceMomo(store, company, order, batch) {
    const label = MOBILE_MONEY[batch.momo.provider]?.label || 'Mobile Money';
    push(store, company, 'momo', 'cashier', { fr: `${label} à vérifier · ${placeFr(order)}`, en: `${label} to check · ${placeEn(order)}` },
      { fr: `${money(company, batch.momo.amount)} · réf. ${batch.momo.reference}`, en: `${money(company, batch.momo.amount)} · ref. ${batch.momo.reference}` }, { tag: `momo-${batch.id}` });
  }
  /** An order that was held for its payment: the dishes ring in the kitchen, the drinks at the bar. */
  function announceToCook(ctx, order, fr, en) {
    if (tooEarly(order)) return;
    const stationOf = stationsOf(ctx.store, ctx.company);
    for (const station of ['kitchen', 'bar']) {
      const mine = order.items.filter((i) => i.status === 'new' && stationOf(i) === station);
      if (!mine.length) continue;
      push(ctx.store, ctx.company, 'toCook', station, { fr: `${fr} · ${placeFr(order)}`, en: `${en} · ${placeEn(order)}` },
        { fr: lines(mine), en: lines(mine) }, { tag: `cook-${station}-${order.id}`, except: ctx.user?.id, area: [station] });
    }
  }
  /** New dishes for the kitchen, and stock that just went under its threshold. */
  function announceLines(ctx, order, added) {
    if (ctx.later) { ctx.later.push(() => announceLines({ ...ctx, later: null }, order, added)); return; } // once everything is written
    const { store, company } = ctx;
    if (added.items.length && !awaitingPayment(order) && !tooEarly(order)) {
      // The dishes ring in the kitchen, the drinks at the bar.
      for (const station of ['kitchen', 'bar']) {
        const mine = added.items.filter((i) => (i.station || 'kitchen') === station);
        if (!mine.length) continue;
        push(store, company, 'toCook', station,
          { fr: `À préparer · ${placeFr(order)}`, en: `To prepare · ${placeEn(order)}` },
          { fr: lines(mine), en: lines(mine) }, { tag: `cook-${station}-${order.id}`, except: ctx.user?.id, area: [station] });
      }
    }
    for (const s of added.lowStock) {
      push(store, company, 'lowStock', 'stock', { fr: 'Stock bas', en: 'Low stock' },
        { fr: `${s.name} : ${s.qty} restant(s), seuil ${s.minQty || 0}`, en: `${s.name}: ${s.qty} left, threshold ${s.minQty || 0}` }, { tag: `stock-${s.id}` });
    }
  }

  function findOpenOrderForTable(store, cid, tableId) {
    return openOrdersOf(store, cid).find((o) => o.tableId === tableId) || null;
  }

  function computeTotals(order, taxRate = 0) {
    const subtotal = applyDiscounts(order);
    const tax = round2((subtotal * (taxRate || 0)) / 100);
    order.subtotal = subtotal;
    order.tax = tax;
    order.total = round2(subtotal + tax + (order.delivery?.fee || 0));
    return order;
  }

  /**
   * What the stock still allows for a product, as told to the guests: nothing when there is plenty,
   * `left` when only a few remain (their phone stops there), `soldOut` when not even one can be made.
   */
  const FEW_LEFT = 10;
  function servingsLeft(product, stock) {
    const per = product.qtyPerUnit ?? 1;
    if (!product.stockItemId || !(per > 0)) return null;
    return Math.floor(round2((stock.get(product.stockItemId) || 0) / per));
  }
  function stockState(product, stock) {
    const n = servingsLeft(product, stock);
    if (n == null) return {};
    return n < 1 ? { soldOut: true } : n < FEW_LEFT ? { left: n } : {};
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

  function applyLines(store, cid, order, prepared, extra = {}, company = store.getCompany(cid), author = {}, serveNow = false) {
    const now = new Date().toISOString();
    const added = { items: [], lowStock: [] };
    for (const l of prepared.lines) {
      const used = l.product.stockItemId ? round2(l.qty * (l.product.qtyPerUnit ?? 1)) : 0;
      const station = stationFor(company, l.product);
      const handed = serveNow && poured(station, l.product.kind); // already in the guest's hand
      order.items.push({
        id: newId(), ...author, productId: l.product.id, name: l.product.name, unitPrice: l.product.price,
        qty: l.qty, note: l.note, status: handed ? 'served' : 'new', createdAt: now, ...(handed ? { servedAt: now } : {}),
        stockItemId: l.product.stockItemId || null, stockUsed: used,
        unitCost: productUnitCost(store, cid, l.product),
        station, kind: l.product.kind || null, ...extra,
      });
      if (!handed) added.items.push({ name: l.product.name, qty: l.qty, station });
    }
    for (const [sid, need] of prepared.needs) {
      const s = store.find(S('stock'), cid, sid);
      const before = s.qty;
      s.qty = round2(s.qty - need);
      s.fullQty ??= before;
      store.save(S('stock'), s);
      if (before > (s.minQty || 0) && isLow(s)) added.lowStock.push(s);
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

  function createOrder(ctx, { tableId, type, customerName, source, items, staffId, lineExtra, serveNow = false, delivery = null, extra = null }) {
    const { store, company, user } = ctx;
    let table = null;
    if (tableId) {
      table = store.find(S('tables'), company.id, String(tableId));
      if (!table) throw new HttpError(400, 'table_not_found', 'Table introuvable / Table not found');
      const open = findOpenOrderForTable(store, company.id, table.id);
      if (open) return addItems(ctx, open, items, lineExtra, serveNow);
    }
    const prepared = prepareLines(store, company.id, items);
    const seq = nextSeq(ctx, `${id}_order`);
    const seller = ctx.taker || ctx.staff;
    const order = {
      companyId: company.id,
      number: `CMD-${String(seq).padStart(6, '0')}`,
      type: type || (table ? 'dine_in' : 'takeaway'),
      tableId: table ? table.id : null,
      tableName: table ? table.name : null,
      staffId: seller?.id || staffId || null,
      staffName: seller?.name || null,
      customerName: customerName ? String(customerName).slice(0, 120) : '',
      source: source || 'staff',
      status: 'open',
      items: [],
      paid: [],
      paidAmount: 0,
      openedBy: user ? user.id : null,
      openedAt: new Date().toISOString(),
      ...(delivery ? { type: 'delivery', delivery } : {}),
      ...(ctx.taker ? { typedById: (ctx.staff || user).id, typedBy: (ctx.staff || user).name } : {}),
      ...(extra || {}),
    };
    const added = applyLines(store, company.id, order, prepared, lineExtra, company, sellerOf(ctx), serveNow);
    computeTotals(order, company.taxRate);
    const saved = store.insert(S('orders'), order);
    announceLines(ctx, saved, added);
    return saved;
  }

  function addItems(ctx, order, items, lineExtra, serveNow = false) {
    const { store, company } = ctx;
    if (order.status !== 'open') throw new HttpError(409, 'order_closed', 'Commande déjà clôturée / Order already closed');
    const prepared = prepareLines(store, company.id, items);
    const added = applyLines(store, company.id, order, prepared, lineExtra, company, sellerOf(ctx), serveNow);
    // Ordered by the guest at a table without a server: whoever adds to it looks after it.
    const seller = ctx.taker || ctx.staff;
    if (!order.staffId && seller) Object.assign(order, { staffId: seller.id, staffName: seller.name, taken: true });
    computeTotals(order, company.taxRate);
    store.save(S('orders'), order);
    announceLines(ctx, order, added);
    return order;
  }

  function createInvoice(ctx, order, customer, change, at = new Date().toISOString()) {
    const { store, company } = ctx;
    const seq = nextSeq(ctx, `${id}_invoice`);
    const year = new Date().getFullYear();
    const lines = order.items.filter((i) => i.status !== 'cancelled').map((i) => ({
      name: i.name, qty: i.qty, unitPrice: i.unitPrice, total: lineGross(i),
      ...(i.off ? { off: i.off, discount: publicDiscount(i.discount) } : {}),
    }));
    if (order.delivery?.fee) lines.push({ name: 'Frais de livraison / Delivery fee', qty: 1, unitPrice: order.delivery.fee, total: order.delivery.fee });
    return store.insert(S('invoices'), {
      companyId: company.id,
      number: `${invoicePrefixOf(company)}-${year}-${String(seq).padStart(6, '0')}`,
      orderId: order.id,
      orderNumber: order.number,
      tableName: order.tableName,
      ...(order.fromTable ? { fromTable: order.fromTable } : {}),
      ...(atCounter(order) ? { type: 'counter', counter: order.counter } : {}),
      customName: customer?.name || order.customerName || '',
      customer: {
        name: customer?.name || order.customerName || '',
        email: customer?.email || '',
        phone: customer?.phone || '',
      },
      lines,
      ...(order.discount?.amount ? { discount: { ...publicDiscount(order.discount), amount: order.discount.amount } } : {}),
      ...(order.discountTotal ? { discountTotal: order.discountTotal } : {}),
      subtotal: order.subtotal,
      taxRate: company.taxRate || 0,
      tax: order.tax,
      total: order.total,
      payments: order.paid,
      change,
      issuedAt: at,
    });
  }

  function closePaid(ctx, order, customer, change = 0, at = new Date().toISOString()) {
    order.status = 'paid';
    order.closedAt = at;
    const invoice = createInvoice(ctx, order, customer, round2(change), at);
    order.invoiceId = invoice.id;
    order.change = round2(change);
    delete order.prepaid;
    return invoice;
  }

  /** A discount brought what is left to pay down to zero: the ticket only has to be closed. */
  const nothingLeft = (order) => order.status === 'open' && !order.prepaid && !!order.discountTotal && !toDeliver(order)
    && order.items.some((i) => i.status !== 'cancelled') && round2(order.total - (order.paidAmount || 0)) <= 0;

  function pay(ctx, order, payments, customer, opts = {}) {
    const { store, company } = ctx;
    if (order.status !== 'open') throw new HttpError(409, 'order_closed', 'Commande déjà clôturée / Order already closed');
    // Everything offered, or the deposit covers what is left after a discount: closed without a payment.
    if (nothingLeft(order) && !payments?.length) {
      const invoice = closePaid(ctx, order, customer);
      store.save(S('orders'), order);
      return { order, invoice, change: 0, remaining: 0 };
    }
    if (!Array.isArray(payments) || payments.length === 0 || payments.length > 10) {
      throw new HttpError(400, 'payments_required', 'Indiquez au moins un paiement / Provide at least one payment');
    }
    if (order.total <= 0) throw new HttpError(409, 'nothing_to_pay', 'Rien à encaisser / Nothing to pay');
    const at = opts.at || new Date().toISOString();
    let change = 0;
    const applied = [];
    for (const p of payments) {
      if (!PAY_METHODS.includes(p?.method) && !(p?.method === 'room' && opts.guest)) throw new HttpError(400, 'invalid_method', 'Mode de paiement invalide / Invalid payment method');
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
      if (p.method === 'room') Object.assign(extra, { room: opts.guest.roomName, guest: opts.guest.customerName, stayId: opts.guest.id });
      applied.push({ method: p.method, amount: round2(take), at, ...extra, ...authorOf(ctx) });
      change += amount - take;
    }
    order.paid = [...(order.paid || []), ...applied];
    order.paidAmount = round2(order.paid.reduce((s, a) => s + a.amount, 0));
    if (customer?.name) order.customerName = String(customer.name).slice(0, 120);
    let invoice = null;
    const stillCooking = order.items.some((i) => i.status !== 'cancelled' && i.status !== 'served');
    if (round2(order.total - order.paidAmount) <= 0) {
      // Paid in advance (mobile money): the ticket stays open until the last dish is served.
      // A delivery stays open until the rider has handed it over: closed, it could no longer leave.
      if ((opts.keepOpenUntilServed && stillCooking) || toDeliver(order)) order.prepaid = true;
      else invoice = closePaid(ctx, order, customer, change, at);
    }
    store.save(S('orders'), order);
    return { order, invoice, change: round2(change), remaining: round2(Math.max(0, order.total - order.paidAmount)) };
  }

  /** Money still due once the last dish is served: the till is told. */
  function announceServed(ctx, order) {
    const due = round2(order.total - (order.paidAmount || 0));
    if (order.status !== 'open' || !allServed(order) || due <= 0) return;
    push(ctx.store, ctx.company, 'toCollect', 'cashier', { fr: `À encaisser · ${placeFr(order)}`, en: `To collect · ${placeEn(order)}` },
      { fr: `Tout est servi · ${order.number} · ${money(ctx.company, due)}`, en: `All served · ${order.number} · ${money(ctx.company, due)}` },
      { tag: `collect-${order.id}`, except: ctx.user.id });
  }
  /**
   * A ticket paid in advance closes by itself once everything is served
   * (a delivery: once the rider has handed it over, see PATCH …/delivery).
   */
  function closeIfDone(ctx, order) {
    if (order.status === 'open' && order.prepaid && !toDeliver(order) && allServed(order) && round2(order.total - (order.paidAmount || 0)) <= 0) closePaid(ctx, order, null);
  }
  /** Does this venue work with names and codes? Without, "no server" would mean nothing. */
  const hasTeam = (ctx) => signersFor(ctx.store, id, ctx.company.id, 'order').some((s) => s.role !== 'manager');

  const orderView = (order) => order;
  /** A delivery not handed over yet. */
  function toDeliver(order) { return order.type === 'delivery' && !!order.delivery && !['delivered', 'cancelled'].includes(order.delivery.status); }
  /** Still to hand over: a rider can be chosen and the run moved along, even when the ticket is already paid. */
  const runOpen = (order) => order.status !== 'cancelled' && toDeliver(order);
  function loadOrder(ctx, oid) {
    const order = ctx.store.find(S('orders'), ctx.company.id, oid);
    if (!order) throw new HttpError(404, 'order_not_found', 'Commande introuvable / Order not found');
    return order;
  }

  // ---- preparation screens: the kitchen (dishes) and the bar (drinks) -------------------------
  const STATION_PERM = { kitchen: `${id}.kitchen`, bar: `${id}.bar` };
  /** Station of an item; items made before stations existed follow their product. */
  function stationsOf(store, company) {
    const products = new Map(store.list(S('products'), company.id).map((p) => [p.id, p]));
    const noKitchen = !venueProfile(company).kitchen;
    return (i) => (noKitchen ? 'bar' : i.station || stationFor(company, products.get(i.productId) || { kind: i.kind }));
  }
  /**
   * May this user open this preparation screen? Only the people who work there (and the managers):
   * each role keeps to its own lane. The floor team learns what is ready from the table plan and
   * its notifications, and marks it served from the order.
   */
  const canStation = (ctx, station) => ctx.can(STATION_PERM[station]);
  /**
   * What a preparation screen shows: items not served yet (to make, under way, ready to take),
   * of paid-or-payable orders, for these stations. The screen and its badge both read this.
   */
  function prepItems(ctx, stations) {
    const stationOf = stationsOf(ctx.store, ctx.company);
    const out = [];
    for (const o of activeOrdersOf(ctx.store, ctx.company.id)) {
      if (awaitingPayment(o)) continue;
      const left = o.type === 'delivery' && o.delivery?.status === 'on_the_way';
      for (const i of o.items) {
        if (left && i.status === 'ready') continue; // in the rider's bag, no longer waiting here
        if (i.status === 'served' || i.status === 'cancelled') continue;
        const station = stationOf(i);
        if (stations.includes(station)) out.push({ o, i, station });
      }
    }
    return out;
  }

  /**
   * Guests at a table without an open order yet (or any more): their phone, let in by the table's QR,
   * says it is still on the page about once a minute, and when the page is closed. One record per phone,
   * at the table it scanned last: going from one table to another frees the first one.
   */
  const PRESENT_MS = 3 * 60e3;
  function guestHere(store, cid, tableId, { visit, phone, page, left }) {
    const pid = /^[A-Za-z0-9_-]{16,64}$/.test(String(phone || '')) ? String(phone) : `visit-${String(visit).slice(-32)}`;
    const scan = Number(String(visit).split('.')[0]);
    const seen = store.find(S('presence'), cid, pid);
    if (left) {
      if (seen && seen.page === page) { seen.at = ''; store.save(S('presence'), seen); }
      return;
    }
    if (seen && seen.scan > scan) return; // an older tab, still open on the table left before
    if (seen && seen.tableId === tableId && seen.page === page && Date.now() - Date.parse(seen.at) < 30e3) return;
    if (!seen) for (const p of store.list(S('presence'), cid, (x) => !(x.scan > Date.now()))) store.remove(S('presence'), cid, p.id); // passes over
    store.save(S('presence'), { id: pid, companyId: cid, tableId, scan, page: String(page || '').slice(0, 40), at: new Date().toISOString() });
  }
  const guestTables = (store, cid) => new Set(store.list(S('presence'), cid, (p) => Date.now() - Date.parse(p.at) < PRESENT_MS).map((p) => p.tableId));

  /** Per table: its open order, the paid ones not fully served, and what is left to do (quantities). */
  function tableWork(active) {
    const out = new Map();
    for (const o of active) {
      if (!o.tableId) continue;
      if (!out.has(o.tableId)) out.set(o.tableId, { order: null, paid: [], todo: { new: 0, preparing: 0, ready: 0 } });
      const w = out.get(o.tableId);
      if (o.status === 'open') w.order = o; else w.paid.push(o);
      for (const i of o.items) if (w.todo[i.status] != null) w.todo[i.status] += i.qty;
    }
    return out;
  }

  function summary(store, company) {
    const cid = company.id;
    const active = activeOrdersOf(store, cid);
    const open = active.filter((o) => o.status === 'open');
    const tables = store.list(S('tables'), cid);
    const work = tableWork(active);
    const guests = guestTables(store, cid);
    const occupiedTables = tables.filter((x) => work.has(x.id) || guests.has(x.id))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }))
      .map((x) => ({ id: x.id, name: x.name, guest: guests.has(x.id), total: work.get(x.id)?.order?.total ?? null, todo: work.get(x.id)?.todo || null }));
    const t = today();
    const paidToday = store.list(S('orders'), cid, (o) => o.status === 'paid' && dayOf(o.closedAt) === t);
    const lowStockItems = store.list(S('stock'), cid, isLow)
      .map((s) => ({ id: s.id, name: s.name, qty: s.qty, minQty: s.minQty, unit: s.unit }));
    // Online orders waiting for their mobile money are not for the kitchen yet.
    const pending = active.filter((o) => !awaitingPayment(o)).reduce((n, o) => n + o.items.filter((i) => i.status === 'new' || i.status === 'preparing').length, 0);
    const toCollect = open.filter(allServed);
    const kpis = [
      { key: 'openOrders', label: { fr: 'Commandes en cours', en: 'Orders in progress' }, value: open.length - toCollect.length },
      { key: 'toCollect', label: { fr: 'Servies, à encaisser', en: 'Served, to collect' }, value: toCollect.length, alert: toCollect.length > 0 },
      { key: 'openValue', label: { fr: 'Valeur en cours', en: 'Open value' }, value: round2(open.reduce((s, o) => s + o.total, 0)), money: true },
      { key: 'occupied', label: { fr: 'Tables occupées', en: 'Occupied tables' }, value: `${occupiedTables.length}/${tables.length}` },
      { key: 'revenueToday', label: { fr: 'Encaissé aujourd’hui', en: 'Collected today' }, value: round2(paidToday.reduce((s, o) => s + o.total, 0)), money: true },
      { key: 'ordersToday', label: { fr: 'Factures du jour', en: 'Invoices today' }, value: paidToday.length },
      { key: 'kitchen', label: { fr: 'Articles en attente', en: 'Items pending' }, value: pending },
      { key: 'lowStock', label: { fr: 'Alertes de stock', en: 'Stock alerts' }, value: lowStockItems.length, alert: lowStockItems.length > 0 },
    ];
    return { kpis, occupiedTables, lowStockItems: lowStockItems.slice(0, 8) };
  }
  /** The remote supervision (src/supervision.js). */
  const live = (store, company) => liveOf(store, company, id, { activeOrdersOf, guestTables, awaitingPayment, allServed, isLow });

  // ---------- authenticated routes ------------------------------------------------------
  function routes(r) {
    registerAccounting(r, { id, base, S });
    // ---- the team: PIN codes and tables of each person (src/screens.js) ----
    const member = (ctx) => {
      ctx.need(cfgWrite);
      const s = ctx.store.find(S('staff'), ctx.company.id, ctx.params.sid);
      if (!s) throw new HttpError(404, 'not_found', 'Personne introuvable / Person not found');
      return s;
    };
    // The names to tap on a shared screen before typing a code.
    r.add('GET', `${base}/signers`, (ctx) => {
      ctx.need([...floor, `${id}.kitchen`]);
      // "Prise par": the team a paper can come from, with or without a code of their own.
      if (ctx.query.for === 'taker') {
        return counterOn(ctx.company) ? ctx.store.list(S('staff'), ctx.company.id, (s) => s.active !== false && PIN_ROLES.includes(s.role))
          .sort((a, b) => a.name.localeCompare(b.name, 'fr')).map((s) => ({ id: s.id, name: s.name, role: s.role })) : [];
      }
      const purpose = ['order', 'cash', 'manager'].includes(ctx.query.for) ? ctx.query.for : 'order';
      return signersFor(ctx.store, id, ctx.company.id, purpose);
    });
    r.add('POST', `${base}/staff/:sid/pin`, (ctx) => {
      const s = member(ctx);
      if (!PIN_ROLES.includes(s.role)) throw new HttpError(409, 'no_pin_role', 'Cette fonction n’a pas besoin de code / This job needs no code');
      const pin = givePin(ctx.store, id, s);
      ctx.log = { action: 'pin.created', detail: s.name };
      return { id: s.id, name: s.name, pin };
    });
    r.add('POST', `${base}/staff/:sid/unblock`, (ctx) => {
      const s = member(ctx);
      unblockPin(ctx.store, id, s);
      ctx.log = { action: 'pin.unblocked', detail: s.name };
      return { ok: true };
    });
    // All the tables of this person at once: those left out go back to everyone.
    r.add('PUT', `${base}/staff/:sid/tables`, (ctx) => {
      const s = member(ctx);
      if (!Array.isArray(ctx.body?.tableIds)) throw new HttpError(400, 'validation', 'Tables invalides / Invalid tables');
      const wanted = new Set(ctx.body.tableIds.map(String));
      const mine = [];
      const changed = new Map();
      for (const tb of ctx.store.list(S('tables'), ctx.company.id)) {
        if (wanted.has(tb.id)) mine.push(tb.name);
        const next = wanted.has(tb.id) ? s.id : tb.staffId === s.id ? null : tb.staffId || null;
        if (next !== (tb.staffId || null)) { ctx.store.save(S('tables'), { ...tb, staffId: next }); changed.set(tb.id, next); }
      }
      // The guests' orders under way follow the table to its new server.
      const people = activeStaff(ctx.store, ctx.company.id);
      for (const o of changed.size ? openOrdersOf(ctx.store, ctx.company.id) : []) {
        const tid = o.tableId || o.fromTableId;
        if (!changed.has(tid) || !(o.byTable || (!o.staffId && o.batches?.length))) continue;
        const next = changed.get(tid);
        ctx.store.save(S('orders'), { ...o, staffId: next, staffName: people.get(next) || null, byTable: !!next });
      }
      ctx.log = { action: 'staff.tables', detail: `${s.name} : ${mine.join(', ') || '—'}` };
      return { id: s.id, tables: [...wanted] };
    });

    r.add('GET', `${base}/summary`, (ctx) => {
      ctx.need(cfgRead);
      const s = summary(ctx.store, ctx.company);
      return { kpis: s.kpis, lowStockItems: s.lowStockItems };
    });

    // Live alerts of the staff app (sound, banner, badges on the tabs). A light snapshot that the
    // phone compares with the previous one; each part is only sent to the roles concerned.
    r.add('GET', `${base}/alerts`, (ctx) => {
      const cid = ctx.company.id;
      const open = activeOrdersOf(ctx.store, cid);
      const place = ctx.query.lang === 'en' ? placeEn : placeFr;
      const serverOf = serversOf(ctx.store, cid);
      const teamed = hasTeam(ctx);
      const out = { at: new Date().toISOString() };
      if (ctx.can([`${id}.kitchen`, `${id}.bar`])) {
        // Not paid yet (online, mobile money to confirm): no ring in the kitchen until it is.
        // The cook hears the dishes, the barman the drinks.
        const stationOf = stationsOf(ctx.store, ctx.company);
        const mine = (i) => ctx.can(STATION_PERM[stationOf(i)]);
        const cookable = open.filter((o) => !awaitingPayment(o) && !tooEarly(o));
        out.toCook = cookable.flatMap((o) => o.items.filter((i) => i.status === 'new' && mine(i))
          .map((i) => ({ id: i.id, name: i.name, qty: i.qty, place: place(o), orderId: o.id, station: stationOf(i) })));
        // Each screen's badge is the number its own header shows ("6 plats en cours"): the same
        // items (prepItems), counted by quantity (2 × Mojito = 2).
        out.stations = { kitchen: 0, bar: 0 };
        for (const { i, station } of prepItems(ctx, ['kitchen', 'bar'].filter((st) => canStation(ctx, st)))) out.stations[station] += i.qty;
        out.cooking = out.stations.kitchen + out.stations.bar;
      }
      if (ctx.can([`${id}.serve`, `${id}.pos`, cash])) {
        // Deliveries are not served at a table: they wait for a rider, on their own screen.
        // The counter has its own list: it calls the bar, not the waiters.
        if (ctx.can([`${id}.bar`, cash])) {
          const stationOf = stationsOf(ctx.store, ctx.company);
          out.counterReady = open.filter(atCounter).flatMap((o) => o.items.filter((i) => i.status === 'ready' && stationOf(i) === 'kitchen').map((i) => ({ id: i.id, name: i.name, qty: i.qty, place: place(o), orderId: o.id })));
        }
        out.ready = open.filter((o) => !toDeliver(o) && !atCounter(o)).flatMap((o) => o.items.filter((i) => i.status === 'ready')
          .map((i) => ({ id: i.id, name: i.name, qty: i.qty, place: place(o), orderId: o.id, server: serverOf(o)?.name || '' })));
      }
      if (ctx.can([`${id}.serve`, `${id}.pos`, cash, deliver])) {
        out.toLeave = open.filter((o) => toDeliver(o) && o.delivery.status === 'pending' && !awaitingPayment(o)
          && o.items.some((i) => i.status !== 'cancelled') && o.items.every((i) => ['ready', 'served', 'cancelled'].includes(i.status))
          && (!riderOnly(ctx) || o.delivery.driverId === ctx.user.id || (!o.delivery.driverId && !runHeld(o) && !offeredElsewhere(o, ctx.user.id))))
          .map((o) => ({ id: o.id, number: o.number, name: o.delivery.name || '', rider: o.delivery.driver || '' }));
        // For later: a rider hears of it as soon as it is given or offered, before it is ready.
        out.called = open.filter((o) => toDeliver(o) && o.scheduled?.call && o.delivery.status === 'pending' && !awaitingPayment(o)
          && (riderOnly(ctx) ? o.delivery.driverId === ctx.user.id || (noRiderYet(o) && !runHeld(o) && !offeredElsewhere(o, ctx.user.id)) : runAlone(o)))
          .map((o) => ({ id: o.id, number: o.number, name: o.delivery.name || '', for: o.scheduled.for, alone: !riderOnly(ctx) }));
      }
      if (ctx.can(floor)) {
        // Tables with something nobody has started yet, or ready to be served: the badge of the Tables tab.
        out.tables = [...tableWork(open).values()].filter((w) => w.todo.new || w.todo.ready).length;
        out.qr = open.flatMap((o) => (o.batches || []).map((b) => ({
          id: b.id, orderId: o.id, place: place(o), name: b.customerName || '',
          server: serverOf(o)?.name || '', nobody: teamed && nobodys(o, serverOf(o)),
          count: o.items.filter((i) => i.batchId === b.id && i.status !== 'cancelled').reduce((n, i) => n + i.qty, 0),
        })));
      }
      if (ctx.can(floor) && hasFeatureOf(ctx.company, 'reservations')) {
        // Tables asked for from the Sika app: those to answer, and those the guest gave up.
        const events = extraCollections.events ? new Map(ctx.store.list(S('events'), cid).map((e) => [e.id, e.name])) : null;
        const fromApp = ctx.store.list(S('reservations'), cid, (x) => x.source === 'app' && x.date >= today());
        const line = (x) => ({ id: x.id, name: x.name, date: x.date, time: x.time, people: x.people, event: events?.get(x.eventId) || '' });
        out.bookings = fromApp.filter((x) => x.status === 'pending').map(line);
        out.bookingsOff = fromApp.filter((x) => x.status === 'cancelled' && x.cancelledByGuest).map(line);
      }
      if (ctx.can(cash)) {
        out.momo = open.flatMap((o) => (o.batches || []).filter((b) => b.momo?.status === 'pending').map((b) => ({
          id: b.id, orderId: o.id, place: place(o), provider: b.momo.provider, amount: b.momo.amount, reference: b.momo.reference,
        })));
      }
      if (ctx.can(cfgRead)) {
        // Guests' orders nobody has started in time (the others show in the supervision).
        if (wantsAlert(ctx.user, 'late')) {
          out.late = open.map((o) => ({ o, since: guestLateSince(o, ctx.company, awaitingPayment) })).filter((x) => x.since)
            .map(({ o, since }) => ({ id: `${o.id}:${since}`, orderId: o.id, place: place(o), server: serverOf(o)?.name || '', since }));
        }
        out.lowStock = ctx.store.list(S('stock'), cid, isLow).map((s) => ({ id: s.id, name: s.name }));
        out.reviews = ctx.store.list(S('reviews'), cid).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 10)
          .map((v) => ({ id: v.id, rating: v.rating, name: v.name || '' }));
      }
      return out;
    });

    /**
     * What waits for the floor team: the dishes and drinks to bring, one line per order, the oldest
     * first; and the guests' orders at a table nobody looks after.
     */
    r.add('GET', `${base}/service`, (ctx) => {
      ctx.need([`${id}.serve`, `${id}.pos`, cash]);
      const cid = ctx.company.id;
      const serverOf = serversOf(ctx.store, cid);
      const teamed = hasTeam(ctx);
      const place = ctx.query.lang === 'en' ? placeEn : placeFr;
      const active = activeOrdersOf(ctx.store, cid).filter((o) => !toDeliver(o) && !awaitingPayment(o));
      const base0 = (o) => { const s = serverOf(o); return { orderId: o.id, number: o.number, place: place(o), type: o.type, tableId: o.tableId || o.fromTableId || null, server: s?.name || '', nobody: teamed && nobodys(o, s) }; };
      const oldest = (a, b) => a.since.localeCompare(b.since);
      const stationOf = stationsOf(ctx.store, ctx.company);
      return {
        now: new Date().toISOString(),
        // (a drink of the counter is handed over at the bar; its dishes do have to be brought there)
        ready: active.map((o) => ({ o, items: o.items.filter((i) => i.status === 'ready' && !(atCounter(o) && stationOf(i) === 'bar')) })).filter((x) => x.items.length)
          .map(({ o, items }) => ({ ...base0(o), since: items.map((i) => i.readyAt || i.createdAt).sort()[0], items: items.map((i) => ({ id: i.id, name: i.name, qty: i.qty, note: i.note || '' })) }))
          .sort(oldest),
        toTake: active.map((o) => ({ ...base0(o), since: (o.batches || [])[0]?.createdAt || o.openedAt, name: o.batches?.at(-1)?.customerName || '', count: o.items.filter((i) => !['served', 'cancelled'].includes(i.status)).reduce((n, i) => n + i.qty, 0) }))
          .filter((x) => x.nobody && x.count).sort(oldest),
      };
    });

    r.add('GET', `${base}/plan`, (ctx) => {
      ctx.need(floor);
      const cid = ctx.company.id;
      const active = activeOrdersOf(ctx.store, cid);
      const work = tableWork(active);
      const serverOf = serversOf(ctx.store, cid);
      const teamed = hasTeam(ctx);
      const guests = guestTables(ctx.store, cid);
      const products = new Map(ctx.store.list(S('products'), cid).map((p) => [p.id, p]));
      // Bottle service: bottles served at the table (and on their way).
      const bottlesOf = (o) => (o ? o.items.filter((i) => i.status !== 'cancelled' && (i.kind || products.get(i.productId)?.kind) === 'bottle').reduce((n, i) => n + i.qty, 0) : 0);
      return ctx.store.list(S('tables'), cid)
        .sort((a, b) => `${a.zone || ''}${a.name}`.localeCompare(`${b.zone || ''}${b.name}`, 'fr', { numeric: true }))
        .map((t) => {
          const w = work.get(t.id);
          const o = w?.order;
          const server = serverOf(o || { tableId: t.id });
          return {
            id: t.id, name: t.name, zone: t.zone || '', seats: t.seats || 0, vip: !!t.vip,
            status: w || guests.has(t.id) ? 'occupied' : 'free', guest: guests.has(t.id),
            todo: w?.todo || { new: 0, preparing: 0, ready: 0 },
            paidOrderIds: (w?.paid || []).map((x) => x.id), // already paid, not fully served
            orderId: o?.id || null, orderNumber: o?.number || null,
            total: o ? o.total : 0, openedAt: o?.openedAt || null,
            bottles: bottlesOf(o),
            staffId: server?.id || null, staffName: server?.name || null, nobody: !!o && teamed && nobodys(o, server),
            takeaway: active.filter((x) => x.type === 'takeaway' && x.fromTableId === t.id).length,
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
      const b = ctx.body || {};
      needOrdering(ctx, b.type);
      const atBar = b.type === 'counter';
      if (atBar && !counterOn(ctx.company)) { ctx.feature('counter_orders'); throw new HttpError(404, 'not_found', 'Page introuvable / Not found'); }
      // Paid at once: one request, one signature, one key for the order, its payment and its service.
      const paying = b.pay && typeof b.pay === 'object' ? b.pay : null;
      if (paying) {
        ctx.need(cash);
        ctx.feature('counter_orders');
        if (b.type === 'delivery') throw new HttpError(400, 'invalid_payment', 'Une livraison s’encaisse à la caisse / A delivery is paid at the till');
      }
      // Orders taken without network are sent again when it comes back: the phone's key makes
      // a second send of the same order return it instead of adding the dishes twice.
      const clientKey = clientKeyOf(b);
      if (paying && !clientKey) throw new HttpError(400, 'client_key_required', 'Rechargez la page puis recommencez / Reload the page and try again');
      const late = isLate(b, clientKey);
      if (clientKey) {
        const done = ctx.store.list(S('orders'), ctx.company.id, (o) => (o.clientKeys || []).includes(clientKey))[0];
        if (done) return new Reply(200, paying ? paidBefore(ctx, done, clientKey) : done);
      }
      requireSign(ctx, id, paying ? 'cash' : 'order', { late });
      readTaker(ctx, b);
      const serveNow = readServe(ctx, b, b.type);
      const before = b.tableId && !atBar ? findOpenOrderForTable(ctx.store, ctx.company.id, String(b.tableId)) : null;
      if (paying && before) throw new HttpError(409, 'table_open', 'Cette table a déjà une note : ajoutez la commande, puis encaissez la table / This table already has a bill: add the order, then take the payment for the table');
      let delivery = null;
      if (b.type === 'delivery') {
        if (!venueProfile(ctx.company).delivery) throw new HttpError(400, 'no_delivery', 'Pas de livraison dans ce type d’établissement / No delivery for this kind of venue');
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
      // Takeaway for a guest sitting in the room: the table tells the team who it is for.
      let from = null;
      if (b.type === 'takeaway' && b.fromTableId) {
        from = ctx.store.find(S('tables'), ctx.company.id, String(b.fromTableId));
        if (!from) throw new HttpError(400, 'table_not_found', 'Table introuvable / Table not found');
      }
      // A page opened before an update would send it without a table, and nobody would know who it is for.
      // (Taken without network: the dishes are asked for already, it is kept.)
      const counter = b.type === 'takeaway' && !from && !!b.counter;
      if (ctx.screen && b.type === 'takeaway' && !from && !counter && !b.customerName && !(clientKey && b.takenAt)) {
        throw new HttpError(409, 'table_required', 'Choisissez d’abord la table du client. Si le choix n’apparaît pas, fermez puis rouvrez Sika sur cet appareil. / Choose the guest’s table first. If you cannot see the choice, close and reopen Sika on this device.');
      }
      const make = () => {
        const order = createOrder(ctx, {
          tableId: ['delivery', 'takeaway', 'counter'].includes(b.type) ? null : b.tableId || null, type: b.type,
          extra: from ? { fromTable: from.name, fromTableId: from.id } : atBar ? { counter: { no: counterNo(ctx), name: counterName(ctx.store, ctx.company.id, b.customerName) } } : null,
          customerName: delivery?.name || b.customerName || (counter ? 'Comptoir' : ''),
          source: 'staff', items: b.items, staffId: b.staffId || null, delivery, serveNow,
          // Sent after a network cut: the paper already came out where the order was taken.
          lineExtra: clientKey && b.printed ? { ticket: { at: new Date().toISOString(), printed: true } } : undefined,
        });
        if (clientKey) {
          order.clientKeys = [...(order.clientKeys || []), clientKey].slice(-50);
          if (late) order.offlineAt = String(b.takenAt).slice(0, 30);
          ctx.store.save(S('orders'), order);
        }
        return order;
      };
      const by = ctx.taker ? ` · prise par ${ctx.taker.name}` : '';
      if (!paying) {
        const order = make();
        ctx.log = { action: before ? 'order.items_added' : 'order.created', detail: `${order.number}${by}` };
        warnUnsigned(ctx, order);
        return new Reply(before ? 200 : 201, order);
      }
      // All of it or nothing: a payment refused leaves no order, no number and no stock taken.
      ctx.later = [];
      const { order, result } = ctx.store.transaction(() => {
        const made = make();
        const out = takePayment(ctx, made, paying, { clientKey, takenAt: b.takenAt });
        // The price changed since the page was opened: nobody must believe that it is all paid.
        // (Taken without network, the money is in the drawer already: what is missing stays due.)
        if (out.remaining > 0 && !late) throw new HttpError(409, 'total_changed', `Le total est de ${money(ctx.company, made.total)} : reprenez le paiement / The total is ${money(ctx.company, made.total)}: take the payment again`, { total: made.total });
        return { order: made, result: out };
      });
      for (const tell of ctx.later) tell();
      const who = ctx.staff || ctx.user;
      ctx.store.audit({ companyId: ctx.company.id, userId: who.id, userName: who.name, role: who.role, ...(ctx.staff ? { screen: ctx.user.name } : {}), action: 'order.created', detail: `${order.number}${by}`, module: id });
      ctx.log = { action: result.invoice ? 'invoice.issued' : 'order.partial_payment', detail: `${order.number}${late ? ' · hors ligne' : ''}` };
      warnUnsigned(ctx, order);
      return new Reply(201, result);
    });

    r.add('POST', `${base}/orders/:oid/items`, (ctx) => {
      const b = ctx.body || {};
      const order = loadOrder(ctx, ctx.params.oid);
      needOrdering(ctx, order.type);
      // The same round sent twice (double tap, network retry) is added once.
      const clientKey = clientKeyOf(b);
      if (clientKey) {
        const done = (order.clientKeys || []).includes(clientKey) ? order : ctx.store.list(S('orders'), ctx.company.id, (o) => (o.clientKeys || []).includes(clientKey))[0];
        if (done) return done;
      }
      const late = isLate(b, clientKey);
      requireSign(ctx, id, 'order', { late });
      readTaker(ctx, b);
      const serveNow = readServe(ctx, b, order.type);
      const lineExtra = clientKey && b.printed ? { ticket: { at: new Date().toISOString(), printed: true } } : undefined;
      // A round taken without network for a tab settled meanwhile at another till: the guest had it, so it
      // opens a new tab under the same name instead of being lost.
      const again = late && order.status !== 'open' && order.type === 'counter';
      const target = again
        ? createOrder(ctx, { type: 'counter', customerName: order.customerName, source: 'staff', items: b.items, serveNow, lineExtra, extra: { counter: { no: counterNo(ctx), name: counterName(ctx.store, ctx.company.id, order.counter?.name) } } })
        : addItems(ctx, order, b.items, lineExtra, serveNow);
      if (clientKey) {
        target.clientKeys = [...(target.clientKeys || []), clientKey].slice(-50);
        if (late) target.offlineAt = String(b.takenAt).slice(0, 30);
        ctx.store.save(S('orders'), target);
      }
      ctx.log = { action: again ? 'order.created' : 'order.items_added', detail: `${target.number}${ctx.taker ? ` · prise par ${ctx.taker.name}` : ''}` };
      warnUnsigned(ctx, target);
      return target;
    });

    r.add('PATCH', `${base}/orders/:oid/items/:iid`, (ctx) => {
      const order = loadOrder(ctx, ctx.params.oid);
      const item = order.items.find((i) => i.id === ctx.params.iid);
      if (!item) throw new HttpError(404, 'item_not_found', 'Article introuvable / Item not found');
      const next = String(ctx.body?.status || '');
      let removed = null;
      if (order.status !== 'open' && !(toServe(order) && next !== 'cancelled')) throw new HttpError(409, 'order_closed', 'Commande clôturée / Order closed');
      const pos = ctx.can(`${id}.pos`);
      const station = stationsOf(ctx.store, ctx.company)(item);
      const kitchen = station === 'bar' ? pours(ctx) : ctx.can(STATION_PERM[station]);
      const serve = ctx.can([`${id}.serve`, cash]);
      if (next === 'cancelled') {
        // Whoever took the order may remove a dish not yet started; after that, only the till can.
        // On a shared screen, a manager's code decides.
        if (!(ctx.screen || ctx.can(cash) || (pos && item.status === 'new'))) throw new HttpError(403, 'forbidden', 'Accès refusé / Forbidden');
        if (item.status === 'served') throw new HttpError(409, 'already_served', 'Article déjà servi / Item already served');
        const why = readReason(ctx.body, 'cancel');
        requireSign(ctx, id, 'manager');
        removed = { ...why, amount: lineNet(item), item: `${item.qty} × ${item.name}`, server: item.by || order.staffName || '', serverId: item.byId || order.staffId || '' };
        restoreStock(ctx.store, ctx.company.id, item);
        item.status = 'cancelled';
      } else if (ITEM_FLOW.includes(next)) {
        if (!serve && !kitchen) throw new HttpError(403, 'forbidden', 'Accès refusé / Forbidden');
        const from = ITEM_FLOW.indexOf(item.status);
        const to = ITEM_FLOW.indexOf(next);
        if (to !== from + 1 && !(to === from)) throw new HttpError(409, 'invalid_transition', 'Transition invalide / Invalid transition');
        if (!serve && next === 'served') throw new HttpError(403, 'forbidden', 'Accès refusé / Forbidden');
        // Starting and finishing it belong to the station that makes it (bar or kitchen): the floor
        // team only marks it served.
        if (!kitchen && next !== 'served') throw new HttpError(403, 'forbidden', 'Réservé au poste qui le prépare / For the station that prepares it');
        item.status = next;
        if (next === 'ready' && !item.readyAt) item.readyAt = new Date().toISOString();
      } else {
        throw new HttpError(400, 'invalid_status', 'Statut invalide / Invalid status');
      }
      if (order.status === 'open') computeTotals(order, ctx.company.taxRate);
      closeIfDone(ctx, order);
      // A delivery whose dishes are all ready goes first to the nearest rider on duty.
      if ((item.status === 'ready' || item.status === 'cancelled') && order.type === 'delivery') offerRun(ctx.store, ctx.company, order);
      ctx.store.save(S('orders'), order);
      if (item.status === 'ready') {
        const server = order.type === 'delivery' ? null : serversOf(ctx.store, ctx.company.id)(order);
        // At the counter the drink is handed over by whoever made it; a dish calls the bar, not the room.
        const counter = atCounter(order);
        const what = `${lines([item])}${server ? ` · ${server.name}` : ''}`;
        if (!counter || station === 'kitchen') push(ctx.store, ctx.company, 'ready', order.type === 'delivery' ? 'deliveries' : counter ? 'bar' : 'plan', { fr: `Prêt à servir · ${placeFr(order)}`, en: `Ready to serve · ${placeEn(order)}` },
          { fr: what, en: what }, { tag: `ready-${item.id}`, except: ctx.user.id, ...(counter ? { area: ['bar', 'cash'] } : {}) });
      } else if (item.status === 'served') announceServed(ctx, order);
      ctx.log = removed ? sensitive('order.item_cancelled', order, removed) : { action: `order.item_${item.status}`, detail: `${order.number} · ${item.name}` };
      return order;
    });

    // "Servi" on a line of the list "Prêtes à servir": what it showed, in one tap (what became ready since stays).
    r.add('POST', `${base}/orders/:oid/serve`, (ctx) => {
      ctx.need([`${id}.serve`, cash]);
      const order = loadOrder(ctx, ctx.params.oid);
      if (order.status !== 'open' && !toServe(order)) throw new HttpError(409, 'order_closed', 'Commande clôturée / Order closed');
      if (toDeliver(order) || awaitingPayment(order)) throw new HttpError(409, 'not_served_here', 'Cette commande ne se sert pas à table / This order is not served at a table');
      const wanted = new Set(Array.isArray(ctx.body?.items) ? ctx.body.items.map(String) : []);
      const done = order.items.filter((i) => wanted.has(i.id) && i.status === 'ready');
      if (!done.length) return order; // a colleague was faster
      for (const i of done) i.status = 'served';
      closeIfDone(ctx, order);
      ctx.store.save(S('orders'), order);
      announceServed(ctx, order);
      ctx.log = { action: 'order.item_served', detail: `${order.number} · ${done.map((i) => i.name).join(', ')}` };
      return order;
    });

    // "Je la prends": a guest's order at a table without a server, signed by whoever takes it.
    r.add('POST', `${base}/orders/:oid/take`, (ctx) => {
      ctx.need([`${id}.serve`, `${id}.pos`]);
      if (!ctx.screen) throw new HttpError(403, 'forbidden', 'Depuis un écran partagé, avec son code / From a shared screen, with one’s code');
      const order = loadOrder(ctx, ctx.params.oid);
      const now = serversOf(ctx.store, ctx.company.id)(order);
      if (!nobodys(order, now)) throw new HttpError(409, 'already_taken', now ? `${now.name} s’en occupe déjà / ${now.name} is already on it` : 'Cette commande n’est plus à prendre / This order is no longer to be taken');
      requireSign(ctx, id, 'order');
      Object.assign(order, { staffId: ctx.staff.id, staffName: ctx.staff.name, taken: true });
      ctx.store.save(S('orders'), order);
      ctx.log = { action: 'order.taken', detail: order.number };
      return order;
    });

    // "Tout est servi": a venue that does not follow each dish on screen settles the whole order in one tap.
    r.add('POST', `${base}/orders/:oid/served`, (ctx) => {
      ctx.need(cash);
      const order = loadOrder(ctx, ctx.params.oid);
      if (order.status !== 'open' && !toServe(order)) throw new HttpError(409, 'order_closed', 'Commande clôturée / Order closed');
      if (toDeliver(order) || awaitingPayment(order)) throw new HttpError(409, 'not_served_here', 'Cette commande ne se sert pas à table / This order is not served at a table');
      order.items.forEach((i) => { if (i.status !== 'cancelled') i.status = 'served'; });
      if (order.prepaid && order.status === 'open' && round2(order.total - (order.paidAmount || 0)) <= 0) closePaid(ctx, order, null);
      ctx.store.save(S('orders'), order);
      ctx.log = { action: 'order.served', detail: order.number };
      return order;
    });

    // "Changer de table": the guests moved; the whole order follows them to a free table.
    r.add('POST', `${base}/orders/:oid/move`, (ctx) => {
      ctx.need([`${id}.pos`, cash]);
      const order = loadOrder(ctx, ctx.params.oid);
      requireSign(ctx, id, 'order');
      if (order.status !== 'open' || !(order.tableId || atCounter(order))) throw new HttpError(409, 'not_movable', 'Seule une commande ouverte à table peut changer de table / Only an open table order can move');
      const table = ctx.store.find(S('tables'), ctx.company.id, String(ctx.body?.tableId || ''));
      if (!table) throw new HttpError(404, 'table_not_found', 'Table introuvable / Table not found');
      if (table.id === order.tableId) return order;
      if (openOrdersOf(ctx.store, ctx.company.id).some((o) => o.tableId === table.id && o.id !== order.id)) {
        throw new HttpError(409, 'table_busy', 'Cette table est déjà occupée / This table is already taken');
      }
      // A guest of the counter only takes a table with nothing on it: two bills are never mixed.
      if (atCounter(order) && activeOrdersOf(ctx.store, ctx.company.id).some((o) => o.tableId === table.id)) {
        throw new HttpError(409, 'table_busy', 'Cette table est déjà occupée. Choisissez une table libre, ou encaissez d’abord la note du comptoir / This table is already taken. Choose a free one, or settle the counter tab first');
      }
      const from = placeFr(order);
      if (atCounter(order)) order.type = 'dine_in'; // `counter` stays: where the guest came from
      order.tableId = table.id;
      order.tableName = table.name;
      ctx.store.save(S('orders'), order);
      ctx.log = { action: 'order.moved', detail: `${order.number} : ${from} → ${table.name}` };
      return order;
    });

    /**
     * What a manager signed for (src/discounts.js): kept in the history with the reason, the amount and
     * the server concerned, longer than the everyday actions (see `keep` in src/db.js).
     */
    const sensitive = (action, order, { item, from, to, amount = 0, reason = '', note = '', server = order.staffName || '', serverId = order.staffId || '', what = '' }) => ({
      action, detail: [order.number, item, what, from !== undefined ? `${from || '—'} → ${to}` : ''].filter(Boolean).join(' · '),
      extra: { keep: true, orderId: order.id, number: order.number, place: order.tableName || (atCounter(order) ? counterLabel(order) : order.type), amount: round2(amount), reason, note, server, ...(serverId ? { serverId } : {}), ...(item ? { item } : {}), ...(what ? { what } : {}), ...(to ? { from: from || '', to } : {}) },
    });
    /** On the waiters’ screen and at the till, the manager's code gives the right; elsewhere, the account. */
    const managerHere = (ctx, perm) => { if (!(ctx.screen && ctx.can([`${id}.pos`, cash]))) ctx.need(perm); };
    const openOrder = (ctx) => {
      const order = loadOrder(ctx, ctx.params.oid);
      if (order.status !== 'open') throw new HttpError(409, 'order_closed', 'Commande clôturée / Order closed');
      return order;
    };

    // A discount (percentage or amount) on one item or on the whole order, or an item offered.
    r.add('POST', `${base}/orders/:oid/discount`, (ctx) => {
      managerHere(ctx, cfgWrite);
      const order = openOrder(ctx);
      const b = ctx.body || {};
      const item = b.itemId ? order.items.find((i) => i.id === String(b.itemId) && i.status !== 'cancelled') : null;
      if (b.itemId && !item) throw new HttpError(404, 'item_not_found', 'Article introuvable / Item not found');
      const target = item || order;
      const remove = b.kind === 'none';
      if (remove && !target.discount) return orderView(order);
      const wanted = remove ? null : readDiscount(b, item);
      const why = remove ? { reason: '' } : readReason(b, 'discount');
      // The guest was given an amount to send: it must not change under their feet.
      if ((order.batches || []).some((x) => x.momo?.status === 'pending')) {
        throw new HttpError(409, 'momo_pending', 'Un paiement Mobile Money est à vérifier d’abord sur cette commande / A mobile money payment must be checked first on this order');
      }
      requireSign(ctx, id, 'manager');
      const before = order.total;
      const old = target.discount;
      if (remove) delete target.discount;
      else target.discount = { ...wanted, ...why, at: new Date().toISOString(), ...authorOf(ctx) };
      computeTotals(order, ctx.company.taxRate);
      if (round2(order.total - (order.paidAmount || 0)) < 0) {
        throw new HttpError(409, 'already_paid', 'Le client a déjà payé plus que ce nouveau total / The guest already paid more than this new total');
      }
      ctx.store.save(S('orders'), order);
      const d = target.discount || old;
      const what = d.kind === 'percent' ? `${d.value} %` : d.kind === 'offer' && d.qty < item.qty ? `${d.qty} / ${item.qty}` : '';
      ctx.log = sensitive(remove ? 'order.discount_removed' : d.kind === 'offer' ? 'order.offered' : 'order.discount', order, {
        ...why, what, amount: remove ? order.total - before : item ? item.off || 0 : order.discount.amount,
        ...(item ? { item: `${item.qty} × ${item.name}`, server: item.by || order.staffName || '', serverId: item.byId || order.staffId || '' } : {}),
      });
      return orderView(order);
    });

    // The order goes to another server (end of shift, too many tables…).
    r.add('POST', `${base}/orders/:oid/staff`, (ctx) => {
      managerHere(ctx, cfgWrite);
      const order = openOrder(ctx);
      const to = ctx.store.find(S('staff'), ctx.company.id, String(ctx.body?.staffId || ''));
      if (!to || to.active === false || !PIN_ROLES.includes(to.role)) throw new HttpError(400, 'staff_not_found', 'Choisissez une personne de l’équipe / Choose someone from the team');
      if (to.id === order.staffId) return orderView(order);
      const why = readReason(ctx.body, 'transfer');
      requireSign(ctx, id, 'manager');
      const from = order.staffName || '';
      Object.assign(order, { staffId: to.id, staffName: to.name, handedOver: true });
      ctx.store.save(S('orders'), order);
      ctx.log = sensitive('order.handed_over', order, { ...why, from, to: to.name, server: from, amount: order.total });
      return orderView(order);
    });

    // The actions signed by a manager, for the till page and the reports.
    r.add('GET', `${base}/sensitive`, (ctx) => {
      ctx.need([cash, `${id}.reports`]);
      if (ctx.screen) throw new HttpError(403, 'forbidden', 'Accès refusé / Forbidden');
      const from = ctx.query.from || today();
      const to = ctx.query.to || from;
      if (!DATE.test(from) || !DATE.test(to)) throw new HttpError(400, 'invalid_date', 'Dates invalides / Invalid dates');
      return ctx.store.keptAudit(ctx.company.id)
        .filter((a) => a.module === id && dayOf(a.at) >= from && dayOf(a.at) <= to).slice(0, 300)
        .map(({ id: aid, at, action, userName, number, place, item, what, amount, reason, note, server, from: f0, to: t0 }) => ({ id: aid, at, action, by: userName, number, place, item, what, amount, reason, note, server, from: f0, to: t0 }));
    });

    r.add('POST', `${base}/orders/:oid/cancel`, (ctx) => {
      managerHere(ctx, cash);
      const order = loadOrder(ctx, ctx.params.oid);
      if (order.status !== 'open') throw new HttpError(409, 'order_closed', 'Commande clôturée / Order closed');
      if ((order.paidAmount || 0) > 0) throw new HttpError(409, 'partially_paid', 'Commande partiellement payée / Partially paid');
      const why = { ...readReason(ctx.body, 'cancel'), amount: order.total };
      requireSign(ctx, id, 'manager');
      order.items.forEach((i) => { if (i.status !== 'cancelled') restoreStock(ctx.store, ctx.company.id, i); });
      order.items.forEach((i) => { i.status = 'cancelled'; });
      order.status = 'cancelled';
      order.closedAt = new Date().toISOString();
      computeTotals(order, ctx.company.taxRate);
      ctx.store.save(S('orders'), order);
      ctx.log = sensitive('order.cancelled', order, why);
      push(ctx.store, ctx.company, 'cancelled', 'invoices', { fr: `Commande annulée · ${placeFr(order)}`, en: `Order cancelled · ${placeEn(order)}` },
        { fr: `${money(ctx.company, why.amount)}, par ${(ctx.staff || ctx.user).name}`, en: `${money(ctx.company, why.amount)}, by ${(ctx.staff || ctx.user).name}` },
        { tag: `cancelled-${order.id}`, url: '/#/admin/supervision', except: ctx.user.id });
      return order;
    });

    /**
     * "Annuler et rembourser": an order the guest already paid (mobile money, or a delivery or
     * takeaway paid at the till) cannot be served (dish out, no rider, guest unreachable…). The
     * till gives the money back itself, in cash or by MoMo, then records it here: dishes back to stock, the run called off, the refund written in the
     * payments (negative) so the till closing and the reports count only the money kept.
     * Allowed while the order is not handed over (not delivered, not served). The refund is written
     * under the way it was given back, so the cash counted in the drawer matches. Sent twice, it
     * gives one refund. A table's ticket paid in cash is settled at the table, not here.
     */
    const REFUND_REASONS = {
      dish_unavailable: 'Plat indisponible / Dish unavailable',
      no_rider: 'Pas de livreur disponible / No rider available',
      unreachable: 'Client injoignable / Guest unreachable',
      other: 'Autre / Other',
    };
    r.add('POST', `${base}/orders/:oid/refund`, (ctx) => {
      ctx.need(cash);
      const order = loadOrder(ctx, ctx.params.oid);
      const b = ctx.body || {};
      const reference = String(b.reference || '').trim().slice(0, 40);
      const momoPaid = round2((order.paid || []).filter((p) => p.method === 'mobile').reduce((t, p) => t + p.amount, 0));
      const method = String(b.method || 'mobile');
      const done = order.refund && (order.refund.method || 'mobile') === method && order.refund.reference === reference;
      if (done) return orderView(order); // sent twice (double tap, network retry): one refund
      if (order.refund) throw new HttpError(409, 'already_refunded', 'Cette commande a déjà été remboursée / This order was already refunded');
      if (order.delivery?.status === 'delivered') throw new HttpError(409, 'already_delivered', 'Commande déjà livrée : le remboursement ne se fait plus ici / Already delivered: no refund from here');
      if (order.status !== 'open') throw new HttpError(409, 'order_closed', 'Commande clôturée : le remboursement ne se fait plus ici / Order closed: no refund from here');
      // At a table, only mobile money is given back from here; elsewhere, everything received.
      const refundable = ['dine_in', 'counter'].includes(order.type) || order.tableId ? momoPaid : round2(order.paidAmount || 0);
      if (refundable <= 0) throw new HttpError(409, 'nothing_to_refund', 'Aucun paiement à rembourser / No payment to refund');
      const amount = round2(Number(b.amount));
      const reason = String(b.reason || '');
      const note = String(b.note || '').trim().slice(0, 200);
      const errors = {};
      if (!Number.isFinite(amount) || amount < 1 || amount > refundable) errors.amount = 'range';
      if (!['cash', 'mobile'].includes(method)) errors.method = 'option';
      if (!REFUND_REASONS[reason]) errors.reason = 'required';
      if (reason === 'other' && note.length < 3) errors.note = 'required';
      if (method === 'mobile' && reference.length < 3) errors.reference = 'required';
      if (Object.keys(errors).length) throw new HttpError(400, 'validation', `Remboursement : montant (1 à ${refundable}), motif${method === 'mobile' ? ' et référence MoMo' : ''} requis / Refund: amount, reason${method === 'mobile' ? ' and MoMo reference' : ''} required`, { fields: errors, max: refundable });

      requireSign(ctx, id, 'manager');
      const at = new Date().toISOString();
      const provider = method === 'mobile' ? (order.paid || []).find((p) => p.method === 'mobile' && p.provider)?.provider || '' : '';
      // Every dish not handed over goes back to stock; the order leaves the kitchen.
      order.items.forEach((i) => { if (i.status !== 'cancelled' && i.status !== 'served') { restoreStock(ctx.store, ctx.company.id, i); i.status = 'cancelled'; } });
      order.paid = [...(order.paid || []), { method, amount: -amount, at, refund: true, ...(provider ? { provider } : {}), ...(reference ? { reference } : {}), ...authorOf(ctx) }];
      order.paidAmount = round2(order.paid.reduce((t, p) => t + p.amount, 0));
      order.refund = { amount, method, reason, note, reference, provider, at, ...authorOf(ctx) };
      // The run is called off: the rider is told, the guest no longer sees anyone coming.
      if (order.delivery) {
        const riderId = order.delivery.driverId;
        order.delivery.status = 'cancelled';
        delete order.delivery.offer;
        delete order.delivery.riderAt;
        if (riderId) push(ctx.store, ctx.company, 'run', 'deliveries', { fr: `Course annulée · ${order.number}`, en: `Run cancelled · ${order.number}` },
          { fr: 'Le restaurant a annulé et remboursé la commande : ne partez pas.', en: 'The venue cancelled and refunded the order: do not go.' }, { tag: `run-${order.id}`, userId: riderId });
      }
      // What the venue keeps (partial refund) stays as its takings; nothing kept: the order is cancelled.
      const kept = round2(order.paidAmount);
      order.closedAt = at;
      delete order.prepaid;
      if (kept > 0) {
        order.status = 'paid';
        Object.assign(order, { subtotal: kept, tax: 0, total: kept, retained: kept });
      } else {
        order.status = 'cancelled';
        order.cancelReason = 'refunded';
        computeTotals(order, ctx.company.taxRate);
      }
      ctx.store.save(S('orders'), order);
      ctx.log = sensitive('order.refunded', order, { amount, reason, note, what: `${method === 'cash' ? 'espèces' : 'MoMo'}${reference ? ` · réf. ${reference}` : ''}` });
      return orderView(order);
    });

    // The restaurant or bar of a hotel: the guests whose room can take the bill.
    r.add('GET', `${base}/hotel-guests`, (ctx) => {
      ctx.need(cash);
      const hotel = hotelFor(ctx.store, ctx.company);
      return { hotel: hotel?.name || null, guests: hotel ? inHouse(ctx.store, hotel.id) : [] };
    });

    /** The answer given the first time, for a payment sent twice. */
    function paidBefore(ctx, order, clientKey) {
      const seen = (order.payKeys || []).find((k) => k.key === clientKey);
      if (!seen) return null;
      const invoice = seen.invoiceId ? ctx.store.find(S('invoices'), ctx.company.id, seen.invoiceId) : null;
      return { order, invoice, change: seen.change, remaining: round2(Math.max(0, order.total - (order.paidAmount || 0))), replay: true };
    }
    /** Takes the money of an order, already signed for: { payments, customer }. Used by the till and by an order paid at once. */
    function takePayment(ctx, order, b, { clientKey = null, takenAt = null } = {}) {
      // Cash taken during a network cut counts on the day it was taken (up to 7 days back).
      let at;
      if (clientKey && takenAt && !Number.isNaN(Date.parse(takenAt))) {
        const when = Date.parse(takenAt);
        if (when <= Date.now() && when > Date.now() - 7 * 864e5) at = new Date(when).toISOString();
      }
      // Delivery ordered on site, paid at the till before it is cooked: the money releases it to the
      // kitchen, and the ticket stays open until the rider has handed it over.
      const held = awaitingPayment(order);
      // On the guest's room: it has to settle the whole order, which then closes. An order still open could be
      // cancelled or refunded, and the hotel would ask for money nobody owes.
      const onRoom = (Array.isArray(b.payments) ? b.payments : []).filter((p) => p?.method === 'room');
      let hotel = null;
      let guest = null;
      if (onRoom.length) {
        hotel = hotelFor(ctx.store, ctx.company);
        if (!hotel) throw new HttpError(409, 'no_hotel', 'Cet établissement n’est relié à aucun hôtel / This venue is not linked to a hotel');
        if (onRoom.length > 1 || takenAt) throw new HttpError(400, 'invalid_payment', 'Une seule chambre par note, avec du réseau / One room per bill, with a network');
        if (held || toDeliver(order)) throw new HttpError(409, 'room_not_possible', 'Une livraison ne se met pas sur une chambre / A delivery cannot be put on a room');
        guest = guestIn(ctx.store, hotel.id, onRoom[0].stayId);
        const entered = round2(b.payments.reduce((s, p) => s + (Number(p?.amount) || 0), 0));
        if (entered < round2(order.total - (order.paidAmount || 0))) throw new HttpError(409, 'room_partial', 'Réglez toute la commande : la chambre prend ce qui reste / Settle the whole order: the room takes what is left');
      }
      const result = pay(ctx, order, b.payments, b.customer || (guest && !order.customerName ? { name: guest.customerName } : undefined), { at, keepOpenUntilServed: held, guest });
      for (const p of result.order.paid) {
        if (p.method === 'room' && !p.charged) {
          p.charged = true;
          chargeRoom(ctx.store, hotel.id, guest.id, { venue: ctx.company.name, companyId: ctx.company.id, orderId: order.id, number: order.number, invoice: result.invoice?.number || '', amount: p.amount, at: p.at, by: p.by || '' });
          ctx.store.save(S('orders'), result.order);
        }
      }
      if (held && order.status === 'open' && !awaitingPayment(order)) announceToCook(ctx, order, 'Payée, à préparer', 'Paid, to prepare');
      if (clientKey) {
        order.payKeys = [...(order.payKeys || []), { key: clientKey, invoiceId: result.invoice?.id || null, change: result.change }].slice(-20);
        if (at) order.paidOffline = true;
        ctx.store.save(S('orders'), order);
      }
      return result;
    }

    r.add('POST', `${base}/orders/:oid/pay`, (ctx) => {
      ctx.need(cash);
      const order = loadOrder(ctx, ctx.params.oid);
      const b = ctx.body || {};
      // Payments taken without network are sent again when it comes back: the till's key makes a
      // second send return the first result instead of taking the money twice.
      const clientKey = clientKeyOf(b);
      const seen = clientKey && paidBefore(ctx, order, clientKey);
      if (seen) return seen;
      requireSign(ctx, id, 'cash', { late: !!(clientKey && b.takenAt) });
      const result = takePayment(ctx, order, b, { clientKey, takenAt: b.takenAt });
      ctx.log = { action: result.invoice ? 'invoice.issued' : 'order.partial_payment', detail: `${order.number}${order.paidOffline && b.takenAt ? ' · hors ligne' : ''}` };
      warnUnsigned(ctx, order);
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
      // Cancelled (by the guest or after 45 min unpaid): its dishes went back to stock, nothing to cook.
      if (order.status === 'cancelled') throw new HttpError(409, 'order_cancelled', 'Commande annulée : si l’argent est arrivé, remboursez le client ou refaites la commande avec lui / Order cancelled: refund the guest or place the order again with them');
      requireSign(ctx, id, 'cash');
      const who = (ctx.staff || ctx.user)?.name || '';
      const at = new Date().toISOString();
      if (action === 'reject') {
        Object.assign(batch.momo, { status: 'rejected', checkedAt: at, checkedBy: who });
        ctx.store.save(S('orders'), order);
        ctx.log = { action: 'order.mobile_money_rejected', detail: `${order.number} · ${batch.momo.reference}` };
        return order;
      }
      Object.assign(batch.momo, { status: 'confirmed', checkedAt: at, checkedBy: who });
      // A paid online order goes to the kitchen now.
      if (order.prepaid && order.status === 'open' && !tooEarly(order)) {
        const live = order.items.filter((i) => i.batchId === batch.id && i.status !== 'cancelled');
        push(ctx.store, ctx.company, 'toCook', 'kitchen', { fr: `Payée, à préparer · ${placeFr(order)}`, en: `Paid, to prepare · ${placeEn(order)}` },
          { fr: lines(live), en: lines(live) }, { tag: `cook-${order.id}`, except: ctx.user?.id });
      }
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

    // Preparation screens: ?station=kitchen (dishes) or ?station=bar (drinks); both without it.
    r.add('GET', `${base}/kitchen`, (ctx) => {
      // The waiters' shared screen follows both stations, without being able to change anything.
      ctx.need([`${id}.kitchen`, `${id}.bar`, `${id}.watch`]);
      const wanted = ['kitchen', 'bar'].includes(ctx.query.station) ? [ctx.query.station] : ['kitchen', 'bar'];
      const stations = wanted.filter((st) => canStation(ctx, st) || ctx.can(`${id}.watch`));
      if (!stations.length) throw new HttpError(403, 'forbidden', 'Accès refusé / Access denied');
      const serverOf = serversOf(ctx.store, ctx.company.id);
      return prepItems(ctx, stations).map(({ o, i, station }) => ({ station,
        id: i.id, orderId: o.id, orderNumber: o.number, type: o.type, tableName: ctx.query.lang === 'en' ? placeEn(o) : placeFr(o),
        customerName: i.customerName || o.customerName, source: i.source || o.source, name: i.name, qty: i.qty, note: i.note,
        scheduled: o.scheduled || null, status: i.status, createdAt: i.createdAt, printed: !!i.ticket?.printed, by: i.by || serverOf(o)?.name || '', // (a guest's dish: the server of the table)
      })).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    });

    /**
     * Paper tickets of the bar and the kitchen: the device with the printer asks for the ones not out
     * yet, prints them, then says which ones came out. A ticket handed to a device is not given to
     * another one; not confirmed (no paper, device switched off), it is offered again a little later.
     * `station`: asked by the screen of that station, every few seconds, guests' orders included.
     * `orderId`: asked by the device that has just sent an order, for the stations that do not print.
     */
    r.add('POST', `${base}/tickets`, (ctx) => {
      const b = ctx.body || {};
      const station = ['kitchen', 'bar'].includes(b.station) ? b.station : null;
      if (station) { if (!canStation(ctx, station)) throw new HttpError(403, 'forbidden', 'Accès refusé / Access denied'); } else needOrdering(ctx);
      if (ctx.company.receipt?.kitchen !== true) return [];
      const cid = ctx.company.id;
      const now = Date.now();
      const iso = new Date(now).toISOString();
      const printers = new Map(ctx.store.list(S('printers'), cid).map((p) => [p.id, p]));
      let since = '';
      if (station) {
        // A printer plugged in (again) after a long time does not print the orders of before.
        const seen = printers.get(station);
        const known = seen && now - Date.parse(seen.at) < 12 * 36e5;
        since = known ? seen.since : new Date(now - 2 * 60e3).toISOString();
        // An account looking at the page takes the tickets while it is there, but nobody counts on it.
        if (ctx.screen && (!known || now - Date.parse(seen.at) > 30e3)) ctx.store.save(S('printers'), { id: station, companyId: cid, since, at: iso });
      }
      const silent = (st) => { const p = printers.get(st); return !p || now - Date.parse(p.at) > 2 * 60e3; };
      const serverOf = serversOf(ctx.store, cid);
      const out = new Map();
      const touched = new Set();
      for (const { o, i, station: st } of prepItems(ctx, station ? [station] : ['kitchen', 'bar'].filter(silent))) {
        // For later: the ticket comes out when it is time to begin, even if the printer was off that night.
        if (station && tooEarly(o)) continue;
        if (station ? !o.scheduled && i.createdAt < since : o.id !== String(b.orderId || '')) continue;
        if (!['new', 'preparing'].includes(i.status) || i.ticket?.printed || (i.ticket && now - Date.parse(i.ticket.at) < 90e3)) continue;
        i.ticket = { at: iso };
        touched.add(o);
        const by = i.by || serverOf(o)?.name || '';
        const key = `${o.id} ${st} ${by} ${i.createdAt}`; // one ticket per sending
        if (!out.has(key)) out.set(key, { station: st, orderId: o.id, order: o.number, place: (ctx.query.lang === 'en' ? placeEn(o) : placeFr(o)) + (o.scheduled ? ` · ${ctx.query.lang === 'en' ? 'For' : 'Pour'} ${scheduledText(ctx.company, o, ctx.query.lang)}` : ''), by, at: i.createdAt, items: [], lines: [] });
        out.get(key).items.push(i.id);
        out.get(key).lines.push({ qty: i.qty, name: i.name, note: i.note || '' });
      }
      for (const o of touched) ctx.store.save(S('orders'), o);
      return [...out.values()].sort((x, y) => x.at.localeCompare(y.at));
    });
    r.add('POST', `${base}/tickets/printed`, (ctx) => {
      ctx.need([`${id}.pos`, STATION_PERM.kitchen, STATION_PERM.bar]);
      const order = loadOrder(ctx, String(ctx.body?.orderId || ''));
      const ids = new Set(Array.isArray(ctx.body?.items) ? ctx.body.items.map(String) : []);
      const items = order.items.filter((i) => ids.has(i.id) && !i.ticket?.printed);
      for (const i of items) i.ticket = { at: new Date().toISOString(), printed: true };
      if (items.length) ctx.store.save(S('orders'), order);
      return { ok: true };
    });

    /** What is still due in the house at the closing of a day: { count, total, list }, the oldest first. */
    function unpaidOn(ctx, date) {
      const serverOf = serversOf(ctx.store, ctx.company.id);
      const place = ctx.query.lang === 'en' ? placeEn : placeFr;
      const list = openOrdersOf(ctx.store, ctx.company.id)
        .map((o) => ({ o, due: round2(o.total - (o.paidAmount || 0)) }))
        .filter(({ o, due }) => due > 0 && o.type !== 'delivery' && !awaitingPayment(o) && !o.scheduled && dayOf(o.openedAt) <= date)
        .sort((a, b) => String(a.o.openedAt).localeCompare(String(b.o.openedAt)))
        .map(({ o, due }) => ({ id: o.id, number: o.number, place: place(o), counter: atCounter(o), due, openedAt: o.openedAt, server: serverOf(o)?.name || '' }));
      return { count: list.length, total: round2(list.reduce((n, x) => n + x.due, 0)), list };
    }

    r.add('GET', `${base}/closing`, (ctx) => {
      ctx.need([cash, `${id}.reports`]);
      const date = ctx.query.date || today();
      if (!DATE.test(date)) throw new HttpError(400, 'invalid_date', 'Date invalide / Invalid date');
      const byMethod = Object.fromEntries(TALLY.map((m) => [m, 0]));
      let total = 0;
      let count = 0;
      for (const o of ctx.store.list(S('orders'), ctx.company.id, (x) => (x.paid || []).length > 0)) {
        for (const p of o.paid) {
          if (dayOf(p.at) !== date) continue;
          byMethod[p.method] = round2(byMethod[p.method] + p.amount);
          if (p.method !== 'room') total = round2(total + p.amount); // the hotel collects that one
          count++;
        }
      }
      // Tables and counter tabs opened that day (or before) and still not paid: shown, never blocking.
      const tabs = counterOn(ctx.company) ? unpaidOn(ctx, date) : null;
      if (ctx.screen) return { date, total, count, byMethod, ...(tabs ? { tabs } : {}) }; // the figures of each person stay with the manager
      const cid = ctx.company.id;
      const staff = ctx.store.list(S('staff'), cid);
      return {
        date, total, count, byMethod, ...(tabs ? { tabs } : {}),
        ...(id === 'rental' ? { deposits: depositsOn(ctx.store.list(S('orders'), cid, (x) => !!x.deposit), date) } : {}),
        till: tillByPerson(ctx.store.list(S('orders'), cid, inTill), date, ctx.store.list(S('tillcounts'), cid, (c) => c.date === date), staff),
        sales: personSales(ctx.store, cid, date, date),
      };
    });

    // End of service: the cash of one person, counted by the manager. Counting again replaces it.
    r.add('PUT', `${base}/closing/count`, (ctx) => {
      ctx.need([cash, `${id}.reports`]);
      if (ctx.screen) throw new HttpError(403, 'forbidden', 'Accès refusé / Forbidden');
      const { date, personId } = ctx.body || {};
      if (!DATE.test(String(date || ''))) throw new HttpError(400, 'invalid_date', 'Date invalide / Invalid date');
      const counted = ctx.body.counted === '' || ctx.body.counted == null ? NaN : Number(ctx.body.counted);
      const wrong = () => new HttpError(400, 'validation', 'Indiquez le montant compté / Enter the amount counted', { fields: { counted: 'range' } });
      if (!Number.isFinite(counted) || counted > 1e10) throw wrong();
      const cid = ctx.company.id;
      requireOpenMonth(ctx.store, S, cid, date); // its shortages are already in the books
      const counts = () => ctx.store.list(S('tillcounts'), cid, (c) => c.date === date);
      const till = () => tillByPerson(ctx.store.list(S('orders'), cid, inTill), date, counts(), ctx.store.list(S('staff'), cid));
      const person = till().find((p) => p.id === String(personId ?? ''));
      if (!person) throw new HttpError(404, 'not_found', 'Cette personne n’a rien encaissé ce jour-là / This person collected nothing that day');
      // Below zero only when more cash was given back than taken that day.
      if (counted < Math.min(0, person.expected)) throw wrong();
      const old = counts().find((c) => c.personId === person.id);
      const doc = { ...(old || { companyId: cid, date, personId: person.id }), name: person.name, expected: person.expected, counted: round2(counted), by: ctx.user.name, at: new Date().toISOString() };
      if (old) ctx.store.save(S('tillcounts'), doc); else ctx.store.insert(S('tillcounts'), doc);
      ctx.log = { action: 'till.counted', detail: `${date} · ${person.name || '—'} · ${money(ctx.company, doc.counted)} / ${money(ctx.company, doc.expected)}` };
      return till().find((p) => p.id === person.id);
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
      for (const o of ctx.store.list(S('orders'), ctx.company.id, (x) => x.status === 'paid' && dayOf(x.closedAt) >= from && dayOf(x.closedAt) <= to)) {
        for (const i of o.items) {
          if (i.status === 'cancelled' || !i.productId || i.unitCost == null) continue;
          const c = soldCost.get(i.productId) || { qty: 0, cost: 0, revenue: 0 };
          c.qty += i.qty; c.cost = round2(c.cost + i.qty * i.unitCost); c.revenue = round2(c.revenue + lineNet(i));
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
    // A rider (role "Livreur") only has this permission: they see the runs that are theirs or
    // free to take, and move them along. The rest of the staff sees and assigns every delivery.
    const deliver = `${id}.deliver`;
    const riderOnly = (ctx) => ctx.can(deliver) && !ctx.can([`${id}.pos`, `${id}.serve`, cash]);
    const deliveryView = (o) => ({ ...orderView(o), awaitingPayment: awaitingPayment(o) });
    /** The run is offered right now to another rider (the others see it once the minute is over). */
    const offeredElsewhere = (o, uid) => !!o.delivery?.offer && o.delivery.offer.riderId !== uid && Date.parse(o.delivery.offer.until) > Date.now();
    r.add('GET', `${base}/deliveries`, (ctx) => {
      ctx.need([...floor, deliver]);
      ctx.feature('delivery');
      const since = daysAgo(2);
      const mine = riderOnly(ctx);
      return ctx.store.list(S('orders'), ctx.company.id, (o) => o.type === 'delivery' && (o.status === 'open' || (o.openedAt || '').slice(0, 10) >= since)
        && (!mine || (o.delivery?.driverId === ctx.user.id || (!o.delivery?.driverId && o.status !== 'cancelled' && o.delivery?.status === 'pending' && !awaitingPayment(o) && !runHeld(o) && !offeredElsewhere(o, ctx.user.id)))))
        .sort(newestFirst).map(deliveryView);
    });

    // Riders of the venue, to assign a run: those with an account (they see their runs and share where
    // they are) and those only written in the team. Someone in both is listed once, with the account.
    const plainName = (n) => String(n || '').trim().toLowerCase();
    const teamRiders = (ctx) => ctx.store.list(S('staff'), ctx.company.id, (s) => s.role === 'driver' && s.active !== false);
    r.add('GET', `${base}/riders`, (ctx) => {
      ctx.need([`${id}.pos`, `${id}.serve`, cash]);
      ctx.feature('delivery');
      const accounts = ctx.store.listUsers(ctx.company.id).filter((u) => u.active !== false && u.role === 'driver').map((u) => {
        const p = ctx.store.find(S('riders'), ctx.company.id, u.id);
        return { id: u.id, name: u.name, account: true, onDuty: !!(p && p.onDuty && Date.now() - Date.parse(p.at) < RIDER_FRESH_MS) };
      });
      const known = new Set(accounts.map((u) => plainName(u.name)));
      return [...accounts, ...teamRiders(ctx).filter((s) => !known.has(plainName(s.name))).map((s) => ({ id: s.id, name: s.name, onDuty: false }))];
    });

    // A rider on duty shares where they are from the rider screen (they turn it on; nothing is sent
    // off duty). It serves two things: offering a ready run to the nearest rider first, and showing the
    // guest the rider coming, only on that guest's run while it is on the way.
    r.add('POST', `${base}/rider/position`, (ctx) => {
      ctx.need(deliver);
      ctx.feature('delivery');
      const b = ctx.body || {};
      const onDuty = b.onDuty !== false;
      const point = onDuty ? pointOf(b) : null;
      if (onDuty && !point) throw new HttpError(400, 'validation', 'Position invalide / Invalid location');
      const at = new Date().toISOString();
      ctx.store.save(S('riders'), { id: ctx.user.id, companyId: ctx.company.id, name: ctx.user.name, onDuty, lat: point?.lat ?? null, lng: point?.lng ?? null, at });
      for (const o of ctx.store.list(S('orders'), ctx.company.id, (x) => x.type === 'delivery' && x.status !== 'cancelled' && x.delivery?.driverId === ctx.user.id && x.delivery?.status === 'on_the_way')) {
        if (point) o.delivery.riderAt = { ...point, at };
        else delete o.delivery.riderAt;
        ctx.store.save(S('orders'), o);
      }
      return { onDuty, at };
    });

    r.add('PATCH', `${base}/orders/:oid/delivery`, (ctx) => {
      ctx.need([`${id}.pos`, `${id}.serve`, cash, deliver]);
      ctx.feature('delivery');
      const order = loadOrder(ctx, ctx.params.oid);
      if (order.type !== 'delivery' || !order.delivery) throw new HttpError(404, 'not_found', 'Livraison introuvable / Delivery not found');
      const b = ctx.body || {};
      if (riderOnly(ctx)) {
        // A rider takes a free run for themselves, then only moves their own runs along.
        if (b.decline) {
          // The rider it was offered to lets it go: every rider sees it now.
          if (order.delivery.offer?.riderId !== ctx.user.id || order.delivery.driverId) throw new HttpError(403, 'not_your_run', 'Cette course n’est pas à vous / This run is not yours');
          order.delivery.offer = { ...order.delivery.offer, until: new Date().toISOString(), declined: true };
          ctx.store.save(S('orders'), order);
          announceRun(ctx.store, ctx.company, order, null);
          return orderView(order);
        }
        if (b.take) {
          // Only a live run, paid, not yet on its way, can be taken.
          if (!runOpen(order) || order.delivery.status !== 'pending') throw new HttpError(409, 'run_closed', 'Cette course n’est plus disponible / This run is no longer available');
          if (awaitingPayment(order)) throw new HttpError(409, 'awaiting_payment', 'Paiement Mobile Money pas encore confirmé / Mobile money not confirmed yet');
          if (order.delivery.driverId && order.delivery.driverId !== ctx.user.id) throw new HttpError(409, 'already_taken', 'Course déjà prise par un autre livreur / Already taken by another rider');
          if (runHeld(order) && !order.delivery.driverId) throw new HttpError(409, 'run_too_early', 'L’établissement n’a pas encore proposé cette course / The venue has not offered this run yet');
          if (offeredElsewhere(order, ctx.user.id)) throw new HttpError(409, 'offered_to_other', 'Course proposée à un livreur plus proche pendant une minute / Offered to a nearer rider for a minute');
          b.driverId = ctx.user.id;
        } else if (order.delivery.driverId !== ctx.user.id) throw new HttpError(403, 'not_your_run', 'Cette course n’est pas à vous / This run is not yours');
        if (b.driver !== undefined && !b.take) delete b.driver;
      } else if (b.offer) {
        // For later: the venue offers it now, to the nearest rider first and then to all.
        if (!order.scheduled || !runOpen(order) || order.delivery.status !== 'pending' || !noRiderYet(order)) throw new HttpError(409, 'run_closed', 'Cette course n’est plus à proposer / This run can no longer be offered');
        if (awaitingPayment(order)) throw new HttpError(409, 'awaiting_payment', 'Paiement Mobile Money pas encore confirmé / Mobile money not confirmed yet');
        delete order.delivery.offer;
        offerRun(ctx.store, ctx.company, order, true);
        ctx.store.save(S('orders'), order);
        ctx.log = { action: 'order.delivery', detail: `${order.number} · proposée aux livreurs` };
        return orderView(order);
      }
      const riderBefore = order.delivery.driverId;
      if (b.driverId !== undefined) {
        const u = b.driverId ? ctx.store.getUser(String(b.driverId)) || teamRiders(ctx).map((s) => ({ id: s.id, name: s.name, companyId: ctx.company.id })).find((s) => s.id === String(b.driverId)) : null;
        if (b.driverId && (!u || u.companyId !== ctx.company.id || u.active === false)) throw new HttpError(400, 'validation', 'Livreur introuvable / Rider not found');
        if (!runOpen(order)) throw new HttpError(409, 'order_closed', 'Course terminée / Run finished');
        // Another rider now: the previous one's position is no longer shown to the guest.
        if ((u ? u.id : '') !== order.delivery.driverId) delete order.delivery.riderAt;
        order.delivery.driverId = u ? u.id : '';
        order.delivery.driver = u ? u.name : '';
      } else if (b.driver !== undefined) {
        order.delivery.driver = String(b.driver || '').trim().slice(0, 120);
        order.delivery.driverId = '';
      }
      if (b.status !== undefined && awaitingPayment(order)) throw new HttpError(409, 'awaiting_payment', 'Paiement Mobile Money pas encore confirmé / Mobile money not confirmed yet');
      if (b.status !== undefined) {
        if (!DELIVERY_FLOW.includes(b.status)) throw new HttpError(400, 'invalid_status', 'Statut invalide / Invalid status');
        if (order.status === 'cancelled') throw new HttpError(409, 'order_closed', 'Commande annulée / Order cancelled');
        const from = DELIVERY_FLOW.indexOf(order.delivery.status);
        const to = DELIVERY_FLOW.indexOf(b.status);
        // Delivered is final; a rider moves their run one step at a time, forward only.
        if (from === 2 && to !== 2) throw new HttpError(409, 'invalid_transition', 'Course déjà livrée / Already delivered');
        if (riderOnly(ctx) && to !== from && to !== from + 1) throw new HttpError(409, 'invalid_transition', 'Étape invalide : d’abord « Je pars », puis « Livrée » / Invalid step: first on the way, then delivered');
        if (riderOnly(ctx) && to === 1 && from === 0) {
          const live = order.items.filter((i) => i.status !== 'cancelled');
          if (!live.every((i) => i.status === 'ready' || i.status === 'served')) throw new HttpError(409, 'not_ready', 'La commande n’est pas encore prête / The order is not ready yet');
        }
        if (to >= 1 && !order.delivery.driverId && !order.delivery.driver) throw new HttpError(409, 'no_rider', 'Choisissez d’abord le livreur / Choose the rider first');
        if (!runOpen(order) && to !== from) throw new HttpError(409, 'order_closed', 'Commande clôturée / Order closed');
        order.delivery.status = b.status;
        order.delivery[`${b.status}At`] = new Date().toISOString();
        // Delivered: every dish left the kitchen with the rider.
        if (b.status === 'delivered') {
          delete order.delivery.riderAt; // the guest no longer sees where the rider is
          order.items.forEach((i) => { if (i.status !== 'cancelled') i.status = 'served'; });
          // Paid in advance: the ticket closes with the handover (invoice issued).
          if (order.status === 'open' && round2(order.total - (order.paidAmount || 0)) <= 0) closePaid(ctx, order, null);
        }
      }
      ctx.store.save(S('orders'), order);
      // Given a run for later: the rider is told at once, with the time promised to the guest.
      if (order.scheduled && order.delivery.driverId && order.delivery.driverId !== riderBefore && !b.take && !awaitingPayment(order)) announceRun(ctx.store, ctx.company, order, order.delivery.driverId, true);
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
      const month = /^\d{4}-\d{2}$/.test(ctx.query.month || '') ? ctx.query.month : today().slice(0, 7);
      return monthlyReview(ctx.store, ctx.company, month);
    });

    r.add('GET', `${base}/reports`, (ctx) => {
      ctx.need(`${id}.reports`);
      ctx.feature('reports');
      const from = ctx.query.from || daysAgo(30);
      const to = ctx.query.to || today();
      if (!DATE.test(from) || !DATE.test(to)) throw new HttpError(400, 'invalid_date', 'Dates invalides / Invalid dates');
      const rep = salesReport(ctx.store, ctx.company.id, from, to);
      if (!counterOn(ctx.company)) delete rep.byPlace;
      rep.byPerson = personSales(ctx.store, ctx.company.id, from, to);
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

  /** What each person sold between two dates (closing day), with what was cancelled, reduced or offered. */
  function personSales(store, cid, from, to) {
    const within = (at) => dayOf(at) >= from && dayOf(at) <= to;
    return salesByPerson(store.list(S('orders'), cid, (o) => o.status === 'paid' && within(o.closedAt)),
      store.keptAudit(cid).filter((a) => a.module === id && within(a.at)), store.list(S('staff'), cid));
  }

  /** Sales of one venue between two dates (closing day), shared by reports, reviews and site comparison. */
  function salesReport(store, cid, from, to) {
      const inRange = (o) => dayOf(o.closedAt) >= from && dayOf(o.closedAt) <= to;
      const paid = store.list(S('orders'), cid, (o) => o.status === 'paid' && inRange(o));
      const cancelled = store.list(S('orders'), cid, (o) => o.status === 'cancelled' && inRange(o)).length;
      const revenue = round2(paid.reduce((s, o) => s + o.total, 0));
      const tax = round2(paid.reduce((s, o) => s + o.tax, 0));
      const byPayment = Object.fromEntries(TALLY.map((m) => [m, 0]));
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
      // What was given away: discounts and offered items (`offered` is part of `total`), before tax.
      const discounts = { orders: 0, total: 0, offered: 0 };
    // Where it was sold. What was taken away before the counter existed stays a takeaway.
    const byPlace = Object.fromEntries(['table', 'counter', 'takeaway', 'delivery'].map((k) => [k, { orders: 0, revenue: 0 }]));
      for (const o of paid) {
        const hr = new Date(o.openedAt || o.createdAt || o.closedAt).getHours();
        if (byHour[hr]) { byHour[hr].orders += 1; byHour[hr].revenue = round2(byHour[hr].revenue + o.total); }
        const where = byPlace[atCounter(o) ? 'counter' : !o.tableName && ['takeaway', 'delivery'].includes(o.type) ? o.type : 'table'];
      where.orders += 1;
      where.revenue = round2(where.revenue + o.total);
      for (const p of o.paid) byPayment[p.method] = round2(byPayment[p.method] + p.amount);
        const day = dayOf(o.closedAt);
        const wd = new Date(`${day}T12:00:00`).getDay();
        byWeekday[wd].orders += 1;
        byWeekday[wd].revenue = round2(byWeekday[wd].revenue + o.total);
        const d = days.get(day) || { date: day, revenue: 0, orders: 0 };
        d.revenue = round2(d.revenue + o.total);
        d.orders += 1;
        days.set(day, d);
        if (o.discountTotal) discounts.orders += 1;
        discounts.total = round2(discounts.total + (o.discountTotal || 0));
        for (const i of o.items) {
          if (i.status === 'cancelled') continue;
          if (i.discount?.kind === 'offer') discounts.offered = round2(discounts.offered + (i.off || 0));
          const key = i.productId || i.name;
          const p = products.get(key) || { productId: i.productId || null, name: i.name, qty: 0, revenue: 0 };
          p.qty += i.qty;
          p.revenue = round2(p.revenue + lineNet(i));
          products.set(key, p);
          if (i.unitCost != null) { cost = round2(cost + i.qty * i.unitCost); costedRevenue = round2(costedRevenue + lineNet(i)); }
          const cat = catName.get(catOf.get(i.productId)) || '—';
          byCategory.set(cat, round2((byCategory.get(cat) || 0) + lineNet(i)));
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
        cost, costedRevenue, discounts, byPlace,
      };
  }

  /** Forecast of the coming days from the venue's own sales history. */
  function forecastFor(store, cid, horizon = 7) {
    horizon = Math.max(1, Math.min(14, horizon));
    const WEEKS = 8;
    const from = daysAgo(WEEKS * 7);
    const to = daysAgo(1);
    const paid = store.list(S('orders'), cid, (o) => o.status === 'paid' && dayOf(o.closedAt) >= from && dayOf(o.closedAt) <= to);
    const firstDay = paid.reduce((m, o) => (dayOf(o.closedAt) < m ? dayOf(o.closedAt) : m), to);
    const perDay = new Map();
    const hours = Array.from({ length: 7 }, () => Array(24).fill(0));
    const productQty = new Map();
    for (const o of paid) {
      const day = dayOf(o.closedAt);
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
    const lastDay = (yy, mm) => new Date(Date.UTC(yy, mm, 0)).toISOString().slice(0, 10);
    // The month under way stops today, and is compared with the same days of the month before.
    const soFar = month === today().slice(0, 7);
    const to = soFar ? today() : lastDay(y, m);
    const prevMonth = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
    const pFrom = `${prevMonth}-01`;
    const pEnd = lastDay(y, m - 1);
    const pTo = soFar && `${prevMonth}-${to.slice(8)}` < pEnd ? `${prevMonth}-${to.slice(8)}` : pEnd;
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
    const lowStock = store.list(S('stock'), cid, isLow).map((s) => s.name);
    const cancelRate = cur.orders + cur.cancelled > 0 ? round2((cur.cancelled / (cur.orders + cur.cancelled)) * 100) : 0;
    const mobileShare = cur.revenue > 0 ? round2(((cur.byPayment.mobile || 0) / cur.revenue) * 100) : 0;
    const newCustomers = store.list(S('customers'), cid, (c) => (c.firstVisitAt || c.createdAt || '').slice(0, 7) === month).length;
    const curLabel = ['XAF', 'XOF'].includes(company.currency) ? 'FCFA' : (company.currency || '');
    const fmt = (n) => `${Math.round(n).toLocaleString('fr-FR')} ${curLabel}`.trim();

    // Each piece of advice: a short title, what to do, and its subject (the page opens the right screen from it).
    const advice = [];
    const add = (level, kind, title, titleEn, fr, en) => advice.push({ level, kind, title, titleEn, fr, en });
    const some = (list, n) => `${list.slice(0, n).join(', ')}${list.length > n ? '…' : ''}`;
    const revChange = change(cur.revenue, prev.revenue);
    const pct = Math.abs(Math.round(revChange || 0));
    if (!cur.orders) add('warn', 'sales', 'Aucune vente encaissée', 'No paid sale', 'Vérifiez que la caisse encaisse bien chaque commande.', 'Check that the till takes payment for every order.');
    if (revChange != null && revChange <= -10) add('bad', 'sales', `Ventes en baisse de ${pct} %`, `Sales down ${pct}%`, 'Envoyez une promo SMS aux clients qui ne sont pas revenus depuis 30 jours.', 'Send an SMS promo to customers not back for 30 days.');
    if (revChange != null && revChange >= 10) add('good', 'sales', `Ventes en hausse de ${pct} %`, `Sales up ${pct}%`, 'Notez ce qui a marché (plats, soirées, promos) pour le refaire.', 'Note what worked (dishes, nights, promos) to do it again.');
    if (worst && best && worst.avg < best.avg * 0.5) add('warn', 'day', `Le ${WD[worst.day]} est trop calme`, `${WD_EN[worst.day]} is too quiet`, `${fmt(worst.avg)} en moyenne, contre ${fmt(best.avg)} le ${WD[best.day]}. Essayez une offre spéciale ce jour-là.`, `${fmt(worst.avg)} on average, against ${fmt(best.avg)} on ${WD_EN[best.day]}. Try a special offer that day.`);
    if (peak) add('info', 'hour', `Coup de feu vers ${peak.hour} h`, `Rush around ${peak.hour}:00`, `Prévoyez plus de personnel entre ${(peak.hour + 23) % 24} h et ${(peak.hour + 1) % 24} h.`, `Plan more staff between ${(peak.hour + 23) % 24}:00 and ${(peak.hour + 1) % 24}:00.`);
    if (cur.topProducts[0]) add('good', 'star', `${cur.topProducts[0].name}, votre star`, `${cur.topProducts[0].name}, your star`, 'Mettez-le en haut de la carte et ne tombez jamais en rupture.', 'Put it at the top of the menu and never run out.');
    if (lowMargin.length) add('bad', 'margin', 'Marge trop faible', 'Margin too low', `Moins de 30 % sur ${some(lowMargin.map((x) => x.name), 4)}. Revoyez le prix, la portion ou le fournisseur.`, `Under 30% on ${some(lowMargin.map((x) => x.name), 4)}. Review price, portion or supplier.`);
    if (unsold.length && cur.orders) add('warn', 'unsold', unsold.length > 1 ? `${unsold.length} produits jamais vendus` : '1 produit jamais vendu', `${unsold.length} never sold`, `${some(unsold, 4)} : retirez-les de la carte ou faites-les goûter.`, `${some(unsold, 4)}: remove them or offer tastings.`);
    if (cancelRate >= 5) add('bad', 'cancelled', `${Math.round(cancelRate)} % de commandes annulées`, `${Math.round(cancelRate)}% of orders cancelled`, 'Vérifiez les ruptures de stock et les temps d’attente.', 'Check stock-outs and waiting times.');
    const ticketChange = change(cur.avgTicket, prev.avgTicket);
    if (ticketChange != null && ticketChange <= -5) add('warn', 'ticket', `Panier moyen en baisse de ${Math.abs(Math.round(ticketChange))} %`, `Average ticket down ${Math.abs(Math.round(ticketChange))}%`, 'Proposez toujours une boisson ou un dessert.', 'Always suggest a drink or a dessert.');
    if (cur.orders && mobileShare < 10 && !Object.values(mobileMoneyOf(company)).some((x) => x.enabled)) add('info', 'momo', 'Activez MTN MoMo et Airtel Money', 'Turn on MTN MoMo and Airtel Money', 'Vos clients pourront payer depuis la table.', 'Guests will be able to pay from the table.');
    if (lowStock.length) add('warn', 'stock', 'Stock à refaire', 'Stock to refill', `${some(lowStock, 5)}. Passez commande avant le week-end.`, `${some(lowStock, 5)}. Order before the weekend.`);
    if (hasFeatureOf(company, 'customers')) {
      if (newCustomers) add('good', 'customers', newCustomers > 1 ? `${newCustomers} nouveaux clients` : '1 nouveau client', newCustomers > 1 ? `${newCustomers} new customers` : '1 new customer', 'Envoyez-leur une offre de bienvenue pour les faire revenir.', 'Send them a welcome offer to bring them back.');
      else add('info', 'customers', 'Aucun nouveau client enregistré', 'No new customer saved', 'Proposez aux clients de laisser leur numéro en commandant.', 'Invite guests to leave their number when ordering.');
    }

    return {
      month, from, to, soFar, previousMonth: prevMonth, previousTo: pTo,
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
     One review per guest submission (batch), only once it was served (paid in advance is not
     enough): no review without a real order. The venue can answer a review and hide an abusive one. */
  const REVIEW_MAX = 600;
  function reviewEligible(order, batch) {
    if (batch.reviewId) return 'already_reviewed';
    const live = order.items.filter((i) => i.batchId === batch.id && i.status !== 'cancelled');
    if (!live.length) return 'cancelled';
    if (order.status === 'open' && toDeliver(order)) return 'not_served'; // not in the guest's hands yet
    if (!live.every((i) => i.status === 'served')) return 'not_served';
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
    openOrdersOf(store, cid); // the guest sees an expired unpaid order as cancelled
    for (const o of store.list(S('orders'), cid, (x) => (x.batches || []).some((b) => b.tokenHash === tokenHash))) {
      const batch = o.batches.find((b) => b.tokenHash === tokenHash);
      if (batch) return { order: o, batch };
    }
    return null;
  }

  /** Guest-facing status of one batch: received → preparing → ready → served (or cancelled). */
  const batchTotal = (order, batch) => round2(order.items
    .filter((i) => i.batchId === batch.id && i.status !== 'cancelled').reduce((t, i) => t + lineNet(i), 0)
    + (order.source === 'online' ? order.delivery?.fee || 0 : 0));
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
   * still "received" (kitchen has not started), and never once money is recorded (paid at the till,
   * or mobile money confirmed). At a table, a mobile-money payment waiting for the till also blocks
   * it (the staff handle it); an order from the public page waiting for its payment may still be
   * cancelled: the guest is about to pay and changes their mind.
   */
  function guestCancelBlock(order, batch) {
    if (order.status !== 'open') return 'order_closed';
    const live = order.items.filter((i) => i.batchId === batch.id && i.status !== 'cancelled');
    if (!live.length) return 'already_cancelled';
    if (live.some((i) => i.status !== 'new')) return 'in_preparation';
    if (batchPaid(order, batch) || batch.momo?.status === 'confirmed') return 'payment_started';
    if (batch.momo?.status === 'pending' && !awaitingPayment(order)) return 'payment_started';
    return null;
  }

  /** Guest-facing status of one batch: received → preparing → ready → served (or cancelled). */
  function batchView(order, batch, c) {
    const items = order.items.filter((i) => i.batchId === batch.id);
    const live = items.filter((i) => i.status !== 'cancelled');
    let status = 'received';
    const online = order.source === 'online';
    if (order.status === 'cancelled' || !live.length) status = 'cancelled';
    else if (order.delivery?.status === 'delivered') status = 'delivered';
    else if (order.delivery?.status === 'on_the_way') status = 'on_the_way';
    // A delivery whose dishes left the kitchen still has to reach the guest.
    else if (order.status === 'open' && toDeliver(order) && live.every((i) => i.status === 'ready' || i.status === 'served')) status = 'ready';
    else if (live.every((i) => i.status === 'served')) status = 'served'; // paid is not served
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
    const fee = order.delivery?.fee || 0;
    // Where it is made: drinks at the bar, dishes in the kitchen (a nightclub has only the bar).
    // The guest's tracking says "At the bar", "In the kitchen", or "Being prepared" for both.
    const stations = new Set(live.map((i) => (c && !venueProfile(c).kitchen ? 'bar' : i.station || (c ? stationFor(c, { kind: i.kind }) : 'kitchen'))));
    const prep = stations.size > 1 ? 'both' : stations.has('bar') ? 'bar' : 'kitchen';
    return {
      number: order.number,
      prep,
      tableName: order.tableName,
      mode: online ? (order.type === 'delivery' ? 'delivery' : 'takeaway') : 'table',
      awaitingPayment: awaitingPayment(order),
      scheduled: order.scheduled ? { for: order.scheduled.for, opens: order.scheduled.opens } : null,
      fromTable: order.fromTable || null,
      delivery: order.delivery ? {
        status: order.delivery.status, zone: order.delivery.zone || '', address: order.delivery.address, label: order.delivery.label || '', landmark: order.delivery.landmark || '', fee,
        minutes: order.delivery.minutes || 0, distanceKm: order.delivery.distanceKm || null,
        rider: (order.delivery.driver || '').split(/\s+/)[0] || '', onTheWayAt: order.delivery.on_the_wayAt || null, deliveredAt: order.delivery.deliveredAt || null,
        location: order.delivery.location || null,
        // Where the rider is, only while this guest's run is on the way and the position is recent.
        riderAt: order.delivery.status === 'on_the_way' && order.delivery.riderAt && Date.now() - Date.parse(order.delivery.riderAt.at) < 2 * 60e3 ? order.delivery.riderAt : null,
      } : null,
      createdAt: batch.createdAt,
      customerName: batch.customerName || '',
      payment,
      status,
      cancellable: !cancelBlock,
      canReview: !reviewEligible(order, batch),
      review: batch.review ? { rating: batch.review.rating, comment: batch.review.comment } : null,
      cancelledByGuest: status === 'cancelled' && !!batch.cancelledByGuest,
      expiredUnpaid: status === 'cancelled' && order.cancelReason === 'unpaid_timeout',
      // Cancelled by the venue after payment: how much was sent back, why, and the MoMo reference.
      refund: order.refund ? { amount: order.refund.amount, method: order.refund.method || 'mobile', reason: order.refund.reason, note: order.refund.note || '', reference: order.refund.reference, at: order.refund.at } : null,
      items: items.map((i) => ({ productId: i.productId || null, name: i.name, qty: i.qty, unitPrice: i.unitPrice, note: i.note || '', status: i.status, ...(i.off ? { off: i.off, discount: publicDiscount(i.discount) } : {}) })),
      // This guest's share of a discount given on the whole order.
      ...(order.discount?.amount ? { discount: { ...publicDiscount(order.discount), amount: round2(live.reduce((s, i) => s + lineGross(i) - (i.off || 0) - lineNet(i), 0)) } } : {}),
      subtotal: round2(live.reduce((s, i) => s + lineNet(i), 0)),
      total: round2(live.reduce((s, i) => s + lineNet(i), 0) + (live.length ? fee : 0)),
    };
  }

  const submitted = (order, batch, key, c) => ({
    id: order.id, number: order.number, status: order.status, tableName: order.tableName,
    trackingKey: key, batch: batchView(order, batch, c),
  });

  /** Delivery can be offered: Pro plan, mobile money on (paid in advance) and a price for it (areas, or distance steps). */
  function deliveryReady(c) {
    const o = onlineOf(c);
    return o.delivery && hasFeatureOf(c, 'delivery') && Object.values(mobileMoneyOf(c)).some((m) => m.enabled) && deliveryPriced(o);
  }
  /** What the public page needs to know about takeaway and delivery. */
  function onlineInfo(c) {
    const o = onlineOf(c);
    const momo = Object.values(mobileMoneyOf(c)).some((m) => m.enabled);
    const st = openState(o);
    return {
      enabled: o.enabled && venueProfile(c).online, slug: o.slug, open: st.open, closesAt: st.closesAt || null, opensAt: st.opensAt || null,
      next: st.open ? null : nextService(o), // closed: the service that can be ordered for in advance
      takeaway: o.enabled && o.takeaway && (momo || o.payOnPickup),
      delivery: o.enabled && deliveryReady(c),
      payOnPickup: o.payOnPickup, minOrder: o.minOrder, prepMinutes: o.prepMinutes,
      pricing: o.pricing,
      zones: o.pricing === 'zones' ? o.zones.map((z) => ({ id: z.id, name: z.name, fee: z.fee, minutes: z.minutes })) : [],
      ...(o.pricing === 'distance' ? { origin: o.origin, tiers: o.tiers } : {}),
      place: o.origin || null, // the venue on the map of a delivery, whatever its price is based on
      schedule: o.schedule,
    };
  }

  // Best sellers of the last 30 days, shown first on the public page (cached a few minutes).
  const popularCache = new Map();
  function popularOf(store, cid) {
    const hit = popularCache.get(cid);
    if (hit && Date.now() - hit.at < 10 * 60e3) return hit;
    const since = daysAgo(30);
    const qty = new Map();
    for (const o of store.list(S('orders'), cid, (x) => x.status !== 'cancelled' && (x.openedAt || '').slice(0, 10) >= since)) {
      for (const i of o.items) if (i.status !== 'cancelled' && i.productId) qty.set(i.productId, (qty.get(i.productId) || 0) + i.qty);
    }
    const top = [...qty.entries()].sort((a, b) => b[1] - a[1]);
    // How many were ordered in 30 days, shown on the menu as proof ("120+ commandés").
    const out = { at: Date.now(), ids: top.slice(0, 8).map(([k]) => k), sold: Object.fromEntries(top.filter(([, n]) => n >= 10)) };
    popularCache.set(cid, out);
    return out;
  }

  // What goes with what, learned from the last 90 days of orders (cached a few minutes).
  const habitsCache = new Map();
  function habitsOf(store, cid) {
    const hit = habitsCache.get(cid);
    if (hit && Date.now() - hit.at < 10 * 60e3) return hit.model;
    const since = daysAgo(90);
    const orders = store.list(S('orders'), cid, (x) => x.status !== 'cancelled' && (x.openedAt || '').slice(0, 10) >= since);
    const model = learn(orders.map((o) => o.items.filter((i) => i.status !== 'cancelled').map((i) => i.productId)));
    habitsCache.set(cid, { at: Date.now(), model });
    return model;
  }

  /** A table asked for from the Sika app, as the guest sees it. */
  const bookingView = (store, rec) => {
    const event = rec.eventId ? store.find(S('events'), rec.companyId, rec.eventId) : null;
    const table = rec.tableId ? store.find(S('tables'), rec.companyId, rec.tableId) : null;
    return {
      name: rec.name, date: rec.date, time: rec.time, people: rec.people, notes: rec.guestNote || '', status: rec.status,
      cancelledByGuest: !!rec.cancelledByGuest, event: event?.name || '', tableName: table?.name || '', createdAt: rec.createdAt,
    };
  };
  const BOOK_AHEAD_DAYS = 90;
  const BOOK_MAX_PEOPLE = 50;
  const BOOK_MAX_WAITING = 3; // requests of one phone number the venue has not answered yet

  const QR_MAX_QTY = 30;
  const QR_MAX_LINES = 40;
  function publicRoutes(r, rateLimit) {
    const company = (store, cid) => {
      const c = store.getCompany(cid);
      if (!c && store.list('demo_ended', cid).length) throw new HttpError(410, 'demo_ended', 'Cette démo est terminée / This demo is over');
      if (!c || !(c.modules || []).includes(id)) throw new HttpError(404, 'not_found', 'Établissement introuvable / Not found');
      return c;
    };
    // From afar (the app, the public page), a venue waiting for the Sika team, or refused, does not
    // open. With the key of one of its tables it does: the QR codes in the room never stop.
    const needApproved = (ctx, c) => { if (!ctx.approved(c)) throw new HttpError(404, 'not_approved', NOT_APPROVED); };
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
    /** The nights to come, soonest first, as guests see them. A night stays until 6 a.m. the next day. */
    const nightsOf = (store, c) => {
      if (!extraCollections.events || !venueProfile(c).events || !hasFeatureOf(c, 'reservations')) return [];
      const tonight = nightOf();
      return store.list(S('events'), c.id, (e) => e.date && e.date >= tonight && !['cancelled', 'finished'].includes(e.status))
        .sort((a, b) => `${a.date} ${a.time || ''}`.localeCompare(`${b.date} ${b.time || ''}`)).slice(0, 10)
        .map((e) => ({
          id: e.id, name: e.name, date: e.date, time: e.time || '', tonight: e.date === tonight,
          price: e.ticketPrice ?? null, vipOnly: !!e.vipOnly, description: e.description || '',
          photo: e.photo?.data ? `${pub}/${c.id}/image/event/${e.id}?v=${version(e)}` : null,
        }));
    };

    /** Is this phone at the table? It scanned the printed QR a few hours ago at most. */
    const onSite = (store, c, key, pass) => visitValid(store, c.id, String(key || ''), pass);
    const needOnSite = (ctx, c, b) => {
      if (!onSite(ctx.store, c, b.tableId, b.visit)) throw new HttpError(403, 'not_on_site', 'Pour commander sur place, scannez le QR code de votre table / To order at the venue, scan the QR code on your table');
    };
    // Called by the page when it is opened from the printed QR (/t/…).
    r.add('GET', `${pub}/:cid/visit`, (ctx) => {
      const c = company(ctx.store, ctx.params.cid);
      const key = String(ctx.query.table);
      resolveTable(ctx.store, c, key);
      // From the camera's viewer to the browser: the address must be a fresh one.
      if (ctx.query.link && !linkValid(ctx.store, c.id, key, ctx.query.link)) throw new HttpError(403, 'not_on_site', 'Scannez le QR code de votre table / Scan the QR code on your table');
      return { ...issueVisit(ctx.store, c.id, key), link: issueLink(ctx.store, c.id, key) };
    }, { public: true });
    // The page is still open on the phone of a guest at the table: the table shows as occupied.
    r.add('POST', `${pub}/:cid/here`, (ctx) => {
      const c = company(ctx.store, ctx.params.cid);
      const { tableId, visit } = ctx.body || {};
      needOnSite(ctx, c, { tableId, visit });
      guestHere(ctx.store, c.id, resolveTable(ctx.store, c, tableId).id, ctx.body);
      return { ok: true, link: issueLink(ctx.store, c.id, String(tableId)) };
    }, { public: true });

    // What to offer next to the items of a cart or of an order already sent: ids, best first.
    r.add('GET', `${pub}/:cid/suggest`, (ctx) => {
      const c = company(ctx.store, ctx.params.cid);
      const items = String(ctx.query.items || '').split(',').filter(Boolean).slice(0, QR_MAX_LINES);
      const stock = new Map(ctx.store.list(S('stock'), c.id).map((s) => [s.id, s.qty]));
      const products = ctx.store.list(S('products'), c.id, (p) => p.available && !stockState(p, stock).soldOut)
        .map((p) => ({ id: p.id, categoryId: p.categoryId, kind: p.kind || 'other', price: p.price, photo: !!p.photo?.data }));
      return { ids: suggest({ model: habitsOf(ctx.store, c.id), products, items }) };
    }, { public: true });

    r.add('GET', `${pub}/:cid/menu`, (ctx) => {
      const c = company(ctx.store, ctx.params.cid);
      openOrdersOf(ctx.store, c.id); // dishes held by expired unpaid orders come back on the menu
      let table = null;
      if (ctx.query.table) table = resolveTable(ctx.store, c, ctx.query.table);
      else needApproved(ctx, c);
      // A table's link opened from elsewhere: the menu is shown, as on the public page.
      const here = !!table && onSite(ctx.store, c, ctx.query.table, ctx.req.headers['x-sika-visit']);
      const noPrices = !here && pricesKept(c);
      const img = (key) => `${pub}/${c.id}/image/brand/${key}?v=${version(c)}`;
      const categories = ctx.store.list(S('categories'), c.id).sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
      const stock = new Map(ctx.store.list(S('stock'), c.id).map((s) => [s.id, s.qty]));
      const products = ctx.store.list(S('products'), c.id, (p) => p.available)
        .map((p) => ({
          id: p.id, categoryId: p.categoryId, name: p.name, price: noPrices ? null : p.price, description: p.description || '', kind: p.kind || 'other',
          photo: p.photo?.data ? `${pub}/${c.id}/image/product/${p.id}?v=${version(p)}` : null,
          ...stockState(p, stock),
        }));
      return {
        company: {
          name: c.name, currency: c.currency, description: c.description || '', address: c.address || '',
          phone: c.phone || '', hours: c.hours || '', accentColor: c.accentColor || '',
          // Where the venue is on the map: the guest's "Itinéraire" goes to this exact point.
          location: onlineOf(c).origin || null,
          logo: c.logo ? img('logo') : null, cover: c.cover ? img('cover') : null,
          theme: themeOf(c),
          // Kind of venue (restaurant, bar, lounge, nightclub): one line under the name on the guest page.
          profile: { type: venueProfile(c).type },
        },
        ordering: c.qrOrdering !== false,
        online: onlineInfo(c),
        onSite: here,
        // Scanned at a table: the guest may also take it away (packed) or have it delivered.
        // A nightclub only serves on site: no other way is offered.
        // The guest is in the venue: eaten here or taken away. Home delivery is for the public page.
        tableModes: here && venueProfile(c).online ? { takeaway: c.qrOrdering !== false } : null,
        nights: nightsOf(ctx.store, c),
        popular: popularOf(ctx.store, c.id).ids,
        sold: popularOf(ctx.store, c.id).sold,
        bookings: hasFeatureOf(c, 'reservations') && ctx.approved(c), // tables can be asked for from the Sika app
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
      else if (ctx.params.kind === 'event' && extraCollections.events) data = ctx.store.find(S('events'), c.id, ctx.params.key)?.photo?.data;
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

      if (b.mode === 'takeaway' || b.mode === 'delivery') {
        if (!venueProfile(c).online) throw new HttpError(400, 'on_site_only', 'Cet établissement sert seulement sur place / This venue only serves on site');
        if (!b.tableId) {
          needApproved(ctx, c);
          return onlineOrder(ctx, c, b, key, tokenHash, null);
        }
        if (c.qrOrdering === false) throw new HttpError(403, 'ordering_closed', 'Commandes en ligne fermées : appelez un serveur / Online ordering is closed: please call a waiter');
        const from = resolveTable(ctx.store, c, b.tableId);
        needOnSite(ctx, c, b);
        return onlineOrder(ctx, c, b, key, tokenHash, from);
      }
      if (c.qrOrdering === false) throw new HttpError(403, 'ordering_closed', 'Commandes en ligne fermées : appelez un serveur / Online ordering is closed: please call a waiter');
      if (!rateLimit(`qr:${ctx.ip}:${c.id}`)) throw new HttpError(429, 'rate_limited', 'Trop de requêtes / Too many requests');
      if (!b.tableId) throw new HttpError(400, 'table_not_found', 'Table introuvable / Table not found');
      const table = resolveTable(ctx.store, c, b.tableId);
      needOnSite(ctx, c, b);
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
      const { name, phone, errors } = guestContact(b);
      if (Object.keys(errors).length) throw contactError(errors);
      const batch = { id: newId(), tokenHash, createdAt: new Date().toISOString(), payment, customerName: name, customerPhone: phone };
      const sub = { company: c, store: ctx.store, user: null, log: null, need: () => {}, can: () => true, body: b };
      const order = createOrder(sub, {
        tableId: table.id, type: 'dine_in', customerName: batch.customerName,
        source: 'qr', items: b.items,
        lineExtra: { batchId: batch.id, source: 'qr', customerName: batch.customerName },
      });
      order.batches = [...(order.batches || []), batch];
      giveToServer(ctx.store, c.id, order, table);
      // Customer list (Pro). Promo SMS stay a separate choice of the guest.
      if (hasFeatureOf(c, 'customers')) rememberCustomer(ctx.store, c.id, { name, phone, smsConsent: !!b.customer.smsConsent });
      if (payment !== 'counter') {
        const amount = round2(order.items.filter((i) => i.batchId === batch.id).reduce((t, i) => t + lineNet(i), 0));
        // Short reference the guest types as the payment reason: order number + letter of the batch.
        const reference = `${order.number.replace(/\D/g, '').replace(/^0+/, '') || '0'}${String.fromCharCode(64 + Math.min(order.batches.length, 26))}`;
        batch.momo = { provider: payment, amount, reference, status: 'pending' };
      }
      ctx.store.save(S('orders'), order);
      const count = order.items.filter((i) => i.batchId === batch.id).reduce((n, i) => n + i.qty, 0);
      const server = serversOf(ctx.store, c.id)(order);
      const who = `${batch.customerName ? ` · ${batch.customerName}` : ''}${server ? ` · ${server.name}` : ''}`;
      push(ctx.store, c, 'qr', 'plan', { fr: `Nouvelle commande QR · ${placeFr(order)}`, en: `New QR order · ${placeEn(order)}` },
        { fr: `${count} article(s)${who}`, en: `${count} item(s)${who}` }, { tag: `qr-${batch.id}` });
      if (batch.momo) announceMomo(ctx.store, c, order, batch);
      return new Reply(201, submitted(order, batch, key, c));
    }, { public: true });

    /**
     * Order from the public page, without a table: takeaway or home delivery by the venue's riders.
     * Delivery is paid in advance by mobile money; takeaway too, unless the venue accepts payment
     * on pickup. A guest who is in the venue (table scanned) may also pay a delivery at the till
     * before leaving. A prepaid order reaches the kitchen once the cashier has the money.
     * While the venue is closed, `scheduledFor` (ISO) orders for the next service, at a chosen time.
     */
    function onlineOrder(ctx, c, b, key, tokenHash, table) {
      const info = onlineInfo(c);
      // From a table (the guest is in the venue): takeaway is packed and paid at the counter,
      // delivery follows the venue's delivery settings. From the public page: opening hours apply.
      if (table) Object.assign(info, { takeaway: true, delivery: deliveryReady(c), payOnPickup: true, minOrder: b.mode === 'delivery' ? info.minOrder : 0 });
      else {
        if (!info.enabled) throw new HttpError(403, 'online_closed', 'La commande en ligne n’est pas ouverte ici / Online ordering is not available here');
        if (!info.open && !b.scheduledFor) throw new HttpError(409, 'venue_closed', 'L’établissement est fermé pour le moment / The venue is closed right now');
      }
      const mode = b.mode;
      if (!info[mode]) throw new HttpError(400, 'mode_unavailable', mode === 'delivery' ? 'La livraison n’est pas proposée ici / Delivery is not offered here' : 'La vente à emporter n’est pas proposée ici / Takeaway is not offered here');
      if (!rateLimit(`qr:${ctx.ip}:${c.id}`)) throw new HttpError(429, 'rate_limited', 'Trop de requêtes / Too many requests');
      if (Array.isArray(b.items) && (b.items.length > QR_MAX_LINES || b.items.some((i) => Math.floor(Number(i?.qty ?? 1)) > QR_MAX_QTY))) {
        throw new HttpError(400, 'qr_order_too_big', `Commande trop importante (max ${QR_MAX_QTY} par article) : appelez l’établissement. / Order too big: please call the venue.`);
      }
      const cu = b.customer || {};
      const { name, phone, errors } = guestContact(b);
      // Where to: an area picked from the venue's list, or a point on the map priced by distance.
      // The point is optional with areas (it guides the rider) and required with distance pricing.
      let zone = null;
      let address = '';
      let location = null;
      let label = '';
      let quote = null;
      if (mode === 'delivery') {
        address = String(b.delivery?.address || '').trim().slice(0, 300);
        location = pointOf(b.delivery?.location);
        // The name of the place under the pin, found on the guest's map (shown to the rider and the guest).
        if (location) label = String(b.delivery?.label || '').replace(/\s+/g, ' ').trim().slice(0, 200);
        if (info.pricing === 'distance') {
          quote = quoteDelivery(onlineOf(c), location);
          if (!quote) errors.location = 'required';
          else if (quote.out) {
            throw new HttpError(400, 'out_of_range', `Adresse trop loin : livraison jusqu’à ${quote.maxKm} km (vous êtes à ~${quote.km} km) / Too far: delivery up to ${quote.maxKm} km (you are ~${quote.km} km away)`, { km: quote.km, maxKm: quote.maxKm, fields: { location: 'out_of_range' } });
          }
        } else {
          zone = info.zones.find((z) => z.id === String(b.delivery?.zoneId || ''));
          if (!zone) errors.zone = 'required';
        }
        // A point chosen on the map, with the address found there, is enough: the landmark is a plus.
        if (address.length < 5 && !(location && label.length >= 3)) errors.address = 'required';
      }
      // The point confirmed on the map wins over any text: its name is the address, the text is the landmark.
      let landmark = '';
      if (location && label.length >= 3) { landmark = address === label ? '' : address; address = label; }
      if (errors.name || errors.phone) throw contactError(errors);
      if (Object.keys(errors).length) throw new HttpError(400, 'validation', 'Renseignez votre nom, votre téléphone et l’adresse de livraison / Please give your name, phone and delivery address', { fields: errors });
      const where = zone ? { zone: zone.name, zoneId: zone.id, fee: zone.fee, minutes: zone.minutes }
        : quote ? { zone: '', zoneId: '', fee: quote.fee, minutes: quote.minutes, distanceKm: quote.km } : null;
      let scheduled = null;
      if (b.scheduledFor && !table) {
        const wanted = Date.parse(b.scheduledFor);
        const service = nextService(onlineOf(c));
        const ride = mode === 'delivery' ? (where?.minutes || RIDE_DEFAULT) + RIDE_MARGIN : 0;
        const work = (info.prepMinutes + ride) * 60e3;
        // A few minutes of grace: the time was right when the guest chose it.
        if (!service || !(wanted >= Date.parse(service.opens) + work - 10 * 60e3) || wanted > Date.parse(service.closes)) {
          throw new HttpError(409, 'time_unavailable', 'Cette heure n’est plus possible : choisissez-en une autre / This time is no longer possible: please pick another one');
        }
        const before = (minutes) => new Date(wanted - minutes * 60e3).toISOString();
        scheduled = { for: before(0), start: new Date(wanted - work).toISOString(), opens: service.opens,
          ...(mode === 'delivery' ? { leave: before(ride), call: before(ride + CALL_BEFORE) } : {}) };
      }
      const payment = String(b.payment || '');
      if (payment === 'counter') {
        if ((mode === 'delivery' && !table) || !info.payOnPickup) throw new HttpError(400, 'prepayment_required', 'Paiement Mobile Money obligatoire pour cette commande / Mobile money payment required for this order');
      } else {
        if (!MOBILE_MONEY[payment]) throw new HttpError(400, 'invalid_payment', 'Mode de paiement invalide / Invalid payment method');
        if (!mobileMoneyOf(c)[payment].enabled) throw new HttpError(400, 'payment_unavailable', 'Ce mode de paiement n’est pas proposé ici / This payment method is not offered here');
      }
      // Minimum order, on the dishes only (before the delivery fee).
      const subtotal = (Array.isArray(b.items) ? b.items : []).reduce((t, i) => {
        const p = ctx.store.find(S('products'), c.id, String(i?.productId || ''));
        return t + (p ? p.price * Math.max(1, Math.floor(Number(i.qty) || 1)) : 0);
      }, 0);
      if (info.minOrder && subtotal < info.minOrder) throw new HttpError(400, 'min_order', `Minimum de commande : ${money(c, info.minOrder)} / Minimum order: ${money(c, info.minOrder)}`, { minOrder: info.minOrder });

      const batch = { id: newId(), tokenHash, createdAt: new Date().toISOString(), payment, customerName: name, customerPhone: phone };
      const sub = { company: c, store: ctx.store, user: null, log: null, need: () => {}, can: () => true, body: b };
      const order = createOrder(sub, {
        tableId: null, type: mode === 'delivery' ? 'delivery' : 'takeaway', customerName: name, source: 'online', items: b.items,
        lineExtra: { batchId: batch.id, source: 'online', customerName: name },
        delivery: mode === 'delivery' ? { name, phone, address, ...where, ...(location ? { location, ...(label ? { label } : {}), ...(landmark ? { landmark } : {}) } : {}), driver: '', driverId: '', status: 'pending' } : null,
        extra: { customerPhone: phone, prepaid: payment !== 'counter' || mode === 'delivery', note: String(b.note || '').trim().slice(0, 200), ...(scheduled ? { scheduled } : {}), ...(table ? { fromTable: table.name, fromTableId: table.id } : {}) },
      });
      order.batches = [batch];
      if (mode === 'takeaway') giveToServer(ctx.store, c.id, order, table);
      if (payment !== 'counter') {
        batch.momo = { provider: payment, amount: round2(order.total), reference: order.number.replace(/\D/g, '').replace(/^0+/, '') || '0', status: 'pending' };
      }
      if (hasFeatureOf(c, 'customers')) rememberCustomer(ctx.store, c.id, { name, phone, smsConsent: !!cu.smsConsent });
      ctx.store.save(S('orders'), order);
      const from = table ? { fr: ` (table ${table.name})`, en: ` (table ${table.name})` } : { fr: ' en ligne', en: '' };
      const place = zone ? zone.name : quote ? `~${String(quote.km).replace('.', ',')} km` : '';
      const what = mode === 'delivery' ? { fr: `Livraison${from.fr} · ${place}`, en: `Delivery${from.en} · ${place.replace(',', '.')}` } : { fr: `À emporter${from.fr}`, en: `Takeaway${from.en}` };
      push(ctx.store, c, 'qr', mode === 'delivery' ? 'deliveries' : 'plan', scheduled ? { fr: `Commande programmée, ${scheduledText(c, order)} · ${what.fr}`, en: `Scheduled order, ${scheduledText(c, order, 'en')} · ${what.en}` } : { fr: `Nouvelle commande · ${what.fr}`, en: `New order · ${what.en}` },
        { fr: `${order.customerName} · ${money(c, order.total)}`, en: `${order.customerName} · ${money(c, order.total)}` }, { tag: `qr-${batch.id}` });
      if (batch.momo) announceMomo(ctx.store, c, order, batch);
      else if (awaitingPayment(order)) {
        push(ctx.store, c, 'toCollect', 'cashier', { fr: `À encaisser avant préparation · ${placeFr(order)}`, en: `To collect before cooking · ${placeEn(order)}` },
          { fr: `${order.number} · ${money(c, order.total)} · le client passe à la caisse`, en: `${order.number} · ${money(c, order.total)} · the guest is coming to the till` }, { tag: `collect-${order.id}` });
      }
      return new Reply(201, submitted(order, batch, key, c));
    }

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
      if (payment === 'counter' && order.source === 'online' && !order.fromTable && (order.type === 'delivery' || !onlineOf(c).payOnPickup)) {
        throw new HttpError(400, 'prepayment_required', 'Paiement Mobile Money obligatoire pour cette commande / Mobile money payment required for this order');
      }
      if (order.status !== 'open' || batchPaid(order, batch)) {
        throw new HttpError(409, 'already_paid', 'Cette commande est déjà réglée / This order is already paid');
      }
      const items = order.items.filter((i) => i.batchId === batch.id && i.status !== 'cancelled');
      if (!items.length || items.every((i) => i.status === 'served')) {
        throw new HttpError(409, 'already_served', 'Commande déjà servie : réglez avec le personnel / Already served: please pay the staff');
      }
      batch.payment = payment;
      // Public page: paying on pickup means the order no longer waits for mobile money, and the
      // other way round. Once it is not held any more, the kitchen gets it.
      const wasHeld = awaitingPayment(order);
      if (order.source === 'online') order.prepaid = payment !== 'counter' || order.type === 'delivery';
      if (wasHeld && !awaitingPayment(order)) {
        push(ctx.store, c, 'toCook', 'kitchen', { fr: `À préparer · ${placeFr(order)}`, en: `To prepare · ${placeEn(order)}` },
          { fr: lines(items), en: lines(items) }, { tag: `cook-${order.id}` });
      }
      if (payment === 'counter') delete batch.momo;
      else {
        const amount = batchTotal(order, batch);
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
      // A mobile-money payment was expected: the till is told, in case money arrives anyway.
      if (batch.momo?.status === 'pending') {
        push(ctx.store, c, 'momo', 'cashier', { fr: `Commande annulée par le client · ${placeFr(order)}`, en: `Order cancelled by the guest · ${placeEn(order)}` },
          { fr: `${order.number} · ${money(c, batch.momo.amount)} · réf. ${batch.momo.reference} : ne plus attendre ce paiement`, en: `${order.number} · ${money(c, batch.momo.amount)} · ref. ${batch.momo.reference}: no longer expect this payment` },
          { tag: `momo-${batch.id}` });
      }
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

    // A table asked for from the Sika app: the venue confirms it (or not) in « Réservations », and the
    // guest follows the answer with the key of their phone. The same key sent again books nothing twice.
    const bookingOf = (ctx, c) => {
      if (!KEY.test(ctx.params.key)) throw new HttpError(404, 'not_found', 'Réservation introuvable / Booking not found');
      const hash = sha256(ctx.params.key);
      const rec = ctx.store.list(S('reservations'), c.id, (x) => x.tokenHash === hash)[0];
      if (!rec) throw new HttpError(404, 'not_found', 'Réservation introuvable / Booking not found');
      return rec;
    };
    r.add('POST', `${pub}/:cid/book`, (ctx) => {
      const c = company(ctx.store, ctx.params.cid);
      const b = ctx.body || {};
      if (!KEY.test(String(b.clientKey || ''))) throw new HttpError(400, 'validation', 'Demande invalide / Invalid request', { fields: { clientKey: 'required' } });
      const tokenHash = sha256(String(b.clientKey));
      const already = ctx.store.list(S('reservations'), c.id, (x) => x.tokenHash === tokenHash)[0];
      if (already) return new Reply(200, bookingView(ctx.store, already));
      needApproved(ctx, c);
      if (!hasFeatureOf(c, 'reservations')) throw new HttpError(403, 'bookings_closed', 'Cet établissement ne prend pas de réservation ici / This venue does not take bookings here');
      if (!rateLimit(`qrbook:${ctx.ip}:${c.id}`)) throw new HttpError(429, 'rate_limited', 'Trop de requêtes / Too many requests');
      const { name, phone, errors } = guestContact(b);
      if (Object.keys(errors).length) throw contactError(errors);
      const event = b.eventId ? nightsOf(ctx.store, c).find((e) => e.id === String(b.eventId)) : null;
      if (b.eventId && !event) throw new HttpError(404, 'night_not_found', 'Cette soirée n’est plus proposée / This night is no longer available');
      const date = event ? event.date : String(b.date || '');
      const time = String(b.time || '');
      const people = Number(b.people);
      const at = new Date(`${date}T${time}:00+01:00`); // the venues' hour (Brazzaville, Libreville, Kinshasa)
      if (!DATE.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || Number.isNaN(at.getTime())) throw new HttpError(400, 'validation', 'Choisissez le jour et l’heure / Pick a day and a time', { fields: { date: 'date' } });
      if (!Number.isInteger(people) || people < 1 || people > BOOK_MAX_PEOPLE) throw new HttpError(400, 'validation', `De 1 à ${BOOK_MAX_PEOPLE} personnes / 1 to ${BOOK_MAX_PEOPLE} guests`, { fields: { people: 'number' } });
      // A night goes on after midnight: 00:30 of tonight's party is still to come.
      const start = event && time < '06:00' ? at.getTime() + 864e5 : at.getTime();
      if (start < Date.now()) throw new HttpError(400, 'past', 'Cette heure est déjà passée / This time is already past', { fields: { time: 'min' } });
      if (start > Date.now() + BOOK_AHEAD_DAYS * 864e5) throw new HttpError(400, 'too_far', `Réservez au plus ${BOOK_AHEAD_DAYS} jours à l’avance / Book at most ${BOOK_AHEAD_DAYS} days ahead`, { fields: { date: 'max' } });
      // Opening hours are known once the venue sells online.
      const o = onlineOf(c);
      if (!event && o.enabled && venueProfile(c).online && !openState(o, at).open) throw new HttpError(409, 'venue_closed', 'L’établissement est fermé à cette heure / The venue is closed at that time');
      const waiting = ctx.store.list(S('reservations'), c.id, (x) => x.source === 'app' && x.status === 'pending' && x.phone === phone && x.date >= today());
      if (waiting.length >= BOOK_MAX_WAITING) throw new HttpError(409, 'too_many_bookings', 'Vous avez déjà des demandes en attente ici / You already have requests waiting here');
      const guestNote = String(b.notes || '').trim().slice(0, 200);
      const rec = ctx.store.insert(S('reservations'), {
        companyId: c.id, name, phone, date, time, people, tableId: null, ...(extraCollections.events ? { eventId: event?.id || null } : {}),
        status: 'pending', notes: guestNote, guestNote, source: 'app', tokenHash,
      });
      const day = date.split('-').reverse().slice(0, 2).join('/');
      push(ctx.store, c, 'qr', 'reservations', { fr: 'Table demandée depuis l’appli', en: 'Table requested from the app' },
        { fr: `${name} · ${day} à ${time} · ${people} pers.${event ? ` · ${event.name}` : ''}`, en: `${name} · ${day} at ${time} · ${people} guests${event ? ` · ${event.name}` : ''}` }, { tag: `book-${rec.id}`, ttl: 86400 });
      return new Reply(201, bookingView(ctx.store, rec));
    }, { public: true });
    r.add('GET', `${pub}/:cid/book/:key`, (ctx) => bookingView(ctx.store, bookingOf(ctx, company(ctx.store, ctx.params.cid))), { public: true });
    r.add('POST', `${pub}/:cid/book/:key/cancel`, (ctx) => {
      const c = company(ctx.store, ctx.params.cid);
      const rec = bookingOf(ctx, c);
      if (rec.status === 'cancelled') return bookingView(ctx.store, rec);
      if (!['pending', 'confirmed'].includes(rec.status)) throw new HttpError(409, 'booking_closed', 'Cette réservation ne peut plus être annulée / This booking can no longer be cancelled');
      const saved = ctx.store.save(S('reservations'), { ...rec, status: 'cancelled', cancelledByGuest: true });
      push(ctx.store, c, 'qr', 'reservations', { fr: 'Réservation annulée par le client', en: 'Booking cancelled by the guest' },
        { fr: `${rec.name} · ${rec.date.split('-').reverse().slice(0, 2).join('/')} à ${rec.time}`, en: `${rec.name} · ${rec.date.split('-').reverse().slice(0, 2).join('/')} at ${rec.time}` }, { tag: `book-${rec.id}`, ttl: 86400 });
      return bookingView(ctx.store, saved);
    }, { public: true });

    // The guest follows this order in the phone's notifications (src/guest-push.js).
    r.add('GET', `${pub}/:cid/push-key`, (ctx) => {
      const c = company(ctx.store, ctx.params.cid);
      return { publicKey: c.demo ? null : vapidKeys(ctx.store).publicKey };
    }, { public: true });
    r.add('POST', `${pub}/:cid/track/:key/follow`, (ctx) => {
      const c = company(ctx.store, ctx.params.cid);
      if (!KEY.test(ctx.params.key)) throw new HttpError(404, 'not_found', 'Commande introuvable / Order not found');
      if (!rateLimit(`qrfollow:${ctx.ip}:${c.id}`)) throw new HttpError(429, 'rate_limited', 'Trop de requêtes / Too many requests');
      const found = findBatch(ctx.store, c.id, sha256(ctx.params.key));
      if (!found) throw new HttpError(404, 'not_found', 'Commande introuvable / Order not found');
      const at = { companyId: c.id, module: id, orderId: found.order.id, batchId: found.batch.id, view: batchView(found.order, found.batch, c) };
      if (ctx.body?.leaving) orderChanged(ctx.store, c.id, found.order.id, found.batch.id);
      else if (ctx.body?.off) unfollowOrder(ctx.store, at, String(ctx.body.endpoint || ''));
      else if (c.demo || ['cancelled', 'served', 'delivered'].includes(at.view.status)) throw new HttpError(409, 'order_closed', 'Commande terminée / Order finished');
      else if (!followOrder(ctx.store, at, ctx.body)) throw new HttpError(400, 'invalid_subscription', 'Abonnement invalide / Invalid subscription');
      return { ok: true };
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

  /** An order was saved: the guests following it on their phone hear about it. */
  function orderChanged(store, companyId, orderId, leaving = '') {
    const c = store.getCompany(companyId);
    const order = c && store.find(S('orders'), companyId, orderId);
    if (!order) return;
    tellGuests(store, { company: c, module: id, orderId, origin: onlineOf(c).origin, leaving, viewOf: (batchId) => {
      const batch = (order.batches || []).find((b) => b.id === batchId);
      return batch ? batchView(order, batch, c) : null;
    } });
  }

  return { id, name, icon, color, collections, routes, publicRoutes, orderChanged, summary, live, awaitingPayment, callRiders, waitingOrders: activeOrdersOf, computeTotals, salesReport, storageKey: S };
}
