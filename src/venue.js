// What each kind of venue does. One engine (src/modules/hospitality.js) serves them all; this
// profile says which parts are on, so that each one reads clearly:
//
//   restaurant  kitchen + bar, table service, takeaway and delivery.
//   lounge      restaurant + bar: a "Kitchen" screen for the dishes and a "Bar" screen for the
//               drinks, VIP tables, events and table bookings. The kitchen can be turned off.
//   bar         like a lounge, without a kitchen unless the venue turns one on.
//   nightclub   no kitchen, no delivery or online orders: everything is made at the bar. VIP
//               tables, bottle service, events and bookings for a night. Guests still order
//               from their table's QR code.
//   hotel       its own module (src/modules/hotel.js): rooms, stays, housekeeping. No tables, no kitchen.
//   rental      its own module (src/modules/rental.js): vehicles, drivers, rentals. No tables, no kitchen.

/**
 * A venue that signed up by itself stays out of the Sika app until the Sika team says yes
 * (`appReview`, decided in src/platform.js). Without this field it was there before the rule, or the
 * team made it: nothing to decide. Its tables' QR codes work all along.
 */
export const approved = (c) => !c.appReview || c.appReview.status === 'approved';
/** Seen by everybody in the app: approved, and not hidden by its owner. */
export const shownInApp = (c) => approved(c) && c.appVisible !== false;

/** Products made behind the bar; everything else goes to the kitchen. */
export const DRINK_KINDS = new Set(['drink', 'cocktail', 'beer', 'wine', 'spirit', 'soft', 'bottle']);

export function venueType(c) {
  if (['restaurant', 'bar', 'lounge', 'nightclub', 'hotel', 'rental'].includes(c?.establishmentType)) return c.establishmentType;
  return (c?.modules || []).includes('restaurant') ? 'restaurant' : 'bar';
}

export function venueProfile(c) {
  const type = venueType(c);
  if (type === 'nightclub') return { type, kitchen: false, delivery: false, online: false, events: true };
  if (type === 'hotel' || type === 'rental') return { type, kitchen: false, delivery: false, online: false, events: false };
  if (type === 'restaurant') return { type, kitchen: true, delivery: true, online: true, events: false };
  return { type, kitchen: c.kitchen ?? type === 'lounge', delivery: true, online: true, events: true };
}

/**
 * A nightclub can keep its prices for the guests who are there: from afar (the Sika app, its public
 * page) the menu then comes without them. At a scanned table they always show, since guests order.
 */
export const pricesKept = (c) => venueType(c) === 'nightclub' && c.remotePrices === false;

/** Where an item is prepared: the venue's choice on the product, else by its type. No kitchen: the bar. */
export function stationFor(company, product) {
  if (!venueProfile(company).kitchen) return 'bar';
  if (product?.station === 'bar' || product?.station === 'kitchen') return product.station;
  return DRINK_KINDS.has(product?.kind) ? 'bar' : 'kitchen';
}

/**
 * Where a counter order (or its invoice) stands on every screen and ticket: "Comptoir · Awa", else its
 * number of the night, "Comptoir · 12". `counter`: { no, name }.
 */
export const counterLabel = (o, lang = 'fr') => [lang === 'en' ? 'Counter' : 'Comptoir', o.counter?.name || o.counter?.no].filter(Boolean).join(' · ');
/** Is it on the counter now? A guest who took a table is at that table. */
export const atCounter = (o) => o.type === 'counter' && !o.tableName;

/**
 * The day of service an instant belongs to: until 6 a.m. it is still the evening before. The till, the
 * reports and the accounts all count this way, so that a night is never cut in two.
 */
export const nightOf = (iso = new Date().toISOString()) => new Date(Date.parse(iso) - 6 * 3600e3 + 3600e3).toISOString().slice(0, 10);
