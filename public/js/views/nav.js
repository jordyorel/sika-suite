// Navigation per module. Items are hidden when the user lacks the permission (`need`).
// Items with `coll` open the generic collection screen; items with `page` open a custom screen.
// Floor staff can read the menu and tables (the order screen needs them), but those back-office
// screens stay out of their menu: each role only sees the screens of its job.

import { state } from '../core.js';

// What the venue does (server: src/venue.js): kitchen, delivery, online orders.
const has = (key) => (p) => !!p?.[key];

export const NAV = {
  restaurant: [
    { page: 'dashboard', fr: 'Tableau de bord', en: 'Dashboard', icon: 'dashboard', need: 'restaurant.read' },
    { page: 'plan', fr: 'Plan des tables', en: 'Table plan', icon: 'table', need: ['restaurant.read', 'restaurant.pos', 'restaurant.serve', 'restaurant.cash'] },
    { page: 'pos', fr: 'Prise de commande', en: 'Order taking', icon: 'cart', need: 'restaurant.pos' },
    { page: 'kitchen', fr: 'Cuisine', en: 'Kitchen', icon: 'kitchen', need: ['restaurant.kitchen', 'restaurant.serve'] },
    { page: 'bar', fr: 'Bar (boissons)', en: 'Bar (drinks)', icon: 'cocktail', need: ['restaurant.bar', 'restaurant.serve'] },
    { page: 'cashier', fr: 'Caisse', en: 'Cashier', icon: 'cash', need: 'restaurant.cash' },
    { page: 'deliveries', fr: 'Livraisons', en: 'Deliveries', icon: 'truck', need: ['restaurant.pos', 'restaurant.serve', 'restaurant.cash', 'restaurant.deliver'], feature: 'delivery' },
    { coll: 'reservations', icon: 'calendar' },
    { section: { fr: 'Catalogue', en: 'Catalogue' } },
    { coll: 'categories', icon: 'layers', need: 'restaurant.read' },
    { coll: 'products', icon: 'tag', need: 'restaurant.read' },
    { coll: 'tables', icon: 'table', need: 'restaurant.read' },
    { page: 'qr', fr: 'QR codes des tables', en: 'Table QR codes', icon: 'qr', need: 'restaurant.read' },
    { section: { fr: 'Équipe & stock', en: 'Team & stock' } },
    { coll: 'staff', icon: 'users' },
    { coll: 'stock', icon: 'box' },
    { section: { fr: 'Finance', en: 'Finance' } },
    { page: 'invoices', fr: 'Factures', en: 'Invoices', icon: 'invoice', need: ['restaurant.cash', 'restaurant.reports'] },
    { page: 'reports', fr: 'Rapports de ventes', en: 'Sales reports', icon: 'chart', need: 'restaurant.reports', feature: 'reports' },
    { page: 'margins', fr: 'Marges par plat', en: 'Margins per dish', icon: 'wallet', need: 'restaurant.reports', feature: 'margins' },
    { page: 'forecast', fr: 'Prévisions', en: 'Forecasts', icon: 'sparkle', need: 'restaurant.reports', feature: 'forecasts' },
    { page: 'review', fr: 'Bilan mensuel', en: 'Monthly review', icon: 'doc', need: 'restaurant.reports', feature: 'monthly_review' },
    { section: { fr: 'Clients', en: 'Customers' } },
    { page: 'online', fr: 'Commande en ligne', en: 'Online ordering', icon: 'globe', need: 'restaurant.read' },
    { page: 'reviews', fr: 'Avis clients', en: 'Guest reviews', icon: 'star', need: 'restaurant.read' },
    { coll: 'customers', icon: 'users' },
    { page: 'promos', fr: 'Promos SMS', en: 'SMS promotions', icon: 'mobile', need: 'restaurant.read', feature: 'customers' },
  ],
  bar: [
    { page: 'dashboard', fr: 'Tableau de bord', en: 'Dashboard', icon: 'dashboard', need: 'bar.read' },
    { page: 'plan', fr: 'Tables & consommations', en: 'Tables & tabs', icon: 'table', need: ['bar.read', 'bar.pos', 'bar.serve', 'bar.cash'] },
    { page: 'pos', fr: 'Commandes & consos', en: 'Orders & tabs', icon: 'cocktail', need: 'bar.pos' },
    { page: 'bar', fr: 'Bar (boissons)', en: 'Bar (drinks)', icon: 'cocktail', need: ['bar.bar', 'bar.serve'] },
    { page: 'kitchen', fr: 'Cuisine', en: 'Kitchen', icon: 'kitchen', need: ['bar.kitchen', 'bar.serve'], when: has('kitchen') },
    { page: 'cashier', fr: 'Caisse', en: 'Cashier', icon: 'cash', need: 'bar.cash' },
    { page: 'deliveries', fr: 'Livraisons', en: 'Deliveries', icon: 'truck', need: ['bar.pos', 'bar.serve', 'bar.cash', 'bar.deliver'], feature: 'delivery', when: has('delivery') },
    { section: { fr: 'Carte & stocks', en: 'Menu & stock' } },
    { coll: 'categories', icon: 'layers', need: 'bar.read' },
    { coll: 'products', icon: 'bottle', need: 'bar.read' },
    { coll: 'stock', icon: 'box' },
    { coll: 'glasses', icon: 'cocktail' },
    { section: { fr: 'Salle & événements', en: 'Floor & events' } },
    { coll: 'tables', icon: 'table', need: 'bar.read' },
    { coll: 'reservations', icon: 'calendar' },
    { coll: 'events', icon: 'sparkle' },
    { page: 'qr', fr: 'QR codes des tables', en: 'Table QR codes', icon: 'qr', need: 'bar.read' },
    { section: { fr: 'Équipe & finance', en: 'Team & finance' } },
    { coll: 'staff', icon: 'users' },
    { page: 'invoices', fr: 'Factures', en: 'Invoices', icon: 'invoice', need: ['bar.cash', 'bar.reports'] },
    { page: 'reports', fr: 'Rapports', en: 'Reports', icon: 'chart', need: 'bar.reports', feature: 'reports' },
    { page: 'margins', fr: 'Marges par produit', en: 'Margins per product', icon: 'wallet', need: 'bar.reports', feature: 'margins' },
    { page: 'forecast', fr: 'Prévisions', en: 'Forecasts', icon: 'sparkle', need: 'bar.reports', feature: 'forecasts' },
    { page: 'review', fr: 'Bilan mensuel', en: 'Monthly review', icon: 'doc', need: 'bar.reports', feature: 'monthly_review' },
    { section: { fr: 'Clients', en: 'Customers' } },
    { page: 'online', fr: 'Commande en ligne', en: 'Online ordering', icon: 'globe', need: 'bar.read', when: has('online') },
    { page: 'reviews', fr: 'Avis clients', en: 'Guest reviews', icon: 'star', need: 'bar.read' },
    { coll: 'customers', icon: 'users' },
    { page: 'promos', fr: 'Promos SMS', en: 'SMS promotions', icon: 'mobile', need: 'bar.read', feature: 'customers' },
  ],
};

