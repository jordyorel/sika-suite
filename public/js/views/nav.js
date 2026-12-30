// Navigation per module. Items are hidden when the user lacks the permission (`need`).
// A section has an icon for the menu reduced to icons. Items with `coll` open the generic collection screen; items with `page` open a custom screen.
// Floor staff can read the menu and tables (the order screen needs them), but those back-office
// screens stay out of their menu: each role only sees the screens of its job.

import { state } from '../core.js';

// What the venue does (server: src/venue.js): kitchen, delivery, online orders.
const has = (key) => (p) => !!p?.[key];

/** The accounting space: the owner, and the accountant, who has nothing else (src/accounting.js). */
const item = (page, fr, en, icon, when) => ({ page, fr, en, icon, need: 'core.accounting', feature: 'accounting', when });
const ACCOUNTING = [
  { section: { fr: 'Comptabilité', en: 'Accounting' }, icon: 'wallet' },
  item('acc', 'Résumé', 'Summary', 'dashboard'),
  item('acc-sales', 'Journal des ventes', 'Sales journal', 'chart'),
  item('acc-payments', 'Encaissements', 'Payments', 'cash'),
  item('acc-closings', 'Clôtures de caisse', 'Till closings', 'lock'),
  // The others already have the invoices under "Finance".
  item('acc-invoices', 'Factures émises', 'Invoices issued', 'invoice', () => state.meta?.user?.role === 'accountant'),
  item('acc-expenses', 'Dépenses', 'Expenses', 'wallet'),
  item('acc-salaries', 'Salaires', 'Salaries', 'users'),
  item('acc-ohada', 'Livres OHADA', 'OHADA books', 'layers'),
];

/** The short videos of the Sika app, in every kind of venue (views/videos.js). */
const VIDEOS = { page: 'videos', fr: 'Vidéos', en: 'Videos', icon: 'play', need: 'core.settings', feature: 'videos' };

// `hidden`: a page opened from another one, absent from the menus.
export const NAV = {
  restaurant: [
    { page: 'dashboard', fr: 'Tableau de bord', en: 'Dashboard', icon: 'dashboard', need: 'restaurant.read' },
    { page: 'plan', fr: 'Plan des tables', en: 'Table plan', icon: 'table', need: ['restaurant.read', 'restaurant.pos', 'restaurant.serve', 'restaurant.cash'] },
    { page: 'pos', fr: 'Prise de commande', en: 'Order taking', icon: 'cart', need: 'restaurant.pos' },
    { page: 'watch', fr: 'En préparation', en: 'In preparation', icon: 'clock', need: 'restaurant.watch', when: () => !!state.meta?.screen },
    { page: 'kitchen', fr: 'Cuisine', en: 'Kitchen', icon: 'kitchen', need: 'restaurant.kitchen' },
    { page: 'bar', fr: 'Bar (boissons)', en: 'Bar (drinks)', icon: 'cocktail', need: 'restaurant.bar' },
    { page: 'counter', fr: 'Commande au bar', en: 'Order at the bar', icon: 'cocktail', need: ['restaurant.order', 'restaurant.pos'], feature: 'counter_orders', hidden: true }, // opened from the Bar screen
    { page: 'cashier', fr: 'Caisse', en: 'Cashier', icon: 'cash', need: 'restaurant.cash' },
    { page: 'deliveries', fr: 'Livraisons', en: 'Deliveries', icon: 'scooter', need: ['restaurant.pos', 'restaurant.serve', 'restaurant.cash', 'restaurant.deliver'], feature: 'delivery' },
    { coll: 'reservations', icon: 'calendar' },
    { section: { fr: 'Catalogue', en: 'Catalogue' }, icon: 'layers' },
    { coll: 'categories', icon: 'layers', need: 'restaurant.read' },
    { coll: 'products', icon: 'tag', need: 'restaurant.read' },
    { coll: 'tables', icon: 'table', need: 'restaurant.read' },
    { page: 'qr', fr: 'QR codes des tables', en: 'Table QR codes', icon: 'qr', need: 'restaurant.read' },
    { section: { fr: 'Équipe & stock', en: 'Team & stock' }, icon: 'users' },
    { coll: 'staff', icon: 'users' },
    { coll: 'stock', icon: 'box' },
    { section: { fr: 'Finance', en: 'Finance' }, icon: 'chart' },
    { page: 'invoices', fr: 'Factures', en: 'Invoices', icon: 'invoice', need: ['restaurant.cash', 'restaurant.reports'] },
    { page: 'reports', fr: 'Rapports de ventes', en: 'Sales reports', icon: 'chart', need: 'restaurant.reports', feature: 'reports' },
    { page: 'margins', fr: 'Marges par plat', en: 'Margins per dish', icon: 'wallet', need: 'restaurant.reports', feature: 'margins' },
    { page: 'forecast', fr: 'Prévisions', en: 'Forecasts', icon: 'sparkle', need: 'restaurant.reports', feature: 'forecasts' },
    { page: 'review', fr: 'Bilan mensuel', en: 'Monthly review', icon: 'doc', need: 'restaurant.reports', feature: 'monthly_review' },
    ...ACCOUNTING,
    { section: { fr: 'Clients', en: 'Customers' }, icon: 'heart' },
    VIDEOS,
    { page: 'online', fr: 'Commande en ligne', en: 'Online ordering', icon: 'globe', need: 'restaurant.read' },
    { page: 'reviews', fr: 'Avis clients', en: 'Guest reviews', icon: 'star', need: 'restaurant.read' },
    { coll: 'customers', icon: 'users' },
    { page: 'promos', fr: 'Promos SMS', en: 'SMS promotions', icon: 'mobile', need: 'restaurant.read', feature: 'customers' },
  ],
  bar: [
    { page: 'dashboard', fr: 'Tableau de bord', en: 'Dashboard', icon: 'dashboard', need: 'bar.read' },
    { page: 'plan', fr: 'Tables & consommations', en: 'Tables & tabs', icon: 'table', need: ['bar.read', 'bar.pos', 'bar.serve', 'bar.cash'] },
    { page: 'pos', fr: 'Commandes & consos', en: 'Orders & tabs', icon: 'cocktail', need: 'bar.pos' },
    { page: 'watch', fr: 'En préparation', en: 'In preparation', icon: 'clock', need: 'bar.watch', when: () => !!state.meta?.screen },
    { page: 'bar', fr: 'Bar (boissons)', en: 'Bar (drinks)', icon: 'cocktail', need: 'bar.bar' },
    { page: 'counter', fr: 'Commande au bar', en: 'Order at the bar', icon: 'cocktail', need: ['bar.order', 'bar.pos'], feature: 'counter_orders', hidden: true }, // opened from the Bar screen
    { page: 'kitchen', fr: 'Cuisine', en: 'Kitchen', icon: 'kitchen', need: 'bar.kitchen', when: has('kitchen') },
    { page: 'cashier', fr: 'Caisse', en: 'Cashier', icon: 'cash', need: 'bar.cash' },
    { page: 'deliveries', fr: 'Livraisons', en: 'Deliveries', icon: 'scooter', need: ['bar.pos', 'bar.serve', 'bar.cash', 'bar.deliver'], feature: 'delivery', when: has('delivery') },
    { section: { fr: 'Carte & stocks', en: 'Menu & stock' }, icon: 'layers' },
    { coll: 'categories', icon: 'layers', need: 'bar.read' },
    { coll: 'products', icon: 'bottle', need: 'bar.read' },
    { coll: 'stock', icon: 'box' },
    { coll: 'glasses', icon: 'cocktail' },
    { section: { fr: 'Salle & événements', en: 'Floor & events' }, icon: 'calendar' },
    { coll: 'tables', icon: 'table', need: 'bar.read' },
    { coll: 'reservations', icon: 'calendar' },
    { coll: 'events', icon: 'sparkle' },
    { page: 'qr', fr: 'QR codes des tables', en: 'Table QR codes', icon: 'qr', need: 'bar.read' },
    { section: { fr: 'Équipe & finance', en: 'Team & finance' }, icon: 'users' },
    { coll: 'staff', icon: 'users' },
    { page: 'invoices', fr: 'Factures', en: 'Invoices', icon: 'invoice', need: ['bar.cash', 'bar.reports'] },
    { page: 'reports', fr: 'Rapports', en: 'Reports', icon: 'chart', need: 'bar.reports', feature: 'reports' },
    { page: 'margins', fr: 'Marges par produit', en: 'Margins per product', icon: 'wallet', need: 'bar.reports', feature: 'margins' },
    { page: 'forecast', fr: 'Prévisions', en: 'Forecasts', icon: 'sparkle', need: 'bar.reports', feature: 'forecasts' },
    { page: 'review', fr: 'Bilan mensuel', en: 'Monthly review', icon: 'doc', need: 'bar.reports', feature: 'monthly_review' },
    ...ACCOUNTING,
    { section: { fr: 'Clients', en: 'Customers' }, icon: 'heart' },
    VIDEOS,
    { page: 'online', fr: 'Commande en ligne', en: 'Online ordering', icon: 'globe', need: 'bar.read', when: has('online') },
    { page: 'reviews', fr: 'Avis clients', en: 'Guest reviews', icon: 'star', need: 'bar.read' },
    { coll: 'customers', icon: 'users' },
    { page: 'promos', fr: 'Promos SMS', en: 'SMS promotions', icon: 'mobile', need: 'bar.read', feature: 'customers' },
  ],
};