/** Is this screen part of this kind of venue (a nightclub has no kitchen, no delivery…)? */
export const shownFor = (item) => !item?.when || item.when(state.meta?.company?.profile);

/** Same rule as the server: '*', exact permission, or 'module.*' wildcard. Any-of for arrays. */
export function canUse(perms, need) {
  const wanted = Array.isArray(need) ? need : [need];
  return wanted.some((w) => perms.includes('*') || perms.includes(w) ||
    perms.some((p) => p.endsWith('.*') && w.startsWith(p.slice(0, -1))));
}

/** First screen of a module this user may open (the dashboard for managers, the kitchen for a cook…). */
export function firstPage(mod, perms) {
  for (const item of NAV[mod.id] || []) {
    if (item.section || !shownFor(item) || (item.need && !canUse(perms, item.need))) continue;
    if (item.coll && !mod.collections[item.coll]?.canRead) continue;
    return item.coll || item.page;
  }
  return null;
}

/** May this user open this screen? Same rule as the side menu. */
export function canOpen(mod, page, perms) {
  const item = (NAV[mod.id] || []).find((x) => (x.coll || x.page) === page);
  if (!item) return !!mod.collections[page]?.canRead;
  if (!shownFor(item)) return false;
  if (item.need && !canUse(perms, item.need)) return false;
  return !item.coll || !!mod.collections[item.coll]?.canRead;
}