// A hotel: its rooms and its stays take the place of the tables and the orders.
NAV.hotel = [
  { page: 'dashboard', fr: 'Tableau de bord', en: 'Dashboard', icon: 'dashboard', need: 'hotel.read' },
  { page: 'planning', fr: 'Planning', en: 'Planning', icon: 'calendar', need: ['hotel.read', 'hotel.desk', 'hotel.cash'] },
  { page: 'stays', fr: 'Réservations', en: 'Bookings', icon: 'bed', need: ['hotel.read', 'hotel.desk', 'hotel.cash'] },
  { page: 'housekeeping', fr: 'Ménage', en: 'Housekeeping', icon: 'broom', need: ['hotel.read', 'hotel.desk', 'hotel.clean'] },
  { page: 'cashier', fr: 'Caisse', en: 'Cashier', icon: 'cash', need: 'hotel.cash' },
  { section: { fr: 'L’hôtel', en: 'The hotel' }, icon: 'key' },
  { coll: 'rooms', icon: 'key', need: 'hotel.read' },
  { coll: 'roomtypes', icon: 'bed', need: 'hotel.read' },
  { coll: 'rates', icon: 'tag', need: 'hotel.read' },
  { coll: 'products', icon: 'sparkle', need: 'hotel.read' },
  { page: 'hotel', fr: 'Réglages de l’hôtel', en: 'Hotel settings', icon: 'gear', need: 'hotel.read' },
  { section: { fr: 'Équipe & finance', en: 'Team & finance' }, icon: 'users' },
  { coll: 'staff', icon: 'users', need: 'hotel.read' },
  { page: 'invoices', fr: 'Factures', en: 'Invoices', icon: 'invoice', need: ['hotel.read', 'hotel.reports'] },
  { page: 'reports', fr: 'Rapports', en: 'Reports', icon: 'chart', need: 'hotel.reports', feature: 'reports' },
  ...ACCOUNTING,
  { section: { fr: 'Clients', en: 'Customers' }, icon: 'heart' },
  VIDEOS,
  { page: 'reviews', fr: 'Avis clients', en: 'Guest reviews', icon: 'star', need: 'hotel.read' },
  { coll: 'customers', icon: 'users', need: 'hotel.read' },
  { page: 'promos', fr: 'Promos SMS', en: 'SMS promotions', icon: 'mobile', need: 'hotel.read', feature: 'customers' },
];

// A vehicle rental: its vehicles and its rentals. `when`: the page of a driver who signs in.
NAV.rental = [
  { page: 'missions', fr: 'Mes missions', en: 'My runs', icon: 'car', need: 'rental.drive', when: () => state.meta?.user?.role === 'driver' },
  { page: 'dashboard', fr: 'Tableau de bord', en: 'Dashboard', icon: 'dashboard', need: 'rental.read' },
  { page: 'planning', fr: 'Planning', en: 'Planning', icon: 'calendar', need: ['rental.read', 'rental.desk', 'rental.cash'] },
  { page: 'rentals', fr: 'Locations', en: 'Rentals', icon: 'key', need: ['rental.read', 'rental.desk', 'rental.cash'] },
  { page: 'garage', fr: 'État du parc', en: 'Fleet', icon: 'broom', need: ['rental.read', 'rental.desk'] },
  { page: 'cashier', fr: 'Caisse', en: 'Cashier', icon: 'cash', need: 'rental.cash' },
  { section: { fr: 'La location', en: 'The rental' }, icon: 'car' },
  { coll: 'vehicles', icon: 'car', need: 'rental.read' },
  { coll: 'drivers', icon: 'users', need: 'rental.read' },
  { coll: 'upkeep', icon: 'gear', need: 'rental.read' },
  { coll: 'products', icon: 'sparkle', need: 'rental.read' },
  { page: 'rental', fr: 'Conditions et réglages', en: 'Conditions and settings', icon: 'gear', need: 'rental.read' },
  { section: { fr: 'Équipe & finance', en: 'Team & finance' }, icon: 'users' },
  { coll: 'staff', icon: 'users', need: 'rental.read' },
  { page: 'invoices', fr: 'Factures', en: 'Invoices', icon: 'invoice', need: ['rental.read', 'rental.reports'] },
  { page: 'reports', fr: 'Rapports', en: 'Reports', icon: 'chart', need: 'rental.reports', feature: 'reports' },
  ...ACCOUNTING,
  { section: { fr: 'Clients', en: 'Customers' }, icon: 'heart' },
  VIDEOS,
  { page: 'reviews', fr: 'Avis clients', en: 'Client reviews', icon: 'star', need: 'rental.read' },
  { coll: 'customers', icon: 'users', need: 'rental.read' },
  { page: 'promos', fr: 'Promos SMS', en: 'SMS promotions', icon: 'mobile', need: 'rental.read', feature: 'customers' },
];

/** What a shared screen of each mode opens, and nothing else (src/screens.js). */
export const SCREEN_PAGES = { floor: ['plan', 'pos', 'watch'], bar: ['bar', 'counter', 'cashier'], kitchen: ['kitchen'], desk: ['planning', 'stays', 'housekeeping', 'cashier'], housekeeping: ['housekeeping'], counter: ['planning', 'rentals', 'garage', 'cashier'] };
/** False for a feature still being tried in the test venues: nothing of it is shown elsewhere (src/plans.js). */
export const isKnown = (key) => !key || !state.meta?.planFor || key in state.meta.planFor;
/** Is this screen part of this kind of venue (a nightclub has no kitchen, no delivery…)? */
export const shownFor = (item) => isKnown(item?.feature) && (!item?.when || item.when(state.meta?.company?.profile))
  && (!state.meta?.screen || SCREEN_PAGES[state.meta.screen.mode].includes(item?.page));

/** Same rule as the server: '*', exact permission, or 'module.*' wildcard. Any-of for arrays. */
export function canUse(perms, need) {
  const wanted = Array.isArray(need) ? need : [need];
  return wanted.some((w) => perms.includes('*') || perms.includes(w) ||
    perms.some((p) => p.endsWith('.*') && w.startsWith(p.slice(0, -1))));
}

/** First screen of a module this user may open (the dashboard for managers, the kitchen for a cook…). */
export function firstPage(mod, perms) {
  for (const item of NAV[mod.id] || []) {
    if (item.section || item.hidden || !shownFor(item) || (item.need && !canUse(perms, item.need))) continue;
    if (item.coll && !mod.collections[item.coll]?.canRead) continue;
    return item.coll || item.page;
  }
  return null;
}

/** May this user open this screen? Same rule as the side menu. */
export function canOpen(mod, page, perms) {
  const item = (NAV[mod.id] || []).find((x) => (x.coll || x.page) === page);
  if (!item) return !state.meta?.screen && !!mod.collections[page]?.canRead;
  if (!shownFor(item)) return false;
  if (item.need && !canUse(perms, item.need)) return false;
  return !item.coll || !!mod.collections[item.coll]?.canRead;
}
